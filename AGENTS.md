# AGENTS.md

x402 PayLedger: on-chain verified receipts and a reconcilable ledger for x402 payments on **Stellar testnet**.

Read these first, in order:

1. **[`README.md`](README.md)** — what the pieces are, `## How to run`, the x402 wire format, verifier rules and
   the honest limitations.
2. **[`docs/EVIDENCE.md`](docs/EVIDENCE.md)** — the committed proof: six real testnet payments across TUSDC,
   native XLM and Circle testnet USDC, with tx hashes, ledgers, receipts, check tables and ledger totals.
3. **[`docs/SUBMISSION.md`](docs/SUBMISSION.md)** — judge-facing package (pitch, run steps, evidence, gaps).

Working rules:

- **Testnet only.** `src/config.ts` refuses any `STELLAR_NETWORK` other than `testnet`; never add a mainnet path.
- **No secrets in git.** Keys come from env; `.env` is gitignored, `.env.example` is the template. Never commit
  `ISSUER_SECRET`, `SELLER_SECRET`, `PAYER_SECRET` or `PAYLEDGER_RECEIPT_SEED`.
- **`npm test` must stay green** (74 tests, including verifier tests over real captured RPC and Horizon payloads in `fixtures/`).
- After changing verifier, seller, receipt or demo code, run `npm run e2e` to prove the change on real testnet and
  regenerate `docs/EVIDENCE.md`; update the evidence table in `README.md`/`docs/SUBMISSION.md` when hashes change.
- `npm run e2e` resets the local SQLite ledger (`PAYLEDGER_DB`, throwaway testnet data) so its totals match the
  evidence document.
- Fixtures are real testnet payloads captured with `npm run capture:fixtures` / `npm run capture:horizon-fixtures`; do not hand-edit them.
- Stellar testnet RPC keeps only ~7 days of ledgers. The verifier reads RPC first and falls back to Horizon only on `NOT_FOUND`; keep the fallback's source reporting and "raw SEP-41 event unavailable" labels honest.
- The x402 binding for Stellar is this project's own; keep it documented as such rather than implying a standard.
