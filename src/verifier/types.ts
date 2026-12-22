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

export type VerificationSource = 'rpc' | 'horizon';

export interface HorizonOperationParameter {
  value: string;
  type?: string;
}

export interface HorizonOperation {
  id?: string;
  type: string;
  transaction_successful?: boolean;
  source_account?: string;
  function?: string;
  parameters?: HorizonOperationParameter[];
  asset_balance_changes?: Array<Record<string, unknown>>;
}

export interface HorizonEffect {
  id?: string;
  type: string;
  account?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
  operation_id?: string;
  _links?: { operation?: { href?: string } };
}

export interface HorizonTransactionRecord {
  id?: string;
  hash: string;
  successful: boolean;
  ledger: number;
  created_at: string;
  source_account?: string;
}

/** Raw Horizon payloads for one transaction, used only when RPC reports NOT_FOUND. */
export interface HorizonTxEvidence {
  transaction: HorizonTransactionRecord;
  operations: HorizonOperation[];
  effects: HorizonEffect[];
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
  /**
   * Horizon fallback, consulted only when RPC getTransaction returns NOT_FOUND.
   * Returns null when Horizon has no such transaction (definitive not found);
   * throws on transport/HTTP/parse failures so they are not mistaken for NOT_FOUND.
   */
  getHorizonTransaction?(hash: string): Promise<HorizonTxEvidence | null>;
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
  /** Where the transaction facts came from. */
  source: VerificationSource;
  /** Present only for the Horizon fallback path. */
  horizon?: HorizonTxEvidence;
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
  /** RPC getTransaction, or Horizon fallback when RPC had aged out the tx. */
  source: VerificationSource;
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
  | { valid: true; source: VerificationSource; checks: Check[]; evidence: PaymentEvidence }
  | { valid: false; source?: VerificationSource; code: FailureCode; detail: string; checks: Check[] };
