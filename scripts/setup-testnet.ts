/**
 * Provision throwaway testnet accounts and the demo payment asset.
 *
 *   npm run setup:testnet
 *
 * What it does (testnet only, idempotent):
 *   1. Reuses keys from .env or generates issuer / seller / payer keypairs.
 *   2. Funds them from friendbot (XLM for fees).
 *   3. Deploys the Stellar Asset Contract for PAYLEDGER_TUSDC (or whichever
 *      asset is configured) and creates trustlines on seller + payer.
 *   4. Mints test units to the payer.
 *   5. Writes everything (including secrets) to .env, which is gitignored.
 *
 * Nothing here ever touches mainnet.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Asset, Keypair, Operation, rpc, TransactionBuilder } from '@stellar/stellar-sdk';
import {
  DEFAULT_TESTNET_RPC_URL,
  NETWORK_PASSPHRASE,
  resolveAsset,
  toBaseUnits,
} from '../src/stellar/assets.js';
import { loadEnvFile } from '../src/env.js';
import { buildTx, submitAndConfirm } from './lib/tx.js';

const ROOT = resolve(import.meta.dirname, '..');
const ENV_PATH = resolve(ROOT, '.env');
const FRIENDBOT = 'https://friendbot.stellar.org';

loadEnvFile(ENV_PATH);

const rpcUrl = process.env.STELLAR_RPC_URL?.trim() || DEFAULT_TESTNET_RPC_URL;
const server = new rpc.Server(rpcUrl, { allowHttp: false });

function keypairFromEnv(name: string): Keypair {
  const existing = process.env[name]?.trim();
  if (existing) return Keypair.fromSecret(existing);
  return Keypair.random();
}

async function fund(pub: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(pub)}`);
  const body = await res.text();
  if (!res.ok && !/already funded|already funded to starting balance/i.test(body)) {
    // Friendbot returns 400 "account already funded" for existing accounts.
    if (!body.includes('already')) {
      throw new Error(`friendbot failed for ${pub}: ${res.status} ${body.slice(0, 200)}`);
    }
  }
  // Wait until the account is visible through RPC.
  for (let i = 0; i < 30; i++) {
    try {
      await server.getAccount(pub);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error(`account ${pub} did not appear after friendbot funding`);
}

export async function setupTestnet(): Promise<void> {
  const issuerKp = keypairFromEnv('ISSUER_SECRET');
  const sellerKp = keypairFromEnv('SELLER_SECRET');
  const payerKp = keypairFromEnv('PAYER_SECRET');
  const existingSeed = process.env.PAYLEDGER_RECEIPT_SEED?.trim() ?? '';
  const receiptSeed = /^[0-9a-fA-F]{64}$/.test(existingSeed)
    ? existingSeed.toLowerCase()
    : Buffer.from(Keypair.random().rawSecretKey()).toString('hex');

  const assetCode = process.env.PAYLEDGER_ASSET_CODE?.trim() || 'TUSDC';
  const asset = new Asset(assetCode, issuerKp.publicKey());
  const assetRef = resolveAsset(assetCode, issuerKp.publicKey());

  console.log(`network:  testnet (${NETWORK_PASSPHRASE})`);
  console.log(`rpc:      ${rpcUrl}`);
  console.log(`issuer:   ${issuerKp.publicKey()}`);
  console.log(`seller:   ${sellerKp.publicKey()}`);
  console.log(`payer:    ${payerKp.publicKey()}`);
  console.log(`asset:    ${assetCode} @ ${issuerKp.publicKey()}`);
  console.log(`SAC id:   ${assetRef.contractId}`);

  await fund(issuerKp.publicKey());
  await fund(sellerKp.publicKey());
  await fund(payerKp.publicKey());
  console.log('funded issuer, seller, payer via friendbot');

  // 1. Deploy the SAC for the asset (skip if it already answers).
  try {
    const tx = await buildTx(server, issuerKp, (b) =>
      b.addOperation(Operation.createStellarAssetContract({ asset })),
    );
    const res = await submitAndConfirm(server, tx, [issuerKp]);
    console.log(`SAC deployed in tx ${res.hash}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already|exist|Existing/i.test(msg)) {
      console.log('SAC already deployed');
    } else {
      throw err;
    }
  }

  // 2. Trustlines for seller + payer.
  for (const kp of [sellerKp, payerKp]) {
    try {
      const tx = await buildTx(server, kp, (b) =>
        b.addOperation(Operation.changeTrust({ asset })),
      );
      await submitAndConfirm(server, tx, [kp], { simulate: false });
      console.log(`trustline created for ${kp.publicKey()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already trust|trustline already|op_already_exists|line_exists|already exists/i.test(msg)) {
        console.log(`trustline already present for ${kp.publicKey()}`);
      } else {
        throw err;
      }
    }
  }

  // 3. Mint test units to the payer (always a fresh 1000, harmless on testnet).
  const mintAmount = toBaseUnits('1000');
  const payTx = await buildTx(server, issuerKp, (b) =>
    b.addOperation(
      Operation.payment({
        destination: payerKp.publicKey(),
        asset,
        amount: '1000',
      }),
    ),
  );
  const payRes = await submitAndConfirm(server, payTx, [issuerKp], { simulate: false });
  console.log(`minted ${mintAmount} base units (1000 ${assetCode}) to payer in tx ${payRes.hash}`);

  // 4. Persist .env (gitignored).
  const existing = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  const managed = new Map<string, string>([
    ['STELLAR_NETWORK', 'testnet'],
    ['STELLAR_RPC_URL', rpcUrl],
    ['PAYLEDGER_PAY_TO', sellerKp.publicKey()],
    ['PAYLEDGER_ASSET_CODE', assetCode],
    ['PAYLEDGER_ASSET_ISSUER', issuerKp.publicKey()],
    ['PAYLEDGER_RECEIPT_SEED', receiptSeed],
    ['PORT', process.env.PORT?.trim() || '4021'],
    ['PUBLIC_BASE_URL', process.env.PUBLIC_BASE_URL?.trim() || 'http://localhost:4021'],
    ['PAYLEDGER_DB', process.env.PAYLEDGER_DB?.trim() || './data/payledger.sqlite'],
    ['ISSUER_SECRET', issuerKp.secret()],
    ['SELLER_SECRET', sellerKp.secret()],
    ['PAYER_SECRET', payerKp.secret()],
  ]);
  const lines = existing.split(/\r?\n/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const m = /^([A-Z0-9_]+)=/.exec(line);
    if (m && managed.has(m[1]!)) {
      out.push(`${m[1]}=${managed.get(m[1]!)}`);
      seen.add(m[1]!);
    } else if (line.trim() !== '' || out.length > 0) {
      out.push(line);
    }
  }
  for (const [k, v] of managed) if (!seen.has(k)) out.push(`${k}=${v}`);
  writeFileSync(ENV_PATH, out.join('\n').trimEnd() + '\n', { mode: 0o600 });
  console.log(`wrote ${ENV_PATH} (gitignored)`);
  console.log('\nnext: npm run demo  — then open http://localhost:4021');
}

const isEntrypoint = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isEntrypoint) {
  setupTestnet().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
