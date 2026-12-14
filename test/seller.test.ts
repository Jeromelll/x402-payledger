import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { manifest } from './fixtures.js';
import { getChallenge, paymentHeaderFor, receiptParam, startTestServer, txHash, type TestServer } from './app-helpers.js';
import type { SignedReceipt } from '../src/receipt/receipt.js';

const m = manifest();
let ts: TestServer;

beforeEach(async () => {
  ts = await startTestServer();
});
afterEach(async () => {
  await ts.close();
});

function pay(baseUrl: string, path: string, requestId: string, tx: string, headerName = 'x-payment') {
  return fetch(`${baseUrl}${path}`, {
    headers: { [headerName]: paymentHeaderFor(tx, requestId) },
  });
}

describe('x402 seller middleware', () => {
  it('returns 402 with PaymentRequirements and a requestId when unpaid', async () => {
    const res = await fetch(`${ts.baseUrl}/api/quote`);
    expect(res.status).toBe(402);
    const body = (await res.json()) as any;
    expect(body.x402Version).toBe(1);
    expect(body.code).toBe('payment_required');
    expect(body.requestId).toMatch(/^ch_/);
    expect(body.accepts).toHaveLength(1);
    const req = body.accepts[0];
    expect(req).toMatchObject({
      scheme: 'exact',
      network: 'stellar-testnet',
      maxAmountRequired: '1000000',
      payTo: m.payTo,
      asset: m.asset.contractId,
      maxTimeoutSeconds: 180,
    });
    expect(req.extra.assetCode).toBe(m.asset.code);
    expect(req.extra.decimals).toBe(7);
    // PAYMENT-REQUIRED header mirrors the requirements object.
    const header = JSON.parse(Buffer.from(res.headers.get('payment-required')!, 'base64').toString('utf8'));
    expect(header).toEqual(req);
  });

  it('serves the resource and signs a receipt for a verified on-chain transfer', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    expect(ch.status).toBe(402);
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('transfer-010'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.resource).toBe('/api/quote');
    expect(body.payment).toMatchObject({ txHash: txHash('transfer-010'), payer: m.payer, amount: '0.1', asset: m.asset.code });
    const receipt = body.receipt as SignedReceipt;
    expect(receipt.payload).toMatchObject({
      type: 'x402-payment-receipt',
      network: 'stellar-testnet',
      txHash: txHash('transfer-010'),
      ledger: m.cases[0]!.ledger,
      payer: m.payer,
      payTo: m.payTo,
      assetContractId: m.asset.contractId,
      amount: '1000000',
      amountDisplay: '0.1',
      priceQuoted: '1000000',
      endpoint: 'GET /api/quote',
      requestId: ch.requestId,
    });
    expect(receipt.payload.evidence.transfers).toHaveLength(1);
    expect(receipt.payload.evidence.transfers[0]).toMatchObject({ from: m.payer, to: m.payTo, amount: '1000000' });
    expect(receipt.signature.publicKey).toBe(ts.config.signer.publicKey());
    // Headers
    expect(res.headers.get('x-receipt-id')).toBe(receipt.payloadHash);
    const pr = JSON.parse(Buffer.from(res.headers.get('x-payment-response')!, 'base64').toString('utf8'));
    expect(pr).toMatchObject({ success: true, txHash: txHash('transfer-010'), receiptId: receipt.payloadHash });
    // Stored exactly once.
    expect(ts.ledger.list().total).toBe(1);
    expect(ts.ledger.get(receipt.payloadHash)?.txHash).toBe(txHash('transfer-010'));
  });

  it('accepts the PAYMENT-SIGNATURE header spelling too', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('transfer-010'), 'payment-signature');
    expect(res.status).toBe(200);
  });

  it('refuses to reuse a transaction for a second receipt', async () => {
    const first = await getChallenge(ts.baseUrl, '/api/quote');
    expect((await pay(ts.baseUrl, '/api/quote', first.requestId, txHash('transfer-010'))).status).toBe(200);
    const second = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/quote', second.requestId, txHash('transfer-010'));
    expect(res.status).toBe(402);
    const body = (await res.json()) as any;
    expect(body.code).toBe('tx_already_used');
    expect(ts.ledger.list().total).toBe(1);
  });

  it('rejects an underpayment and shows the failed check', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('transfer-005'));
    expect(res.status).toBe(402);
    const body = (await res.json()) as any;
    expect(body.code).toBe('amount_short');
    expect(body.verification.valid).toBe(false);
    const amount = body.verification.checks.find((c: any) => c.id === 'amount');
    expect(amount.ok).toBe(false);
    expect(amount.actual).toBe('500000 base units');
    expect(ts.ledger.list().total).toBe(0);
  });

  it('accepts an overpayment', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('transfer-025'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.receipt.payload.amount).toBe('2500000');
    expect(body.receipt.payload.amountDisplay).toBe('0.25');
  });

  it('rejects a transfer of the wrong asset (classic XLM payment)', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('no-transfer'));
    expect(res.status).toBe(402);
    expect(((await res.json()) as any).code).toBe('asset_mismatch');
  });

  it('prices the premium resource higher (0.25)', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/premium/signal');
    expect(ch.body.code).toBe('payment_required');
    expect(ch.body.accepts[0].maxAmountRequired).toBe('2500000');
    const short = await pay(ts.baseUrl, '/api/premium/signal', ch.requestId, txHash('transfer-005'));
    expect(short.status).toBe(402);
    const ch2 = await getChallenge(ts.baseUrl, '/api/premium/signal');
    const ok = await pay(ts.baseUrl, '/api/premium/signal', ch2.requestId, txHash('transfer-025'));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as any;
    expect(body.receipt.payload.endpoint).toBe('GET /api/premium/signal');
    expect(body.receipt.payload.priceQuoted).toBe('2500000');
  });

  it('binds a challenge to its method and path', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/premium/signal', ch.requestId, txHash('transfer-025'));
    expect(res.status).toBe(402);
    expect(((await res.json()) as any).code).toBe('challenge_mismatch');
  });

  it('rejects an unknown requestId with a fresh challenge', async () => {
    const res = await pay(ts.baseUrl, '/api/quote', 'ch_does_not_exist', txHash('transfer-010'));
    expect(res.status).toBe(402);
    const body = (await res.json()) as any;
    expect(body.code).toBe('unknown_challenge');
    expect(body.requestId).not.toBe('ch_does_not_exist');
  });

  it('rejects a malformed payment header', async () => {
    const res = await fetch(`${ts.baseUrl}/api/quote`, { headers: { 'x-payment': 'not base64 json' } });
    expect(res.status).toBe(402);
    expect(((await res.json()) as any).code).toBe('malformed_payment_header');
  });

  it('rejects an unsupported network', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const header = Buffer.from(
      JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'base-mainnet', payload: { txHash: txHash('transfer-010'), requestId: ch.requestId } }),
    ).toString('base64');
    const res = await fetch(`${ts.baseUrl}/api/quote`, { headers: { 'x-payment': header } });
    expect(res.status).toBe(402);
    expect(((await res.json()) as any).code).toBe('unsupported_network');
  });

  it('rejects a transaction closed outside the quote window', async () => {
    // Move the clock back so the challenge window closes before the fixture tx closed.
    ts.setClock(new Date(new Date('2026-12-14T16:24:38.000Z').getTime() - 200_000));
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('transfer-010'));
    expect(res.status).toBe(402);
    const body = (await res.json()) as any;
    expect(body.code).toBe('outside_window');
  });

  it('lets an expired challenge fall out of the store', async () => {
    const ch = await getChallenge(ts.baseUrl, '/api/quote');
    ts.setClock(new Date(new Date('2026-12-14T16:24:38.000Z').getTime() + 400_000));
    const res = await pay(ts.baseUrl, '/api/quote', ch.requestId, txHash('transfer-010'));
    expect(res.status).toBe(402);
    expect(((await res.json()) as any).code).toBe('unknown_challenge');
  });
});

