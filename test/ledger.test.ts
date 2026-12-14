import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DuplicatePaymentError, Ledger, toCsv } from '../src/ledger/ledger.js';
import { signReceipt, type ReceiptPayload } from '../src/receipt/receipt.js';

const signer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 5));
const PAYER_A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const PAYER_B = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const PAY_TO = 'GCSZCVY3BH6AVJV4DDQO7OZIHY2QOER2MZBQ3G3M6PMOO4U5Z6N2TQ55';

let ledger: Ledger;

function payload(over: Partial<ReceiptPayload> & { txHash: string; amount: string; ledger: number }): ReceiptPayload {
  return {
    version: 1,
    type: 'x402-payment-receipt',
    network: 'stellar-testnet',
    issuedAt: '2026-12-14T16:30:00.000Z',
    closedAt: '2026-12-14T16:24:38.000Z',
    payer: PAYER_A,
    payTo: PAY_TO,
    assetContractId: 'CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE',
    assetCode: 'TUSDC',
    assetIssuer: 'GCSZCVY3BH6AVJV4DDQO7OZIHY2QOER2MZBQ3G3M6PMOO4U5Z6N2TQ55',
    decimals: 7,
    amountDisplay: '0.10',
    priceQuoted: '1000000',
    endpoint: 'GET /api/quote',
    requestId: 'req-1',
    window: { start: '2026-12-14T16:23:38.000Z', end: '2026-12-14T16:28:38.000Z' },
    evidence: { transfers: [] },
    ...over,
  };
}

function add(txHash: string, amount: string, ledgerNum: number, over: Partial<ReceiptPayload> = {}) {
  return ledger.record(signReceipt(payload({ txHash, amount, ledger: ledgerNum, ...over }), signer));
}

beforeEach(() => {
  ledger = new Ledger(':memory:');
});
afterEach(() => ledger.close());

describe('Ledger', () => {
  it('records a signed receipt and returns it by id and tx hash', () => {
    const entry = add('a'.repeat(64), '1000000', 100);
    expect(entry.txHash).toBe('a'.repeat(64));
    expect(entry.amount).toBe('1000000');
    expect(entry.signer).toBe(signer.publicKey());
    expect(ledger.get(entry.id)?.id).toBe(entry.id);
    expect(ledger.get('a'.repeat(64))?.id).toBe(entry.id);
    expect(ledger.get('ffff')).toBeNull();
  });

  it('refuses to record the same transaction twice', () => {
    add('a'.repeat(64), '1000000', 100);
    expect(() => add('a'.repeat(64), '1000000', 100)).toThrow(DuplicatePaymentError);
    expect(ledger.list().total).toBe(1);
  });

  it('lists newest first and filters', () => {
    add('a'.repeat(64), '1000000', 100);
    add('b'.repeat(64), '2500000', 101, { payer: PAYER_B, endpoint: 'GET /api/premium', closedAt: '2026-12-15T10:00:00.000Z' });
    add('c'.repeat(64), '500000', 102, { endpoint: 'GET /api/premium', closedAt: '2026-12-16T10:00:00.000Z' });

    expect(ledger.list().receipts.map((r) => r.ledger)).toEqual([102, 101, 100]);
    expect(ledger.list({ payer: PAYER_B }).total).toBe(1);
    expect(ledger.list({ endpoint: 'GET /api/premium' }).total).toBe(2);
    expect(ledger.list({ asset: 'TUSDC' }).total).toBe(3);
    expect(ledger.list({ asset: 'CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE' }).total).toBe(3);
    expect(ledger.list({ asset: 'OTHER' }).total).toBe(0);
    expect(ledger.list({ from: '2026-12-15', to: '2026-12-15' }).receipts.map((r) => r.ledger)).toEqual([101]);
    expect(ledger.list({ from: '2026-12-15T00:00:00Z' }).total).toBe(2);
    expect(ledger.list({ limit: 1, offset: 1 }).receipts.map((r) => r.ledger)).toEqual([101]);
    expect(ledger.list({ limit: 1 }).total).toBe(3);
    expect(ledger.list({ txHash: 'B'.repeat(64) }).total).toBe(1);
  });

  it('summarizes totals per asset and per endpoint in base units', () => {
    add('a'.repeat(64), '1000000', 100);
    add('b'.repeat(64), '2500000', 101, { endpoint: 'GET /api/premium', payer: PAYER_B });
    add('c'.repeat(64), '500000', 102, { endpoint: 'GET /api/premium' });
    const s = ledger.summary();
    expect(s.count).toBe(3);
    expect(s.payers).toBe(2);
    expect(s.assets).toEqual([
      { assetContractId: 'CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE', assetCode: 'TUSDC', count: 3, amount: '4000000' },
    ]);
    expect(s.endpoints).toEqual([
      { endpoint: 'GET /api/quote', assetContractId: 'CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE', count: 1, amount: '1000000' },
      { endpoint: 'GET /api/premium', assetContractId: 'CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE', count: 2, amount: '3000000' },
    ]);
    expect(s.firstClosedAt).toBe('2026-12-14T16:24:38.000Z');
    expect(s.lastClosedAt).toBe('2026-12-14T16:24:38.000Z');
  });

  it('exports CSV with exact amounts and proper quoting', () => {
    add('a'.repeat(64), '1000000', 100, { endpoint: 'GET /api/quote, "special"' });
    const csv = toCsv(ledger.all());
    const lines = csv.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'receipt_id,tx_hash,ledger,closed_at,issued_at,payer,pay_to,asset_code,asset_contract,amount_base_units,amount_display,price_quoted_base_units,endpoint,request_id,signer,signature',
    );
    expect(lines[1]).toContain('"GET /api/quote, ""special"""');
    expect(lines[1]).toContain(',1000000,0.10,1000000,');
  });

  it('persists across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'payledger-'));
    try {
      const file = join(dir, 'nested', 'ledger.sqlite');
      const first = new Ledger(file);
      const entry = first.record(signReceipt(payload({ txHash: 'd'.repeat(64), amount: '1000000', ledger: 7 }), signer));
      first.close();
      const second = new Ledger(file);
      expect(second.get(entry.id)?.amount).toBe('1000000');
      expect(second.hasTxHash('d'.repeat(64))).toBe(true);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid date bounds', () => {
    expect(() => ledger.list({ from: 'not-a-date' })).toThrow(/invalid date bound/);
  });
});
