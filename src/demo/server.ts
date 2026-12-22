import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { Keypair } from '@stellar/stellar-sdk';
import { loadConfigFromEnvFile, type AppConfig } from '../config.js';
import { x402Fetch } from '../client/x402-client.js';
import { Ledger, toCsv, type LedgerFilter } from '../ledger/ledger.js';
import { encodeReceipt } from '../receipt/receipt.js';
import { ChallengeStore, getAttachedPayment, paymentGate, type PaymentGateDeps } from '../seller/x402.js';
import { fromBaseUnits } from '../stellar/assets.js';
import { createRpcReader } from '../verifier/chain.js';
import type { ChainReader } from '../verifier/types.js';
import { verifyReceiptInput } from '../verify-service.js';
import {
  renderIndexPage,
  renderNotFoundPage,
  renderVerifyPage,
  type ProtectedResourceInfo,
} from './pages.js';

export interface CreateAppOptions {
  config: AppConfig;
  ledger: Ledger;
  reader: ChainReader;
  challenges?: ChallengeStore;
  /** Throwaway testnet payer key that enables POST /api/demo/pay. */
  demoPayer?: Keypair | null;
  /** Where the demo payer calls back to. Defaults to config.publicBaseUrl. */
  selfBaseUrl?: string;
  log?: (line: string) => void;
  now?: () => Date;
}

/** The demo paid resources: their price and human description. */
export function protectedResources(config: AppConfig): ProtectedResourceInfo[] {
  return [
    {
      path: '/api/quote',
      priceBaseUnits: config.priceBaseUnits,
      description: 'Demo paid resource: a testnet settlement quote',
    },
    {
      path: '/api/premium/signal',
      priceBaseUnits: (config.priceBaseUnits * 5n) / 2n,
      description: 'Demo paid resource: premium signal (2.5× the quote price)',
    },
  ];
}

function parseFilters(query: Request['query']): LedgerFilter {
  const filter: LedgerFilter = {};
  for (const key of ['payer', 'payTo', 'endpoint', 'asset', 'txHash', 'from', 'to'] as const) {
    const value = query[key];
    if (typeof value === 'string' && value.trim() !== '') filter[key] = value.trim();
  }
  const limit = query.limit;
  if (typeof limit === 'string' && limit !== '') {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1) throw new Error('limit must be a positive integer');
    filter.limit = n;
  }
  const offset = query.offset;
  if (typeof offset === 'string' && offset !== '') {
    const n = Number(offset);
    if (!Number.isInteger(n) || n < 0) throw new Error('offset must be a non-negative integer');
    filter.offset = n;
  }
  return filter;
}

