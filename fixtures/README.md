# Captured testnet fixtures

Real Stellar testnet payloads, captured with `npx tsx scripts/capture-fixtures.ts`
on 2026-12-14 (see `manifest.json` for hashes, ledger numbers, payer/pay-to and
the asset used). Tests replay them through the verifier without touching the
network.

| File | What it is |
|---|---|
| `transfer-010.json` | `getTransaction` result for a 0.10 TUSDC SAC `transfer` to the seller |
| `transfer-025.json` | same shape, 0.25 TUSDC (overpayment case) |
| `transfer-005.json` | same shape, 0.05 TUSDC (underpayment case) |
| `transfer-010-events.json` | `getEvents` result for the ledger of `transfer-010` (fallback path) |
| `no-transfer.json` | a successful classic XLM payment: emits a native-asset `transfer` event, not our asset |
| `manifest.json` | hashes, ledger numbers and addresses for the above |

The asset is `TUSDC`, a throwaway testnet asset issued by the setup script. The
verifier is asset-agnostic: point `PAYLEDGER_ASSET_CODE=USDC` and
`PAYLEDGER_ASSET_ISSUER` at Circle's public testnet USDC issuer to verify testnet
USDC payments instead.

Note on event shape: on the current testnet protocol (23+), Stellar Asset
Contract `transfer` events put the classic asset label (`CODE:ISSUER`) in
`topic[3]` and the emitting contract is recorded on the event itself. The
verifier therefore treats the emitting contract id as the authoritative asset
identifier.
