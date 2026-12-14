import {
  BASE_FEE,
  Keypair,
  Transaction,
  TransactionBuilder,
  rpc,
} from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '../../src/stellar/assets.js';

export interface SubmittedTx {
  hash: string;
  ledger: number | null;
  status: 'SUCCESS' | 'FAILED';
}

/**
 * Simulate, sign, submit and wait for a transaction on testnet.
 * Throws with the RPC error when the network rejects it.
 */
export async function submitAndConfirm(
  server: rpc.Server,
  tx: Transaction,
  signers: Keypair[],
  {
    pollMs = 1500,
    timeoutMs = 60_000,
    simulate = true,
  }: { pollMs?: number; timeoutMs?: number; simulate?: boolean } = {},
): Promise<SubmittedTx> {
  // Soroban operations must be simulated (prepareTransaction); classic
  // operations (payments, changeTrust) are submitted as-is.
  const prepared = simulate ? await server.prepareTransaction(tx) : tx;
  for (const signer of signers) prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sent.errorResult ?? sent.status)}`);
  }
  const deadline = Date.now() + timeoutMs;
  let polls = 0;
  while (Date.now() < deadline) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') {
      return { hash: sent.hash, ledger: got.ledger ?? null, status: 'SUCCESS' };
    }
    if (got.status === 'FAILED') {
      throw new Error(`transaction ${sent.hash} failed on chain: ${JSON.stringify(got.resultXdr ?? '')}`);
    }
    polls += 1;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(`timed out waiting for ${sent.hash} after ${polls} polls`);
}

/** Build an unsigned transaction from a freshly loaded account. */
export async function buildTx(
  server: rpc.Server,
  source: Keypair,
  build: (tx: TransactionBuilder) => TransactionBuilder,
): Promise<Transaction> {
  const account = await server.getAccount(source.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  const finished = build(builder);
  return finished.setTimeout(60).build();
}
