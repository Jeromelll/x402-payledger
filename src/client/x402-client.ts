import { Address, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '../stellar/assets.js';
import { submitAndConfirm, type SubmittedTx } from '../stellar/submit.js';
import type { SignedReceipt } from '../receipt/receipt.js';
import {
  PAYMENT_REQUEST_HEADERS,
  PAYMENT_RESPONSE_HEADER,
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  encodePaymentHeader,
  type PaymentRequirements,
  type PaymentResponseBody,
} from '../x402/wire.js';

export interface ClientStep {
  step: 'request' | 'challenge' | 'paid' | 'retry' | 'response';
  status?: number;
  detail: string;
  txHash?: string;
}

export interface PayChallengeParams {
  server: rpc.Server;
  payer: Keypair;
  requirements: PaymentRequirements;
  pollMs?: number;
  timeoutMs?: number;
}

/** Pay a 402 challenge on-chain: SEP-41 transfer of maxAmountRequired to payTo. */
export async function payChallenge({
  server,
  payer,
  requirements,
  pollMs = 1500,
  timeoutMs = 45_000,
}: PayChallengeParams): Promise<SubmittedTx> {
  const amount = BigInt(requirements.maxAmountRequired);
  if (amount <= 0n) throw new Error('challenge asks for a non-positive amount');
  if (requirements.payTo === payer.publicKey()) throw new Error('refusing to pay ourselves');
  const contract = new Contract(requirements.asset);
  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(
      contract.call(
        'transfer',
        new Address(payer.publicKey()).toScVal(),
        new Address(requirements.payTo).toScVal(),
        nativeToScVal(amount, { type: 'i128' }),
      ),
    )
    .setTimeout(60)
    .build();
  return submitAndConfirm(server, tx, [payer], { pollMs, timeoutMs });
}

export interface X402FetchOptions {
  baseUrl: string;
  rpcUrl: string;
  payer: Keypair;
  fetchImpl?: typeof fetch;
  onStep?: (step: ClientStep) => void;
  pollMs?: number;
  timeoutMs?: number;
}

export interface X402FetchResult {
  ok: boolean;
  status: number;
  body: unknown;
  receipt: SignedReceipt | null;
  txHash: string | null;
  requestId: string | null;
  requirements: PaymentRequirements | null;
  paymentResponse: PaymentResponseBody | null;
  steps: ClientStep[];
}

/**
 * A minimal x402 client for Stellar testnet:
 *   1. request the resource, expect 402 + PaymentRequirements
 *   2. submit the SEP-41 transfer on chain
 *   3. retry with X-PAYMENT carrying the tx hash and challenge id
 */
export async function x402Fetch(
  opts: X402FetchOptions,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<X402FetchResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const steps: ClientStep[] = [];
  const record = (s: ClientStep): void => {
    steps.push(s);
    opts.onStep?.(s);
  };
  const url = `${opts.baseUrl.replace(/\/+$/, '')}${path}`;
  const method = init.method ?? 'GET';
  const baseHeaders: Record<string, string> = { accept: 'application/json', ...(init.headers ?? {}) };

  record({ step: 'request', detail: `${method} ${path}` });
  const first = await doFetch(url, { method, headers: baseHeaders, body: init.body });
  if (first.status !== 402) {
    const body = await first.json().catch(() => null);
    record({
      step: 'response',
      status: first.status,
      detail: first.status === 200 ? 'served without payment' : 'unexpected status',
    });
    return {
      ok: first.ok,
      status: first.status,
      body,
      receipt: null,
      txHash: null,
      requestId: null,
      requirements: null,
      paymentResponse: null,
      steps,
    };
  }

  const challengeBody = (await first.json()) as {
    requestId?: string;
    accepts?: PaymentRequirements[];
    error?: string;
    code?: string;
  };
  const headerReq = first.headers.get('payment-required');
  const headerRequirements = headerReq ? decodePaymentRequiredHeader(headerReq) : null;
  const requirements = challengeBody.accepts?.[0] ?? headerRequirements;
  const requestId = challengeBody.requestId;
  if (!requirements || !requestId) {
    record({ step: 'challenge', status: 402, detail: '402 response did not include a usable challenge' });
    throw new Error('402 response did not include PaymentRequirements + requestId');
  }
  record({
    step: 'challenge',
    status: 402,
    detail: `quote ${requirements.maxAmountRequired} base units of ${requirements.asset} to ${requirements.payTo} (request ${requestId})`,
  });

  const server = new rpc.Server(opts.rpcUrl, { allowHttp: opts.rpcUrl.startsWith('http://') });
  const paid = await payChallenge({
    server,
    payer: opts.payer,
    requirements,
    ...(opts.pollMs !== undefined ? { pollMs: opts.pollMs } : {}),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  });
  record({ step: 'paid', detail: `SEP-41 transfer confirmed at ledger ${paid.ledger ?? '?'}`, txHash: paid.hash });

  const paymentHeader = encodePaymentHeader({
    x402Version: 1,
    scheme: 'exact',
    network: 'stellar-testnet',
    payload: { txHash: paid.hash, requestId },
  });
  const retryHeaders: Record<string, string> = { ...baseHeaders, [PAYMENT_REQUEST_HEADERS[0]]: paymentHeader };
  record({ step: 'retry', detail: `${method} ${path} with ${PAYMENT_REQUEST_HEADERS[0]} header` });
  const second = await doFetch(url, { method, headers: retryHeaders, body: init.body });
  const body = (await second.json().catch(() => null)) as {
    receipt?: SignedReceipt;
  } | null;
  const responseHeader = second.headers.get(PAYMENT_RESPONSE_HEADER);
  const paymentResponse = responseHeader ? decodePaymentResponseHeader(responseHeader) : null;
  record({
    step: 'response',
    status: second.status,
    detail:
      second.status === 200
        ? `served; receipt ${paymentResponse?.receiptId ?? body?.receipt?.payloadHash ?? '?'}`
        : `seller rejected payment (${second.status})`,
    txHash: paid.hash,
  });
  return {
    ok: second.status === 200,
    status: second.status,
    body,
    receipt: body?.receipt ?? null,
    txHash: paid.hash,
    requestId,
    requirements,
    paymentResponse,
    steps,
  };
}
