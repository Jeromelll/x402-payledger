/**
 * Capture real testnet payloads into fixtures/ so the verifier unit tests run
 * against actual chain data without touching the network.
 *
 *   npx tsx scripts/capture-fixtures.ts
 *
 * Requires a .env produced by `npm run setup:testnet`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import { loadEnvFile } from '../src/env.js';
import {
  DEFAULT_TESTNET_RPC_URL,
  NETWORK_PASSPHRASE,
  resolveAsset,
  toBaseUnits,
} from '../src/stellar/assets.js';
import { submitAndConfirm } from './lib/tx.js';

const ROOT = resolve(import.meta.dirname, '..');
const FIXTURES = resolve(ROOT, 'fixtures');
loadEnvFile(resolve(ROOT, '.env'));

const rpcUrl = process.env.STELLAR_RPC_URL?.trim() || DEFAULT_TESTNET_RPC_URL;
const server = new rpc.Server(rpcUrl, { allowHttp: false });
const payer = Keypair.fromSecret(process.env.PAYER_SECRET!);
const seller = process.env.PAYLEDGER_PAY_TO!;
const issuer = process.env.PAYLEDGER_ASSET_ISSUER!;
const assetCode = process.env.PAYLEDGER_ASSET_CODE!;
const assetRef = resolveAsset(assetCode, issuer);
const sac = assetRef.contractId;

async function rawRpc<T>(method: string, params: unknown): Promise<T> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: T; error?: unknown };
  if (json.error) throw new Error(`${method} failed: ${JSON.stringify(json.error)}`);
  return json.result as T;
}

async function transfer(amount: string): Promise<{ hash: string; ledger: number }> {
  const contract = new Contract(sac);
  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, { fee: '2000000', networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(
      contract.call(
        'transfer',
        new Address(payer.publicKey()).toScVal(),
        new Address(seller).toScVal(),
        nativeToScVal(toBaseUnits(amount), { type: 'i128' }),
      ),
    )
    .setTimeout(60)
    .build();
  const res = await submitAndConfirm(server, tx, [payer]);
  return { hash: res.hash, ledger: res.ledger! };
}

async function classicPayment(amount: string): Promise<{ hash: string; ledger: number }> {
  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(Operation.payment({ destination: seller, asset: Asset.native(), amount }))
    .setTimeout(60)
    .build();
  const res = await submitAndConfirm(server, tx, [payer], { simulate: false });
  return { hash: res.hash, ledger: res.ledger! };
}

async function main(): Promise<void> {
  const manifest: Array<Record<string, unknown>> = [];
  const cases: Array<{ name: string; kind: 'transfer' | 'classic'; amount: string }> = [
    { name: 'transfer-010', kind: 'transfer', amount: '0.10' },
    { name: 'transfer-025', kind: 'transfer', amount: '0.25' },
    { name: 'transfer-005', kind: 'transfer', amount: '0.05' },
    { name: 'no-transfer', kind: 'classic', amount: '1' },
  ];
  for (const c of cases) {
    const made = c.kind === 'transfer' ? await transfer(c.amount) : await classicPayment(c.amount);
    // Let the RPC index the ledger before reading it back.
    await new Promise((r) => setTimeout(r, 2500));
    const tx = await rawRpc<Record<string, unknown>>('getTransaction', { hash: made.hash });
    writeFileSync(resolve(FIXTURES, `${c.name}.json`), JSON.stringify(tx, null, 2) + '\n');
    manifest.push({
      name: c.name,
      kind: c.kind,
      txHash: made.hash,
      ledger: made.ledger,
      amount: c.amount,
      asset: c.kind === 'transfer' ? assetCode : 'XLM',
    });
    console.log(`${c.name}: ${made.hash} (ledger ${made.ledger})`);
    if (c.name === 'transfer-010') {
      const ev = await rawRpc<Record<string, unknown>>('getEvents', {
        startLedger: made.ledger,
        filters: [{ type: 'contract', contractIds: [sac] }],
        pagination: { limit: 50 },
      });
      writeFileSync(resolve(FIXTURES, 'transfer-010-events.json'), JSON.stringify(ev, null, 2) + '\n');
    }
  }
  writeFileSync(
    resolve(FIXTURES, 'manifest.json'),
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        network: 'testnet',
        rpcUrl,
        asset: assetRef,
        payer: payer.publicKey(),
        payTo: seller,
        cases: manifest,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('wrote fixtures/manifest.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
