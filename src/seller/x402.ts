import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppConfig } from '../config.js';
import { DuplicatePaymentError, Ledger, type LedgerEntry } from '../ledger/ledger.js';
import { signReceipt, type ReceiptPayload, type SignedReceipt } from '../receipt/receipt.js';
import { fromBaseUnits, type AssetRef } from '../stellar/assets.js';
import {
  PAYMENT_REQUIRED_HEADER,
  PAYMENT_REQUEST_HEADERS,
  PAYMENT_RESPONSE_HEADER,
  RECEIPT_ID_HEADER,
  X402_VERSION,
  decodePaymentHeader,
  encodePaymentHeader,
  type PaymentHeader,
  type PaymentRequirements,
  type PaymentResponseBody,
} from '../x402/wire.js';
import type { ChainReader, PaymentEvidence, VerifyResult } from '../verifier/types.js';
import { verifyPayment } from '../verifier/verify.js';

export {
  decodePaymentHeader,
  encodePaymentHeader,
  type PaymentHeader,
  type PaymentRequirements,
} from '../x402/wire.js';

/** A 402 challenge: the quote a client answers with a payment transaction hash. */
export interface Challenge {
  requestId: string;
  method: string;
  path: string;
  resource: string;
  description: string;
  priceBaseUnits: bigint;
  priceDisplay: string;
  asset: AssetRef;
  assetLabel: string;
  payTo: string;
  mimeType: string;
  windowStart: Date;
  windowEnd: Date;
  expiresAtMs: number;
}

export class ChallengeStore {
  private readonly challenges = new Map<string, Challenge>();

  constructor(private readonly maxEntries = 10_000) {}

  create(input: Omit<Challenge, 'requestId'>): Challenge {
    this.prune();
    if (this.challenges.size >= this.maxEntries) {
      const oldest = this.challenges.keys().next().value;
      if (oldest !== undefined) this.challenges.delete(oldest);
    }
    const challenge: Challenge = { ...input, requestId: `ch_${randomUUID()}` };
    this.challenges.set(challenge.requestId, challenge);
    return challenge;
  }

  get(requestId: string, nowMs = Date.now()): Challenge | undefined {
    const found = this.challenges.get(requestId);
    if (!found) return undefined;
    if (found.expiresAtMs < nowMs) {
      this.challenges.delete(requestId);
      return undefined;
    }
    return found;
  }

  prune(nowMs = Date.now()): void {
    for (const [id, c] of this.challenges) {
      if (c.expiresAtMs < nowMs) this.challenges.delete(id);
    }
  }

  get size(): number {
    return this.challenges.size;
  }
}

export function requirementsFor(challenge: Challenge, maxTimeoutSeconds: number): PaymentRequirements {
  return {
    scheme: 'exact',
    network: 'stellar-testnet',
    maxAmountRequired: challenge.priceBaseUnits.toString(),
    resource: challenge.resource,
    description: challenge.description,
    mimeType: challenge.mimeType,
    payTo: challenge.payTo,
    asset: challenge.asset.contractId,
    maxTimeoutSeconds,
    extra: {
      assetCode: challenge.asset.code,
      assetIssuer: challenge.asset.issuer,
      assetLabel: challenge.assetLabel,
      decimals: challenge.asset.decimals,
      windowStart: challenge.windowStart.toISOString(),
      windowEnd: challenge.windowEnd.toISOString(),
    },
  };
}

