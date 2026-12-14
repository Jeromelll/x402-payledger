import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Address, Contract, Keypair, nativeToScVal, rpc, TransactionBuilder, BASE_FEE, xdr } from '@stellar/stellar-sdk';
import { loadEnvFile } from '../src/env.js';
import { NETWORK_PASSPHRASE, fromBaseUnits, toBaseUnits } from '../src/stellar/assets.js';
import { submitAndConfirm } from './lib/tx.js';

loadEnvFile(resolve(import.meta.dirname, '..', '.env'));
const server = new rpc.Server(process.env.STELLAR_RPC_URL!);
const payer = Keypair.fromSecret(process.env.PAYER_SECRET!);
const sellerPub = process.env.PAYLEDGER_PAY_TO!;
const sac = process.env.PAYLEDGER_ASSET_CONTRACT || new (await import('@stellar/stellar-sdk')).Asset(process.env.PAYLEDGER_ASSET_CODE!, process.env.PAYLEDGER_ASSET_ISSUER!).contractId(NETWORK_PASSPHRASE);
const contract = new Contract(sac);
const amount = toBaseUnits('0.10');
const account = await server.getAccount(payer.publicKey());
const tx = new TransactionBuilder(account, { fee: '2000000', networkPassphrase: NETWORK_PASSPHRASE })
  .addOperation(contract.call('transfer', new Address(payer.publicKey()).toScVal(), new Address(sellerPub).toScVal(), nativeToScVal(amount, { type: 'i128' })))
  .setTimeout(60).build();
const res = await submitAndConfirm(server, tx, [payer]);
console.log('transfer tx', res);

const raw = await fetch(process.env.STELLAR_RPC_URL!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransactions', params: { startLedger: res.ledger! - 2, pagination: { limit: 20 } } }) }).then(r => r.json());
const txEntry = raw.result.transactions.find((t: any) => t.txHash === res.hash);
console.log('tx keys', Object.keys(txEntry));
console.log('tx status/ledger/createdAt', txEntry.status, txEntry.ledger, txEntry.createdAt, 'events?', Array.isArray(txEntry.events), 'diag?', !!txEntry.diagnosticEventsXdr);
const ev = await fetch(process.env.STELLAR_RPC_URL!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getEvents', params: { startLedger: res.ledger!, filters: [{ type: 'contract', contractIds: [sac] }], pagination: { limit: 20 } } }) }).then(r => r.json());
console.log('events count', ev.result?.events?.length, 'cursor', ev.result?.cursor, 'latest', ev.result?.latestLedger);
const mine = ev.result?.events?.filter((e: any) => e.txHash === res.hash);
console.log(JSON.stringify(mine, null, 1).slice(0, 3000));
writeFileSync('/tmp/transfer-probe.json', JSON.stringify({ hash: res.hash, ledger: res.ledger, events: mine, txEntry }, null, 2));
