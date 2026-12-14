/**
 * End-to-end proof on Stellar testnet.
 *
 *   npm run e2e
 *
 * Starts the seller app on a local port, performs real x402 payments on
 * Stellar testnet (402 quote -> SEP-41 transfer -> retry with X-PAYMENT -> 200
 * + signed receipt), re-verifies each receipt through the public verifier,
 * exercises the ledger REST API and writes docs/EVIDENCE.md with the exact
 * hashes and receipts from this run.
 *
 * Requires .env from `npm run setup:testnet` (or another funded testnet payer).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Keypair } from '@stellar/stellar-sdk';
import { loadConfig, loadConfigFromEnvFile, type AppConfig } from '../src/config.js';
import { x402Fetch, type ClientStep } from '../src/client/x402-client.js';
import { createApp } from '../src/demo/server.js';
import { Ledger } from '../src/ledger/ledger.js';
import { encodeReceipt, type SignedReceipt } from '../src/receipt/receipt.js';
import { ChallengeStore, encodePaymentHeader } from '../src/seller/x402.js';
import { fromBaseUnits } from '../src/stellar/assets.js';
import { createRpcReader } from '../src/verifier/chain.js';
import type { VerifyReport } from '../src/verify-service.js';
import type { ChainReader } from '../src/verifier/types.js';

const ROOT = resolve(import.meta.dirname, '..');
const DOCS = resolve(ROOT, 'docs');
loadConfigFromEnvFile();

interface PaymentRun {
  path: string;
  priceDisplay: string;
  txHash: string;
  ledger: number | null;
  closedAt: string;
  receipt: SignedReceipt;
  steps: ClientStep[];
  verify: VerifyReport;
  explorer: string;
}

function explorerTx(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

async function main(): Promise<void> {
  const baseConfig = loadConfig(process.env);
  const payerSecret = process.env.PAYER_SECRET?.trim();
  if (!payerSecret) throw new Error('PAYER_SECRET is missing from .env (run npm run setup:testnet)');
  const payer = Keypair.fromSecret(payerSecret);

  // Bind an ephemeral localhost port so this never collides with `npm run demo`.
  const config: AppConfig = { ...baseConfig, port: 0, publicBaseUrl: 'http://127.0.0.1:0' };
  const ledger = new Ledger(config.dbPath);
  const reader: ChainReader = createRpcReader(config.rpcUrl);
  const app = createApp({ config, ledger, reader, challenges: new ChallengeStore(), log: () => {} });
  const server = await new Promise<Server>((resolveListen) => {
    const s = app.listen(0, '127.0.0.1', () => resolveListen(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  // Challenge.resource links should point at the real local URL for this run.
  config.publicBaseUrl = baseUrl;

  try {
    console.log(`seller listening on ${baseUrl}`);
    console.log(`payer ${payer.publicKey()} paying ${config.asset.code} (${config.asset.contractId}) to ${config.payTo}`);
    console.log(`ledger ${config.dbPath}`);

    const runs: PaymentRun[] = [];
    for (const path of ['/api/quote', '/api/premium/signal']) {
      console.log(`\n=== paying for ${path} ===`);
      const result = await x402Fetch(
        {
          baseUrl,
          rpcUrl: config.rpcUrl,
          payer,
          onStep: (s) => console.log(`  [${s.step}]${s.status ? ` ${s.status}` : ''} ${s.detail}`),
        },
        path,
      );
      if (!result.ok || !result.receipt || !result.txHash) {
        throw new Error(`payment for ${path} failed: status ${result.status} ${JSON.stringify(result.body).slice(0, 500)}`);
      }
      const receipt = result.receipt;
      // Public verifier: recompute hash, check signature, re-read the chain.
      const report = (await (
        await fetch(`${baseUrl}/api/verify`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ receipt }),
        })
      ).json()) as VerifyReport;
      if (!report.valid) throw new Error(`verifier rejected receipt ${receipt.payloadHash}: ${report.errors.join('; ')}`);
      // The rendered verify page must say valid too.
      const page = await fetch(`${baseUrl}/verify?receipt=${encodeReceipt(receipt)}`);
      const html = await page.text();
      if (!html.includes('VALID RECEIPT')) throw new Error('verify page did not report VALID RECEIPT');
      // Independent RPC confirmation.
      const raw = await fetch(config.rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: result.txHash } }),
      }).then((r) => r.json() as Promise<{ result?: { status: string; ledger: number } }>);
      if (raw.result?.status !== 'SUCCESS') throw new Error(`rpc getTransaction says ${raw.result?.status}`);

      runs.push({
        path,
        priceDisplay: `${fromBaseUnits(BigInt(receipt.payload.priceQuoted), receipt.payload.decimals)} ${receipt.payload.assetCode}`,
        txHash: result.txHash,
        ledger: raw.result.ledger,
        closedAt: receipt.payload.closedAt,
        receipt,
        steps: result.steps,
        verify: report,
        explorer: explorerTx(result.txHash),
      });
      console.log(`  receipt ${receipt.payloadHash}`);
      console.log(`  verify page: ${baseUrl}/verify?receipt=${encodeReceipt(receipt).slice(0, 60)}…`);
    }

    // Replay: the same transaction must not buy a second receipt.
    console.log('\n=== replay attempt with the first transaction ===');
    const first = runs[0]!;
    const challengeRes = await fetch(`${baseUrl}/api/quote`);
    const challenge = (await challengeRes.json()) as { requestId: string };
    const replayRes = await fetch(`${baseUrl}/api/quote`, {
      headers: {
        'x-payment': encodePaymentHeader({
          x402Version: 1,
          scheme: 'exact',
          network: 'stellar-testnet',
          payload: { txHash: first.txHash, requestId: challenge.requestId },
        }),
      },
    });
    const replayBody = (await replayRes.json()) as { code?: string; error?: string };
    console.log(`  replay status ${replayRes.status} code=${replayBody.code}`);
    if (replayRes.status !== 402 || replayBody.code !== 'tx_already_used') {
      throw new Error(`replay was not rejected as expected: ${replayRes.status} ${JSON.stringify(replayBody).slice(0, 300)}`);
    }

    // Ledger API checks.
    const list = (await (await fetch(`${baseUrl}/api/receipts?limit=100`)).json()) as {
      total: number;
      receipts: Array<{ id: string; txHash: string }>;
    };
    for (const run of runs) {
      if (!list.receipts.some((r) => r.id === run.receipt.payloadHash)) {
        throw new Error(`receipt ${run.receipt.payloadHash} missing from /api/receipts`);
      }
    }
    const summary = (await (await fetch(`${baseUrl}/api/receipts/summary`)).json()) as {
      count: number;
      assets: Array<{ assetCode: string; count: number; amount: string }>;
    };
    const csv = await (await fetch(`${baseUrl}/api/receipts.csv`)).text();
    const csvLines = csv.trimEnd().split('\n');
    for (const run of runs) {
      if (!csv.includes(run.receipt.payloadHash)) throw new Error('receipt missing from CSV export');
    }
    const single = (await (await fetch(`${baseUrl}/api/receipts/${first.receipt.payloadHash}`)).json()) as {
      id: string;
      txHash: string;
    };
    if (single.id !== first.receipt.payloadHash) throw new Error('single receipt endpoint returned the wrong record');
    console.log(`\nledger: ${list.total} receipts total, ${summary.count} in summary, ${csvLines.length - 1} CSV rows`);

    // Evidence document.
    mkdirSync(DOCS, { recursive: true });
    const evidence = renderEvidence({ config, payer: payer.publicKey(), runs, replay: { status: replayRes.status, code: replayBody.code ?? null }, summary, csvLines, ledgerTotal: list.total });
    writeFileSync(resolve(DOCS, 'EVIDENCE.md'), evidence);
    console.log(`wrote ${resolve(DOCS, 'EVIDENCE.md')}`);
    console.log('\nE2E OK');
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    ledger.close();
  }
}

function renderEvidence(input: {
  config: AppConfig;
  payer: string;
  runs: PaymentRun[];
  replay: { status: number; code: string | null };
  summary: { count: number; assets: Array<{ assetCode: string; count: number; amount: string }> };
  csvLines: string[];
  ledgerTotal: number;
}): string {
  const { config, payer, runs, replay, summary, csvLines, ledgerTotal } = input;
  const now = new Date().toISOString();
  const txRows = runs
    .map(
      (r) =>
        `| \`${r.path}\` | ${r.priceDisplay} | [\`${r.txHash}\`](${r.explorer}) | ${r.ledger ?? '—'} | ${r.closedAt} | \`${r.receipt.payloadHash}\` |`,
    )
    .join('\n');

  const verifyBlocks = runs
    .map((r) => {
      const checks = r.verify.onchain.checks
        .map((c) => `| ${c.label} | ${c.ok ? 'pass' : 'FAIL'} | \`${c.expected ?? '—'}\` | \`${c.actual ?? '—'}\` |`)
        .join('\n');
      const ev = r.verify.onchain.evidence!;
      return `### \`${r.path}\` — \`${r.txHash}\`

Signature: **valid** (Ed25519, signer \`${r.verify.signature.signer}\`, trusted: ${r.verify.signature.trusted}). Canonical hash: **valid** (\`${r.verify.receiptId}\`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
${checks}

Evidence read from the chain: tx \`${ev.txHash}\`, ledger ${ev.ledger}, closed ${ev.closedAt}, payer \`${ev.payer}\` → pay-to \`${ev.payTo}\`, matched transfer ${ev.amount} base units of \`${ev.assetContractId}\` (event transfers: ${ev.transfers.length}).
`;
    })
    .join('\n');

  const receiptJson = JSON.stringify(runs[0]!.receipt, null, 2);

  return `# Evidence — real testnet x402 payment, verified, receipted, reconciled

Captured ${now} by \`npm run e2e\` (\`scripts/e2e-testnet.ts\`).

Everything below is from **Stellar testnet** only. No mainnet, no real funds.

## Setup

| | |
|---|---|
| Network | \`stellar-testnet\` (Test SDF Network ; September 2015) |
| RPC | \`${config.rpcUrl}\` |
| Asset | \`${config.asset.code}\` at issuer \`${config.asset.issuer}\` — SEP-41 SAC \`${config.asset.contractId}\` |
| Pay-to (seller) | \`${config.payTo}\` |
| Payer | \`${payer}\` |
| Receipt signer | \`${config.signer.publicKey()}\` |
| Ledger DB | \`${config.dbPath}\` (${ledgerTotal} receipts after this run) |

The asset is a throwaway testnet asset (\`${config.asset.code}\`) issued by \`scripts/setup-testnet.ts\`, because
Circle's testnet USDC faucet is not reachable programmatically. The verifier is asset-agnostic — the same
code path verifies testnet USDC when \`PAYLEDGER_ASSET_CODE=USDC\` and \`PAYLEDGER_ASSET_ISSUER\` is Circle's
public testnet issuer (its SAC id is the well-known testnet USDC contract).

## Payments

| Resource | Price | Transaction | Ledger | Ledger close (UTC) | Receipt id |
|---|---|---|---|---|---|
${txRows}

Each row came from the full x402 exchange: \`GET\` without payment → \`402\` with \`PaymentRequirements\` and a
\`requestId\` → client submits a SEP-41 \`transfer(payer → payTo, ≥ price)\` to the SAC on testnet → client retries
with \`X-PAYMENT: base64({txHash, requestId})\` → seller verifies the transaction on-chain, signs a receipt, stores
it, and returns \`200\` with the receipt.

## Verification through the public endpoints

${verifyBlocks}

The rendered verify page (\`GET /verify?receipt=…\`) was fetched for each receipt and contained \`VALID RECEIPT\`.

## Replay protection

Presenting the first transaction hash again with a fresh challenge returned HTTP ${replay.status} with code
\`${replay.code}\` — one on-chain payment backs exactly one receipt.

## Ledger reconciliation

- \`GET /api/receipts\`: ${ledgerTotal} receipts; both receipts from this run are present.
- \`GET /api/receipts/summary\`: ${summary.count} receipts; ${summary.assets.map((a) => `${a.count} × ${a.assetCode} = ${fromBaseUnits(BigInt(a.amount), 7)} ${a.assetCode} (${a.amount} base units)`).join('; ')}.
- \`GET /api/receipts/${runs[0]!.receipt.payloadHash}\`: returned the first record.
- \`GET /api/receipts.csv\`: ${csvLines.length - 1} data rows; header:
  \`${csvLines[0]}\`
- \`getTransaction\` on the RPC independently returned \`SUCCESS\` for both hashes.

## Receipt for \`${runs[0]!.path}\`

\`\`\`json
${receiptJson}
\`\`\`

## What is honest about this evidence

- The payment asset is a self-issued testnet asset, not Circle testnet USDC (see Setup).
- The x402 binding for Stellar (\`scheme: "exact"\`, \`X-PAYMENT\`/\`PAYMENT-REQUIRED\` headers, \`requestId\`) is this
  project's implementation: it follows the x402 request/response shape, but there is no finalised Stellar x402
  scheme to conform to.
- The demo payer key lives in gitignored \`.env\` and is used only by the setup/e2e/demo scripts. It is a
  throwaway testnet key.
- The seller server keeps 402 challenges in memory (single process). Restarting the server invalidates open quotes.
`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