export interface PaymentGateDeps {
  config: Pick<
    AppConfig,
    'payTo' | 'asset' | 'assetLabel' | 'signer' | 'publicBaseUrl' | 'maxTimeoutSeconds' | 'windowStartSkewSeconds'
  >;
  reader: ChainReader;
  ledger: Ledger;
  challenges: ChallengeStore;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface PaymentGateOptions {
  priceBaseUnits: bigint;
  description: string;
  mimeType?: string;
}

export interface AttachedPayment {
  challenge: Challenge;
  receipt: SignedReceipt;
  entry: LedgerEntry;
  evidence: PaymentEvidence;
}

interface ChallengeOverrides {
  error: string;
  code: string;
  verification?: VerifyResult;
}

function firstPaymentHeader(req: Request): string | null {
  for (const name of PAYMENT_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return null;
}

/**
 * Express middleware that prices and gates a route with x402.
 * No payment header -> 402 with a fresh challenge. Payment header -> verify
 * the transfer on chain, sign a receipt, record it, then hand the receipt to
 * the route handler via res.locals.x402.
 */
export function paymentGate(deps: PaymentGateDeps, opts: PaymentGateOptions): RequestHandler {
  const now = deps.now ?? (() => new Date());
  const mimeType = opts.mimeType ?? 'application/json';

  function issueChallenge(req: Request, res: Response, overrides: ChallengeOverrides): void {
    const at = now();
    const windowStart = new Date(at.getTime() - deps.config.windowStartSkewSeconds * 1000);
    const windowEnd = new Date(at.getTime() + deps.config.maxTimeoutSeconds * 1000);
    const challenge = deps.challenges.create({
      method: req.method,
      path: req.path,
      resource: `${deps.config.publicBaseUrl}${req.originalUrl}`,
      description: opts.description,
      priceBaseUnits: opts.priceBaseUnits,
      priceDisplay: fromBaseUnits(opts.priceBaseUnits, deps.config.asset.decimals),
      asset: deps.config.asset,
      assetLabel: deps.config.assetLabel,
      payTo: deps.config.payTo,
      mimeType,
      windowStart,
      windowEnd,
      expiresAtMs: windowEnd.getTime() + 60_000,
    });
    const requirements = requirementsFor(challenge, deps.config.maxTimeoutSeconds);
    res.status(402);
    res.setHeader(PAYMENT_REQUIRED_HEADER, Buffer.from(JSON.stringify(requirements), 'utf8').toString('base64'));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({
      x402Version: X402_VERSION,
      error: overrides.error,
      code: overrides.code,
      requestId: challenge.requestId,
      accepts: [requirements],
      ...(overrides.verification ? { verification: overrides.verification } : {}),
    });
  }

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const header = firstPaymentHeader(req);
      if (header === null) {
        issueChallenge(req, res, { error: 'payment required', code: 'payment_required' });
        return;
      }
      const payment = decodePaymentHeader(header);
      if (payment === null) {
        issueChallenge(req, res, { error: 'malformed payment header', code: 'malformed_payment_header' });
        return;
      }
      if (payment.network !== 'stellar-testnet') {
        issueChallenge(req, res, {
          error: `unsupported network ${payment.network}; this seller only accepts stellar-testnet`,
          code: 'unsupported_network',
        });
        return;
      }
      if (payment.scheme !== 'exact') {
        issueChallenge(req, res, {
          error: `unsupported scheme ${payment.scheme}; this seller only accepts "exact"`,
          code: 'unsupported_scheme',
        });
        return;
      }
      const challenge = deps.challenges.get(payment.payload.requestId, now().getTime());
      if (!challenge) {
        issueChallenge(req, res, {
          error: 'unknown or expired challenge; use the requestId from a fresh 402 response',
          code: 'unknown_challenge',
        });
        return;
      }
      if (challenge.method !== req.method || challenge.path !== req.path) {
        issueChallenge(req, res, {
          error: `challenge was issued for ${challenge.method} ${challenge.path}, not ${req.method} ${req.path}`,
          code: 'challenge_mismatch',
        });
        return;
      }

      const verdict = await verifyPayment(deps.reader, {
        txHash: payment.payload.txHash,
        priceBaseUnits: challenge.priceBaseUnits,
        assetContractId: challenge.asset.contractId,
        assetLabel: challenge.assetLabel,
        payTo: challenge.payTo,
        windowStart: challenge.windowStart,
        windowEnd: challenge.windowEnd,
      });
      if (!verdict.valid) {
        deps.log?.(`payment rejected: ${verdict.code} tx=${payment.payload.txHash} (${verdict.detail})`);
        issueChallenge(req, res, {
          error: `payment verification failed: ${verdict.detail}`,
          code: verdict.code,
          verification: verdict,
        });
        return;
      }

      const existing = deps.ledger.findByTxHash(verdict.evidence.txHash);
      if (existing) {
        issueChallenge(req, res, {
          error: `transaction ${verdict.evidence.txHash} was already used for receipt ${existing.id}`,
          code: 'tx_already_used',
        });
        return;
      }

      const ev = verdict.evidence;
      const payload: ReceiptPayload = {
        version: 1,
        type: 'x402-payment-receipt',
        network: 'stellar-testnet',
        issuedAt: now().toISOString(),
        txHash: ev.txHash,
        ledger: ev.ledger,
        closedAt: ev.closedAt,
        payer: ev.payer,
        payTo: ev.payTo,
        assetContractId: ev.assetContractId,
        assetCode: challenge.asset.code,
        assetIssuer: challenge.asset.issuer,
        decimals: challenge.asset.decimals,
        amount: ev.amount,
        amountDisplay: fromBaseUnits(BigInt(ev.amount), challenge.asset.decimals),
        priceQuoted: challenge.priceBaseUnits.toString(),
        endpoint: `${challenge.method} ${challenge.path}`,
        requestId: challenge.requestId,
        window: {
          start: challenge.windowStart.toISOString(),
          end: challenge.windowEnd.toISOString(),
        },
        evidence: {
          transfers: ev.transfers,
        },
      };
      const receipt = signReceipt(payload, deps.config.signer);
      let entry: LedgerEntry;
      try {
        entry = deps.ledger.record(receipt);
      } catch (err) {
        if (err instanceof DuplicatePaymentError) {
          issueChallenge(req, res, {
            error: `transaction ${payload.txHash} was already used`,
            code: 'tx_already_used',
          });
          return;
        }
        throw err;
      }

      const response: PaymentResponseBody = {
        success: true,
        network: 'stellar-testnet',
        txHash: payload.txHash,
        receiptId: receipt.payloadHash,
        issuedAt: payload.issuedAt,
      };
      res.setHeader(PAYMENT_RESPONSE_HEADER, Buffer.from(JSON.stringify(response), 'utf8').toString('base64'));
      res.setHeader(RECEIPT_ID_HEADER, receipt.payloadHash);
      const attached: AttachedPayment = { challenge, receipt, entry, evidence: ev };
      res.locals.x402 = attached;
      deps.log?.(
        `payment accepted: ${payload.amountDisplay} ${payload.assetCode} from ${payload.payer} tx=${payload.txHash} receipt=${receipt.payloadHash}`,
      );
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getAttachedPayment(res: Response): AttachedPayment | null {
  return (res.locals.x402 as AttachedPayment | undefined) ?? null;
}
