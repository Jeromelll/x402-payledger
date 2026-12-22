import { toBaseUnits } from '../stellar/assets.js';
import { loadChainTx, isValidTxHash, RpcError } from './chain.js';
import { decodeScValBase64 } from './decode.js';
import type {
  ChainEvent,
  ChainReader,
  ChainTx,
  Check,
  FailureCode,
  HorizonEffect,
  HorizonOperation,
  MatchedTransfer,
  PaymentEvidence,
  PaymentRequest,
  VerificationSource,
  VerifyResult,
} from './types.js';

const G_ADDRESS = /^G[A-Z2-7]{55}$/;
const C_ADDRESS = /^C[A-Z2-7]{55}$/;

interface ParsedTransfer {
  contractId: string;
  from: string;
  to: string;
  /**
   * topic[3] of the event. Since protocol 23 the SAC puts the classic asset
   * label ("CODE:ISSUER" or "native") here; older events and custom SEP-41
   * tokens carry the token contract address (C...). May be absent.
   */
  assetLabel: string | null;
  amount: bigint;
  eventId?: string;
}

type TransferParse = { kind: 'not_transfer' } | { kind: 'malformed'; reason: string } | { kind: 'transfer'; transfer: ParsedTransfer };

/**
 * SEP-41 transfer event shape (Stellar Asset Contract):
 *   topic[0] = Symbol("transfer")
 *   topic[1] = from address
 *   topic[2] = to address
 *   topic[3] = asset contract address (SAC only)
 *   data     = i128 amount
 */
