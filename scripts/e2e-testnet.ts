/**
 * End-to-end proof on Stellar testnet, across three assets.
 *
 *   npm run e2e
 *
 * For each asset it starts a seller app, performs real x402 payments on
 * Stellar testnet (402 quote -> SEP-41 transfer -> retry with X-PAYMENT ->
 * 200 + signed receipt), re-verifies every receipt through the public
 * verifier, exercises the ledger REST API and writes docs/EVIDENCE.md with
 * the exact hashes and receipts from this run.
 *
 * Assets:
 *   TUSDC  self-issued testnet asset minted by scripts/setup-testnet.ts
 *   XLM    native asset through its Stellar Asset Contract (friendbot funds it)
 *   USDC   Circle's public testnet USDC, acquired programmatically on the
 *          Stellar DEX (no faucet, captcha or API key) — see scripts/acquire-usdc.ts
 *
 * Requires .env from `npm run setup:testnet` (or another funded testnet payer).
 * The local ledger at PAYLEDGER_DB is reset first so the evidence totals are
 * coherent; only throwaway testnet data lives there.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Asset, Keypair, Operation, rpc } from '@stellar/stellar-sdk';
import { loadConfig, loadConfigFromEnvFile, type AppConfig } from '../src/config.js';
import { x402Fetch, type ClientStep } from '../src/client/x402-client.js';
import { createApp } from '../src/demo/server.js';
import { Ledger } from '../src/ledger/ledger.js';
import { encodeReceipt, type SignedReceipt } from '../src/receipt/receipt.js';
import { ChallengeStore, encodePaymentHeader } from '../src/seller/x402.js';
import {
  TESTNET_USDC_ISSUER,
  fromBaseUnits,
  resolveAsset,
  toBaseUnits,
  type AssetRef,
} from '../src/stellar/assets.js';
import { buildTx, submitAndConfirm } from '../src/stellar/submit.js';
import { createRpcReader } from '../src/verifier/chain.js';
import type { ChainReader } from '../src/verifier/types.js';
import type { VerifyReport } from '../src/verify-service.js';
import {
  acquireTestnetUsdc,
  fetchBalances,
  findBalance,
  horizonUrl,
  TESTNET_USDC_SAC,
  type UsdcRoute,
} from './lib/accounts.js';

const ROOT = resolve(import.meta.dirname, '..');
const DOCS = resolve(ROOT, 'docs');
const EXPLORER = 'https://stellar.expert/explorer/testnet';
interface PreviousRun {
  label: string;
  notes?: string;
  rows: Array<[asset: string, path: string, tx: string, ledger: number, receipt: string]>;
}

const PREVIOUS_RUNS: PreviousRun[] = [
  {
    label: 'three-asset run (commit 2af286a)',
    notes:
      'USDC for this run was bought on the Stellar DEX: 5 XLM -> 11.8180492 USDC in ' +
      '`9751c68a17134334835851678e8d25abdaa6f6b731763c7764c0ec4fab540b2f` (ledger 6248853).',
    rows: [
      ['TUSDC', '/api/quote', 'c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c', 6248854, '6b1bbbe36ff389085b79de5ba51fa7a846ec96b885121aab855a3d12637217c8'],
      ['TUSDC', '/api/premium/signal', 'c357bab5e697b542059697f8788d17b0953cd0417551eee6e06d51c94b07a78b', 6248855, '4c28941455514061a41de00bc848ab3815082a1ad87ebd575c4d415a298376af'],
      ['XLM', '/api/quote', '0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f', 6248856, 'dedda69456f7e22c037143215909e4f057a3f48b1e1b8f82fd6d9de8e5d126ef'],
      ['XLM', '/api/premium/signal', '215605dc3c95d54948d487637acb018527fdce1e72024138748539d4e50c53d6', 6248857, '9bd5d2473fe4dd52a5b7c5a695371eef8b915176de4689af26580e123d35a525'],
      ['USDC', '/api/quote', '83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f', 6248859, 'ddbdf3fec8d10b271721e9034eada72ba8172e817deb95915c1c45a507a98b8c'],
      ['USDC', '/api/premium/signal', '570d1091ca7b39e4b732c4ef39b860963bfba74f9fe4f9b9ef02406df1013082', 6248860, '47740b69301bd1a00c6205657a4369633ff1b9cba84aa86741dbfbcb24babee5'],
    ],
  },
  {
    label: 'day-1 run, TUSDC (commit 3617a0f)',
    rows: [
      ['TUSDC', '/api/quote', '2ef95cbaf225cd445ec07e017fb4faf709f7b569281e0f0280ea04f612477fe8', 6248522, 'f566d6b1feee72750f7894b252efcbc24ff7c1b0b8cabf9fef18aaea39847829'],
      ['TUSDC', '/api/premium/signal', '31a570115c24ad20354cf981d133b6ef85939480e1430ca48db535e1050c1e50', 6248523, 'bb07419edbcf14e97d87ef537630eb79dc06aac725289dd56d61f8a349867971'],
    ],
  },
  {
    label: 'earlier TUSDC run (commit 07af7ee)',
    rows: [
      ['TUSDC', '/api/quote', 'a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549', 6248527, 'b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf'],
      ['TUSDC', '/api/premium/signal', '08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee', 6248528, '3f24333f8cd53bba200d20b46c98dae634b5440f7632d03e2e26d8c3aa78e3cd'],
    ],
  },
];

loadConfigFromEnvFile();

interface ScenarioSpec {
  key: string;
  asset: AssetRef;
  assetLabel: string;
  quotePrice: bigint;
  premiumPrice: bigint;
  provision: string;
}

interface PaymentRun {
  assetKey: string;
  assetCode: string;
  path: string;
  priceBaseUnits: string;
  priceDisplay: string;
  amountDisplay: string;
  txHash: string;
  ledger: number;
  closedAt: string;
  payer: string;
  receipt: SignedReceipt;
  verify: VerifyReport;
  steps: ClientStep[];
}

interface ScenarioRun {
  spec: ScenarioSpec;
  payments: PaymentRun[];
  replay: { status: number; code: string | null; txHash: string };
}

interface SetupInfo {
  payer: string;
  seller: string;
  signer: string;
  rpcUrl: string;
  horizon: string;
  ledgerPath: string;
  tusdcTopUp: string | null;
  xlmTopUp: string | null;
  usdc: UsdcRoute;
}

function explorerTx(hash: string): string {
  return `${EXPLORER}/tx/${hash}`;
}

function money(baseUnits: string, decimals = 7): string {
  return fromBaseUnits(BigInt(baseUnits), decimals);
}

function scenarioSpecs(demoIssuer: string): ScenarioSpec[] {
  return [
    {
      key: 'TUSDC',
      asset: resolveAsset('TUSDC', demoIssuer),
      assetLabel: `TUSDC:${demoIssuer}`,
      quotePrice: toBaseUnits('0.10'),
      premiumPrice: toBaseUnits('0.25'),
      provision: 'self-issued testnet asset, minted by scripts/setup-testnet.ts',
    },
    {
      key: 'XLM',
      asset: resolveAsset('XLM', null),
      assetLabel: 'native',
      quotePrice: toBaseUnits('0.5'),
      premiumPrice: toBaseUnits('1.25'),
      provision: 'native asset through its SAC, accounts funded by friendbot',
    },
    {
      key: 'USDC',
      asset: resolveAsset('USDC', TESTNET_USDC_ISSUER),
      assetLabel: `USDC:${TESTNET_USDC_ISSUER}`,
      quotePrice: toBaseUnits('0.10'),
      premiumPrice: toBaseUnits('0.25'),
      provision: "Circle's public testnet USDC, bought with XLM on the Stellar DEX",
    },
  ];
}

async function freePort(): Promise<number> {
  const net = await import('node:net');
  return new Promise<number>((resolvePort, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as AddressInfo).port;
      srv.close(() => resolvePort(port));
    });
    srv.on('error', reject);
  });
}

async function rpcStatus(rpcUrl: string, hash: string): Promise<{ status: string; ledger: number }> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash } }),
  });
  const body = (await res.json()) as { result?: { status: string; ledger: number }; error?: unknown };
  if (body.error || !body.result) throw new Error(`getTransaction(${hash}) failed: ${JSON.stringify(body.error)}`);
  return { status: body.result.status, ledger: body.result.ledger };
}

async function ensureFunding(
  server: rpc.Server,
  issuer: Keypair,
  payer: Keypair,
  demoCode: string,
  demoIssuer: string,
): Promise<{ tusdcTopUp: string | null; xlmTopUp: string | null }> {
  let tusdcTopUp: string | null = null;
  const balances = await fetchBalances(payer.publicKey());
  if (Number(findBalance(balances, demoCode, demoIssuer)) < 10) {
    const demoAsset = new Asset(demoCode, demoIssuer);
    const tx = await buildTx(server, issuer, (b) =>
      b.addOperation(Operation.payment({ destination: payer.publicKey(), asset: demoAsset, amount: '100' })),
    );
    tusdcTopUp = (await submitAndConfirm(server, tx, [issuer], { simulate: false })).hash;
  }
  let xlmTopUp: string | null = null;
  if (Number(findBalance(await fetchBalances(payer.publicKey()), 'XLM', null)) < 10) {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(payer.publicKey())}`);
    if (!res.ok && !/already/i.test(await res.text())) {
      throw new Error(`friendbot refill failed: HTTP ${res.status}`);
    }
    xlmTopUp = 'friendbot';
  }
  return { tusdcTopUp, xlmTopUp };
}

async function verifyThroughApp(baseUrl: string, receipt: SignedReceipt): Promise<VerifyReport> {
  const post = await fetch(`${baseUrl}/api/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ receipt }),
  });
  const report = (await post.json()) as VerifyReport;
  if (!report.valid) throw new Error(`verifier rejected receipt ${receipt.payloadHash}: ${report.errors.join('; ')}`);
  const page = await fetch(`${baseUrl}/verify?receipt=${encodeReceipt(receipt)}`);
  const html = await page.text();
  if (!html.includes('VALID RECEIPT')) throw new Error('verify page did not report VALID RECEIPT');
  return report;
}

async function runScenario(
  spec: ScenarioSpec,
  baseConfig: AppConfig,
  ledger: Ledger,
  reader: ChainReader,
  payer: Keypair,
): Promise<ScenarioRun> {
  const port = await freePort();
  const config: AppConfig = {
    ...baseConfig,
    port,
    publicBaseUrl: `http://127.0.0.1:${port}`,
    asset: spec.asset,
    assetLabel: spec.assetLabel,
    priceBaseUnits: spec.quotePrice,
  };
  const app = createApp({ config, ledger, reader, challenges: new ChallengeStore(), log: () => {} });
  const server = await new Promise<import('node:http').Server>((resolveListen) => {
    const s = app.listen(port, '127.0.0.1', () => resolveListen(s));
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const payments: PaymentRun[] = [];
  try {
    console.log(`\n=== ${spec.key}: ${spec.asset.code} (${spec.asset.contractId}) ===`);
    for (const path of ['/api/quote', '/api/premium/signal']) {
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
        throw new Error(
          `${spec.key} payment for ${path} failed: status ${result.status} ${JSON.stringify(result.body).slice(0, 500)}`,
        );
      }
      const receipt = result.receipt;
      const verify = await verifyThroughApp(baseUrl, receipt);
      const chain = await rpcStatus(config.rpcUrl, result.txHash);
      if (chain.status !== 'SUCCESS') throw new Error(`rpc getTransaction says ${chain.status} for ${result.txHash}`);
      if (receipt.payload.assetContractId !== spec.asset.contractId) {
        throw new Error(`receipt asset ${receipt.payload.assetContractId} != ${spec.asset.contractId}`);
      }
      payments.push({
        assetKey: spec.key,
        assetCode: spec.asset.code,
        path,
        priceBaseUnits: receipt.payload.priceQuoted,
        priceDisplay: `${money(receipt.payload.priceQuoted)} ${receipt.payload.assetCode}`,
        amountDisplay: `${receipt.payload.amountDisplay} ${receipt.payload.assetCode}`,
        txHash: result.txHash,
        ledger: chain.ledger,
        closedAt: receipt.payload.closedAt,
        payer: receipt.payload.payer,
        receipt,
        verify,
        steps: result.steps,
      });
      console.log(`  receipt ${receipt.payloadHash} (ledger ${chain.ledger})`);
    }

    // Replay: this scenario's first transaction must not buy a second receipt.
    const first = payments[0]!;
    const chRes = await fetch(`${baseUrl}/api/quote`);
    const challenge = (await chRes.json()) as { requestId: string };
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
    const replayBody = (await replayRes.json()) as { code?: string };
    console.log(`  replay status ${replayRes.status} code=${replayBody.code}`);
    if (replayRes.status !== 402 || replayBody.code !== 'tx_already_used') {
      throw new Error(`replay was not rejected as expected: ${replayRes.status} ${JSON.stringify(replayBody).slice(0, 300)}`);
    }
    return { spec, payments, replay: { status: replayRes.status, code: replayBody.code ?? null, txHash: first.txHash } };
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
}

async function main(): Promise<void> {
  const baseConfig = loadConfig(process.env);
  const payerSecret = process.env.PAYER_SECRET?.trim();
  const sellerSecret = process.env.SELLER_SECRET?.trim();
  if (!payerSecret) throw new Error('PAYER_SECRET is missing from .env (run npm run setup:testnet)');
  if (!sellerSecret) throw new Error('SELLER_SECRET is missing from .env (run npm run setup:testnet)');
  const payer = Keypair.fromSecret(payerSecret);
  const seller = Keypair.fromSecret(sellerSecret);
  if (seller.publicKey() !== baseConfig.payTo) throw new Error('SELLER_SECRET does not match PAYLEDGER_PAY_TO');
  const issuerSecret = process.env.ISSUER_SECRET?.trim();
  if (!issuerSecret) throw new Error('ISSUER_SECRET is missing from .env (run npm run setup:testnet)');
  const issuer = Keypair.fromSecret(issuerSecret);

  // Fresh evidence ledger: only throwaway testnet rows live here.
  const ledgerPath = baseConfig.dbPath;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      rmSync(`${ledgerPath}${suffix}`, { force: true });
    } catch {
      /* ignore */
    }
  }
  console.log(`resetting local evidence ledger at ${ledgerPath}`);
  const ledger = new Ledger(ledgerPath);
  const reader: ChainReader = createRpcReader(baseConfig.rpcUrl, baseConfig.horizonUrl);
  const stellar = new rpc.Server(baseConfig.rpcUrl, { allowHttp: baseConfig.rpcUrl.startsWith('http://') });

  try {
    console.log(`payer ${payer.publicKey()}  seller ${seller.publicKey()}`);
    console.log(`asset issuer ${issuer.publicKey()}  rpc ${baseConfig.rpcUrl}  horizon ${horizonUrl()}`);

    const funding = await ensureFunding(stellar, issuer, payer, 'TUSDC', issuer.publicKey());
    if (funding.tusdcTopUp) console.log(`minted 100 TUSDC to payer tx ${funding.tusdcTopUp}`);
    const usdc = await acquireTestnetUsdc({
      server: stellar,
      payer,
      seller,
      desiredUsdc: '0.5',
      ...(process.env.E2E_FORCE_USDC_SWAP === '1' ? { forceSwap: true } : {}),
    });
    console.log(`USDC route: ${usdc.source}; payer balance ${usdc.payerUsdcBefore} -> ${usdc.payerUsdcAfter}`);
    if (usdc.swap) console.log(`  DEX swap tx ${usdc.swap.txHash} (sold ${usdc.swap.sendXlm} XLM)`);

    const scenarios: ScenarioRun[] = [];
    for (const spec of scenarioSpecs(issuer.publicKey())) {
      scenarios.push(await runScenario(spec, baseConfig, ledger, reader, payer));
    }

    // ---- ledger API checks ------------------------------------------------
    const port = await freePort();
    const checkConfig: AppConfig = {
      ...baseConfig,
      port,
      publicBaseUrl: `http://127.0.0.1:${port}`,
    };
    const checkApp = createApp({
      config: checkConfig,
      ledger,
      reader,
      challenges: new ChallengeStore(),
      log: () => {},
    });
    const checkServer = await new Promise<import('node:http').Server>((resolveListen) => {
      const s = checkApp.listen(port, '127.0.0.1', () => resolveListen(s));
    });
    const api = `http://127.0.0.1:${port}`;
    interface LedgerList { total: number; receipts: Array<{ id: string; txHash: string }> }
    interface LedgerSummary {
      count: number;
      payers: number;
      assets: Array<{ assetContractId: string; assetCode: string; count: number; amount: string }>;
      endpoints: Array<{ endpoint: string; assetContractId: string; amount: string }>;
    }
    let list: LedgerList;
    let summary: LedgerSummary;
    let csvLines: string[];
    try {
      list = (await (await fetch(`${api}/api/receipts?limit=100`)).json()) as LedgerList;
      const expected = scenarios.flatMap((s) => s.payments.map((p) => p.receipt.payloadHash));
      for (const id of expected) {
        if (!list.receipts.some((r) => r.id === id)) throw new Error(`receipt ${id} missing from /api/receipts`);
      }
      summary = (await (await fetch(`${api}/api/receipts/summary`)).json()) as LedgerSummary;
      const csv = await (await fetch(`${api}/api/receipts.csv`)).text();
      csvLines = csv.trimEnd().split('\n');
      if (csvLines.length - 1 !== expected.length) {
        throw new Error(`CSV has ${csvLines.length - 1} rows, expected ${expected.length}`);
      }
      const single = (await (await fetch(`${api}/api/receipts/${expected[0]}`)).json()) as { id: string };
      if (single.id !== expected[0]) throw new Error('single receipt endpoint returned the wrong record');
      const usdcOnly = (await (await fetch(`${api}/api/receipts?asset=USDC`)).json()) as { total: number };
      if (usdcOnly.total !== 2) throw new Error(`asset filter should find 2 USDC receipts, found ${usdcOnly.total}`);
      console.log(
        `\nledger: ${list.total} receipts, ${summary.assets.map((a) => `${a.count}×${a.assetCode}`).join(', ')}, ${csvLines.length - 1} CSV rows`,
      );
    } finally {
      await new Promise<void>((resolveClose) => checkServer.close(() => resolveClose()));
    }

    const setup: SetupInfo = {
      payer: payer.publicKey(),
      seller: seller.publicKey(),
      signer: baseConfig.signer.publicKey(),
      rpcUrl: baseConfig.rpcUrl,
      horizon: horizonUrl(),
      ledgerPath,
      tusdcTopUp: funding.tusdcTopUp,
      xlmTopUp: funding.xlmTopUp,
      usdc,
    };
    mkdirSync(DOCS, { recursive: true });
    const evidence = renderEvidence({ setup, scenarios, summary, csvLines, ledgerTotal: list.total });
    writeFileSync(resolve(DOCS, 'EVIDENCE.md'), evidence);
    console.log(`wrote ${resolve(DOCS, 'EVIDENCE.md')}`);
    console.log('\nE2E OK');
  } finally {
    ledger.close();
  }
}

