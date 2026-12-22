import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { loadEnvFile, requireEnv, optionalEnv } from './env.js';
import {
  DEFAULT_TESTNET_HORIZON_URL,
  DEFAULT_TESTNET_RPC_URL,
  NETWORK,
  resolveAsset,
  toBaseUnits,
  type AssetRef,
} from './stellar/assets.js';
import { loadSigner } from './receipt/receipt.js';

export interface AppConfig {
  network: typeof NETWORK;
  rpcUrl: string;
  horizonUrl: string;
  payTo: string;
  asset: AssetRef;
  /** Classic asset label: "CODE:ISSUER", or "native" for XLM. */
  assetLabel: string;
  signer: Keypair;
  port: number;
  publicBaseUrl: string;
  dbPath: string;
  /** Price of the main demo resource, in base units. */
  priceBaseUnits: bigint;
  /** How long a 402 quote stays valid, in seconds. */
  maxTimeoutSeconds: number;
  /** Clock-skew tolerance at the start of a quote's window, in seconds. */
  windowStartSkewSeconds: number;
}

export function assetLabelFor(asset: AssetRef): string {
  return asset.issuer ? `${asset.code}:${asset.issuer}` : 'native';
}

/** Resolve configuration from environment variables. Throws on missing required values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const network = optionalEnv('STELLAR_NETWORK') ?? 'testnet';
  if (network !== 'testnet') {
    throw new Error(`refusing to start: only Stellar testnet is supported (STELLAR_NETWORK=${network})`);
  }
  const payTo = requireEnv('PAYLEDGER_PAY_TO');
  if (!StrKey.isValidEd25519PublicKey(payTo)) {
    throw new Error('PAYLEDGER_PAY_TO must be a Stellar public key (G...)');
  }
  const code = optionalEnv('PAYLEDGER_ASSET_CODE') ?? 'TUSDC';
  const issuerRaw = optionalEnv('PAYLEDGER_ASSET_ISSUER');
  const issuer = code === 'XLM' && !issuerRaw ? null : (issuerRaw ?? null);
  const asset = resolveAsset(code, issuer);
  const pinned = optionalEnv('PAYLEDGER_ASSET_CONTRACT');
  if (pinned && pinned !== asset.contractId) {
    throw new Error(
      `PAYLEDGER_ASSET_CONTRACT=${pinned} does not match the contract derived from ${code} + issuer (${asset.contractId})`,
    );
  }
  const signer = loadSigner(requireEnv('PAYLEDGER_RECEIPT_SEED'));
  const priceRaw = optionalEnv('PAYLEDGER_PRICE') ?? '0.10';
  const port = Number(optionalEnv('PORT') ?? '4021');
  if (!Number.isInteger(port) || port <= 0) throw new Error(`invalid PORT: ${env.PORT}`);
  const horizonRaw = (optionalEnv('STELLAR_HORIZON_URL') ?? DEFAULT_TESTNET_HORIZON_URL).replace(/\/+$/, '');
  if (!/testnet/i.test(horizonRaw)) throw new Error(`refusing a non-testnet Horizon endpoint: ${horizonRaw}`);
  const timeout = Number(optionalEnv('PAYLEDGER_MAX_TIMEOUT_SECONDS') ?? '180');
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('invalid PAYLEDGER_MAX_TIMEOUT_SECONDS');
  return {
    network: NETWORK,
    rpcUrl: optionalEnv('STELLAR_RPC_URL') ?? DEFAULT_TESTNET_RPC_URL,
    horizonUrl: horizonRaw,
    payTo,
    asset,
    assetLabel: assetLabelFor(asset),
    signer,
    port,
    publicBaseUrl: (optionalEnv('PUBLIC_BASE_URL') ?? `http://localhost:${port}`).replace(/\/+$/, ''),
    dbPath: optionalEnv('PAYLEDGER_DB') ?? './data/payledger.sqlite',
    priceBaseUnits: toBaseUnits(priceRaw, asset.decimals),
    maxTimeoutSeconds: timeout,
    windowStartSkewSeconds: 30,
  };
}

/** Load .env (if present) and resolve config. */
export function loadConfigFromEnvFile(): AppConfig {
  loadEnvFile();
  return loadConfig(process.env);
}
