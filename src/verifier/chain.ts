import { TransactionBuilder } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from '../stellar/assets.js';
import { decodeContractEvent, decodeGetEventsRow } from './decode.js';
import type { ChainEvent, ChainReader, ChainTx, RawEventRow, RawTxRecord } from './types.js';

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

/** Stellar RPC client over plain JSON-RPC (testnet by default). */
export function createRpcReader(rpcUrl: string): ChainReader {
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
 */
export async function loadChainTx(
  reader: ChainReader,
  txHash: string,
  assetContractId: string,
): Promise<ChainTx> {
  const raw = await reader.getTransaction(txHash);
  const status = raw.status === 'SUCCESS' || raw.status === 'FAILED' ? raw.status : 'NOT_FOUND';
  if (status === 'NOT_FOUND') {
    return { txHash, status: 'NOT_FOUND', ledger: 0, closedAt: null, events: [] };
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
  };
  const source = txSourceAccount(raw.envelopeXdr);
  if (source) tx.sourceAccount = source;
  return tx;
}
