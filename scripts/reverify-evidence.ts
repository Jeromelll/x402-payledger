/**
 * Re-verify the receipts and transactions documented in docs/EVIDENCE.md
 * against live Stellar testnet endpoints (RPC with Horizon fallback).
 *
 *   npx tsx scripts/reverify-evidence.ts
 *
 * For embedded full receipts this runs the same receipt verification used by
 * /api/verify (hash, Ed25519 signature, on-chain re-check, receipt/chain
 * consistency). For every row of the payments table it also runs verifyPayment
 * with the documented terms, so transactions whose signed receipt body is not
 * embedded in EVIDENCE.md are still checked on-chain.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_TESTNET_RPC_URL, toBaseUnits } from '../src/stellar/assets.js';
import { createRpcReader } from '../src/verifier/chain.js';
import { verifyPayment } from '../src/verifier/verify.js';
import { verifyReceiptInput } from '../src/verify-service.js';
import type { SignedReceipt } from '../src/receipt/receipt.js';

const ROOT = resolve(import.meta.dirname, '..');
const EVIDENCE = resolve(ROOT, 'docs', 'EVIDENCE.md');
const RPC = process.env.STELLAR_RPC_URL?.trim() || DEFAULT_TESTNET_RPC_URL;
const HORIZON = (process.env.STELLAR_HORIZON_URL ?? 'https://horizon-testnet.stellar.org').replace(/\/+$/, '');

interface AssetInfo {
  code: string;
  issuer: string | null;
  contractId: string;
}

interface PaymentRow {
  asset: string;
  resource: string;
  priceBaseUnits: bigint;
  txHash: string;
  ledger: number;
  closedAt: string;
  receiptId: string;
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

function stripCode(cell: string): string {
  return cell.replace(/`/g, '').trim();
}

function parseEvidence(md: string): {
  payTo: string;
  assets: Map<string, AssetInfo>;
  payments: PaymentRow[];
  receipts: SignedReceipt[];
} {
  const lines = md.split('\n');
  const payToLine = lines.find((l) => l.startsWith('| Pay-to (seller) |'));
  if (!payToLine) throw new Error('EVIDENCE.md: Pay-to (seller) row not found');
  const payTo = stripCode(tableCells(payToLine)[1]!);

  const assets = new Map<string, AssetInfo>();
  const assetStart = lines.findIndex((l) => l.trim() === '## Assets');
  const paymentStart = lines.findIndex((l) => l.trim() === '## Payments');
  if (assetStart < 0 || paymentStart < 0) throw new Error('EVIDENCE.md: Assets/Payments sections not found');
  for (const line of lines.slice(assetStart + 1, paymentStart)) {
    if (!line.startsWith('|')) continue;
    const cells = tableCells(line);
    if (cells.length < 4 || cells[0] === 'Code' || /^-+$/.test(cells[0]!)) continue;
    const code = stripCode(cells[0]!);
    const issuerRaw = stripCode(cells[1]!);
    const contractId = stripCode(cells[2]!);
    if (!/^C[A-Z2-7]{55}$/.test(contractId)) continue;
    assets.set(code, { code, issuer: issuerRaw === 'native' ? null : issuerRaw, contractId });
  }

  const payments: PaymentRow[] = [];
  const paymentsEnd = lines.findIndex((l) => l.trim() === '## Verification through the public endpoints');
  for (const line of lines.slice(paymentStart + 1, paymentsEnd < 0 ? undefined : paymentsEnd)) {
    if (!line.startsWith('|')) continue;
    const cells = tableCells(line);
    if (cells.length < 8 || cells[0] === 'Asset' || /^-+$/.test(cells[0]!)) continue;
    const txMatch = cells[3]!.match(/`([0-9a-f]{64})`/);
    if (!txMatch) continue;
    const priceMatch = cells[2]!.match(/^([\d.]+)\s+([A-Z]+)$/);
    if (!priceMatch) throw new Error(`cannot parse price cell: ${cells[2]}`);
    const receiptMatch = cells[7]!.match(/`([0-9a-f]{64})`/);
    if (!receiptMatch) throw new Error(`cannot parse receipt id cell: ${cells[7]}`);
    payments.push({
      asset: cells[0]!,
      resource: stripCode(cells[1]!),
      priceBaseUnits: toBaseUnits(priceMatch[1]!, 7),
      txHash: txMatch[1]!,
      ledger: Number(cells[4]),
      closedAt: cells[5]!,
      receiptId: receiptMatch[1]!,
    });
  }

  const receipts: SignedReceipt[] = [];
  for (const match of md.matchAll(/```json\n([\s\S]*?)\n```/g)) {
    const parsed = JSON.parse(match[1]!) as SignedReceipt;
    if (parsed?.payload?.type === 'x402-payment-receipt') receipts.push(parsed);
  }
  return { payTo, assets, payments, receipts };
}

async function main(): Promise<void> {
  const md = readFileSync(EVIDENCE, 'utf8');
  const parsed = parseEvidence(md);
  const reader = createRpcReader(RPC, HORIZON);
  console.log(`RPC ${RPC}  Horizon ${HORIZON}`);
  console.log(`parsed ${parsed.payments.length} documented payments, ${parsed.receipts.length} embedded full receipts\n`);

  let failures = 0;

  console.log('Embedded full receipts (same checks as /api/verify):');
  for (const receipt of parsed.receipts) {
    const report = await verifyReceiptInput(reader, receipt, {});
    if (!report.valid) failures++;
    console.log(
      `  ${receipt.payload.assetCode.padEnd(5)} tx ${receipt.payload.txHash}  valid=${report.valid} ` +
        `hash=${report.hash.valid} signature=${report.signature.valid} onchain=${report.onchain.valid} ` +
        `source=${report.onchain.source ?? 'n/a'}${report.onchain.code ? ` code=${report.onchain.code}` : ''}`,
    );
  }

  console.log('\nAll documented payments (verifyPayment with documented terms):');
  const receiptByTx = new Map(parsed.receipts.map((r) => [r.payload.txHash, r]));
  for (const row of parsed.payments) {
    const asset = parsed.assets.get(row.asset);
    if (!asset) throw new Error(`asset ${row.asset} missing from EVIDENCE.md Assets table`);
    const full = receiptByTx.get(row.txHash);
    const closed = new Date(row.closedAt);
    const windowStart = full ? new Date(full.payload.window.start) : new Date(closed.getTime() - 60_000);
    const windowEnd = full ? new Date(full.payload.window.end) : new Date(closed.getTime() + 60_000);
    const verdict = await verifyPayment(reader, {
      txHash: row.txHash,
      priceBaseUnits: row.priceBaseUnits,
      assetContractId: asset.contractId,
      assetLabel: asset.issuer ? `${asset.code}:${asset.issuer}` : 'native',
      payTo: parsed.payTo,
      windowStart,
      windowEnd,
    });
    if (!verdict.valid) failures++;
    const matched = verdict.valid
      ? `amount=${verdict.evidence.amount} ledger=${verdict.evidence.ledger} closedAt=${verdict.evidence.closedAt}`
      : `code=${verdict.code} detail=${verdict.detail}`;
    console.log(
      `  ${row.asset.padEnd(5)} ${row.resource.padEnd(22)} tx ${row.txHash}  valid=${verdict.valid} ` +
        `source=${verdict.source ?? 'n/a'} ${matched}`,
    );
  }

  if (failures > 0) {
    console.error(`\n${failures} verification(s) failed`);
    process.exit(1);
  }
  console.log('\nAll documented payments and embedded receipts re-verified.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
