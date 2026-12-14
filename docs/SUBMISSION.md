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
  least the quoted price, ledger close time inside the quote window. Failures come back as `402` with a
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
  |                                     |   payTo, window) --RPC getTransaction--> |
  |                                     | sign receipt, record in ledger          |
  |  200 + receipt (X-RECEIPT-ID, X-PAYMENT-RESPONSE)                          |
  |<------------------------------------|                                          |
  |  POST /api/verify {receipt} ------->| hash + signature + fresh chain re-check  |
```

## How to run in one command

Prerequisites: Node.js ≥ 22.13, network access to Stellar testnet RPC and friendbot. No wallet needed.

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
npm test          # 64 tests, verifier tests replay real captured testnet payloads
```

## Proof: real testnet payments

All six transactions below are on Stellar testnet and independently confirmed with RPC `getTransaction` →
`SUCCESS`. Full receipts, check tables and totals: [`EVIDENCE.md`](EVIDENCE.md).

| Asset | Resource | Price | Transaction | Ledger | Receipt id |
|---|---|---|---|---|---|
| TUSDC | `GET /api/quote` | 0.10 TUSDC | [`c00a4fde…`](https://stellar.expert/explorer/testnet/tx/c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c) | 6248854 | `6b1bbbe36ff389085b79de5ba51fa7a846ec96b885121aab855a3d12637217c8` |
| TUSDC | `GET /api/premium/signal` | 0.25 TUSDC | [`c357bab5…`](https://stellar.expert/explorer/testnet/tx/c357bab5e697b542059697f8788d17b0953cd0417551eee6e06d51c94b07a78b) | 6248855 | `4c28941455514061a41de00bc848ab3815082a1ad87ebd575c4d415a298376af` |
| XLM | `GET /api/quote` | 0.50 XLM | [`0486c185…`](https://stellar.expert/explorer/testnet/tx/0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f) | 6248856 | `dedda69456f7e22c037143215909e4f057a3f48b1e1b8f82fd6d9de8e5d126ef` |
| XLM | `GET /api/premium/signal` | 1.25 XLM | [`215605dc…`](https://stellar.expert/explorer/testnet/tx/215605dc3c95d54948d487637acb018527fdce1e72024138748539d4e50c53d6) | 6248857 | `9bd5d2473fe4dd52a5b7c5a695371eef8b915176de4689af26580e123d35a525` |
| USDC | `GET /api/quote` | 0.10 USDC | [`83784a64…`](https://stellar.expert/explorer/testnet/tx/83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f) | 6248859 | `ddbdf3fec8d10b271721e9034eada72ba8172e817deb95915c1c45a507a98b8c` |
| USDC | `GET /api/premium/signal` | 0.25 USDC | [`570d1091…`](https://stellar.expert/explorer/testnet/tx/570d1091ca7b39e4b732c4ef39b860963bfba74f9fe4f9b9ef02406df1013082) | 6248860 | `47740b69301bd1a00c6205657a4369633ff1b9cba84aa86741dbfbcb24babee5` |

The USDC used in the run was acquired programmatically on the Stellar DEX — 5 XLM → 23.29 USDC in
[`9751c68a…`](https://stellar.expert/explorer/testnet/tx/9751c68a17134334835851678e8d25abdaa6f6b731763c7764c0ec4fab540b2f) —
because Circle's faucet is web-only (reCAPTCHA) and its API needs an account key. TUSDC is our own testnet asset so
the self-contained demo needs no third party; XLM and USDC prove the same code path works for native value and a
real third-party asset.

### Demo UI

![Receipt ledger in the demo UI with six verified testnet receipts across TUSDC, XLM and USDC](img/demo-index.png)

> [!image-note] Source: local demo server (`npm run demo`), Stellar testnet, captured 2026-12-14. Shows paid resource buttons, verified volume per asset and the receipt ledger with explorer/verify links. One look: six payments across three assets ended up in one signed, reconcilable ledger.

### Public verifier

![Verify page reporting VALID RECEIPT for a 0.10 USDC payment](img/verify-valid.png)

> [!image-note] Source: `/verify?receipt=…` for the 0.10 USDC payment, Stellar testnet, 2026-12-14. Shows the recomputed hash, Ed25519 signature check, trusted signer and all five on-chain checks with expected vs observed values. One look: the receipt is valid and backed by testnet tx `83784a64…`.

## Verify it yourself

1. Open the transaction on [stellar.expert testnet](https://stellar.expert/explorer/testnet) and confirm one
   `transfer` event from the payer to the pay-to address for the asset's SAC, amount ≥ the price.
2. Run `npm run demo`, paste any receipt from [`EVIDENCE.md`](EVIDENCE.md) into `/verify`, and watch it recompute
   the hash, check the signature and re-read the chain.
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
- **Verification needs the RPC.** `/api/verify` re-reads the chain; when the RPC is unreachable the report is
  invalid with `rpc_error` instead of trusting the receipt body.
- **Testnet only, on purpose.** Non-testnet configuration is rejected at startup. Receipt signatures would work
  unchanged on mainnet, but that is not implemented or tested here.

## Stack

Node.js 22 + TypeScript, Express, `node:sqlite` (no native build), `@stellar/stellar-sdk` for XDR decoding and
transaction signing, vanilla HTML/CSS/JS for the demo and verifier. One npm project; `npm test` and `npm run demo`
work from a clean clone.

## Repository

`src/verifier` (RPC reader, XDR event decoding, pure verdict), `src/receipt` (canonical JSON, Ed25519), `src/ledger`
(SQLite + CSV), `src/seller` (challenge store + Express middleware), `src/client` (x402 client), `src/demo`
(server, pages), `scripts` (setup, demo, e2e, USDC acquisition, fixture capture), `fixtures` (captured testnet
payloads), `test` (64 tests). See [`README.md`](../README.md) for the full guide.
