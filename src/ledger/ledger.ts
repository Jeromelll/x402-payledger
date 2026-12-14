import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SignedReceipt } from '../receipt/receipt.js';

export class DuplicatePaymentError extends Error {
  constructor(readonly txHash: string) {
    super(`transaction ${txHash} already has a receipt`);
    this.name = 'DuplicatePaymentError';
  }
}

/** One stored receipt row, as returned by the ledger API. */
export interface LedgerEntry {
  id: string;
  txHash: string;
  ledger: number;
  closedAt: string;
  payer: string;
  payTo: string;
  assetContractId: string;
  assetCode: string;
  assetIssuer: string | null;
  decimals: number;
  /** Base units, decimal string. */
  amount: string;
  amountDisplay: string;
  priceQuoted: string;
  endpoint: string;
  requestId: string;
  issuedAt: string;
  signer: string;
  signature: string;
  recordedAt: string;
  receipt: SignedReceipt;
}

export interface LedgerFilter {
  payer?: string;
  payTo?: string;
  endpoint?: string;
  asset?: string; // asset contract id or code
  txHash?: string;
  /** closedAt >= from (ISO date or datetime) */
  from?: string;
  /** closedAt <= to (ISO date or datetime) */
  to?: string;
  limit?: number;
  offset?: number;
}

export interface LedgerTotals {
  count: number;
  payers: number;
  assets: Array<{ assetContractId: string; assetCode: string; count: number; amount: string }>;
  endpoints: Array<{ endpoint: string; assetContractId: string; count: number; amount: string }>;
  firstClosedAt: string | null;
  lastClosedAt: string | null;
}

interface Row {
  id: string;
  tx_hash: string;
  ledger: number;
  closed_at: string;
  payer: string;
  pay_to: string;
  asset_contract: string;
  asset_code: string;
  asset_issuer: string | null;
  decimals: number;
  amount: string;
  amount_display: string;
  price_quoted: string;
  endpoint: string;
  request_id: string;
  issued_at: string;
  signer: string;
  signature: string;
  receipt_json: string;
  recorded_at: string;
}

