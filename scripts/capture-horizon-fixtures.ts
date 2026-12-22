/**
 * Capture real Stellar testnet Horizon payloads for the transactions in
 * fixtures/manifest.json so the Horizon fallback tests run against actual
 * Horizon responses without touching the network.
 *
 *   npx tsx scripts/capture-horizon-fixtures.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_TESTNET_HORIZON_URL } from '../src/stellar/assets.js';

const ROOT = resolve(import.meta.dirname, '..');
const FIXTURES = resolve(ROOT, 'fixtures');
const HORIZON_DIR = resolve(FIXTURES, 'horizon');
const horizon = (process.env.STELLAR_HORIZON_URL ?? DEFAULT_TESTNET_HORIZON_URL).replace(/\/+$/, '');
if (!/testnet/i.test(horizon)) throw new Error(`refusing a non-testnet Horizon endpoint: ${horizon}`);

interface Manifest {
  cases: Array<{ name: string; txHash: string }>;
}

async function getJson(path: string): Promise<unknown> {
  const res = await fetch(`${horizon}${path}`);
  if (!res.ok) throw new Error(`Horizon ${path}: HTTP ${res.status}`);
  return res.json();
}

async function main(): Promise<void> {
  const manifest = JSON.parse(readFileSync(resolve(FIXTURES, 'manifest.json'), 'utf8')) as Manifest;
  mkdirSync(HORIZON_DIR, { recursive: true });
  for (const c of manifest.cases) {
    const tx = await getJson(`/transactions/${c.txHash}`);
    const operations = await getJson(`/transactions/${c.txHash}/operations?limit=200`);
    const effects = await getJson(`/transactions/${c.txHash}/effects?limit=200`);
    writeFileSync(resolve(HORIZON_DIR, `${c.name}-transaction.json`), JSON.stringify(tx, null, 2) + '\n');
    writeFileSync(resolve(HORIZON_DIR, `${c.name}-operations.json`), JSON.stringify(operations, null, 2) + '\n');
    writeFileSync(resolve(HORIZON_DIR, `${c.name}-effects.json`), JSON.stringify(effects, null, 2) + '\n');
    console.log(`${c.name}: captured ${c.txHash} from ${horizon}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
