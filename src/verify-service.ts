import {
  decodeReceipt,
  verifyReceiptSignature,
  type SignedReceipt,
} from './receipt/receipt.js';
import type { ChainReader, Check, PaymentEvidence, VerificationSource, VerifyResult } from './verifier/types.js';
import { verifyPayment } from './verifier/verify.js';

export interface VerifyReport {
  valid: boolean;
  receiptId: string | null;
  signature: { valid: boolean; signer: string | null; trusted: boolean; expectedSigner: string | null };
  hash: { valid: boolean; claimed: string | null; computed: string | null };
  onchain: {
    valid: boolean;
    source?: VerificationSource;
    code?: string;
    detail?: string;
    checks: Check[];
    evidence?: PaymentEvidence;
  };
  consistency: { ok: boolean; errors: string[] };
  errors: string[];
  receipt: SignedReceipt | null;
}

function invalidReport(errors: string[], partial: Partial<VerifyReport> = {}): VerifyReport {
  return {
    valid: false,
    receiptId: null,
    signature: { valid: false, signer: null, trusted: false, expectedSigner: null },
    hash: { valid: false, claimed: null, computed: null },
    onchain: { valid: false, checks: [] },
    consistency: { ok: false, errors: [] },
    errors,
    receipt: null,
    ...partial,
  };
}

function parseDate(value: string): Date | null {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Full receipt verification: canonical hash and Ed25519 signature, plus a
 * fresh on-chain re-check of the payment transaction against the receipt's
 * own terms, plus consistency between the receipt body and what the chain says.
 */
export async function verifyReceiptInput(
  reader: ChainReader,
  input: unknown,
  opts: { trustedSigner?: string | null } = {},
): Promise<VerifyReport> {
  const decoded = decodeReceipt(input);
  if (decoded === null) return invalidReport(['input is not a receipt (expected JSON object or base64url receipt)']);

  const sigCheck = verifyReceiptSignature(decoded);
  const parsed = decoded as Partial<SignedReceipt>;
  const payload = parsed.payload;
  const expectedSigner = opts.trustedSigner ?? null;
  const signer = sigCheck.signer;
  const trusted = expectedSigner !== null && signer !== null && signer === expectedSigner;

  if (!payload || typeof payload !== 'object') {
    return invalidReport(sigCheck.errors.length ? sigCheck.errors : ['receipt has no payload'], {
      signature: { valid: sigCheck.signatureValid, signer, trusted, expectedSigner },
      hash: { valid: sigCheck.hashValid, claimed: parsed.payloadHash ?? null, computed: null },
    });
  }

  const errors: string[] = [...sigCheck.errors];

  // Re-check the payment on chain against the receipt's stated terms.
  let onchain: VerifyReport['onchain'];
  const consistency: VerifyReport['consistency'] = { ok: false, errors: [] };
  const windowStart = typeof payload.window?.start === 'string' ? parseDate(payload.window.start) : null;
  const windowEnd = typeof payload.window?.end === 'string' ? parseDate(payload.window.end) : null;
  let priceQuoted: bigint | null = null;
  try {
    priceQuoted = typeof payload.priceQuoted === 'string' ? BigInt(payload.priceQuoted) : null;
  } catch {
    priceQuoted = null;
  }

  if (
    typeof payload.txHash !== 'string' ||
    typeof payload.assetContractId !== 'string' ||
    typeof payload.payTo !== 'string' ||
    typeof payload.assetCode !== 'string' ||
    windowStart === null ||
    windowEnd === null ||
    priceQuoted === null ||
    priceQuoted <= 0n
  ) {
    onchain = {
      valid: false,
      code: 'receipt_malformed',
      detail: 'receipt payload is missing txHash, asset, payTo, window or priceQuoted',
      checks: [],
    };
  } else {
    const result: VerifyResult = await verifyPayment(reader, {
      txHash: payload.txHash,
      priceBaseUnits: priceQuoted,
      assetContractId: payload.assetContractId,
      assetLabel: payload.assetIssuer ? `${payload.assetCode}:${payload.assetIssuer}` : payload.assetCode === 'XLM' ? 'native' : undefined,
      payTo: payload.payTo,
      windowStart,
      windowEnd,
    });
    if (result.valid) {
      onchain = { valid: true, source: result.source, checks: result.checks, evidence: result.evidence };
      const ev = result.evidence;
      const mismatches: string[] = [];
      if (payload.amount !== ev.amount) mismatches.push(`receipt amount ${String(payload.amount)} != on-chain amount ${ev.amount}`);
      if (payload.payer !== ev.payer) mismatches.push(`receipt payer ${String(payload.payer)} != on-chain payer ${ev.payer}`);
      if (payload.ledger !== ev.ledger) mismatches.push(`receipt ledger ${String(payload.ledger)} != on-chain ledger ${ev.ledger}`);
      if (payload.closedAt !== ev.closedAt) mismatches.push(`receipt closedAt ${String(payload.closedAt)} != on-chain ${ev.closedAt}`);
      consistency.errors = mismatches;
      consistency.ok = mismatches.length === 0;
    } else {
      onchain = {
        valid: false,
        ...(result.source ? { source: result.source } : {}),
        code: result.code,
        detail: result.detail,
        checks: result.checks,
      };
    }
  }

  if (!onchain.valid) errors.push(`on-chain check failed: ${onchain.code ?? 'unknown'}${onchain.detail ? ` (${onchain.detail})` : ''}`);
  if (!consistency.ok && onchain.valid) errors.push(...consistency.errors);

  const valid = sigCheck.hashValid && sigCheck.signatureValid && onchain.valid && consistency.ok;

  return {
    valid,
    receiptId: typeof parsed.payloadHash === 'string' ? parsed.payloadHash : null,
    signature: { valid: sigCheck.signatureValid, signer, trusted, expectedSigner },
    hash: {
      valid: sigCheck.hashValid,
      claimed: typeof parsed.payloadHash === 'string' ? parsed.payloadHash : null,
      computed: null,
    },
    onchain,
    consistency,
    errors,
    receipt: parsed as SignedReceipt,
  };
}
