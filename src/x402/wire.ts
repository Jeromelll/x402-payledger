/**
 * Wire format for x402 on Stellar (testnet), scheme "exact".
 *
 * 402 response:
 *   header `PAYMENT-REQUIRED`: base64(JSON PaymentRequirements)
 *   body: PaymentRequiredBody (the same requirements plus the challenge id)
 *
 * retry request:
 *   header `X-PAYMENT` (or `PAYMENT-SIGNATURE`): base64(JSON PaymentHeader)
 *   where payload.txHash is a Stellar transaction hash that contains a SEP-41
 *   transfer of >= maxAmountRequired of `asset` to `payTo`.
 *
 * 200 response:
 *   header `X-PAYMENT-RESPONSE`: base64(JSON PaymentResponseBody)
 *   header `X-RECEIPT-ID`: receipt content hash
 */
export const X402_VERSION = 1 as const;
export const STELLAR_TESTNET = 'stellar-testnet' as const;

export const PAYMENT_REQUIRED_HEADER = 'PAYMENT-REQUIRED';
export const PAYMENT_RESPONSE_HEADER = 'X-PAYMENT-RESPONSE';
export const PAYMENT_REQUEST_HEADERS = ['x-payment', 'payment-signature'] as const;
export const RECEIPT_ID_HEADER = 'X-RECEIPT-ID';

export interface PaymentRequirements {
  scheme: 'exact';
  network: typeof STELLAR_TESTNET;
  /** Quoted price for this resource, in asset base units (7 decimals). */
  maxAmountRequired: string;
  resource: string;
  description: string;
  mimeType: string;
  payTo: string;
  /** SEP-41 Stellar Asset Contract id (C...) of the payment asset. */
  asset: string;
  maxTimeoutSeconds: number;
  extra: {
    assetCode: string;
    assetIssuer: string | null;
    /** Classic asset label: "CODE:ISSUER" or "native". */
    assetLabel: string;
    decimals: number;
    windowStart: string;
    windowEnd: string;
  };
}

export interface PaymentRequiredBody {
  x402Version: number;
  error: string;
  code?: string;
  requestId?: string;
  accepts: PaymentRequirements[];
  verification?: unknown;
}

export interface PaymentHeader {
  x402Version: number;
  scheme: string;
  network: string;
  payload: {
    txHash: string;
    /** The requestId of the 402 challenge being answered. */
    requestId: string;
  };
}

export interface PaymentResponseBody {
  success: boolean;
  network: string;
  txHash: string;
  receiptId: string;
  issuedAt: string;
}

function decodeBase64Json(value: string): unknown {
  const trimmed = value.trim();
  const attempts = [
    () => Buffer.from(trimmed, 'base64').toString('utf8'),
    () => Buffer.from(trimmed, 'base64url').toString('utf8'),
  ];
  for (const attempt of attempts) {
    try {
      const text = attempt();
      if (text.startsWith('{')) return JSON.parse(text);
    } catch {
      // try next encoding
    }
  }
  return null;
}

export function encodePaymentHeader(header: PaymentHeader): string {
  return Buffer.from(JSON.stringify(header), 'utf8').toString('base64');
}

export function decodePaymentHeader(value: string): PaymentHeader | null {
  const obj = decodeBase64Json(value);
  if (typeof obj !== 'object' || obj === null) return null;
  const h = obj as Partial<PaymentHeader>;
  if (
    typeof h.payload !== 'object' ||
    h.payload === null ||
    typeof h.payload.txHash !== 'string' ||
    typeof h.payload.requestId !== 'string'
  ) {
    return null;
  }
  return {
    x402Version: typeof h.x402Version === 'number' ? h.x402Version : X402_VERSION,
    scheme: typeof h.scheme === 'string' ? h.scheme : 'exact',
    network: typeof h.network === 'string' ? h.network : STELLAR_TESTNET,
    payload: { txHash: h.payload.txHash, requestId: h.payload.requestId },
  };
}

export function decodePaymentRequiredHeader(value: string): PaymentRequirements | null {
  const obj = decodeBase64Json(value);
  if (typeof obj !== 'object' || obj === null) return null;
  const r = obj as Partial<PaymentRequirements>;
  if (typeof r.maxAmountRequired !== 'string' || typeof r.payTo !== 'string' || typeof r.asset !== 'string') {
    return null;
  }
  return r as PaymentRequirements;
}

export function decodePaymentResponseHeader(value: string): PaymentResponseBody | null {
  const obj = decodeBase64Json(value);
  if (typeof obj !== 'object' || obj === null) return null;
  return obj as PaymentResponseBody;
}