function toEntry(row: Row): LedgerEntry {
  return {
    id: row.id,
    txHash: row.tx_hash,
    ledger: row.ledger,
    closedAt: row.closed_at,
    payer: row.payer,
    payTo: row.pay_to,
    assetContractId: row.asset_contract,
    assetCode: row.asset_code,
    assetIssuer: row.asset_issuer,
    decimals: row.decimals,
    amount: row.amount,
    amountDisplay: row.amount_display,
    priceQuoted: row.price_quoted,
    endpoint: row.endpoint,
    requestId: row.request_id,
    issuedAt: row.issued_at,
    signer: row.signer,
    signature: row.signature,
    recordedAt: row.recorded_at,
    receipt: JSON.parse(row.receipt_json) as SignedReceipt,
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS receipts (
  id              TEXT PRIMARY KEY,
  tx_hash         TEXT NOT NULL UNIQUE,
  ledger          INTEGER NOT NULL,
  closed_at       TEXT NOT NULL,
  payer           TEXT NOT NULL,
  pay_to          TEXT NOT NULL,
  asset_contract  TEXT NOT NULL,
  asset_code      TEXT NOT NULL,
  asset_issuer    TEXT,
  decimals        INTEGER NOT NULL,
  amount          TEXT NOT NULL,
  amount_display  TEXT NOT NULL,
  price_quoted    TEXT NOT NULL,
  endpoint        TEXT NOT NULL,
  request_id      TEXT NOT NULL,
  issued_at       TEXT NOT NULL,
  signer          TEXT NOT NULL,
  signature       TEXT NOT NULL,
  receipt_json    TEXT NOT NULL,
  recorded_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipts_closed_at ON receipts(closed_at);
CREATE INDEX IF NOT EXISTS idx_receipts_payer ON receipts(payer);
CREATE INDEX IF NOT EXISTS idx_receipts_endpoint ON receipts(endpoint);
CREATE INDEX IF NOT EXISTS idx_receipts_asset ON receipts(asset_contract);
`;

function normalizeBound(value: string, edge: 'start' | 'end'): string {
  // Date-only bounds cover the whole day.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return edge === 'start' ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error(`invalid date bound: ${value}`);
  return d.toISOString();
}

/** SQLite-backed receipt ledger. */
export class Ledger {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /** Store a signed receipt. Throws DuplicatePaymentError on tx hash reuse. */
  record(receipt: SignedReceipt, recordedAt = new Date().toISOString()): LedgerEntry {
    const p = receipt.payload;
    const existingTx = this.findByTxHash(p.txHash);
    if (existingTx) throw new DuplicatePaymentError(p.txHash);
    const stmt = this.db.prepare(`
      INSERT INTO receipts (
        id, tx_hash, ledger, closed_at, payer, pay_to, asset_contract, asset_code, asset_issuer,
        decimals, amount, amount_display, price_quoted, endpoint, request_id, issued_at,
        signer, signature, receipt_json, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    try {
      stmt.run(
        receipt.payloadHash,
        p.txHash,
        p.ledger,
        p.closedAt,
        p.payer,
        p.payTo,
        p.assetContractId,
        p.assetCode,
        p.assetIssuer,
        p.decimals,
        p.amount,
        p.amountDisplay,
        p.priceQuoted,
        p.endpoint,
        p.requestId,
        p.issuedAt,
        receipt.signature.publicKey,
        receipt.signature.value,
        JSON.stringify(receipt),
        recordedAt,
      );
    } catch (err) {
      if (err instanceof Error && /UNIQUE constraint failed/.test(err.message)) {
        throw new DuplicatePaymentError(p.txHash);
      }
      throw err;
    }
    return this.get(receipt.payloadHash)!;
  }

  private where(filter: LedgerFilter): { sql: string; params: string[] } {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter.payer) {
      clauses.push('payer = ?');
      params.push(filter.payer);
    }
    if (filter.payTo) {
      clauses.push('pay_to = ?');
      params.push(filter.payTo);
    }
    if (filter.endpoint) {
      clauses.push('endpoint = ?');
      params.push(filter.endpoint);
    }
    if (filter.asset) {
      clauses.push('(asset_contract = ? OR asset_code = ?)');
      params.push(filter.asset, filter.asset);
    }
    if (filter.txHash) {
      clauses.push('tx_hash = ?');
      params.push(filter.txHash.toLowerCase());
    }
    if (filter.from) {
      clauses.push('closed_at >= ?');
      params.push(normalizeBound(filter.from, 'start'));
    }
    if (filter.to) {
      clauses.push('closed_at <= ?');
      params.push(normalizeBound(filter.to, 'end'));
    }
    return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
  }

  /** List receipts, newest ledger first. */
  list(filter: LedgerFilter = {}): { total: number; count: number; receipts: LedgerEntry[] } {
    const { sql, params } = this.where(filter);
    const totalRow = this.db.prepare(`SELECT COUNT(*) AS n FROM receipts ${sql}`).get(...params) as { n: number };
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 1000);
    const offset = Math.max(filter.offset ?? 0, 0);
    const rows = this.db
      .prepare(`SELECT * FROM receipts ${sql} ORDER BY ledger DESC, id ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as Row[];
    return { total: totalRow.n, count: rows.length, receipts: rows.map(toEntry) };
  }

  /** All matching receipts, for exports (no pagination). */
  all(filter: LedgerFilter = {}): LedgerEntry[] {
    const { sql, params } = this.where(filter);
    const rows = this.db
      .prepare(`SELECT * FROM receipts ${sql} ORDER BY ledger ASC, id ASC`)
      .all(...params) as unknown as Row[];
    return rows.map(toEntry);
  }

  get(idOrHash: string): LedgerEntry | null {
    const row = this.db
      .prepare('SELECT * FROM receipts WHERE id = ? OR tx_hash = ? LIMIT 1')
      .get(idOrHash, idOrHash.toLowerCase()) as unknown as Row | undefined;
    return row ? toEntry(row) : null;
  }

  findByTxHash(txHash: string): LedgerEntry | null {
    const row = this.db
      .prepare('SELECT * FROM receipts WHERE tx_hash = ? LIMIT 1')
      .get(txHash.toLowerCase()) as unknown as Row | undefined;
    return row ? toEntry(row) : null;
  }

  /** Totals per asset and per endpoint, computed in integer base units. */
  summary(filter: LedgerFilter = {}): LedgerTotals {
    const entries = this.all(filter);
    const assets = new Map<string, { assetContractId: string; assetCode: string; count: number; amount: bigint }>();
    const endpoints = new Map<string, { endpoint: string; assetContractId: string; count: number; amount: bigint }>();
    const payers = new Set<string>();
    let first: string | null = null;
    let last: string | null = null;
    for (const e of entries) {
      payers.add(e.payer);
      if (first === null || e.closedAt < first) first = e.closedAt;
      if (last === null || e.closedAt > last) last = e.closedAt;
      const a = assets.get(e.assetContractId) ?? {
        assetContractId: e.assetContractId,
        assetCode: e.assetCode,
        count: 0,
        amount: 0n,
      };
      a.count += 1;
      a.amount += BigInt(e.amount);
      assets.set(e.assetContractId, a);
      const ek = `${e.endpoint}\u0000${e.assetContractId}`;
      const ep = endpoints.get(ek) ?? {
        endpoint: e.endpoint,
        assetContractId: e.assetContractId,
        count: 0,
        amount: 0n,
      };
      ep.count += 1;
      ep.amount += BigInt(e.amount);
      endpoints.set(ek, ep);
    }
    return {
      count: entries.length,
      payers: payers.size,
      assets: [...assets.values()].map((a) => ({ ...a, amount: a.amount.toString() })),
      endpoints: [...endpoints.values()].map((e) => ({ ...e, amount: e.amount.toString() })),
      firstClosedAt: first,
      lastClosedAt: last,
    };
  }

  /** Receipts of one payment transaction, used by the middleware for replay checks. */
  hasTxHash(txHash: string): boolean {
    return this.findByTxHash(txHash) !== null;
  }
}

const CSV_COLUMNS = [
  'receipt_id',
  'tx_hash',
  'ledger',
  'closed_at',
  'issued_at',
  'payer',
  'pay_to',
  'asset_code',
  'asset_contract',
  'amount_base_units',
  'amount_display',
  'price_quoted_base_units',
  'endpoint',
  'request_id',
  'signer',
  'signature',
] as const;

function csvCell(value: string | number | null): string {
  const s = value === null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with a header row. Amounts stay exact (no float formatting). */
export function toCsv(entries: LedgerEntry[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const e of entries) {
    const row: Array<string | number | null> = [
      e.id,
      e.txHash,
      e.ledger,
      e.closedAt,
      e.issuedAt,
      e.payer,
      e.payTo,
      e.assetCode,
      e.assetContractId,
      e.amount,
      e.amountDisplay,
      e.priceQuoted,
      e.endpoint,
      e.requestId,
      e.signer,
      e.signature,
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}
