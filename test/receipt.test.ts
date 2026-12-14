import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../src/receipt/canonical.js';
import {
  decodeReceipt,
  encodeReceipt,
  hashPayload,
  loadSigner,
  parseReceipt,
  signReceipt,
  verifyReceiptSignature,
  type ReceiptPayload,
} from '../src/receipt/receipt.js';
import { manifest } from './fixtures.js';

const m = manifest();
const signer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));

function samplePayload(): ReceiptPayload {
  return {
    version: 1,
    type: 'x402-payment-receipt',
    network: 'stellar-testnet',
    issuedAt: '2026-12-14T16:30:00.000Z',
    txHash: m.cases[0]!.txHash,
    ledger: m.cases[0]!.ledger,
    closedAt: '2026-12-14T16:24:38.000Z',
    payer: m.payer,
    payTo: m.payTo,
    assetContractId: m.asset.contractId,
    assetCode: m.asset.code,
    assetIssuer: m.asset.issuer,
    decimals: 7,
    amount: '1000000',
    amountDisplay: '0.10',
    priceQuoted: '1000000',
    endpoint: 'GET /api/quote',
    requestId: 'req-123',
    window: { start: '2026-12-14T16:23:38.000Z', end: '2026-12-14T16:28:38.000Z' },
    evidence: {
      transfers: [
        { from: m.payer, to: m.payTo, amount: '1000000', assetContractId: m.asset.contractId },
      ],
    },
  };
}

describe('receipt signing and verification', () => {
  it('signs a payload and verifies it', () => {
    const payload = samplePayload();
    const receipt = signReceipt(payload, signer);
    expect(receipt.payloadHash).toBe(hashPayload(payload));
    expect(receipt.signature.algorithm).toBe('ed25519');
    expect(receipt.signature.publicKey).toBe(signer.publicKey());
    const check = verifyReceiptSignature(receipt);
    expect(check).toEqual({ hashValid: true, signatureValid: true, signer: signer.publicKey(), errors: [] });
  });

  it('signature is deterministic (Ed25519 over canonical JSON)', () => {
    const a = signReceipt(samplePayload(), signer);
    const b = signReceipt(samplePayload(), signer);
    expect(a.signature.value).toBe(b.signature.value);
    expect(a.payloadHash).toBe(b.payloadHash);
  });

  it('signature does not depend on key insertion order', () => {
    const p1 = samplePayload();
    const p2 = JSON.parse(JSON.stringify(samplePayload())) as ReceiptPayload;
    // rebuild with a different insertion order
    const reordered = Object.fromEntries(Object.entries(p2).reverse()) as unknown as ReceiptPayload;
    expect(canonicalJson(reordered as unknown as Record<string, unknown>)).toBe(
      canonicalJson(p1 as unknown as Record<string, unknown>),
    );
    expect(signReceipt(reordered, signer).signature.value).toBe(signReceipt(p1, signer).signature.value);
  });

  it('rejects a tampered amount', () => {
    const receipt = signReceipt(samplePayload(), signer);
    const tampered = structuredClone(receipt);
    tampered.payload.amount = '999999999';
    const check = verifyReceiptSignature(tampered);
    expect(check.hashValid).toBe(false);
    expect(check.signatureValid).toBe(false);
  });

  it('rejects a tampered payload with a recomputed hash', () => {
    const receipt = signReceipt(samplePayload(), signer);
    const tampered = structuredClone(receipt);
    tampered.payload.payTo = m.asset.issuer;
    tampered.payloadHash = hashPayload(tampered.payload);
    const check = verifyReceiptSignature(tampered);
    expect(check.hashValid).toBe(true);
    expect(check.signatureValid).toBe(false);
  });

  it('rejects a receipt signed by a different key when the signer field is swapped', () => {
    const receipt = signReceipt(samplePayload(), signer);
    const other = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9));
    const swapped = structuredClone(receipt);
    swapped.signature.publicKey = other.publicKey();
    expect(verifyReceiptSignature(swapped).signatureValid).toBe(false);
  });

  it('rejects malformed receipts without throwing', () => {
    expect(verifyReceiptSignature(null).signatureValid).toBe(false);
    expect(verifyReceiptSignature({}).signatureValid).toBe(false);
    expect(verifyReceiptSignature('not a receipt').signatureValid).toBe(false);
    const receipt = signReceipt(samplePayload(), signer) as unknown as Record<string, unknown>;
    const bad = structuredClone(receipt) as { payload: Record<string, unknown> };
    bad.payload.amount = 1.25; // float sneaks in from untrusted JSON
    expect(parseReceipt(bad).ok).toBe(false);
    expect(verifyReceiptSignature(bad).signatureValid).toBe(false);
  });

  it('round-trips through base64url and JSON', () => {
    const receipt = signReceipt(samplePayload(), signer);
    expect(decodeReceipt(encodeReceipt(receipt))).toEqual(receipt);
    expect(decodeReceipt(JSON.stringify(receipt))).toEqual(receipt);
    expect(decodeReceipt('!!!not-base64!!!')).toBeNull();
  });
});

describe('loadSigner', () => {
  it('accepts a 64-char hex seed, base64 seed and Stellar secret', () => {
    const kp = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3));
    expect(loadSigner(Buffer.alloc(32, 3).toString('hex')).publicKey()).toBe(kp.publicKey());
    expect(loadSigner(Buffer.alloc(32, 3).toString('base64')).publicKey()).toBe(kp.publicKey());
    expect(loadSigner(kp.secret()).publicKey()).toBe(kp.publicKey());
  });

  it('rejects nonsense', () => {
    expect(() => loadSigner('short')).toThrow();
    expect(() => loadSigner('zz')).toThrow();
  });
});
