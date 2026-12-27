# x402 PayLedger — submission package

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit).
Everything here ran on **Stellar testnet**; no mainnet, no real funds.

## One-line pitch

**For every 402 → 200 exchange, prove on-chain that the money arrived, then sign a receipt anyone can verify.**

## The problem

An x402 seller that serves paid API calls on Stellar gets a transaction hash from the client and has to answer two
questions: *did this specific SEP-41 transfer really land, for this price, for this endpoint?* and *can I prove it
later to an auditor, a customer or a tax authority without re-deriving everything by hand?* A `200` response plus
a log line is not a reconciliation trail.

## What it does for a seller

- **Quotes with a challenge.** A paywalled route returns `402` with `PaymentRequirements` (price, asset contract,
  pay-to, time window) and a `requestId`; the quote expires with the window.
- **Verifies, not trusts.** Before serving, it reads the transaction from Stellar RPC, decodes the SEP-41
  `transfer` event and checks: succeeded, emitted by the quoted asset contract, recipient equals pay-to, amount at
  least the quoted price, ledger close time inside the quote window. When RPC `getTransaction` returns `NOT_FOUND`
  because the transaction is older than testnet RPC retention (~7 days), it falls back to Horizon and requires both
  the quoted SAC contract's `transfer(from, to, amount)` invocation and matching debit/credit effects, reporting
  `source: "horizon"` and stating that the raw SEP-41 event XDR is unavailable. Failures come back as `402` with a
  machine-readable code (`amount_short`, `recipient_mismatch`, `asset_mismatch`, `outside_window`, …).
- **Signs a receipt.** Canonical JSON (sorted keys, integers only), SHA-256 content hash, Ed25519 signature from a
  key in env. The receipt is self-contained: tx hash, ledger, close time, payer, pay-to, asset, matched amount,
  quoted price, endpoint, window, and the matched on-chain transfers.
- **Reconciles.** One payment, one receipt (`tx_hash UNIQUE`), one SQLite row; list/filter/summary/single REST
  endpoints plus CSV export. Reusing a transaction hash for a second receipt is rejected.
- **Lets anyone verify.** `/verify` recomputes the hash, checks the signature and re-reads the chain, showing every
  check with expected and observed values.

## How it works

```
client                                seller                                 Stellar testnet
  |  GET /api/quote (no payment)        |                                          |
  |------------------------------------>| issue challenge (price, window, id)      |
  |  402 + PaymentRequirements + id     |<-----------------------------------------|
  |  SEP-41 transfer(payer -> payTo, amount >= price) -------------------------> |
  |  GET /api/quote  X-PAYMENT: {txHash, requestId}                            |
  |------------------------------------>| verifyPayment(txHash, price, asset,     |
  |                                     |   payTo, window) --RPC/Horizon--------> |
  |                                     | sign receipt, record in ledger          |
  |  200 + receipt (X-RECEIPT-ID, X-PAYMENT-RESPONSE)                          |
  |<------------------------------------|                                          |
  |  POST /api/verify {receipt} ------->| hash + signature + fresh chain re-check  |
```

## How to run in one command

Prerequisites: Node.js ≥ 22.13, network access to Stellar testnet RPC, Horizon (fallback for old transactions) and
friendbot. No wallet needed.

```sh
npm install
npm run demo      # first run provisions throwaway testnet keys (~35 s), then serves http://localhost:4021
```

Then open `http://localhost:4021` and click **“Pay 0.1 TUSDC → GET /api/quote”**. The page performs the full
exchange — 402 quote, on-chain SEP-41 transfer, retry with `X-PAYMENT`, signed receipt, verify — and lists each
step with explorer links. The ledger table below it updates. `/verify` and `GET /api/receipts.csv` are public.

Automated proof (three assets, six payments, replay checks, ledger/CSV checks):