export function createApp(opts: CreateAppOptions): Express {
  const { config, ledger, reader } = opts;
  const log = opts.log ?? ((line: string) => console.log(`[payledger] ${line}`));
  const challenges = opts.challenges ?? new ChallengeStore();
  const resources = protectedResources(config);
  const publicDir = resolve(process.cwd(), 'public');

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(express.json({ limit: '512kb' }));
  app.use('/static', express.static(publicDir, { fallthrough: false, index: false }));

  // --- health -------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      network: config.network,
      rpcUrl: config.rpcUrl,
      payTo: config.payTo,
      asset: config.asset,
      assetLabel: config.assetLabel,
      signer: config.signer.publicKey(),
      receipts: ledger.summary().count,
    });
  });

  // --- x402-protected resources ------------------------------------------
  const gateDeps: PaymentGateDeps = {
    config,
    reader,
    ledger,
    challenges,
    log,
    ...(opts.now ? { now: opts.now } : {}),
  };
  for (const resource of resources) {
    const gate = paymentGate(gateDeps, {
      priceBaseUnits: resource.priceBaseUnits,
      description: resource.description,
    });
    app.get(resource.path, gate, (_req, res) => {
      const attached = getAttachedPayment(res);
      if (!attached) {
        res.status(500).json({ error: 'payment gate did not attach a receipt' });
        return;
      }
      const receipt = attached.receipt;
      res.json({
        resource: resource.path,
        data: {
          message: 'Payment verified on-chain. This is the demo paid resource.',
          path: resource.path,
          requestId: attached.challenge.requestId,
          servedAt: new Date().toISOString(),
        },
        payment: {
          txHash: receipt.payload.txHash,
          receiptId: receipt.payloadHash,
          payer: receipt.payload.payer,
          amount: receipt.payload.amountDisplay,
          asset: receipt.payload.assetCode,
        },
        receipt,
        verifyUrl: `${config.publicBaseUrl}/verify?receipt=${encodeReceipt(receipt)}`,
      });
    });
  }

  // --- receipts ledger REST API ------------------------------------------
  app.get('/api/receipts', (req, res) => {
    try {
      const filter = parseFilters(req.query);
      const result = ledger.list(filter);
      res.json({
        total: result.total,
        count: result.count,
        limit: filter.limit ?? 100,
        offset: filter.offset ?? 0,
        receipts: result.receipts,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/receipts/summary', (req, res) => {
    try {
      const filter = parseFilters(req.query);
      delete filter.limit;
      delete filter.offset;
      res.json({ ...ledger.summary(filter), generatedAt: new Date().toISOString() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/receipts.csv', (req, res) => {
    try {
      const filter = parseFilters(req.query);
      delete filter.limit;
      delete filter.offset;
      const entries = ledger.all(filter);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="payledger-receipts.csv"');
      res.send(toCsv(entries));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/receipts/:id', (req, res) => {
    const entry = ledger.get(req.params.id ?? '');
    if (!entry) {
      res.status(404).json({ error: 'receipt not found' });
      return;
    }
    res.json(entry);
  });

  // --- receipt verification ----------------------------------------------
  const trustedSigner = config.signer.publicKey();
  app.get('/api/verify', async (req, res) => {
    const receipt = req.query.receipt;
    if (typeof receipt !== 'string' || receipt.trim() === '') {
      res.status(400).json({ error: 'pass the receipt as ?receipt=<base64url or JSON>' });
      return;
    }
    const report = await verifyReceiptInput(reader, receipt.trim(), { trustedSigner });
    res.json(report);
  });

  app.post('/api/verify', async (req, res) => {
    const body = req.body as { receipt?: unknown } | undefined;
    const receipt = body?.receipt;
    if (receipt === undefined || receipt === null || receipt === '') {
      res.status(400).json({ error: 'body must be {"receipt": <receipt object or string>}' });
      return;
    }
    const report = await verifyReceiptInput(reader, receipt, { trustedSigner });
    res.json(report);
  });

  app.get('/verify', async (req, res) => {
    const receipt = req.query.receipt;
    if (typeof receipt === 'string' && receipt.trim() !== '') {
      const report = await verifyReceiptInput(reader, receipt.trim(), { trustedSigner });
      res.type('html').send(renderVerifyPage(config, receipt.trim(), report));
      return;
    }
    res.type('html').send(renderVerifyPage(config, '', null));
  });

  // --- demo client: runs the whole x402 flow against this server ----------
  app.post('/api/demo/pay', async (req, res) => {
    if (!opts.demoPayer) {
      res.status(404).json({ error: 'demo payer not configured (set PAYER_SECRET in .env)' });
      return;
    }
    const body = req.body as { path?: unknown } | undefined;
    const target = resources.find((r) => r.path === body?.path);
    if (!target) {
      res.status(400).json({ error: `path must be one of ${resources.map((r) => r.path).join(', ')}` });
      return;
    }
    const baseUrl = opts.selfBaseUrl ?? config.publicBaseUrl;
    try {
      const result = await x402Fetch({ baseUrl, rpcUrl: config.rpcUrl, payer: opts.demoPayer }, target.path);
      res.status(result.ok ? 200 : 502).json({
        ok: result.ok,
        status: result.status,
        path: target.path,
        steps: result.steps,
        txHash: result.txHash,
        requestId: result.requestId,
        receipt: result.receipt,
        receiptId: result.receipt?.payloadHash ?? null,
        paymentResponse: result.paymentResponse,
        body: result.body,
        explorerTx: result.txHash ? `https://stellar.expert/explorer/testnet/tx/${result.txHash}` : null,
      });
    } catch (err) {
      log(`demo payment failed: ${(err as Error).message}`);
      res.status(502).json({ ok: false, error: (err as Error).message });
    }
  });

  // --- pages --------------------------------------------------------------
  app.get('/', (_req, res) => {
    res.type('html').send(
      renderIndexPage({ config, resources, demoPayerEnabled: Boolean(opts.demoPayer) }),
    );
  });

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.status(404).type('html').send(renderNotFoundPage('Page not found'));
  });

  app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    log(`error on ${req.method} ${req.path}: ${err.message}`);
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'internal error' });
      return;
    }
    res.status(500).type('text').send('internal error');
  });

  return app;
}

export async function startServer(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfigFromEnvFile();
  } catch (err) {
    console.error(`cannot start: ${(err as Error).message}`);
    console.error('Run `npm run setup:testnet` first (creates .env with throwaway testnet keys).');
    process.exit(1);
  }
  const ledger = new Ledger(config.dbPath);
  const reader = createRpcReader(config.rpcUrl, config.horizonUrl);
  const demoPayerSecret = process.env.PAYER_SECRET?.trim();
  const demoPayer = demoPayerSecret ? Keypair.fromSecret(demoPayerSecret) : null;
  const app = createApp({ config, ledger, reader, demoPayer });

  const server = app.listen(config.port, () => {
    console.log('x402 PayLedger seller — Stellar testnet only');
    console.log(`  listening      ${config.publicBaseUrl}  (port ${config.port})`);
    console.log(`  pay-to         ${config.payTo}`);
    console.log(`  asset          ${config.asset.code} · SAC ${config.asset.contractId}`);
    console.log(`  receipt signer ${config.signer.publicKey()}`);
    console.log(`  ledger         ${config.dbPath}`);
    console.log(`  rpc            ${config.rpcUrl}`);
    console.log(`  horizon        ${config.horizonUrl} (fallback for transactions older than RPC retention)`);
    console.log(`  demo payer     ${demoPayer ? `enabled (${demoPayer.publicKey()})` : 'disabled'}`);
    console.log(`  paid resources ${protectedResources(config).map((r) => r.path).join(', ')}`);
    console.log('');
    console.log(`Open ${config.publicBaseUrl} and click "Pay & fetch" to run a real testnet payment.`);
  });
  const shutdown = (signal: string): void => {
    console.log(`\n${signal}: shutting down`);
    server.close(() => {
      ledger.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isEntrypoint = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isEntrypoint) {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