describe('ledger REST API and verification endpoints', () => {
  async function makePayment(path = '/api/quote', tx = 'transfer-010'): Promise<SignedReceipt> {
    const ch = await getChallenge(ts.baseUrl, path);
    const res = await pay(ts.baseUrl, path, ch.requestId, txHash(tx));
    expect(res.status).toBe(200);
    return ((await res.json()) as any).receipt as SignedReceipt;
  }

  it('lists receipts with filters, pagination and totals', async () => {
    const r1 = await makePayment('/api/quote', 'transfer-010');
    const r2 = await makePayment('/api/premium/signal', 'transfer-025');

    const list = (await (await fetch(`${ts.baseUrl}/api/receipts`)).json()) as any;
    expect(list.total).toBe(2);
    expect(list.count).toBe(2);
    expect(list.receipts.map((r: any) => r.id)).toEqual([r2.payloadHash, r1.payloadHash]);

    const byEndpoint = (await (await fetch(`${ts.baseUrl}/api/receipts?endpoint=${encodeURIComponent('GET /api/premium/signal')}`)).json()) as any;
    expect(byEndpoint.total).toBe(1);
    expect(byEndpoint.receipts[0].id).toBe(r2.payloadHash);

    const byPayer = (await (await fetch(`${ts.baseUrl}/api/receipts?payer=${m.payer}`)).json()) as any;
    expect(byPayer.total).toBe(2);
    const byOtherPayer = (await (await fetch(`${ts.baseUrl}/api/receipts?payer=${m.asset.issuer}`)).json()) as any;
    expect(byOtherPayer.total).toBe(0);

    const paged = (await (await fetch(`${ts.baseUrl}/api/receipts?limit=1&offset=1`)).json()) as any;
    expect(paged.total).toBe(2);
    expect(paged.count).toBe(1);

    const byTx = (await (await fetch(`${ts.baseUrl}/api/receipts?txHash=${txHash('transfer-010')}`)).json()) as any;
    expect(byTx.total).toBe(1);

    const bad = await fetch(`${ts.baseUrl}/api/receipts?limit=abc`);
    expect(bad.status).toBe(400);

    const summary = (await (await fetch(`${ts.baseUrl}/api/receipts/summary`)).json()) as any;
    expect(summary.count).toBe(2);
    expect(summary.payers).toBe(1);
    expect(summary.assets).toEqual([
      { assetContractId: m.asset.contractId, assetCode: m.asset.code, count: 2, amount: '3500000' },
    ]);
    expect(summary.endpoints.map((e: any) => [e.endpoint, e.amount])).toEqual(
      expect.arrayContaining([
        ['GET /api/quote', '1000000'],
        ['GET /api/premium/signal', '2500000'],
      ]),
    );

    const one = (await (await fetch(`${ts.baseUrl}/api/receipts/${r1.payloadHash}`)).json()) as any;
    expect(one.id).toBe(r1.payloadHash);
    const byHash = (await (await fetch(`${ts.baseUrl}/api/receipts/${txHash('transfer-010')}`)).json()) as any;
    expect(byHash.id).toBe(r1.payloadHash);
    expect((await fetch(`${ts.baseUrl}/api/receipts/nope`)).status).toBe(404);
  });

  it('exports CSV with a matching row per receipt', async () => {
    const r1 = await makePayment('/api/quote', 'transfer-010');
    const res = await fetch(`${ts.baseUrl}/api/receipts.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain('payledger-receipts.csv');
    const lines = (await res.text()).trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('receipt_id,tx_hash,ledger');
    expect(lines[1]).toContain(r1.payloadHash);
    expect(lines[1]).toContain(',1000000,0.1,1000000,');
    // Filtered export
    const filtered = await (await fetch(`${ts.baseUrl}/api/receipts.csv?endpoint=${encodeURIComponent('GET /api/nope')}`)).text();
    expect(filtered.trimEnd().split('\n')).toHaveLength(1);
  });

  it('verifies a stored receipt via API and page, showing the on-chain checks', async () => {
    const receipt = await makePayment('/api/quote', 'transfer-010');
    const post = await fetch(`${ts.baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ receipt }),
    });
    expect(post.status).toBe(200);
    const report = (await post.json()) as any;
    expect(report.valid).toBe(true);
    expect(report.signature).toMatchObject({ valid: true, trusted: true, signer: ts.config.signer.publicKey() });
    expect(report.hash.valid).toBe(true);
    expect(report.onchain.valid).toBe(true);
    expect(report.onchain.evidence).toMatchObject({ txHash: txHash('transfer-010'), amount: '1000000', payer: m.payer });
    expect(report.onchain.checks.map((c: any) => c.id)).toEqual(['tx_status', 'time_window', 'asset_contract', 'recipient', 'amount']);

    const get = await fetch(`${ts.baseUrl}/api/verify?receipt=${encodeURIComponent(receiptParam(receipt))}`);
    expect(((await get.json()) as any).valid).toBe(true);

    const page = await fetch(`${ts.baseUrl}/verify?receipt=${encodeURIComponent(receiptParam(receipt))}`);
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain('VALID RECEIPT');
    expect(html).toContain('Ledger close time inside the allowed window');
    expect(html).toContain(txHash('transfer-010'));
    expect(html).toContain('Trusted seller key');
  });

  it('reports an invalid receipt for tampered payloads', async () => {
    const receipt = await makePayment('/api/quote', 'transfer-010');
    const tampered = JSON.parse(JSON.stringify(receipt));
    tampered.payload.amount = '999999999';
    const report = (await (
      await fetch(`${ts.baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ receipt: tampered }),
      })
    ).json()) as any;
    expect(report.valid).toBe(false);
    expect(report.signature.valid).toBe(false);
    expect(report.hash.valid).toBe(false);
    expect(report.errors.join(' ')).toMatch(/payloadHash mismatch/);
  });

  it('reports an invalid receipt when the receipt body disagrees with the chain', async () => {
    // Re-sign a receipt whose claimed amount does not match the on-chain transfer.
    const { signReceipt } = await import('../src/receipt/receipt.js');
    const receipt = await makePayment('/api/quote', 'transfer-010');
    const forgedPayload = { ...receipt.payload, amount: '2000000', amountDisplay: '0.20' };
    const forged = signReceipt(forgedPayload, ts.config.signer);
    const report = (await (
      await fetch(`${ts.baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ receipt: forged }),
      })
    ).json()) as any;
    expect(report.valid).toBe(false);
    expect(report.signature.valid).toBe(true);
    expect(report.consistency.ok).toBe(false);
    expect(report.consistency.errors.join(' ')).toMatch(/receipt amount 2000000 != on-chain amount 1000000/);
  });

  it('answers 400 for missing receipt parameters and 404 for unknown API paths', async () => {
    expect((await fetch(`${ts.baseUrl}/api/verify`)).status).toBe(400);
    expect((await fetch(`${ts.baseUrl}/api/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(400);
    const nf = await fetch(`${ts.baseUrl}/api/nope`);
    expect(nf.status).toBe(404);
    expect(((await nf.json()) as any).error).toBe('not found');
    const htmlNf = await fetch(`${ts.baseUrl}/nope`);
    expect(htmlNf.status).toBe(404);
    expect(await htmlNf.text()).toContain('Page not found');
  });

  it('serves the index page and health endpoint', async () => {
    const health = (await (await fetch(`${ts.baseUrl}/api/health`)).json()) as any;
    expect(health).toMatchObject({ ok: true, network: 'stellar-testnet', payTo: m.payTo, signer: ts.config.signer.publicKey() });
    expect(health.asset.contractId).toBe(m.asset.contractId);
    const html = await (await fetch(`${ts.baseUrl}/`)).text();
    expect(html).toContain('x402 PayLedger');
    expect(html).toContain(m.payTo);
    expect(html).toContain('/api/quote');
    expect(await (await fetch(`${ts.baseUrl}/static/style.css`)).text()).toContain('--accent');
  });
});
