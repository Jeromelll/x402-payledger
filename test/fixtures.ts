import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ChainReader, RawEventRow, RawTxRecord } from '../src/verifier/types.js';

export const FIXTURES_DIR = resolve(import.meta.dirname, '..', 'fixtures');

export interface FixtureManifest {
  capturedAt: string;
  network: string;
  rpcUrl: string;
  asset: { code: string; issuer: string; contractId: string; decimals: number };
  payer: string;
  payTo: string;
  cases: Array<{ name: string; kind: string; txHash: string; ledger: number; amount: string; asset: string }>;
}

export function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(FIXTURES_DIR, name), 'utf8')) as T;
}

export const manifest = (): FixtureManifest => readJson<FixtureManifest>('manifest.json');

/** Chain reader backed by committed fixtures; `undefined` lookup simulates NOT_FOUND. */
export function fixtureReader(overrides: {
  txs?: Record<string, RawTxRecord>;
  events?: RawEventRow[];
  onGetEvents?: () => RawEventRow[];
} = {}): ChainReader {
  const m = manifest();
  const txs: Record<string, RawTxRecord> = {};
  for (const c of m.cases) txs[c.txHash] = readJson<RawTxRecord>(`${c.name}.json`);
  const events = readJson<{ events: RawEventRow[] }>('transfer-010-events.json').events;
  return {
    async getTransaction(hash: string): Promise<RawTxRecord> {
      const found = overrides.txs?.[hash] ?? txs[hash];
      if (found) return found;
      return { txHash: hash, status: 'NOT_FOUND', ledger: 0, createdAt: '0' };
    },
    async getContractEvents(): Promise<RawEventRow[]> {
      return overrides.events ?? (overrides.onGetEvents ? overrides.onGetEvents() : events);
    },
  };
}
