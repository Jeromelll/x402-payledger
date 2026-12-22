import { describe, expect, it } from 'vitest';
import { loadChainTx, RpcError } from '../src/verifier/chain.js';
import { decodeContractEvent, decodeGetEventsRow } from '../src/verifier/decode.js';
import { evaluatePayment, parseTransferEvent, verifyPayment } from '../src/verifier/verify.js';
import type { ChainTx, PaymentRequest, RawTxRecord } from '../src/verifier/types.js';
import { resolveAsset } from '../src/stellar/assets.js';
import { fixtureReader, horizonFixture, manifest, readJson } from './fixtures.js';

const m = manifest();
const tx = (name: string): RawTxRecord => readJson<RawTxRecord>(`${name}.json`);
const byName = (name: string) => m.cases.find((c) => c.name === name)!;

function reqFor(name: string, overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  const c = byName(name);
  const record = tx(name);
  const closed = new Date(Number(record.createdAt) * 1000);
  return {
    txHash: c.txHash,
    priceBaseUnits: 1_000_000n, // 0.10 at 7 decimals
    assetContractId: m.asset.contractId,
    payTo: m.payTo,
    windowStart: new Date(closed.getTime() - 60_000),
    windowEnd: new Date(closed.getTime() + 60_000),
    ...overrides,
  };
}

async function evaluateFixture(name: string, overrides: Partial<PaymentRequest> = {}) {
  const reader = fixtureReader();
  const req = reqFor(name, overrides);
  const chainTx = await loadChainTx(reader, req.txHash, req.assetContractId);
  return { verdict: evaluatePayment(chainTx, req), req, chainTx };
}

describe('decoding captured testnet payloads', () => {
  it('decodes the SAC transfer event inside a real getTransaction payload', async () => {
    const reader = fixtureReader();
    const chain = await loadChainTx(reader, byName('transfer-010').txHash, m.asset.contractId);
    expect(chain.status).toBe('SUCCESS');
    expect(chain.ledger).toBe(byName('transfer-010').ledger);
    expect(chain.events.length).toBeGreaterThan(0);
    const ev = chain.events.find((e) => e.topics[0] === 'transfer')!;
    expect(ev.contractId).toBe(m.asset.contractId);
    expect(ev.topics[1]).toBe(m.payer);
    expect(ev.topics[2]).toBe(m.payTo);
    // Protocol 23 SAC events carry the classic asset label in topic[3];
    // the emitting contract id is the authoritative asset identifier.
    expect(ev.topics[3]).toBe(`${m.asset.code}:${m.asset.issuer}`);
    expect(ev.data).toBe(1_000_000n);
  });

  it('decodes a getEvents row into the same shape', async () => {
    const rows = readJson<{ events: import('../src/verifier/types.js').RawEventRow[] }>('transfer-010-events.json').events;
    const ev = decodeGetEventsRow(rows[0]!);
    expect(ev.contractId).toBe(m.asset.contractId);
    expect(ev.topics[0]).toBe('transfer');
    expect(ev.topics[1]).toBe(m.payer);
    expect(ev.topics[2]).toBe(m.payTo);
    expect(ev.data).toBe(1_000_000n);
  });

  it('decodes a raw ContractEvent XDR directly', () => {
    const raw = tx('transfer-010');
    const b64 = raw.events!.contractEventsXdr![0]![0]!;
    const ev = decodeContractEvent(b64);
    expect(ev.type).toBe('contract');
    expect(ev.topics[0]).toBe('transfer');
    expect(ev.data).toBe(1_000_000n);
  });
});

