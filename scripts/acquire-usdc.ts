/**
 * Programmatic route to real testnet USDC, used by the e2e run and usable on
 * its own:
 *
 *   npx tsx scripts/acquire-usdc.ts [amount]
 *
 * What it does on Stellar **testnet** only:
 *   1. adds USDC trustlines for the payer and the seller (Circle's public
 *      testnet issuer, no faucet, no captcha, no login, no API key)
 *   2. if the payer is short, sells XLM for USDC with a DEX path payment
 *   3. prints the balances and the swap transaction hash
 */
import { resolve } from 'node:path';
import { Keypair, rpc } from '@stellar/stellar-sdk';
import { loadConfigFromEnvFile } from '../src/config.js';
import { acquireTestnetUsdc, getBalance, TESTNET_USDC_ISSUER, TESTNET_USDC_SAC } from './lib/accounts.js';

const ROOT = resolve(import.meta.dirname, '..');
void ROOT;
loadConfigFromEnvFile();

async function main(): Promise<void> {
  const config = loadConfigFromEnvFile();
  const secret = process.env.PAYER_SECRET?.trim();
  if (!secret) throw new Error('PAYER_SECRET is missing from .env (run npm run setup:testnet)');
  const payer = Keypair.fromSecret(secret);
  const sellerSecret = process.env.SELLER_SECRET?.trim();
  if (!sellerSecret) throw new Error('SELLER_SECRET is missing from .env (run npm run setup:testnet)');
  const seller = Keypair.fromSecret(sellerSecret);
  if (seller.publicKey() !== config.payTo) throw new Error('SELLER_SECRET does not match PAYLEDGER_PAY_TO');
  const amount = process.argv[2] ?? '0.5';
  const server = new rpc.Server(config.rpcUrl);

  console.log(`USDC issuer       ${TESTNET_USDC_ISSUER}`);
  console.log(`USDC SAC          ${TESTNET_USDC_SAC}`);
  console.log(`payer             ${payer.publicKey()}`);
  console.log(`pay-to            ${config.payTo}`);
  console.log(`target amount     ${amount} USDC`);
  console.log(`xlm balance       ${await getBalance(payer.publicKey(), 'XLM', null)}`);

  const route = await acquireTestnetUsdc({ server, payer, seller, desiredUsdc: amount });
  console.log(`source            ${route.source}`);
  console.log(`payer trustline   ${route.payerTrustlineTx ?? 'already present'}`);
  console.log(`seller trustline  ${route.sellerTrustlineTx ?? 'already present'}`);
  if (route.swap) {
    console.log(`swap              sold ${route.swap.sendXlm} XLM for USDC (destMin ${route.swap.destMinUsdc}) tx ${route.swap.txHash} ledger ${route.swap.ledger ?? '?'}`);
  }
  console.log(`payer USDC        ${route.payerUsdcBefore} -> ${route.payerUsdcAfter}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
