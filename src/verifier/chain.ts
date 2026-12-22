import { TransactionBuilder } from '@stellar/stellar-sdk';
import { DEFAULT_TESTNET_HORIZON_URL, NETWORK_PASSPHRASE } from '../stellar/assets.js';
import { decodeContractEvent, decodeGetEventsRow } from './decode.js';
import type {
  ChainEvent,
  ChainReader,
  ChainTx,
  HorizonEffect,
  HorizonOperation,
  HorizonTransactionRecord,
  HorizonTxEvidence,
  RawEventRow,
  RawTxRecord,
} from './types.js';

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

const HEX64 = /^[0-9a-f]{64}$/i;

export function isValidTxHash(hash: string): boolean {
  return HEX64.test(hash);
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

async function fetchHorizonJson<T>(url: string, what: string): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json' } });
  } catch (err) {
    throw new RpcError(`Horizon ${what}: cannot reach ${url}: ${(err as Error).message}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new RpcError(`Horizon ${what}: HTTP ${res.status}`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new RpcError(`Horizon ${what}: response is not valid JSON`);
  }
}

interface HorizonPage<T> {
  _embedded?: { records?: T[] };
  _links?: { next?: { href?: string } };
}

async function fetchHorizonRecords<T>(
  horizonUrl: string,
  path: string,
  what: string,
  limit = 200,
  maxPages = 20,
): Promise<T[]> {
  const baseOrigin = new URL(horizonUrl).origin;
  let url: string | null = `${horizonUrl}${path}`;
  const out: T[] = [];
  for (let page = 0; page < maxPages && url !== null; page++) {
    const json = await fetchHorizonJson<HorizonPage<T>>(url, what);
    if (json === null) throw new RpcError(`Horizon ${what}: HTTP 404 for an existing transaction`);
    const records = json._embedded?.records;
    if (!Array.isArray(records)) throw new RpcError(`Horizon ${what}: response has no _embedded.records`);
    out.push(...records);
    if (records.length < limit) break;
    const next = json._links?.next?.href;
    if (!next || next === url) break;
    let parsed: URL;
    try {
      parsed = new URL(next, horizonUrl);
    } catch {
      throw new RpcError(`Horizon ${what}: invalid next-page link`);
    }
    if (parsed.origin !== baseOrigin) {
      throw new RpcError(`Horizon ${what}: refusing cross-origin next-page link`);
    }
    url = parsed.toString();
  }
  return out;
}

/** Stellar RPC client over plain JSON-RPC (testnet by default), with a Horizon fallback. */
export function createRpcReader(
  rpcUrl: string,
  horizonUrl: string = DEFAULT_TESTNET_HORIZON_URL,
): ChainReader {
  async function rpc<T>(method: string, params: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
    } catch (err) {
      throw new RpcError(`cannot reach ${rpcUrl}: ${(err as Error).message}`);
    }
    if (!res.ok) throw new RpcError(`${method}: HTTP ${res.status}`);
    const json = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
    if (json.error) {
      throw new RpcError(`${method}: ${json.error.message ?? 'RPC error'}`, json.error.code);
    }
    if (json.result === undefined) throw new RpcError(`${method}: empty result`);
    return json.result;
  }

  const horizon = trimSlash(horizonUrl);

  return {
    getTransaction(hash: string): Promise<RawTxRecord> {
      return rpc<RawTxRecord>('getTransaction', { hash });
    },

    async getContractEvents({ startLedger, endLedger, contractId, limit = 100, maxPages = 20 }) {
      const out: RawEventRow[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < maxPages; page++) {
        const params: Record<string, unknown> = {
          startLedger,
          filters: [{ type: 'contract', contractIds: [contractId] }],
          pagination: cursor ? { cursor, limit } : { limit },
        };
        const result = await rpc<{
          events?: RawEventRow[];
          cursor?: string;
        }>('getEvents', params);
        const events = result.events ?? [];
        for (const ev of events) {
          if (endLedger !== undefined && ev.ledger > endLedger) return out;
          out.push(ev);
        }
        if (events.length < limit) return out;
        if (!result.cursor || result.cursor === cursor) return out;
        cursor = result.cursor;
      }
      return out;
    },

    async getHorizonTransaction(hash: string): Promise<HorizonTxEvidence | null> {
      const encoded = encodeURIComponent(hash);
      const tx = await fetchHorizonJson<HorizonTransactionRecord>(
        `${horizon}/transactions/${encoded}`,
        'transaction',
      );
      if (tx === null) return null;
      if (!tx || typeof tx.hash !== 'string' || tx.hash.toLowerCase() !== hash.toLowerCase()) {
        throw new RpcError(`Horizon transaction: hash mismatch for ${hash}`);
      }
      if (
        typeof tx.successful !== 'boolean' ||
        !Number.isInteger(tx.ledger) ||
        typeof tx.created_at !== 'string'
      ) {
        throw new RpcError(`Horizon transaction ${hash}: missing successful/ledger/created_at`);
      }
      const operations = await fetchHorizonRecords<HorizonOperation>(
        horizon,
        `/transactions/${encoded}/operations?limit=200`,
        'operations',
      );
      const effects = await fetchHorizonRecords<HorizonEffect>(
        horizon,
        `/transactions/${encoded}/effects?limit=200`,
        'effects',
      );
      return { transaction: tx, operations, effects };
    },
  };
}

function txSourceAccount(envelopeXdr: string | undefined): string | undefined {
  if (!envelopeXdr) return undefined;
  try {
    const tx = TransactionBuilder.fromXDR(envelopeXdr, NETWORK_PASSPHRASE);
    return 'source' in tx && typeof tx.source === 'string' ? tx.source : undefined;
  } catch {
    return undefined;
  }
}

function toChainEvent(e: {
  contractId: string | null;
  type: string;
  topics: unknown[];
  data: unknown;
  eventId?: string;
}): ChainEvent {
  return {
    contractId: e.contractId,
    type: e.type,
    topics: e.topics,
    data: e.data,
    ...(e.eventId ? { eventId: e.eventId } : {}),
  };
}

/**
 * Load a transaction and the contract events it emitted.
 *
 * Per-transaction `events.contractEventsXdr` is the primary source. If the RPC
 * node does not populate it, fall back to `getEvents` over the transaction's
 * ledger, filtered by contract id and matched on txHash.
 *
 * Stellar testnet RPC only retains ~7 days of ledgers. When `getTransaction`
 * answers NOT_FOUND (and only then — transport/RPC errors still surface as
 * rpc_error), ask Horizon for the transaction, operations and effects. Horizon
 * does not carry the raw SEP-41 contract event XDR; the evaluator labels that
 * gap explicitly instead of pretending it has the event.
 */
export async function loadChainTx(
  reader: ChainReader,
  txHash: string,
  assetContractId: string,
): Promise<ChainTx> {
  const raw = await reader.getTransaction(txHash);
  const status = raw.status === 'SUCCESS' || raw.status === 'FAILED' ? raw.status : 'NOT_FOUND';
  if (status === 'NOT_FOUND') {
    if (reader.getHorizonTransaction) {
      const horizon = await reader.getHorizonTransaction(txHash);
      if (horizon) {
        const closedMs = Date.parse(horizon.transaction.created_at);
        const closedAt = Number.isFinite(closedMs) ? new Date(closedMs) : null;
        const tx: ChainTx = {
          txHash,
          status: horizon.transaction.successful ? 'SUCCESS' : 'FAILED',
          ledger: horizon.transaction.ledger,
          closedAt,
          events: [],
          source: 'horizon',
          horizon,
        };
        if (horizon.transaction.source_account) tx.sourceAccount = horizon.transaction.source_account;
        return tx;
      }
    }
    return { txHash, status: 'NOT_FOUND', ledger: 0, closedAt: null, events: [], source: 'rpc' };
  }
  const createdAtNum = Number(raw.createdAt);
  const closedAt = Number.isFinite(createdAtNum) && createdAtNum > 0 ? new Date(createdAtNum * 1000) : null;

  let events: ChainEvent[] = [];
  for (const group of raw.events?.contractEventsXdr ?? []) {
    for (const b64 of group) {
      const decoded = decodeContractEvent(b64);
      events.push(toChainEvent(decoded));
    }
  }

  if (events.length === 0 && status === 'SUCCESS') {
    const rows = await reader.getContractEvents({
      startLedger: raw.ledger,
      endLedger: raw.ledger,
      contractId: assetContractId,
    });
    events = rows
      .filter((r) => r.txHash === txHash)
      .map((r) => {
        const decoded = decodeGetEventsRow(r);
        return toChainEvent({ ...decoded, eventId: r.id });
      });
  }

  const tx: ChainTx = {
    txHash,
    status,
    ledger: raw.ledger,
    closedAt,
    events,
    source: 'rpc',
  };
  const source = txSourceAccount(raw.envelopeXdr);
  if (source) tx.sourceAccount = source;
  return tx;
}
