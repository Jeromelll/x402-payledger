import { BASE_FEE, Keypair, Transaction, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from './assets.js';

export interface SubmittedTx {
  hash: string;
  ledger: number | null;
  status: 'SUCCESS' | 'FAILED';
}

export interface SubmitOptions {
  pollMs?: number;
  timeoutMs?: number;
  /** Simulate first (needed for Soroban operations). Classic ops submit as-is. */
  simulate?: boolean;
}

/**
 * Sign, submit and wait for a transaction on testnet. Throws with the RPC
 * error when the network rejects or fails it.
 */
export async function submitAndConfirm(
  server: rpc.Server,
  tx: Transaction,
  signers: Keypair[],
  { pollMs = 1500, timeoutMs = 60_000, simulate = true }: SubmitOptions = {},
): Promise<SubmittedTx> {
  const prepared = simulate ? await server.prepareTransaction(tx) : tx;
  for (const signer of signers) prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sent.errorResult ?? sent.status)}`);
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') {
      return { hash: sent.hash, ledger: got.ledger ?? null, status: 'SUCCESS' };
    }
    if (got.status === 'FAILED') {
      throw new Error(`transaction ${sent.hash} failed on chain: ${JSON.stringify(got.resultXdr ?? '')}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(`timed out waiting for ${sent.hash}`);
}

/** Build an unsigned transaction from a freshly loaded account. */
export async function buildTx(
  server: rpc.Server,
  source: Keypair,
  build: (tx: TransactionBuilder) => TransactionBuilder,
  fee: string = BASE_FEE,
): Promise<Transaction> {
  const account = await server.getAccount(source.publicKey());
  const builder = new TransactionBuilder(account, {
    fee,
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  return build(builder).setTimeout(60).build();
}