function renderEvidence(input: {
  setup: SetupInfo;
  scenarios: ScenarioRun[];
  summary: {
    count: number;
    payers: number;
    assets: Array<{ assetContractId: string; assetCode: string; count: number; amount: string }>;
    endpoints: Array<{ endpoint: string; assetContractId: string; amount: string }>;
  };
  csvLines: string[];
  ledgerTotal: number;
}): string {
  const { setup, scenarios, summary, csvLines, ledgerTotal } = input;
  const now = new Date().toISOString();
  const payments = scenarios.flatMap((s) => s.payments);
  const codeForContract = new Map(summary.assets.map((a) => [a.assetContractId, a.assetCode]));

  const paymentRows = payments
    .map(
      (p) =>
        `| ${p.assetCode} | \`${p.path}\` | ${p.priceDisplay} | [\`${p.txHash}\`](${explorerTx(p.txHash)}) | ${p.ledger} | ${p.closedAt} | ${p.amountDisplay} | \`${p.receipt.payloadHash}\` |`,
    )
    .join('\n');

  const assetsTable = scenarios
    .map((s) => {
      const a = s.spec.asset;
      const issuer = a.issuer ? `\`${a.issuer}\`` : 'native';
      return `| ${a.code} | ${issuer} | \`${a.contractId}\` | ${money(s.spec.quotePrice.toString())} ${a.code} | ${s.spec.provision} |`;
    })
    .join('\n');

  const assetProvision = scenarios
    .map((s) => {
      const quote = s.payments[0]!;
      const checks = quote.verify.onchain.checks
        .map((c) => `| ${c.label} | ${c.ok ? 'pass' : 'FAIL'} | \`${c.expected ?? '—'}\` | \`${c.actual ?? '—'}\` |`)
        .join('\n');
      const ev = quote.verify.onchain.evidence!;
      return `### ${s.spec.asset.code} — \`${quote.txHash}\`

Signature: **valid** (Ed25519, signer \`${quote.verify.signature.signer}\`, trusted: ${quote.verify.signature.trusted}). Canonical hash: **valid** (\`${quote.verify.receiptId}\`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
${checks}

Chain evidence: tx \`${ev.txHash}\`, ledger ${ev.ledger}, closed ${ev.closedAt}, payer \`${ev.payer}\` → pay-to \`${ev.payTo}\`, matched transfer ${ev.amount} base units of \`${ev.assetContractId}\`.

The rendered verify page (\`GET /verify?receipt=…\`) was fetched for this receipt and every receipt below and contained \`VALID RECEIPT\`.
`;
    })
    .join('\n');

  const replayRows = scenarios
    .map((s) => `| ${s.spec.asset.code} | [\`${s.replay.txHash}\`](${explorerTx(s.replay.txHash)}) | ${s.replay.status} | \`${s.replay.code}\` |`)
    .join('\n');

  const receiptsJson = scenarios
    .map((s) => `### ${s.spec.asset.code} receipt\n\n\`\`\`json\n${JSON.stringify(s.payments[0]!.receipt, null, 2)}\n\`\`\``)
    .join('\n\n');

  const earlierRuns = PREVIOUS_RUNS.map(
    (run) =>
      `**${run.label}**\n\n` +
      (run.notes ? `${run.notes}\n\n` : '') +
      `| Asset | Resource | Transaction | Ledger | Receipt id |\n|---|---|---|---|---|\n` +
      run.rows
        .map(
          ([asset, path, tx, ledger, receipt]) =>
            `| ${asset} | \`${path}\` | [\`${tx}\`](${explorerTx(tx)}) | ${ledger} | \`${receipt}\` |`,
        )
        .join('\n'),
  ).join('\n\n');

  const usdcReceived = (Number(setup.usdc.payerUsdcAfter) - Number(setup.usdc.payerUsdcBefore)).toFixed(7);
  const usdcSwap = setup.usdc.swap
    ? `DEX path payment: sold ${setup.usdc.swap.sendXlm} XLM, received ${usdcReceived} USDC (destMin ${setup.usdc.swap.destMinUsdc}), tx [\`${setup.usdc.swap.txHash}\`](${explorerTx(setup.usdc.swap.txHash)}), ledger ${setup.usdc.swap.ledger ?? '?'}.`
    : `The payer already held testnet USDC from an earlier DEX path payment, so no swap was needed in this run (run \`npx tsx scripts/acquire-usdc.ts\` to repeat the acquisition).`;

  return `# Evidence — real testnet x402 payments in three assets

Captured ${now} by \`npm run e2e\` (\`scripts/e2e-testnet.ts\`).

Everything below is from **Stellar testnet** only. No mainnet, no real funds.

## Setup

| | |
|---|---|
| Network | \`stellar-testnet\` (Test SDF Network ; September 2015) |
| RPC | \`${setup.rpcUrl}\` |
| Horizon | \`${setup.horizon}\` |
| Pay-to (seller) | \`${setup.seller}\` |
| Payer | \`${setup.payer}\` |
| Receipt signer | \`${setup.signer}\` |
| Ledger DB | \`${setup.ledgerPath}\` (${ledgerTotal} receipts from this run) |
| USDC | Circle's public testnet issuer, SAC \`${TESTNET_USDC_SAC}\` |

The seller ran one instance per asset (same pay-to address, same signer, same ledger) and each instance quoted,
verified, signed and recorded its payments independently. The e2e reset the local ledger before the run, so the
totals below describe exactly the six payments listed.

## Assets

| Code | Issuer | SEP-41 SAC | Quote price | How it was obtained |
|---|---|---|---|---|
${assetsTable}

### USDC acquisition (no faucet, no captcha, no API key)

${usdcSwap}

Trustlines: payer ${setup.usdc.payerTrustlineTx ? `[\`${setup.usdc.payerTrustlineTx}\`](${explorerTx(setup.usdc.payerTrustlineTx)})` : 'already present'}, seller ${setup.usdc.sellerTrustlineTx ? `[\`${setup.usdc.sellerTrustlineTx}\`](${explorerTx(setup.usdc.sellerTrustlineTx)})` : 'already present'}. Amounts: payer USDC ${setup.usdc.payerUsdcBefore} → ${setup.usdc.payerUsdcAfter}.

Why not Circle's faucet: \`https://faucet.circle.com\` is a reCAPTCHA-protected web app, and Circle's faucet API
(\`POST https://api.circle.com/v1/faucet/drips\`) answers \`401 {"message":"Invalid credentials."}\` without an
account API key. The Stellar DEX route needs neither: it trades testnet XLM (from friendbot) for the asset
issued by Circle's public testnet issuer.

## Payments

Each row is the full x402 exchange: \`GET\` without payment → \`402\` with \`PaymentRequirements\` and a \`requestId\` →
client submits a SEP-41 \`transfer(payer → payTo, ≥ price)\` to that asset's SAC on testnet → client retries with
\`X-PAYMENT: base64({txHash, requestId})\` → seller verifies the transaction on-chain, signs a receipt, stores it,
and returns \`200\` with the receipt.

| Asset | Resource | Price | Transaction | Ledger | Ledger close (UTC) | Matched transfer | Receipt id |
|---|---|---|---|---|---|---|---|
${paymentRows}

## Verification through the public endpoints

${assetProvision}

## Replay protection

Presenting a scenario's already-used transaction hash again with a fresh challenge was rejected in every case —
one on-chain payment backs exactly one receipt.

| Asset | Transaction reused | HTTP | Code |
|---|---|---|---|
${replayRows}

## Ledger reconciliation

- \`GET /api/receipts\`: ${ledgerTotal} receipts; all six receipts from this run are present.
- \`GET /api/receipts/summary\`: ${summary.count} receipts, ${summary.payers} payer(s); ${summary.assets
    .map((a) => `${a.count} × ${a.assetCode} = ${money(a.amount)} ${a.assetCode} (${a.amount} base units)`)
    .join('; ')}.
- Per endpoint and asset: ${summary.endpoints
    .map((e) => `\`${e.endpoint}\` in ${codeForContract.get(e.assetContractId) ?? e.assetContractId.slice(0, 8)} = ${e.amount} base units`)
    .join('; ')}.
