import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';

/** A contract event after XDR decoding, with plain JS values. */
export interface DecodedContractEvent {
  /** Contract that emitted the event (C...). */
  contractId: string | null;
  /** ContractEventType name: "contract" | "system" | "diagnostic". */
  type: string;
  /** Topics decoded with scValToNative: Symbol -> string, Address -> G.../C..., i128 -> bigint. */
  topics: unknown[];
  /** Event body decoded with scValToNative. */
  data: unknown;
}

function callOrProp<T>(obj: unknown, key: string): T | undefined {
  const value = (obj as Record<string, unknown> | undefined)?.[key];
  return typeof value === 'function' ? (value as () => T).call(obj) : (value as T);
}

function contractIdToString(contractId: unknown): string | null {
  if (contractId === null || contractId === undefined) return null;
  if (typeof contractId === 'string') return contractId;
  // stellar-sdk exposes ContractId as { type, value: Uint8Array(32) };
  const value = (contractId as { value?: Uint8Array }).value;
  if (value instanceof Uint8Array) return StrKey.encodeContract(Buffer.from(value));
  throw new Error('unsupported contract id representation');
}

/**
 * Decode one base64 `ContractEvent` XDR (as returned in
 * getTransaction().events.contractEventsXdr).
 */
export function decodeContractEvent(xdrBase64: string): DecodedContractEvent {
  const ev = xdr.ContractEvent.fromXDR(xdrBase64, 'base64') as unknown as {
    type?: { name?: string } | (() => { name?: string });
    contractId?: unknown;
    body?: unknown;
  };
  const typeObj = callOrProp<{ name?: string }>(ev, 'type');
  const typeName = typeObj?.name ?? 'unknown';

  const body = (ev.body as { v0?: unknown } | undefined)?.v0 as
    | { topics?: unknown; topic?: unknown; data?: unknown }
    | undefined;
  if (!body) throw new Error('contract event has no v0 body');
  const rawTopics = (callOrProp<unknown[]>(body, 'topics') ?? callOrProp<unknown[]>(body, 'topic') ?? []) as unknown[];
  const rawData = callOrProp<unknown>(body, 'data');

  return {
    contractId: contractIdToString(callOrProp<unknown>(ev, 'contractId') ?? null),
    type: typeName,
    topics: rawTopics.map((t) => scValToNative(t as xdr.ScVal)),
    data: rawData === undefined ? undefined : scValToNative(rawData as xdr.ScVal),
  };
}

/** Decode one base64 ScVal (e.g. a Horizon operation parameter) to a plain JS value. */
export function decodeScValBase64(value: string): unknown {
  return scValToNative(xdr.ScVal.fromXDR(value, 'base64'));
}

/** One row of an RPC `getEvents` response. */
export interface GetEventsRow {
  type: string;
  ledger: number;
  ledgerClosedAt?: string;
  contractId?: string;
  id?: string;
  txHash?: string;
  topic?: string[];
  value?: string;
}

/** Decode a `getEvents` row into the same shape as `decodeContractEvent`. */
export function decodeGetEventsRow(row: GetEventsRow): DecodedContractEvent {
  return {
    contractId: row.contractId ?? null,
    type: row.type,
    topics: (row.topic ?? []).map((t) => scValToNative(xdr.ScVal.fromXDR(t, 'base64'))),
    data: row.value === undefined ? undefined : scValToNative(xdr.ScVal.fromXDR(row.value, 'base64')),
  };
}