describe('evaluatePayment over real testnet fixtures', () => {
  it('accepts an exact payment', async () => {
    const { verdict } = await evaluateFixture('transfer-010');
    expect(verdict.valid).toBe(true);
    if (!verdict.valid) return;
    expect(verdict.evidence).toMatchObject({
      txHash: byName('transfer-010').txHash,
      ledger: byName('transfer-010').ledger,
      payer: m.payer,
      payTo: m.payTo,
      assetContractId: m.asset.contractId,
      amount: '1000000',
    });
    expect(verdict.checks.every((c) => c.ok)).toBe(true);
    expect(verdict.checks.map((c) => c.id)).toEqual(['tx_status', 'time_window', 'asset_contract', 'recipient', 'amount']);
  });

  it('accepts an overpayment (amount >= quote)', async () => {
    const { verdict } = await evaluateFixture('transfer-025');
    expect(verdict.valid).toBe(true);
    if (verdict.valid) expect(verdict.evidence.amount).toBe('2500000');
  });

  it('rejects an underpayment with amount_short', async () => {
    const { verdict } = await evaluateFixture('transfer-005');
    expect(verdict.valid).toBe(false);
    if (verdict.valid) return;
    expect(verdict.code).toBe('amount_short');
    expect(verdict.checks.find((c) => c.id === 'amount')?.ok).toBe(false);
    expect(verdict.checks.find((c) => c.id === 'recipient')?.ok).toBe(true);
  });

  it('rejects a payment to a different pay-to address', async () => {
    const { verdict } = await evaluateFixture('transfer-010', { payTo: m.asset.issuer });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('recipient_mismatch');
  });

  it('rejects a transfer of a different asset (native XLM SAC event)', async () => {
    // The classic XLM payment succeeds and emits a native-asset transfer event,
    // which must not satisfy a quote denominated in our SAC asset.
    const { verdict } = await evaluateFixture('no-transfer');
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.code).toBe('asset_mismatch');
      expect(verdict.checks.find((c) => c.id === 'asset_contract')?.ok).toBe(false);
    }
  });

  it('rejects a transaction closed before the window opens', async () => {
    const base = reqFor('transfer-010');
    const closed = new Date(Number(tx('transfer-010').createdAt) * 1000);
    const { verdict } = await evaluateFixture('transfer-010', {
      windowStart: new Date(closed.getTime() + 1000),
      windowEnd: new Date(closed.getTime() + 600_000),
    });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('outside_window');
    expect(base.windowStart.getTime()).toBeLessThan(closed.getTime());
  });

  it('rejects a transaction closed after the window closes', async () => {
    const closed = new Date(Number(tx('transfer-010').createdAt) * 1000);
    const { verdict } = await evaluateFixture('transfer-010', {
      windowStart: new Date(closed.getTime() - 600_000),
      windowEnd: new Date(closed.getTime() - 1000),
    });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('outside_window');
  });

  it('rejects a quote priced above the transferred amount', async () => {
    const { verdict } = await evaluateFixture('transfer-010', { priceBaseUnits: 1_000_001n });
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('amount_short');
  });

  it('checks the classic asset label when the quote provides one', async () => {
    const ok = await evaluateFixture('transfer-010', { assetLabel: `${m.asset.code}:${m.asset.issuer}` });
    expect(ok.verdict.valid).toBe(true);
    const bad = await evaluateFixture('transfer-010', { assetLabel: 'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' });
    expect(bad.verdict.valid).toBe(false);
    if (!bad.verdict.valid) expect(bad.verdict.code).toBe('asset_mismatch');
  });

  it('enforces the optional payer constraint', async () => {
    const ok = await evaluateFixture('transfer-010', { from: m.payer });
    expect(ok.verdict.valid).toBe(true);
    const bad = await evaluateFixture('transfer-010', { from: m.asset.issuer });
    expect(bad.verdict.valid).toBe(false);
    if (!bad.verdict.valid) expect(bad.verdict.code).toBe('payer_mismatch');
  });
});