```sh
npm run e2e       # rewrites docs/EVIDENCE.md from the run
npm test          # 74 tests, verifier tests replay real captured testnet payloads (RPC + Horizon fallback)
```

## Proof: real testnet payments

All six transactions below are on Stellar testnet and were independently confirmed with RPC `getTransaction` →
`SUCCESS` at capture time (2026-12-14). On 2026-12-22 they had aged out of the testnet RPC retention window
(120,960 ledgers, ~7 days), so RPC now answers `NOT_FOUND`; `npm run verify:evidence` re-verified all six through
the live endpoints using the Horizon fallback (`valid: true`, `source: horizon`). Full receipts, check tables,
totals and the live re-verification: [`EVIDENCE.md`](EVIDENCE.md).

| Asset | Resource | Price | Transaction | Ledger | Receipt id |
|---|---|---|---|---|---|
| TUSDC | `GET /api/quote` | 0.1 TUSDC | [`f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c`](https://stellar.expert/explorer/testnet/tx/f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c) | 6249117 | `bfd5972f78c8031228f50ad58e4b51630ef0dc9dbd3bb10669211d595b3b2328` |
| TUSDC | `GET /api/premium/signal` | 0.25 TUSDC | [`3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b`](https://stellar.expert/explorer/testnet/tx/3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b) | 6249118 | `1bd6a76b162571fc111e53eb8d1be976ce2c770ccbe61cf12c59cbe5cfe9ae98` |
| XLM | `GET /api/quote` | 0.5 XLM | [`4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87`](https://stellar.expert/explorer/testnet/tx/4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87) | 6249119 | `d3c40a314224f9f3f2dd708df958a9bbe2e90deedf6632368b0ccc4c25bfb164` |
| XLM | `GET /api/premium/signal` | 1.25 XLM | [`45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0`](https://stellar.expert/explorer/testnet/tx/45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0) | 6249120 | `005996968fc543979f956203f54319ea951050c88263f66be3c973a4cb318bac` |
| USDC | `GET /api/quote` | 0.1 USDC | [`7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715`](https://stellar.expert/explorer/testnet/tx/7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715) | 6249122 | `6aca4ae95290029ad4ed4f65c3f5de917f4c7741b92a9fd0dc3ce276c584b7bb` |
| USDC | `GET /api/premium/signal` | 0.25 USDC | [`88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735`](https://stellar.expert/explorer/testnet/tx/88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735) | 6249123 | `e597c2dcc90c1bd3eedc45ff6240f8993a675ca39c092d6669d31b85d499cfce` |

The USDC used in the run was acquired programmatically on the Stellar DEX — 5 XLM → 11.81 USDC in
[`3a39a8b7…`](https://stellar.expert/explorer/testnet/tx/3a39a8b77955925cf6f710f39e0f5081ad88e41c98a11c11424f4383acc261e6) —
because Circle's faucet is web-only (reCAPTCHA) and its API needs an account key. TUSDC is our own testnet asset so
the self-contained demo needs no third party; XLM and USDC prove the same code path works for native value and a
real third-party asset.

### Demo UI

![Receipt ledger in the demo UI with six verified testnet receipts across TUSDC, XLM and USDC](img/demo-index.png)

> [!image-note] Source: local demo server (`npm run demo`), Stellar testnet, captured 2026-12-14. Shows paid resource buttons, verified volume per asset and the receipt ledger with explorer/verify links. One look: six payments across three assets ended up in one signed, reconcilable ledger.

### Public verifier

![Verify page reporting VALID RECEIPT for a 0.10 USDC payment](img/verify-valid.png)

> [!image-note] Source: `/verify?receipt=…` for the 0.10 USDC payment, Stellar testnet, 2026-12-14. Shows the recomputed hash, Ed25519 signature check, trusted signer and all five on-chain checks with expected vs observed values. One look: the receipt is valid and backed by testnet tx `7938d024…`.

## Verify it yourself

1. Open the transaction on [stellar.expert testnet](https://stellar.expert/explorer/testnet) and confirm one
   `transfer` event from the payer to the pay-to address for the asset's SAC, amount ≥ the price.
2. Run `npm run demo`, paste any receipt from [`EVIDENCE.md`](EVIDENCE.md) into `/verify`, and watch it recompute
   the hash, check the signature and re-read the chain. On a freshly provisioned demo the receipt signer is a new
   key, so `Trusted seller key` shows `no (unrecognised key)` (`trusted: false`) while the hash, signature and
   on-chain checks still pass (aged-out transactions through the Horizon fallback).
3. Run `npm test` (verifier tests over captured real testnet payloads) and `npm run e2e` (fresh real payments and
   a regenerated evidence file).
4. Tamper with a receipt (change the amount) and confirm `/verify` reports `INVALID RECEIPT` and which check failed.

## What is unfinished

- **The Stellar x402 binding is ours.** x402 has no finalised Stellar scheme; this repo implements the x402
  request/response shape (`402` + `PaymentRequirements`, `PAYMENT-REQUIRED`, `X-PAYMENT`, `X-PAYMENT-RESPONSE`,
  `scheme: "exact"`, `network: "stellar-testnet"`) with a SEP-41 transfer as the payment.
- **Challenges are in memory** in a single process (capped, pruned). A restart invalidates open quotes; multi-node
  sellers need a shared challenge store.
- **No auth or rate limiting** on the REST API. Receipts are public read-only data by design; production needs a
  reverse proxy in front.
- **The demo payer is a convenience.** `POST /api/demo/pay` and `npm run e2e` use the throwaway testnet payer key
  from gitignored `.env` so a judge can reproduce a payment in one click. The seller itself never holds a payer
  key; the payment is an ordinary on-chain transfer signed by the payer's wallet.
- **USDC liquidity is the testnet DEX's.** If the `USDC:GBBD47IF…` order book is empty, `npm run acquire:usdc`
  fails loudly instead of faking a balance.
- **Verification needs live RPC or Horizon, and testnet RPC retention is ~7 days.** `/api/verify` re-reads the
  chain. If RPC `getTransaction` says `NOT_FOUND`, it falls back to Horizon for status/close time, the quoted SAC
  contract's `transfer` invocation, and matching `account_debited`/`account_credited` effects. Horizon cannot prove
  the raw SEP-41 contract event XDR (topic/data/event id), and the fallback labels that explicitly; classic
  payments are rejected because they have effects but no SAC contract invocation. When RPC or Horizon is
  unreachable or errors, the report is invalid with `rpc_error` instead of trusting the receipt body.
- **Testnet only, on purpose.** Non-testnet configuration is rejected at startup. Receipt signatures would work
  unchanged on mainnet, but that is not implemented or tested here.
- **Dependency advisory.** `npm audit` reports 5 advisories in the full tree (2 high in production, in `axios`
  pinned by `@stellar/stellar-sdk` 17.5.0); the offered fix is a breaking SDK downgrade and is not applied. The
  testnet flow documented here runs with it. See [`VERIFY.md`](VERIFY.md).

## Stack

Node.js 22 + TypeScript, Express, `node:sqlite` (no native build), `@stellar/stellar-sdk` for XDR decoding and
transaction signing, vanilla HTML/CSS/JS for the demo and verifier. One npm project; `npm test` and `npm run demo`
work from a clean clone.

## Repository

`src/verifier` (RPC reader + Horizon fallback, XDR event decoding, pure verdict), `src/receipt` (canonical JSON, Ed25519), `src/ledger`
(SQLite + CSV), `src/seller` (challenge store + Express middleware), `src/client` (x402 client), `src/demo`
(server, pages), `scripts` (setup, demo, e2e, USDC acquisition, fixture capture), `fixtures` (captured testnet
payloads plus Horizon transaction/operations/effects), `test` (74 tests). See [`README.md`](../README.md) for the full guide.
