import { Keypair } from '@stellar/stellar-sdk';
import { canonicalJson, sha256Hex } from './canonical.js';

export const RECEIPT_TYPE = 'x402-payment-receipt' as const;
export const RECEIPT_VERSION = 1 as const;
export const CANONICALIZATION = 'json-sorted-keys-v1' as const;

/** One qualifying SEP-41 transfer recorded inside the receipt. */
export interface ReceiptTransfer {
  from: string;
  to: string;
  /** Base units, decimal string (i128 as text; never a float). */
  amount: string;
  assetContractId: string;
  eventId?: string;
}

/** The signed statement: "this x402 payment was verified on-chain". */
export interface ReceiptPayload {
  version: typeof RECEIPT_VERSION;
  type: typeof RECEIPT_TYPE;
  network: 'stellar-testnet';
  /** When the seller issued the receipt (ISO-8601 UTC). */
  issuedAt: string;
  txHash: string;
  ledger: number;
  /** Ledger close time of the payment transaction (ISO-8601 UTC). */
  closedAt: string;
  payer: string;
  payTo: string;
  assetContractId: string;
  assetCode: string;
  assetIssuer: string | null;
  decimals: number;
  /** Amount the verifier matched on chain, base units as a decimal string. */
  amount: string;
  /** Same amount rendered with decimals, e.g. "0.10". */
  amountDisplay: string;
  /** Price quoted in the 402 challenge, base units as a decimal string. */
  priceQuoted: string;
  /** HTTP method and path of the paid resource, e.g. "GET /api/quote". */
  endpoint: string;
  /** Identifier of the 402 challenge this payment answers. */
  requestId: string;
  /** The time window the quote was valid for (ISO-8601 UTC). */
  window: { start: string; end: string };
  /** On-chain evidence the verifier matched. */
  evidence: { transfers: ReceiptTransfer[] };
}

export interface ReceiptSignature {
  algorithm: 'ed25519';
  /** Stellar-format Ed25519 public key (G...). */
  publicKey: string;
  /** Base64 signature over the UTF-8 bytes of the canonical payload JSON. */
  value: string;
}

export interface SignedReceipt {
  payload: ReceiptPayload;
  /** SHA-256 (hex) of the canonical payload JSON. Also serves as the receipt id. */
  payloadHash: string;
  canonicalization: typeof CANONICALIZATION;
  signature: ReceiptSignature;
}

export function canonicalPayload(payload: ReceiptPayload): string {
  return canonicalJson(payload);
}

export function hashPayload(payload: ReceiptPayload): string {
  return sha256Hex(canonicalPayload(payload));
}

/** Sign a receipt payload with the seller's Ed25519 key. */
export function signReceipt(payload: ReceiptPayload, signer: Keypair): SignedReceipt {
  const canonical = canonicalPayload(payload);
  const signature = signer.sign(Buffer.from(canonical, 'utf8'));
  return {
    payload,
    payloadHash: sha256Hex(canonical),
    canonicalization: CANONICALIZATION,
    signature: {
      algorithm: 'ed25519',
      publicKey: signer.publicKey(),
      value: Buffer.from(signature).toString('base64'),
    },
  };
}