describe('verifyPayment through the RPC reader interface', () => {
  it('reports tx_not_found for an unknown hash', async () => {
    const req = reqFor('transfer-010', { txHash: 'ab'.repeat(32) });
    const verdict = await verifyPayment(fixtureReader(), req);
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('tx_not_found');
  });

  it('reports invalid_tx_hash without calling the chain', async () => {
    let called = false;
    const reader = fixtureReader();
    const verdict = await verifyPayment(
      { ...reader, getTransaction: async () => { called = true; throw new Error('should not be called'); } },
      reqFor('transfer-010', { txHash: '0x1234' }),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('invalid_tx_hash');
    expect(called).toBe(false);
  });

  it('reports tx_failed for a failed transaction', async () => {
    const raw = tx('transfer-010');
    const failed: RawTxRecord = { ...raw, status: 'FAILED' };
    const reader = fixtureReader({ txs: { [raw.txHash]: failed } });
    const verdict = await verifyPayment(reader, reqFor('transfer-010'));
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('tx_failed');
  });

  it('reports no_transfer_event when the transaction emitted no events', async () => {
    const raw = tx('transfer-010');
    const stripped: RawTxRecord = { ...raw, events: { contractEventsXdr: [], transactionEventsXdr: [] } };
    const reader = fixtureReader({ txs: { [raw.txHash]: stripped }, events: [] });
    const verdict = await verifyPayment(reader, reqFor('transfer-010'));
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('no_transfer_event');
  });

  it('falls back to getEvents when the transaction payload carries no events', async () => {
    const raw = tx('transfer-010');
    const withoutEvents: RawTxRecord = { ...raw };
    delete withoutEvents.events;
    const reader = fixtureReader({ txs: { [raw.txHash]: withoutEvents } });
    const verdict = await verifyPayment(reader, reqFor('transfer-010'));
    expect(verdict.valid).toBe(true);
    if (verdict.valid) expect(verdict.evidence.amount).toBe('1000000');
  });

  it('reports rpc_error instead of throwing when the RPC is unreachable', async () => {
    const reader = fixtureReader();
    const verdict = await verifyPayment(
      { ...reader, getTransaction: async () => { throw new Error('connect ECONNREFUSED'); } },
      reqFor('transfer-010'),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('rpc_error');
  });
});

describe('parseTransferEvent guards', () => {
  const base: ChainTx['events'][number] = {
    contractId: m.asset.contractId,
    type: 'contract',
    topics: ['transfer', m.payer, m.payTo, m.asset.contractId],
    data: 1n,
  };

  it('ignores non-transfer events', () => {
    expect(parseTransferEvent({ ...base, topics: ['approve', m.payer, m.payTo] })).toEqual({ kind: 'not_transfer' });
    expect(parseTransferEvent({ ...base, type: 'diagnostic' })).toEqual({ kind: 'not_transfer' });
  });

  it('flags malformed transfer events', () => {
    expect(parseTransferEvent({ ...base, topics: ['transfer', 'not-an-address', m.payTo] }).kind).toBe('malformed');
    expect(parseTransferEvent({ ...base, data: '1000000' }).kind).toBe('malformed');
    expect(parseTransferEvent({ ...base, data: -1n }).kind).toBe('malformed');
  });
});


function rpcNotFound(name: string): RawTxRecord {
  const raw = tx(name);
  return { txHash: raw.txHash, status: 'NOT_FOUND', ledger: 0, createdAt: '0' };
}

function horizonFallbackReader(name: string, overrides: Parameters<typeof fixtureReader>[0] = {}) {
  return fixtureReader({
    txs: { [byName(name).txHash]: rpcNotFound(name) },
    ...overrides,
  });
}

describe('Horizon fallback for transactions older than RPC retention', () => {
  it('verifies an aged-out TUSDC payment from Horizon operations + effects and reports the source', async () => {
    const name = 'transfer-010';
    const verdict = await verifyPayment(
      horizonFallbackReader(name),
      reqFor(name, { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(verdict.valid).toBe(true);
    if (!verdict.valid) return;
    expect(verdict.source).toBe('horizon');
    expect(verdict.evidence.source).toBe('horizon');
    expect(verdict.evidence).toMatchObject({
      txHash: byName(name).txHash,
      ledger: byName(name).ledger,
      payer: m.payer,
      payTo: m.payTo,
      assetContractId: m.asset.contractId,
      amount: '1000000',
    });
    expect(verdict.checks.every((c) => c.ok)).toBe(true);
    expect(verdict.checks.map((c) => c.id)).toEqual([
      'tx_status',
      'time_window',
      'evidence_source',
      'asset_contract',
      'recipient',
      'amount',
    ]);
    const assetCheck = verdict.checks.find((c) => c.id === 'asset_contract')!;
    expect(assetCheck.label).toContain('Horizon');
    expect(assetCheck.label).toContain('raw SEP-41 event unavailable');
    expect(verdict.checks.find((c) => c.id === 'evidence_source')!.actual).toContain('Horizon fallback');
    expect(verdict.checks.find((c) => c.id === 'tx_status')!.label).toContain('Horizon fallback');
  });

  it('accepts a Horizon-verified overpayment and rejects an underpayment', async () => {
    const over = await verifyPayment(
      horizonFallbackReader('transfer-025'),
      reqFor('transfer-025', { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(over.valid).toBe(true);
    if (over.valid) expect(over.evidence.amount).toBe('2500000');

    const under = await verifyPayment(
      horizonFallbackReader('transfer-005'),
      reqFor('transfer-005', { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(under.valid).toBe(false);
    if (!under.valid) {
      expect(under.code).toBe('amount_short');
      expect(under.source).toBe('horizon');
      expect(under.checks.find((c) => c.id === 'amount')?.ok).toBe(false);
    }
  });

  it('rejects a classic payment: effects alone are not a SAC contract transfer', async () => {
    const xlm = resolveAsset('XLM', null);
    const name = 'no-transfer';
    const verdict = await verifyPayment(
      horizonFallbackReader(name),
      reqFor(name, {
        assetContractId: xlm.contractId,
        assetLabel: 'native',
        priceBaseUnits: 1_000_000n,
      }),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.source).toBe('horizon');
      expect(verdict.code).toBe('no_transfer_event');
      expect(verdict.detail).toContain('no invocation of the quoted SAC contract');
      expect(verdict.checks.find((c) => c.id === 'asset_contract')?.ok).toBe(false);
    }
  });

  it('rejects a fallback transfer when Horizon effects do not corroborate the operation', async () => {
    const name = 'transfer-010';
    const tampered = structuredClone(horizonFixture(name));
    const credited = tampered.effects.find((e) => e.type === 'account_credited')!;
    credited.account = m.asset.issuer;
    const verdict = await verifyPayment(
      horizonFallbackReader(name, { onHorizon: () => tampered }),
      reqFor(name, { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.code).toBe('malformed_event');
      expect(verdict.detail).toContain('Horizon effects do not show');
      expect(verdict.checks.find((c) => c.id === 'asset_contract')?.ok).toBe(false);
    }
  });

  it('rejects a Horizon fallback when the operation list is missing', async () => {
    const name = 'transfer-010';
    const tampered = structuredClone(horizonFixture(name));
    tampered.operations = [];
    const verdict = await verifyPayment(
      horizonFallbackReader(name, { onHorizon: () => tampered }),
      reqFor(name, { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('no_transfer_event');
  });

  it('checks the classic asset label on the Horizon effects when the quote provides one', async () => {
    const name = 'transfer-010';
    const verdict = await verifyPayment(
      horizonFallbackReader(name),
      reqFor(name, { assetLabel: 'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' }),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('asset_mismatch');
  });

  it('reports tx_failed from Horizon when the transaction failed', async () => {
    const name = 'transfer-010';
    const tampered = structuredClone(horizonFixture(name));
    tampered.transaction.successful = false;
    const verdict = await verifyPayment(
      horizonFallbackReader(name, { onHorizon: () => tampered }),
      reqFor(name, { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.source).toBe('horizon');
      expect(verdict.code).toBe('tx_failed');
    }
  });

  it('reports tx_not_found only when both RPC and Horizon lack the transaction', async () => {
    const name = 'transfer-010';
    let horizonCalled = false;
    const reader = horizonFallbackReader(name, {
      onHorizon: () => {
        horizonCalled = true;
        return null;
      },
    });
    const verdict = await verifyPayment(reader, reqFor(name, { txHash: 'ab'.repeat(32) }));
    expect(horizonCalled).toBe(true);
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) expect(verdict.code).toBe('tx_not_found');
  });

  it('does not fall back to Horizon for a real RPC failure', async () => {
    const name = 'transfer-010';
    let horizonCalled = false;
    const reader = horizonFallbackReader(name, {
      onHorizon: () => {
        horizonCalled = true;
        throw new Error('should not be called');
      },
    });
    const verdict = await verifyPayment(
      {
        ...reader,
        getTransaction: async () => {
          throw new RpcError('getTransaction: HTTP 503');
        },
      },
      reqFor(name, { assetLabel: `${m.asset.code}:${m.asset.issuer}` }),
    );
    expect(horizonCalled).toBe(false);
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.code).toBe('rpc_error');
      expect(verdict.detail).toContain('503');
    }
  });

  it('reports rpc_error instead of tx_not_found when the Horizon fallback itself fails', async () => {
    const name = 'transfer-010';
    const reader = horizonFallbackReader(name, {
      onHorizon: () => {
        throw new RpcError('Horizon transaction: HTTP 503');
      },
    });
    const verdict = await verifyPayment(reader, reqFor(name, { assetLabel: `${m.asset.code}:${m.asset.issuer}` }));
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.code).toBe('rpc_error');
      expect(verdict.detail).toContain('Horizon');
    }
  });
});
