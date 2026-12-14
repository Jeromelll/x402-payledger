/**
 * Testnet account helpers used by the e2e scripts: balances via Horizon,
 * idempotent trustlines, and a programmatic route to real testnet USDC.
 *
 * The USDC route is the Stellar DEX: a path payment that sells XLM for the
 * asset issued by Circle's *public* testnet issuer. It uses no faucet, no
 * captcha, no login and no API key — only testnet XLM from friendbot.
 */
import { Asset, Keypair, Operation, rpc } from '@stellar/stellar-sdk';
import { TESTNET_USDC_ISSUER, resolveAsset, type AssetRef } from '../../src/stellar/assets.js';
import { buildTx, submitAndConfirm } from '../../src/stellar/submit.js';

export const DEFAULT_HORIZON_URL = 'https://horizon-testnet.stellar.org';
export { TESTNET_USDC_ISSUER };
export const TESTNET_USDC = new Asset('USDC', TESTNET_USDC_ISSUER);
export const TESTNET_USDC_SAC = resolveAsset('USDC', TESTNET_USDC_ISSUER).contractId;

export function horizonUrl(): string {
  const url = (process.env.STELLAR_HORIZON_URL ?? DEFAULT_HORIZON_URL).replace(/\/+$/, '');
  if (!/testnet/i.test(url)) throw new Error(`refusing a non-testnet Horizon endpoint: ${url}`);
  return url;
}

export interface HorizonBalance {
  assetType: string;
  assetCode: string | null;
  assetIssuer: string | null;
  balance: string;
}

export async function fetchBalances(publicKey: string): Promise<HorizonBalance[]> {
  const res = await fetch(`${horizonUrl()}/accounts/${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`Horizon account lookup failed for ${publicKey}: HTTP ${res.status}`);
  const body = (await res.json()) as {
    balances?: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
  };
  return (body.balances ?? []).map((b) => ({
    assetType: b.asset_type,
    assetCode: b.asset_code ?? null,
    assetIssuer: b.asset_issuer ?? null,
    balance: b.balance,
  }));
}

export function findBalance(balances: HorizonBalance[], code: string, issuer: string | null): string {
  if (code === 'XLM') return balances.find((b) => b.assetType === 'native')?.balance ?? '0';
  return balances.find((b) => b.assetCode === code && b.assetIssuer === issuer)?.balance ?? '0';
}

export async function getBalance(publicKey: string, code: string, issuer: string | null): Promise<string> {
  return findBalance(await fetchBalances(publicKey), code, issuer);
}

/** Create a trustline if missing. Returns the tx hash when one was submitted. */
export async function ensureTrustline(
  server: rpc.Server,
  account: Keypair,
  asset: Asset,
): Promise<{ created: boolean; txHash: string | null }> {
  const code = asset.isNative() ? 'XLM' : asset.getCode();
  const issuer = asset.isNative() ? null : asset.getIssuer();
  if (code === 'XLM') return { created: false, txHash: null };
  const balances = await fetchBalances(account.publicKey());
  const has = balances.some((b) => b.assetCode === code && b.assetIssuer === issuer);
  if (has) return { created: false, txHash: null };
  const tx = await buildTx(server, account, (b) => b.addOperation(Operation.changeTrust({ asset })));
  const res = await submitAndConfirm(server, tx, [account], { simulate: false });
  return { created: true, txHash: res.hash };
}

export interface UsdcRoute {
  source: 'existing-balance' | 'stellar-dex';
  issuer: string;
  contractId: string;
  payerUsdcBefore: string;
  payerUsdcAfter: string;
  payerTrustlineTx: string | null;
  sellerTrustlineTx: string | null;
  /** XLM sold for USDC through the DEX (path payment), if a swap was needed. */
  swap: { sendXlm: string; destMinUsdc: string; txHash: string; ledger: number | null } | null;
}

/**
 * Make sure the payer holds at least `desiredUsdc` testnet USDC and the seller
 * can receive it. Buys with XLM on the testnet DEX when the payer is short.
 */
export async function acquireTestnetUsdc(opts: {
  server: rpc.Server;
  payer: Keypair;
  /** Seller keypair; only used to create its USDC trustline. */
  seller: Keypair;
  desiredUsdc: string;
  /** XLM to sell per attempt (default 5). */
  sendXlm?: string;
  attempts?: number;
  /** Run a DEX swap even if the payer already holds enough USDC. */
  forceSwap?: boolean;
}): Promise<UsdcRoute> {
  const { server, payer, seller, desiredUsdc } = opts;
  const sendXlm = opts.sendXlm ?? '5';
  const maxAttempts = opts.attempts ?? 3;
  const desired = Number(desiredUsdc);
  if (!Number.isFinite(desired) || desired <= 0) throw new Error('desiredUsdc must be positive');

  const before = await getBalance(payer.publicKey(), 'USDC', TESTNET_USDC_ISSUER);
  const sellerTrust = await ensureTrustline(server, seller, TESTNET_USDC);
  if (Number(before) >= desired && !opts.forceSwap) {
    return {
      source: 'existing-balance',
      issuer: TESTNET_USDC_ISSUER,
      contractId: TESTNET_USDC_SAC,
      payerUsdcBefore: before,
      payerUsdcAfter: before,
      payerTrustlineTx: null,
      sellerTrustlineTx: sellerTrust.txHash,
      swap: null,
    };
  }

  const payerTrust = await ensureTrustline(server, payer, TESTNET_USDC);
  let swap: UsdcRoute['swap'] = null;
  let current = before;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const short = Number(current) < desired;
    const forcedFirst = opts.forceSwap === true && attempt === 0;
    if (!short && !forcedFirst) break;
    const destMinUsdc = (desired / maxAttempts).toFixed(7);
    const tx = await buildTx(server, payer, (b) =>
      b.addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset: Asset.native(),
          sendAmount: sendXlm,
          destination: payer.publicKey(),
          destAsset: TESTNET_USDC,
          destMin: destMinUsdc,
          path: [],
        }),
      ),
    );
    const res = await submitAndConfirm(server, tx, [payer], { simulate: false });
    swap = { sendXlm, destMinUsdc, txHash: res.hash, ledger: res.ledger };
    current = await getBalance(payer.publicKey(), 'USDC', TESTNET_USDC_ISSUER);
  }
  if (Number(current) < desired) {
    throw new Error(
      `could not acquire ${desiredUsdc} testnet USDC via the DEX (balance ${current}); the testnet order book may be empty`,
    );
  }
  return {
    source: 'stellar-dex',
    issuer: TESTNET_USDC_ISSUER,
    contractId: TESTNET_USDC_SAC,
    payerUsdcBefore: before,
    payerUsdcAfter: current,
    payerTrustlineTx: payerTrust.txHash,
    sellerTrustlineTx: sellerTrust.txHash,
    swap,
  };
}

/** Resolve an AssetRef to the SDK Asset for trustlines/payments. */
export function sdkAsset(asset: AssetRef): Asset {
  return asset.issuer === null ? Asset.native() : new Asset(asset.code, asset.issuer);
}