- \`GET /api/receipts?asset=USDC\`: 2 receipts (asset filter works across assets).
- \`GET /api/receipts.csv\`: ${csvLines.length - 1} data rows; header:
  \`${csvLines[0]}\`
- \`getTransaction\` on the RPC independently returned \`SUCCESS\` for every transaction above.

## Full receipts

${receiptsJson}

## Earlier verified runs (superseded, still on chain)

${earlierRuns}

## What is honest about this evidence

- All payments are on testnet, from a throwaway payer key in gitignored \`.env\`.
- TUSDC is self-issued by \`scripts/setup-testnet.ts\` (the seller's own testnet issuer account). XLM is the native
  asset. USDC is Circle's public testnet asset, obtained through the Stellar DEX as described above.
- The x402 binding for Stellar (\`scheme: "exact"\`, \`PAYMENT-REQUIRED\`/\`X-PAYMENT\` headers, \`requestId\`) is this
  project's implementation: it follows the x402 request/response shape, but there is no finalised Stellar x402
  scheme to conform to.
- The seller keeps 402 challenges in memory (single process). Restarting the server invalidates open quotes.
- The e2e resets the local SQLite ledger before running so the totals match this document. Re-running it creates
  new testnet payments and rewrites this file.
- Stellar testnet RPC retains only ~7 days of ledgers; once a payment ages out, the verifier falls back to Horizon
  and labels the evidence source (see README Verifier rules).
`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