export function parseTransferEvent(ev: ChainEvent): TransferParse {
  if (ev.type !== 'contract') return { kind: 'not_transfer' };
  const [t0, t1, t2, t3] = ev.topics;
  if (t0 !== 'transfer') return { kind: 'not_transfer' };
  if (typeof t1 !== 'string' || typeof t2 !== 'string') {
    return { kind: 'malformed', reason: 'transfer event is missing from/to topics' };
  }
  if (!G_ADDRESS.test(t1) || !G_ADDRESS.test(t2)) {
    return { kind: 'malformed', reason: 'transfer from/to topics are not Stellar account addresses' };
  }
  if (typeof ev.data !== 'bigint') {
    return { kind: 'malformed', reason: `transfer amount is not an integer (${typeof ev.data})` };
  }
  if (ev.data < 0n) {
    return { kind: 'malformed', reason: 'transfer amount is negative' };
  }
  const assetLabel = typeof t3 === 'string' && t3 !== '' ? t3 : null;
  // The emitting contract is the authoritative asset identifier: the Stellar
  // protocol records which contract emitted the event, so a transfer event
  // emitted by the expected SAC is a real transfer of that asset.
  const contractId = ev.contractId ?? (assetLabel && C_ADDRESS.test(assetLabel) ? assetLabel : '');
  return {
    kind: 'transfer',
    transfer: {
      contractId,
      from: t1,
      to: t2,
      assetLabel,
      amount: ev.data,
      ...(ev.eventId ? { eventId: ev.eventId } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Horizon fallback parsing
//
// Horizon does not return the raw ContractEvent XDR. It does return:
//  - operations: invoke_host_function with ScVal parameters
//      [contractId, "transfer", from, to, amount]
//  - effects: account_debited / account_credited with account, asset and amount
//
// A fallback transfer is accepted only when both agree: the operation invoked
// the quoted SAC contract's `transfer(from, to, amount)` and the effects show
// the matching debit of `from` and credit of `to` for that asset and amount.
// Classic payments have effects but no contract invocation, so they do not pass.
// ---------------------------------------------------------------------------

interface HorizonTransferOperation {
  contractId: string;
  from: string;
  to: string;
  amount: bigint;
  operationId: string | null;
}

type HorizonOperationParse =
  | { kind: 'not_transfer' }
  | { kind: 'malformed'; reason: string }
  | { kind: 'transfer'; transfer: HorizonTransferOperation };

function parseHorizonTransferOperation(op: HorizonOperation): HorizonOperationParse {
  if (op.type !== 'invoke_host_function') return { kind: 'not_transfer' };
  if (op.function && !/InvokeContract/i.test(op.function)) return { kind: 'not_transfer' };
  const params = op.parameters ?? [];
  if (params.length < 5) return { kind: 'not_transfer' };
  const values: unknown[] = [];
  try {
    for (const p of params.slice(0, 5)) {
      if (typeof p.value !== 'string') {
        return { kind: 'malformed', reason: 'Horizon operation parameter is missing a base64 value' };
      }
      values.push(decodeScValBase64(p.value));
    }
  } catch (err) {
    return { kind: 'malformed', reason: `cannot decode Horizon operation parameters: ${(err as Error).message}` };
  }
  const [contractId, fn, from, to, amount] = values;
  if (typeof contractId !== 'string' || !C_ADDRESS.test(contractId)) {
    return { kind: 'malformed', reason: 'Horizon invoke_host_function parameter 0 is not a contract address' };
  }
  if (fn !== 'transfer') return { kind: 'not_transfer' };
  if (typeof from !== 'string' || !G_ADDRESS.test(from) || typeof to !== 'string' || !G_ADDRESS.test(to)) {
    return { kind: 'malformed', reason: 'Horizon transfer parameters are not Stellar account addresses' };
  }
  if (typeof amount !== 'bigint' || amount < 0n) {
    return { kind: 'malformed', reason: 'Horizon transfer amount is not a non-negative integer' };
  }
  return {
    kind: 'transfer',
    transfer: { contractId, from, to, amount, operationId: op.id ?? null },
  };
}

function horizonAssetLabel(asset: {
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
}): string | null {
  if (asset.asset_type === 'native') return 'native';
  if (asset.asset_code && asset.asset_issuer) return `${asset.asset_code}:${asset.asset_issuer}`;
  return null;
}

function effectOperationId(effect: HorizonEffect): string | null {
  if (typeof effect.operation_id === 'string' && effect.operation_id !== '') return effect.operation_id;
  const href = effect._links?.operation?.href;
  if (typeof href === 'string' && href !== '') {
    const match = href.match(/\/operations\/([^/?#]+)/);
    if (match) return match[1]!;
  }
  return null;
}

function parseHorizonAmount(raw: string | undefined): bigint | null {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    return toBaseUnits(raw, 7);
  } catch {
    return null;
  }
}

type Corroboration = { ok: true; assetLabel: string } | { ok: false; reason: string };

function corroborateHorizonTransfer(transfer: HorizonTransferOperation, effects: HorizonEffect[]): Corroboration {
  if (transfer.operationId === null) {
    return { ok: false, reason: 'Horizon transfer operation has no id to match against effects' };
  }
  const related = effects.filter((e) => effectOperationId(e) === transfer.operationId);
  const debits = related.filter((e) => e.type === 'account_debited' && e.account === transfer.from);
  const credits = related.filter((e) => e.type === 'account_credited' && e.account === transfer.to);
  for (const debit of debits) {
    const debitLabel = horizonAssetLabel(debit);
    const debitAmount = parseHorizonAmount(debit.amount);
    if (debitLabel === null || debitAmount === null || debitAmount !== transfer.amount) continue;
    for (const credit of credits) {
      const creditLabel = horizonAssetLabel(credit);
      const creditAmount = parseHorizonAmount(credit.amount);
      if (creditLabel === debitLabel && creditAmount === debitAmount) {
        return { ok: true, assetLabel: debitLabel };
      }
    }
  }
  return {
    ok: false,
    reason:
      `Horizon effects do not show account_debited ${transfer.from} and account_credited ${transfer.to} ` +
      `for ${transfer.amount.toString()} base units`,
  };
}

/**
 * Pure verdict over an already-loaded transaction. No network access, so the
 * unit tests can run it against captured testnet fixtures.
 */
export function evaluatePayment(tx: ChainTx | null, req: PaymentRequest): VerifyResult {
  const checks: Check[] = [];
  const price = req.priceBaseUnits.toString();

  if (tx === null) {
    return {
      valid: false,
      code: 'tx_not_found',
      detail: 'transaction was not found on chain',
      checks: [{ id: 'tx_status', label: 'Transaction exists and succeeded', ok: false, actual: 'not found' }],
    };
  }

  const source: VerificationSource = tx.source;
  const horizonFallback = source === 'horizon';

  const statusCheck: Check = {
    id: 'tx_status',
    label: horizonFallback
      ? 'Transaction exists and succeeded on chain (Horizon fallback)'
      : 'Transaction exists and succeeded on chain',
    ok: tx.status === 'SUCCESS',
    expected: 'SUCCESS',
    actual: tx.status,
  };
  checks.push(statusCheck);
  if (tx.status === 'NOT_FOUND') {
    return { valid: false, source, code: 'tx_not_found', detail: `transaction ${req.txHash} not found on chain`, checks };
  }
  if (tx.status !== 'SUCCESS') {
    return { valid: false, source, code: 'tx_failed', detail: `transaction ${req.txHash} failed on chain`, checks };
  }

  // Time window: the ledger close time must sit inside the quote's window.
  const closedAt = tx.closedAt;
  const inWindow =
    closedAt !== null && closedAt.getTime() >= req.windowStart.getTime() && closedAt.getTime() <= req.windowEnd.getTime();
  checks.push({
    id: 'time_window',
    label: 'Ledger close time inside the allowed window',
    ok: inWindow,
    expected: `${req.windowStart.toISOString()} .. ${req.windowEnd.toISOString()}`,
    actual: closedAt ? closedAt.toISOString() : 'unknown',
  });
  if (!inWindow) {
    return {
      valid: false,
      source,
      code: 'outside_window',
      detail: closedAt
        ? `transaction closed at ${closedAt.toISOString()}, outside ${req.windowStart.toISOString()} .. ${req.windowEnd.toISOString()}`
        : 'transaction has no ledger close time',
      checks,
    };
  }

  if (horizonFallback) {
    checks.push({
      id: 'evidence_source',
      label: 'Evidence source (RPC retention fallback)',
      ok: true,
      expected: 'RPC getTransaction, or Horizon fallback when the transaction is outside RPC retention',
      actual: 'Horizon fallback: RPC getTransaction returned NOT_FOUND; raw SEP-41 contract event XDR is unavailable from Horizon',
    });
  }

  // Extract transfer candidates.
  const allTransfers: ParsedTransfer[] = [];
  let malformed: string | null = null;
  let assetCheckLabel: string;
  let assetCheckActual: string;
  let noTransferDetail: string;

  if (horizonFallback) {
    const horizon = tx.horizon;
    if (!horizon) {
      return {
        valid: false,
        source,
        code: 'rpc_error',
        detail: 'Horizon fallback transaction is missing operations/effects evidence',
        checks,
      };
    }
    const invokedContracts = new Set<string>();
    let transferInvocations = 0;
    for (const op of horizon.operations) {
      const parsed = parseHorizonTransferOperation(op);
      if (parsed.kind === 'malformed') {
        malformed = parsed.reason;
        continue;
      }
      if (parsed.kind === 'not_transfer') continue;
      transferInvocations++;
      invokedContracts.add(parsed.transfer.contractId);
      const corroborated = corroborateHorizonTransfer(parsed.transfer, horizon.effects);
      if (!corroborated.ok) {
        malformed = corroborated.reason;
        continue;
      }
      allTransfers.push({
        contractId: parsed.transfer.contractId,
        from: parsed.transfer.from,
        to: parsed.transfer.to,
        assetLabel: corroborated.assetLabel,
        amount: parsed.transfer.amount,
      });
    }
    assetCheckLabel = 'Quoted SAC contract transfer invoked, corroborated by Horizon effects (raw SEP-41 event unavailable)';
    assetCheckActual =
      allTransfers.length === 0
        ? transferInvocations > 0
          ? `contract transfer invocation on ${[...invokedContracts].join(', ')} (effects did not corroborate)`
          : 'no SAC contract transfer invocation in Horizon operations'
        : [...new Set(allTransfers.map((t) => t.contractId))].join(', ');
    noTransferDetail =
      transferInvocations > 0
        ? 'Horizon fallback found a contract transfer invocation whose effects did not corroborate it'
        : 'Horizon fallback found no invocation of the quoted SAC contract; a classic payment cannot prove a SEP-41 transfer';
  } else {
    for (const ev of tx.events) {
      const parsed = parseTransferEvent(ev);
      if (parsed.kind === 'malformed') malformed = parsed.reason;
      if (parsed.kind === 'transfer') allTransfers.push(parsed.transfer);
    }
    assetCheckLabel = 'SEP-41 transfer event on the quoted asset contract';
    assetCheckActual =
      allTransfers.length === 0
        ? 'no transfer events in transaction'
        : [...new Set(allTransfers.map((t) => t.contractId))].join(', ');
    noTransferDetail = 'transaction contains no SEP-41 transfer event';
  }

  const labelMatches = (label: string | null): boolean => {
    if (label === null) return true;
    if (C_ADDRESS.test(label)) return label === req.assetContractId;
    // Classic asset label ("CODE:ISSUER" or "native"): must agree with the quote when known.
    return req.assetLabel === undefined || label === req.assetLabel;
  };
  const onAsset = allTransfers.filter((t) => t.contractId === req.assetContractId && labelMatches(t.assetLabel));

  checks.push({
    id: 'asset_contract',
    label: assetCheckLabel,
    ok: onAsset.length > 0,
    expected: req.assetContractId,
    actual: assetCheckActual,
  });
  if (onAsset.length === 0) {
    if (allTransfers.length > 0) {
      return {
        valid: false,
        source,
        code: 'asset_mismatch',
        detail: `transaction transfers a different asset (${[...new Set(allTransfers.map((t) => t.contractId))].join(', ')})`,
        checks,
      };
    }
    return {
      valid: false,
      source,
      code: malformed ? 'malformed_event' : 'no_transfer_event',
      detail: malformed ?? noTransferDetail,
      checks,
    };
  }

  const toPayTo = onAsset.filter((t) => t.to === req.payTo);
  checks.push({
    id: 'recipient',
    label: 'Transfer recipient is the quoted pay-to address',
    ok: toPayTo.length > 0,
    expected: req.payTo,
    actual: [...new Set(onAsset.map((t) => t.to))].join(', '),
  });
  if (toPayTo.length === 0) {
    return {
      valid: false,
      source,
      code: 'recipient_mismatch',
      detail: `asset was transferred, but not to ${req.payTo}`,
      checks,
    };
  }

  let qualifying = toPayTo;
  if (req.from) {
    qualifying = toPayTo.filter((t) => t.from === req.from);
    checks.push({
      id: 'payer',
      label: 'Transfer sender is the expected payer',
      ok: qualifying.length > 0,
      expected: req.from,
      actual: [...new Set(toPayTo.map((t) => t.from))].join(', '),
    });
    if (qualifying.length === 0) {
      return { valid: false, source, code: 'payer_mismatch', detail: `transfer did not come from ${req.from}`, checks };
    }
  }

  const total = qualifying.reduce((acc, t) => acc + t.amount, 0n);
  const amountOk = total >= req.priceBaseUnits;
  checks.push({
    id: 'amount',
    label: 'Transferred amount is at least the quoted price',
    ok: amountOk,
    expected: `>= ${price} base units`,
    actual: `${total.toString()} base units`,
  });
  if (!amountOk) {
    return {
      valid: false,
      source,
      code: 'amount_short',
      detail: `received ${total.toString()} base units, quoted price is ${price}`,
      checks,
    };
  }

  const transfers: MatchedTransfer[] = qualifying.map((t) => ({
    from: t.from,
    to: t.to,
    amount: t.amount.toString(),
    assetContractId: t.contractId,
    ...(t.eventId ? { eventId: t.eventId } : {}),
  }));

  const evidence: PaymentEvidence = {
    txHash: tx.txHash,
    ledger: tx.ledger,
    closedAt: (closedAt as Date).toISOString(),
    payer: qualifying[0]!.from,
    payTo: req.payTo,
    assetContractId: req.assetContractId,
    amount: total.toString(),
    transfers,
    source,
  };
  return { valid: true, source, checks, evidence };
}

/** Full verification: read the chain, then evaluate. Never throws for bad payments. */
export async function verifyPayment(reader: ChainReader, req: PaymentRequest): Promise<VerifyResult> {
  if (!isValidTxHash(req.txHash)) {
    return {
      valid: false,
      code: 'invalid_tx_hash',
      detail: 'transaction hash must be 64 hexadecimal characters',
      checks: [{ id: 'tx_hash', label: 'Transaction hash is well formed', ok: false, actual: req.txHash }],
    };
  }
  if (req.priceBaseUnits <= 0n) {
    throw new Error('priceBaseUnits must be positive');
  }
  let tx: ChainTx;
  try {
    tx = await loadChainTx(reader, req.txHash.toLowerCase(), req.assetContractId);
  } catch (err) {
    const code: FailureCode = 'rpc_error';
    const detail = err instanceof RpcError ? err.message : `chain reader failed: ${(err as Error).message}`;
    return { valid: false, code, detail, checks: [] };
  }
  return evaluatePayment(tx, { ...req, txHash: req.txHash.toLowerCase() });
}