export interface SignatureCheck {
  hashValid: boolean;
  signatureValid: boolean;
  signer: string | null;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Structural validation of an untrusted receipt object. */
export function parseReceipt(input: unknown): { ok: true; receipt: SignedReceipt } | { ok: false; error: string } {
  if (!isRecord(input)) return { ok: false, error: 'receipt must be a JSON object' };
  const { payload, payloadHash, signature, canonicalization } = input;
  if (!isRecord(payload)) return { ok: false, error: 'receipt.payload must be an object' };
  if (typeof payloadHash !== 'string') return { ok: false, error: 'receipt.payloadHash must be a string' };
  if (canonicalization !== CANONICALIZATION) {
    return { ok: false, error: `receipt.canonicalization must be "${CANONICALIZATION}"` };
  }
  if (!isRecord(signature)) return { ok: false, error: 'receipt.signature must be an object' };
  if (signature.algorithm !== 'ed25519') return { ok: false, error: 'receipt.signature.algorithm must be "ed25519"' };
  if (typeof signature.publicKey !== 'string' || typeof signature.value !== 'string') {
    return { ok: false, error: 'receipt.signature needs publicKey and value strings' };
  }
  const p = payload;
  const requiredStrings = [
    'type',
    'network',
    'issuedAt',
    'txHash',
    'closedAt',
    'payer',
    'payTo',
    'assetContractId',
    'assetCode',
    'amount',
    'amountDisplay',
    'priceQuoted',
    'endpoint',
    'requestId',
  ];
  for (const key of requiredStrings) {
    if (typeof p[key] !== 'string') return { ok: false, error: `receipt.payload.${key} must be a string` };
  }
  if (p.type !== RECEIPT_TYPE) return { ok: false, error: `receipt.payload.type must be "${RECEIPT_TYPE}"` };
  if (p.network !== 'stellar-testnet') return { ok: false, error: 'receipt.payload.network must be "stellar-testnet"' };
  if (p.version !== RECEIPT_VERSION) return { ok: false, error: `receipt.payload.version must be ${RECEIPT_VERSION}` };
  if (!Number.isInteger(p.ledger)) return { ok: false, error: 'receipt.payload.ledger must be an integer' };
  if (!Number.isInteger(p.decimals)) return { ok: false, error: 'receipt.payload.decimals must be an integer' };
  if (p.assetIssuer !== null && typeof p.assetIssuer !== 'string') {
    return { ok: false, error: 'receipt.payload.assetIssuer must be a string or null' };
  }
  if (!isRecord(p.window) || typeof p.window.start !== 'string' || typeof p.window.end !== 'string') {
    return { ok: false, error: 'receipt.payload.window must have start and end strings' };
  }
  if (!isRecord(p.evidence) || !Array.isArray(p.evidence.transfers)) {
    return { ok: false, error: 'receipt.payload.evidence.transfers must be an array' };
  }
  return { ok: true, receipt: input as unknown as SignedReceipt };
}

/** Recompute the hash and check the Ed25519 signature. Never throws. */
export function verifyReceiptSignature(input: unknown): SignatureCheck {
  const parsed = parseReceipt(input);
  if (!parsed.ok) return { hashValid: false, signatureValid: false, signer: null, errors: [parsed.error] };
  const receipt = parsed.receipt;
  let canonical: string;
  try {
    canonical = canonicalPayload(receipt.payload);
  } catch (err) {
    return {
      hashValid: false,
      signatureValid: false,
      signer: null,
      errors: [`payload is not canonical-JSON compatible: ${(err as Error).message}`],
    };
  }
  const computedHash = sha256Hex(canonical);
  const errors: string[] = [];
  const hashValid = computedHash === receipt.payloadHash;
  if (!hashValid) errors.push(`payloadHash mismatch: recomputed ${computedHash}`);

  let signatureValid = false;
  let signer: string | null = receipt.signature.publicKey;
  try {
    const kp = Keypair.fromPublicKey(receipt.signature.publicKey);
    signer = kp.publicKey();
    const sig = Buffer.from(receipt.signature.value, 'base64');
    if (sig.length !== 64) {
      errors.push('signature is not 64 bytes of base64');
    } else {
      signatureValid = kp.verify(Buffer.from(canonical, 'utf8'), sig);
      if (!signatureValid) errors.push('ed25519 signature does not match the payload');
    }
  } catch (err) {
    errors.push(`invalid signer public key: ${(err as Error).message}`);
    signer = null;
  }
  return { hashValid, signatureValid, signer, errors };
}

/** Encode a signed receipt for URLs: base64url of its canonical JSON. */
export function encodeReceipt(receipt: SignedReceipt): string {
  return Buffer.from(canonicalJson(receipt as unknown as Record<string, unknown>), 'utf8').toString('base64url');
}

/** Decode a receipt from either a JSON object or a base64url string. */
export function decodeReceipt(input: string | unknown): unknown {
  if (typeof input !== 'string') return input;
  const trimmed = input.trim();
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  try {
    return JSON.parse(Buffer.from(trimmed, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Load the receipt signing key from an env value: 32-byte seed as 64 hex
 * characters, base64 (32 bytes), or a Stellar secret seed (S...).
 */
export function loadSigner(secret: string): Keypair {
  const value = secret.trim();
  if (/^S[A-Z2-7]{55}$/.test(value)) return Keypair.fromSecret(value);
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Keypair.fromRawEd25519Seed(Buffer.from(value, 'hex'));
  const raw = Buffer.from(value, 'base64');
  if (raw.length === 32) return Keypair.fromRawEd25519Seed(raw);
  throw new Error('receipt seed must be 64 hex characters, base64 of 32 bytes, or a Stellar secret seed (S...)');
}
