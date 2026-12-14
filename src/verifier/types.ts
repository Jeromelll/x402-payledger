/** Wire shapes returned by Stellar RPC, kept loose so fixtures can be fed in directly. */
export interface RawTxRecord {
  txHash: string;
  status: string; // "SUCCESS" | "FAILED" | "NOT_FOUND"
  ledger: number;
  /** Ledger close time, unix seconds (RPC returns it as a string). */
  createdAt: string | number;
  envelopeXdr?: string;
  resultXdr?: string;
  resultMetaXdr?: string;
  events?: {
    contractEventsXdr?: string[][];
    transactionEventsXdr?: string[];
  };
}

export interface RawEventRow {
  type: string;
  ledger: number;
  ledgerClosedAt?: string;
  contractId?: string;
  id?: string;
  txHash?: string;
  topic?: string[];
  value?: string;
}

export interface ChainReader {
  getTransaction(hash: string): Promise<RawTxRecord>;
  /** Contract events emitted in [startLedger, endLedger] for one contract, all pages. */
  getContractEvents(params: {
    startLedger: number;
    endLedger?: number;
    contractId: string;
    limit?: number;
    maxPages?: number;
  }): Promise<RawEventRow[]>;
}

/** A contract event pulled out of a transaction, normalized across RPC shapes. */
export interface ChainEvent {
  contractId: string | null;
  type: string;
  topics: unknown[];
  data: unknown;
  eventId?: string;
}

export interface ChainTx {
  txHash: string;
  status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
  ledger: number;
  closedAt: Date | null;
  sourceAccount?: string;
  events: ChainEvent[];
}

export type FailureCode =
  | 'invalid_tx_hash'
  | 'tx_not_found'
  | 'tx_failed'
  | 'outside_window'
  | 'no_transfer_event'
  | 'asset_mismatch'
  | 'recipient_mismatch'
  | 'payer_mismatch'
  | 'malformed_event'
  | 'amount_short'
  | 'rpc_error';

export interface Check {
  id: string;
  label: string;
  ok: boolean;
  expected?: string;
  actual?: string;
}

export interface MatchedTransfer {
  from: string;
  to: string;
  amount: string; // base units, decimal string
  assetContractId: string;
  eventId?: string;
}

export interface PaymentEvidence {
  txHash: string;
  ledger: number;
  closedAt: string; // ISO-8601 UTC
  payer: string;
  payTo: string;
  assetContractId: string;
  /** Total of qualifying transfers, base units as a decimal string. */
  amount: string;
  transfers: MatchedTransfer[];
}

export interface PaymentRequest {
  txHash: string;
  /** Quoted price in asset base units (7 decimals). */
  priceBaseUnits: bigint;
  assetContractId: string;
  /** Classic asset label the quote is denominated in, e.g. "TUSDC:G...". Optional cross-check. */
  assetLabel?: string;
  payTo: string;
  windowStart: Date;
  windowEnd: Date;
  /** Optional: require the transfer to come from this account. */
  from?: string;
}

export type VerifyResult =
  | { valid: true; checks: Check[]; evidence: PaymentEvidence }
  | { valid: false; code: FailureCode; detail: string; checks: Check[] };
