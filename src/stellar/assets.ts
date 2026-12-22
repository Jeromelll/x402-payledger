import { Asset, Networks, StrKey } from '@stellar/stellar-sdk';

/** This project only ever talks to Stellar testnet. */
export const NETWORK = 'stellar-testnet' as const;
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const DEFAULT_TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_TESTNET_HORIZON_URL = 'https://horizon-testnet.stellar.org';

/**
 * Circle's public testnet USDC issuer. This is a public account id (G...), not
 * a key. The matching SEP-41 Stellar Asset Contract on testnet is derived from
 * it, and is the well-known testnet USDC SAC.
 */
export const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

export interface AssetRef {
  /** Asset code, or "XLM" for the native asset. */
  code: string;
  /** Issuer account for issued assets, null for native XLM. */
  issuer: string | null;
  /** SEP-41 Stellar Asset Contract (SAC) address (C...). */
  contractId: string;
  /** Classic Stellar assets in this project use 7 decimals. */
  decimals: number;
}

export class AssetError extends Error {}

function toAsset(code: string, issuer: string | null): Asset {
  if (code === 'XLM' && issuer === null) return Asset.native();
  if (issuer === null) throw new AssetError(`asset ${code} needs an issuer`);
  if (!StrKey.isValidEd25519PublicKey(issuer)) {
    throw new AssetError(`asset issuer is not a valid Stellar public key: ${issuer}`);
  }
  return new Asset(code, issuer);
}

/** Resolve a classic asset to its SEP-41 SAC contract id on testnet. */
export function resolveAsset(code: string, issuer: string | null): AssetRef {
  const asset = toAsset(code, issuer);
  const contractId = asset.contractId(NETWORK_PASSPHRASE);
  return { code, issuer, contractId, decimals: 7 };
}

/** Resolve an asset from its SAC contract id alone (no code/issuer needed). */
export function assetRefFromContract(contractId: string, code = 'UNKNOWN', issuer: string | null = null): AssetRef {
  if (!StrKey.isValidContract(contractId)) {
    throw new AssetError(`not a valid contract id: ${contractId}`);
  }
  return { code, issuer, contractId, decimals: 7 };
}

/** Parse a decimal amount string such as "0.25" into base units (7 decimals). */
export function toBaseUnits(amount: string, decimals = 7): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new AssetError(`invalid decimal amount: ${amount}`);
  const [whole = '0', frac = ''] = trimmed.split('.');
  if (frac.length > decimals) throw new AssetError(`amount ${amount} has more than ${decimals} decimals`);
  const padded = frac.padEnd(decimals, '0');
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded === '' ? '0' : padded);
}

/** Format base units back to a decimal string, without floating point. */
export function fromBaseUnits(units: bigint, decimals = 7): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  const body = frac === '' ? whole.toString() : `${whole}.${frac}`;
  return negative ? `-${body}` : body;
}
