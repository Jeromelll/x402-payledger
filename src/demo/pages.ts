import type { AppConfig } from '../config.js';
import { fromBaseUnits } from '../stellar/assets.js';
import type { VerifyReport } from '../verify-service.js';

export interface ProtectedResourceInfo {
  path: string;
  priceBaseUnits: bigint;
  description: string;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const EXPLORER = 'https://stellar.expert/explorer/testnet';

export function explorerTxUrl(hash: string): string {
  return `${EXPLORER}/tx/${hash}`;
}
export function explorerContractUrl(contractId: string): string {
  return `${EXPLORER}/contract/${contractId}`;
}
export function explorerAccountUrl(account: string): string {
  return `${EXPLORER}/account/${account}`;
}

function shell(title: string, active: 'receipts' | 'verify', body: string, configJson: unknown, scripts: string[]): string {
  const nav = (key: 'receipts' | 'verify', href: string, label: string): string =>
    `<a href="${href}"${active === key ? ' class="active"' : ''}>${label}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/static/style.css">
</head>
<body>
<header class="top">
  <a class="brand" href="/">x402 <span>PayLedger</span></a>
  <nav>
    ${nav('receipts', '/', 'Receipts')}
    ${nav('verify', '/verify', 'Verify a receipt')}
    <a href="/api/receipts.csv">CSV export</a>
  </nav>
  <span class="badge">Stellar testnet</span>
</header>
<main>
${body}
</main>
<script id="config" type="application/json">${JSON.stringify(configJson).replace(/</g, '\\u003c')}</script>
${scripts.map((s) => `<script src="${s}"></script>`).join('\n')}
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Index page
// ---------------------------------------------------------------------------

export interface IndexPageInput {
  config: AppConfig;
  resources: ProtectedResourceInfo[];
  demoPayerEnabled: boolean;
}

export function renderIndexPage({ config, resources, demoPayerEnabled }: IndexPageInput): string {
  const clientConfig = {
    payTo: config.payTo,
    assetCode: config.asset.code,
    assetContract: config.asset.contractId,
    assetLabel: config.assetLabel,
    decimals: config.asset.decimals,
    signer: config.signer.publicKey(),
    explorer: EXPLORER,
    resources: resources.map((r) => ({
      path: r.path,
      priceBaseUnits: r.priceBaseUnits.toString(),
      priceDisplay: fromBaseUnits(r.priceBaseUnits, config.asset.decimals),
      description: r.description,
    })),
    demoPayerEnabled,
  };
  const resourceRows = resources
    .map(
      (r) => `<li><code>GET ${escapeHtml(r.path)}</code> — ${escapeHtml(r.description)} · <strong>${escapeHtml(
        fromBaseUnits(r.priceBaseUnits, config.asset.decimals),
      )} ${escapeHtml(config.asset.code)}</strong></li>`,
    )
    .join('\n      ');

  const body = `
<section class="hero">
  <p class="eyebrow">Proof of payment, not promises</p>
  <h1>Every 402 → 200 exchange gets an on-chain verified, signed receipt.</h1>
  <p class="lede">The seller quotes a price, checks that the SEP-41 transfer actually landed on Stellar testnet (right asset, right recipient, enough amount, inside the quote window), then signs a canonical receipt. Anyone can re-verify it against the chain.</p>
  <dl class="facts">
    <div><dt>Pay-to</dt><dd><a href="${explorerAccountUrl(config.payTo)}" target="_blank" rel="noreferrer"><code>${escapeHtml(config.payTo)}</code></a></dd></div>
    <div><dt>Asset</dt><dd><code>${escapeHtml(config.asset.code)}</code> · <a href="${explorerContractUrl(config.asset.contractId)}" target="_blank" rel="noreferrer"><code>${escapeHtml(config.asset.contractId)}</code></a></dd></div>
    <div><dt>Receipt signer</dt><dd><code>${escapeHtml(config.signer.publicKey())}</code></dd></div>
    <div><dt>RPC</dt><dd><code>${escapeHtml(config.rpcUrl)}</code></dd></div>
  </dl>
</section>

<section class="panel" id="demo-panel">
  <h2>Paid resources</h2>
  <ul class="resources">
      ${resourceRows}
  </ul>
  ${
    demoPayerEnabled
      ? `<div class="demo-actions">
    <h3>Run a real testnet payment</h3>
    <p class="hint">Runs the full x402 exchange from this page using the throwaway demo payer key in <code>.env</code>: request → 402 quote → on-chain SEP-41 transfer → retry with <code>X-PAYMENT</code> → 200 + signed receipt → verified.</p>
    <div class="buttons" id="pay-buttons"></div>
    <ol class="steps" id="pay-steps" aria-live="polite"></ol>
  </div>`
      : `<p class="hint">Demo payer not configured. Run <code>npm run setup:testnet</code> to generate throwaway testnet keys, or use <code>npm run e2e</code> with your own keys.</p>`
  }
</section>

<section class="stats" id="summary" aria-label="Ledger summary">
  <div class="stat"><span class="stat-label">Receipts</span><span class="stat-value" id="stat-count">–</span></div>
  <div class="stat"><span class="stat-label">Distinct payers</span><span class="stat-value" id="stat-payers">–</span></div>
  <div class="stat"><span class="stat-label">Verified volume</span><span class="stat-value" id="stat-volume">–</span></div>
  <div class="stat"><span class="stat-label">Latest payment</span><span class="stat-value small" id="stat-latest">–</span></div>
</section>

<section class="panel">
  <div class="panel-head">
    <h2>Receipt ledger</h2>
    <a class="button ghost" id="csv-link" href="/api/receipts.csv">Download CSV</a>
  </div>
  <form class="filters" id="filters">
    <label>Payer <input name="payer" placeholder="G..." autocomplete="off"></label>
    <label>Endpoint <input name="endpoint" placeholder="GET /api/quote" autocomplete="off"></label>
    <label>From <input name="from" type="date"></label>
    <label>To <input name="to" type="date"></label>
    <button class="button" type="submit">Filter</button>
    <button class="button ghost" type="button" id="clear-filters">Clear</button>
  </form>
  <div class="table-wrap">
    <table id="receipts-table">
      <thead>
        <tr>
          <th>Closed (UTC)</th>
          <th>Endpoint</th>
          <th>Payer</th>
          <th class="num">Amount</th>
          <th>Transaction</th>
          <th>Receipt</th>
        </tr>
      </thead>
      <tbody id="receipts-body">
        <tr><td colspan="6" class="empty">Loading receipts…</td></tr>
      </tbody>
    </table>
  </div>
  <p class="pager" id="pager"></p>
</section>`;
  return shell('x402 PayLedger · testnet receipts', 'receipts', body, clientConfig, ['/static/index.js']);
}

// ---------------------------------------------------------------------------
// Verify page
// ---------------------------------------------------------------------------

function checkOk(ok: boolean): string {
  return ok ? '<span class="pill ok">pass</span>' : '<span class="pill fail">fail</span>';
}

export function renderVerifyReport(report: VerifyReport): string {
  const r = report;
  const evidence = r.onchain.evidence;
  const errs = r.errors.length
    ? `<ul class="errors">${r.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`
    : '';
  const checks = r.onchain.checks.length
    ? `<table class="checks">
        <thead><tr><th>Check</th><th>Result</th><th>Expected</th><th>Observed</th></tr></thead>
        <tbody>${r.onchain.checks
          .map(
            (c) => `<tr${c.ok ? '' : ' class="bad"'}>
              <td>${escapeHtml(c.label)}</td>
              <td>${checkOk(c.ok)}</td>
              <td><code>${escapeHtml(c.expected ?? '—')}</code></td>
              <td><code>${escapeHtml(c.actual ?? '—')}</code></td>
            </tr>`,
          )
          .join('')}</tbody>
      </table>`
    : '<p class="hint">No on-chain checks ran.</p>';

  const sourceLabel =
    r.onchain.source === 'horizon'
      ? 'Horizon fallback (RPC getTransaction returned NOT_FOUND; raw SEP-41 contract event unavailable)'
      : r.onchain.source === 'rpc'
        ? 'Stellar RPC getTransaction'
        : '—';
  const evidenceHtml = evidence
    ? `<dl class="facts compact">
        <div><dt>Verification source</dt><dd>${escapeHtml(sourceLabel)}</dd></div>
        <div><dt>Transaction</dt><dd><a href="${explorerTxUrl(evidence.txHash)}" target="_blank" rel="noreferrer"><code>${escapeHtml(evidence.txHash)}</code></a></dd></div>
        <div><dt>Ledger</dt><dd><code>${escapeHtml(evidence.ledger)}</code> · closed ${escapeHtml(evidence.closedAt)}</dd></div>
        <div><dt>Payer → pay-to</dt><dd><code>${escapeHtml(evidence.payer)}</code> → <code>${escapeHtml(evidence.payTo)}</code></dd></div>
        <div><dt>Matched transfer</dt><dd><code>${escapeHtml(evidence.amount)}</code> base units of <code>${escapeHtml(evidence.assetContractId)}</code></dd></div>
      </dl>`
    : '';

  const payloadJson = r.receipt ? JSON.stringify(r.receipt, null, 2) : '';
  return `<div class="report ${r.valid ? 'valid' : 'invalid'}">
  <div class="verdict">
    <span class="badge-big ${r.valid ? 'ok' : 'fail'}">${r.valid ? 'VALID RECEIPT' : 'INVALID RECEIPT'}</span>
    ${r.receiptId ? `<span class="mono">${escapeHtml(r.receiptId)}</span>` : ''}
  </div>
  ${errs}
  <div class="report-grid">
    <section>
      <h3>Signature</h3>
      <dl class="kv">
        <dt>Canonical hash matches payload</dt><dd>${checkOk(r.hash.valid)}</dd>
        <dt>Ed25519 signature</dt><dd>${checkOk(r.signature.valid)}</dd>
        <dt>Signer</dt><dd><code>${escapeHtml(r.signature.signer ?? '—')}</code></dd>
        <dt>Trusted seller key</dt><dd>${r.signature.trusted ? '<span class="pill ok">yes</span>' : '<span class="pill neutral">no (unrecognised key)</span>'}</dd>
      </dl>
    </section>
    <section>
      <h3>On-chain re-check</h3>
      <p>${r.onchain.valid ? '<span class="pill ok">payment re-verified against Stellar testnet</span>' : `<span class="pill fail">${escapeHtml(r.onchain.code ?? 'failed')}</span> ${escapeHtml(r.onchain.detail ?? '')}`}</p>
      ${evidenceHtml}
    </section>
  </div>
  <h3>Checks performed</h3>
  ${checks}
  ${payloadJson ? `<details><summary>Receipt JSON</summary><pre class="json">${escapeHtml(payloadJson)}</pre></details>` : ''}
</div>`;
}

export function renderVerifyPage(config: AppConfig, initialReceiptParam: string, report: VerifyReport | null): string {
  const clientConfig = {
    signer: config.signer.publicKey(),
    payTo: config.payTo,
    assetContract: config.asset.contractId,
    explorer: EXPLORER,
  };
  const body = `
<section class="hero narrow">
  <p class="eyebrow">Public verifier</p>
  <h1>Verify an x402 receipt</h1>
  <p class="lede">Paste a receipt (JSON, or the base64url value from the receipt link). The verifier recomputes the canonical hash, checks the Ed25519 signature, and re-reads the payment transaction from Stellar testnet: status, SEP-41 transfer to the quoted pay-to, asset contract, amount and time window.</p>
</section>
<section class="panel">
  <form id="verify-form" class="verify-form">
    <label for="receipt-input">Receipt (JSON or base64url)</label>
    <textarea id="receipt-input" name="receipt" rows="8" spellcheck="false" placeholder='{"payload":{...},"payloadHash":"...","signature":{...}}'>${escapeHtml(initialReceiptParam)}</textarea>
    <div class="buttons">
      <button class="button" type="submit">Verify receipt</button>
      <button class="button ghost" type="button" id="clear-verify">Clear</button>
      <span class="hint" id="verify-status"></span>
    </div>
  </form>
  <div id="verify-result">${report ? renderVerifyReport(report) : ''}</div>
</section>`;
  return shell('Verify receipt · x402 PayLedger', 'verify', body, clientConfig, ['/static/verify.js']);
}

export function renderNotFoundPage(message: string): string {
  return shell(
    'Not found · x402 PayLedger',
    'receipts',
    `<section class="hero narrow"><p class="eyebrow">404</p><h1>${escapeHtml(message)}</h1><p class="lede"><a href="/">Back to receipts</a></p></section>`,
    {},
    [],
  );
}
