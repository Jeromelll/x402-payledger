import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Keypair } from '@stellar/stellar-sdk';
import type { AppConfig } from '../src/config.js';
import { createApp } from '../src/demo/server.js';
import { Ledger } from '../src/ledger/ledger.js';
import { encodeReceipt, type SignedReceipt } from '../src/receipt/receipt.js';
import { ChallengeStore, encodePaymentHeader } from '../src/seller/x402.js';
import type { RawTxRecord } from '../src/verifier/types.js';
import { manifest, fixtureReader, readJson } from './fixtures.js';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const m = manifest();
  return {
    network: 'stellar-testnet',
    rpcUrl: 'https://soroban-testnet.stellar.org',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    payTo: m.payTo,
    asset: m.asset,
    assetLabel: `${m.asset.code}:${m.asset.issuer}`,
    signer: Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)),
    port: 4021,
    publicBaseUrl: 'http://127.0.0.1:4021',
    dbPath: ':memory:',
    priceBaseUnits: 1_000_000n,
    maxTimeoutSeconds: 180,
    windowStartSkewSeconds: 30,
    ...overrides,
  };
}

export interface TestServer {
  baseUrl: string;
  ledger: Ledger;
  config: AppConfig;
  setClock(iso: string | Date): void;
  close(): Promise<void>;
}

/** Start the app on an ephemeral port with the fixture chain reader. */
export async function startTestServer(overrides: Partial<AppConfig> = {}): Promise<TestServer> {
  const first = readJson<RawTxRecord>('transfer-010.json');
  let current = new Date(Number(first.createdAt) * 1000);
  const clock = () => current;
  const config = testConfig(overrides);
  const ledger = new Ledger(':memory:');
  const app = createApp({
    config,
    ledger,
    reader: fixtureReader(),
    challenges: new ChallengeStore(),
    now: clock,
    log: () => {},
  });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    ledger,
    config,
    setClock(iso) {
      current = typeof iso === 'string' ? new Date(iso) : iso;
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      ledger.close();
    },
  };
}

export function paymentHeaderFor(txHash: string, requestId: string): string {
  return encodePaymentHeader({
    x402Version: 1,
    scheme: 'exact',
    network: 'stellar-testnet',
    payload: { txHash, requestId },
  });
}

export interface ChallengeResponse {
  status: number;
  requestId: string;
  body: any;
  requirementsHeader: string | null;
}

export async function getChallenge(baseUrl: string, path = '/api/quote'): Promise<ChallengeResponse> {
  const res = await fetch(`${baseUrl}${path}`);
  const body = await res.json();
  return { status: res.status, requestId: body.requestId, body, requirementsHeader: res.headers.get('payment-required') };
}

export function txHash(name: string): string {
  return manifest().cases.find((c) => c.name === name)!.txHash;
}

export function receiptParam(receipt: SignedReceipt): string {
  return encodeReceipt(receipt);
}
