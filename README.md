# x402 PayLedger

**For every 402 → 200 exchange, prove on-chain that the money arrived, then sign a receipt anyone can verify.**

PayLedger is a seller-side toolkit for [x402](https://www.x402.org/)-style paid APIs on **Stellar testnet**. It
turns a quoted price into an on-chain check, a canonical Ed25519-signed receipt, and a reconcilable SQLite ledger.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit).
The judged, ready-to-read package is in [`docs/SUBMISSION.md`](docs/SUBMISSION.md); the raw proof is in
[`docs/EVIDENCE.md`](docs/EVIDENCE.md).

**Asset-agnostic:** the same verifier, receipts and ledger were exercised end to end on Stellar testnet with a
self-issued testnet asset (`TUSDC`), **native XLM**, and **Circle's testnet USDC** acquired through the Stellar
DEX (real transactions for all three, see [Evidence](#evidence)).

### What a seller can do today (and what is not built)

Today a seller can price a route with a `402` challenge, verify the SEP-41 transfer on-chain before serving, issue
an Ed25519-signed canonical receipt, and reconcile every verified payment through a SQLite ledger with filters,
totals and CSV export, all in one Node process. Explicitly **not built**: no buyer wallet or checkout UI (the
browser demo pays with a throwaway testnet payer from `.env`; real buyers pay with their own Stellar wallet), no
shared or multi-process challenge store (open quotes live in one process's memory), and no mainnet support
(non-testnet configuration is rejected at startup).

## What is in the box

| Piece | What it does |
|---|---|
| **Verifier** (`src/verifier/`) | Given a transaction hash, quoted price, asset contract id, pay-to address and time window, reads the transaction from Stellar RPC (falling back to Horizon when the transaction is older than RPC retention), decodes its evidence and returns a structured verdict with the checks it ran and the source used. |
| **Receipts** (`src/receipt/`) | Canonical JSON (sorted keys, integers only, no floats), SHA-256 content hash, Ed25519 signature. A public `/verify` page and `/api/verify` re-check signature **and** re-read the chain. |
| **Ledger** (`src/ledger/`) | SQLite (`node:sqlite`). Every verified payment is stored once per transaction hash. REST list/filter/summary/single + CSV export. |
| **Seller middleware** (`src/seller/`) | Express `paymentGate`: returns `402` with `PaymentRequirements` + challenge id, then verifies the payment, signs a receipt, records it and lets the paid route run. |
| **Demo** (`src/demo/`, `public/`) | Seller server with two paid resources, a receipts UI (explorer + verify links, filters, CSV) and a one-click real testnet payment. |
| **Client** (`src/client/x402-client.ts`) | Minimal x402 client: request → 402 quote → SEP-41 `transfer` → retry with `X-PAYMENT` → 200 + receipt. |

The flow:

```
client                                seller                                Stellar testnet
  |  GET /api/quote (no payment)        |                                          |
  |------------------------------------>| issue challenge (price, window,          |
  |  402 + PaymentRequirements + id     | requestId), store in memory              |
  |<------------------------------------|                                          |
  |  SEP-41 transfer(payer -> payTo, amount >= price) ------------------------>  |
  |                                     |                                          |
  |  GET /api/quote  X-PAYMENT: {txHash, requestId}                              |
  |------------------------------------>| verifyPayment(txHash, price, asset,      |
  |                                     |   payTo, window) --getTransaction/getEvents-->|
  |                                     | sign receipt, record in ledger           |
  |  200 + receipt (X-RECEIPT-ID, X-PAYMENT-RESPONSE)                            |
  |<------------------------------------|                                          |
  |  POST /api/verify {receipt} ------->| hash + signature + fresh on-chain check  |
```

## How to run

### Prerequisites

- **Node.js ≥ 22.13** (uses the built-in `node:sqlite`; no native build step) and npm.
- Outbound HTTPS to Stellar **testnet** (`https://soroban-testnet.stellar.org`), Horizon
  (`https://horizon-testnet.stellar.org`, the fallback for transactions older than RPC retention) and to friendbot
  (`https://friendbot.stellar.org`, for funding throwaway accounts).
- No Stellar account, wallet or mainnet funds are needed — the setup script creates three throwaway testnet
  accounts and a throwaway testnet asset for you.

This project is **testnet only**. `STELLAR_NETWORK` must be `testnet`; anything else makes the server refuse to
start.

### Environment variables

Copy `.env.example` to `.env` and fill it in, or let `npm run setup:testnet` write `.env` for you (it is
gitignored). If you copy the template without filling it in, `npm run demo` stops and tells you to run
`npm run setup:testnet`, which replaces the placeholder values with throwaway testnet keys. **Never commit `.env`.**
Only `.env.example` belongs in git.

| Variable | Required | Meaning |
|---|---|---|
| `STELLAR_NETWORK` | yes | Must be `testnet`. |
| `STELLAR_RPC_URL` | no | Soroban RPC endpoint. Default `https://soroban-testnet.stellar.org`. |
| `STELLAR_HORIZON_URL` | no | Horizon endpoint used only when RPC `getTransaction` returns `NOT_FOUND` (testnet RPC retains ~7 days). Default `https://horizon-testnet.stellar.org`; non-testnet URLs are refused. |
| `PAYLEDGER_PAY_TO` | yes | Seller public key (`G...`) that payments are sent to. |
| `PAYLEDGER_ASSET_CODE` | no | Asset code. Default `TUSDC` (the demo asset from setup). Use `USDC` for testnet USDC. |
| `PAYLEDGER_ASSET_ISSUER` | for issued assets | Issuer public key (`G...`). For testnet USDC use Circle's public testnet issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. The SAC contract id is derived from code + issuer. |
| `PAYLEDGER_ASSET_CONTRACT` | no | Optional pin; if set it must equal the derived SAC contract id. |
| `PAYLEDGER_RECEIPT_SEED` | yes | Ed25519 receipt signing seed: 64 hex chars, base64 of 32 bytes, or Stellar `S...`. Public key of this seed is the receipt signer. |
| `PAYLEDGER_DB` | no | SQLite file. Default `./data/payledger.sqlite`. |
| `PAYLEDGER_PRICE` | no | Price of `GET /api/quote` in asset units. Default `0.10`. |
| `PAYLEDGER_MAX_TIMEOUT_SECONDS` | no | Lifetime of a 402 quote. Default `180`. |
| `PORT` / `PUBLIC_BASE_URL` | no | HTTP port / externally visible base URL. Defaults `4021` / `http://localhost:4021`. |
| `ISSUER_SECRET`, `SELLER_SECRET`, `PAYER_SECRET` | demo scripts only | Throwaway testnet secrets written to `.env` by setup; used by `setup:testnet`, `e2e` and the demo button. The seller only needs `PAYER_SECRET` for the demo one-click payment. |

Secrets only ever come from the environment. Nothing secret is in the repo or its history. Setup writes `.env`
with mode `0600`.

### Install

```sh
npm install
```

### The one command that starts the demo

```sh
npm install
npm run demo            # starts the seller + UI on http://localhost:4021
```

On a fresh clone there is no `.env` yet: `npm run demo` notices that, runs the testnet setup (generates
throwaway keys, funds them from friendbot, deploys the asset's SAC, mints 1000 TUSDC to the payer, writes
gitignored `.env`), and then starts the server. First start takes ~35–45 s; later starts are immediate. You can
also run the setup explicitly with `npm run setup:testnet` (idempotent, reuses the keys in `.env` and prints the
throwaway public addresses and the asset's SAC contract id).

Open **http://localhost:4021**.

### Exact steps a judge follows to reproduce a payment

1. `npm install`
2. `npm run demo` — on first run this provisions throwaway testnet keys and the test asset (~35 s), then the
   seller starts on `http://localhost:4021`.
3. Open `http://localhost:4021` and click **“Pay 0.1 TUSDC → GET /api/quote”**.
   The page runs the real exchange: `402` quote → on-chain SEP-41 transfer → retry with `X-PAYMENT` → `200` + signed
   receipt. It lists each step; the tx hash links to stellar.expert and the receipt links to `/verify`.
4. Click **“open the verifier →”** (or the `verify` link in the ledger table). The page recomputes the canonical
   hash, checks the Ed25519 signature, re-reads the payment transaction from testnet and shows each check as
   pass/fail with the observed values.
5. Optional: click **Download CSV** or open `http://localhost:4021/api/receipts/summary`.
6. Optional automated proof in another terminal: `npm run e2e` (uses the same `.env`, pays for both resources,
   verifies the receipts, checks replay rejection and the ledger API, rewrites `docs/EVIDENCE.md`).
7. A captured transcript of exactly these steps from a clean clone, with commands and observed output, is in
   [`docs/VERIFY.md`](docs/VERIFY.md).

Equivalent without the button, from a terminal (server running in another terminal):

```sh
# 1. ask for a quote — you get 402 + PaymentRequirements + requestId
curl -i http://localhost:4021/api/quote

# 2. the whole flow, automated (uses the demo payer from .env, writes docs/EVIDENCE.md)
npm run e2e
```

`npm run e2e` runs the whole proof across three assets (TUSDC, native XLM, Circle testnet USDC). For each asset
it starts a seller app, pays for both paid resources with your funded testnet payer, verifies every receipt
through `/api/verify` and `/verify`, checks the replay rejection, checks the ledger REST endpoints and CSV, and
rewrites `docs/EVIDENCE.md` with the tx hashes and receipts from that run. It resets the local SQLite ledger
first (throwaway testnet data only) so the evidence totals match the document. USDC is obtained without a
faucet by selling testnet XLM on the Stellar DEX — `npx tsx scripts/acquire-usdc.ts 0.5` does just that step
(also available as `npm run acquire:usdc`).

To pay with your own keypair instead of the demo payer, the reusable client is `x402Fetch()` in
`src/client/x402-client.ts`:

```ts
import { Keypair } from '@stellar/stellar-sdk';
import { x402Fetch } from './src/client/x402-client.js';

const result = await x402Fetch(
  { baseUrl: 'http://localhost:4021', rpcUrl: 'https://soroban-testnet.stellar.org', payer: Keypair.fromSecret(process.env.PAYER_SECRET!) },
  '/api/quote',
);
console.log(result.status, result.receipt?.payloadHash);
```

## API

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/quote` | x402-priced resource (default 0.10 of the asset). `402` without payment, `200` + receipt with `X-PAYMENT`. |
| `GET` | `/api/premium/signal` | Second priced resource (2.5× the base price). |
| `GET` | `/api/receipts` | List receipts. Filters: `payer`, `payTo`, `endpoint`, `asset` (contract id or code), `txHash`, `from`, `to` (`YYYY-MM-DD` or ISO), `limit` (≤1000), `offset`. Returns `{total, count, limit, offset, receipts}`. |
| `GET` | `/api/receipts/summary` | Totals per asset and per endpoint in base units, distinct payers, first/last close time. Accepts the same filters (except paging). |
| `GET` | `/api/receipts/:id` | One receipt by receipt id (payload hash) or by transaction hash. |
| `GET` | `/api/receipts.csv` | CSV export of the filtered ledger (`text/csv`, exact integer base units). |
| `POST` | `/api/verify` | Body `{"receipt": <object or base64url string>}` → verification report. |
| `GET` | `/api/verify?receipt=<base64url>` | Same report over GET. |
| `GET` | `/verify` | Public verification page (paste a receipt; or `?receipt=<base64url>`). |
| `GET` | `/api/health` | Config summary and receipt count. |
| `POST` | `/api/demo/pay` | Demo convenience only: `{"path": "/api/quote"}` runs the full client flow against this server with the throwaway demo payer from `.env`. Disabled when `PAYER_SECRET` is not set. |
| `GET` | `/` | Receipts UI. |

### x402 wire format for Stellar (`scheme: "exact"`)

- `402` response: `PAYMENT-REQUIRED` header = base64 of the `PaymentRequirements` JSON; body =
  `{x402Version, error, code, requestId, accepts: [PaymentRequirements], verification?}`.
  `PaymentRequirements` carries `scheme: "exact"`, `network: "stellar-testnet"`, `maxAmountRequired` (base units),
  `payTo`, `asset` (SAC contract id), `maxTimeoutSeconds`, and `extra` (`assetCode`, `assetIssuer`, `assetLabel`,
  `decimals`, `windowStart`, `windowEnd`).
- Payment request: `X-PAYMENT` (or `PAYMENT-SIGNATURE`) = base64 of
  `{x402Version, scheme: "exact", network: "stellar-testnet", payload: {txHash, requestId}}`.
  `txHash` is a Stellar transaction hash containing a SEP-41 `transfer` of at least `maxAmountRequired` of
  `asset` to `payTo`. The payment is an ordinary on-chain transfer — the seller never holds the payer's key.
- `200` response: `X-PAYMENT-RESPONSE` header = base64 of `{success, network, txHash, receiptId, issuedAt}`,
  `X-RECEIPT-ID` header, and the receipt in the JSON body.
- On rejection the seller answers `402` with a fresh challenge, an `error`, a machine-readable `code` (for example
  `amount_short`, `recipient_mismatch`, `asset_mismatch`, `outside_window`, `tx_already_used`) and, for failed
  payments, the `verification` object including every check.

## Receipts

A receipt is three things:

```json
{
  "payload": { "version": 1, "type": "x402-payment-receipt", "network": "stellar-testnet", "...": "..." },
  "payloadHash": "<sha256 hex of canonical payload JSON>",
  "canonicalization": "json-sorted-keys-v1",
  "signature": { "algorithm": "ed25519", "publicKey": "<G...>", "value": "<base64 64-byte signature>" }
}
```

- **Canonical JSON**: object keys sorted, no whitespace, strings JSON-escaped, integers only (`1.5`, `-0`,
  `NaN`, `undefined`, bigint are rejected). All amounts are decimal strings of integer base units, so the
  signed bytes never depend on floating point. See `src/receipt/canonical.ts`.
- **Signature**: Ed25519 over the UTF-8 bytes of the canonical payload JSON. The public key is a Stellar `G...`
  address. The `payloadHash` (SHA-256 of the canonical JSON) is also the receipt id.
- **Payload** records: tx hash, ledger, ledger close time, payer, pay-to, asset contract/code/issuer, decimals,
  matched amount (base units + display), quoted price, endpoint, challenge request id, the quote time window,
  and the matched on-chain transfers.
- **Verification** (`/api/verify`, `/verify`) recomputes the hash, checks the signature, runs the verifier again
  against the chain using the receipt's own terms, and compares the on-chain result with the receipt body
  (amount, payer, ledger, close time). It also reports whether the signer equals this seller's configured key
  (`trusted`). A receipt for another seller's key can still be signature-valid but `trusted: false`.

## Verifier rules

`verifyPayment(reader, {txHash, priceBaseUnits, assetContractId, assetLabel?, payTo, windowStart, windowEnd, from?})`:

1. `txHash` is 64 hex characters, otherwise `invalid_tx_hash` (no RPC call).
2. Transaction exists and `status === SUCCESS`, otherwise `tx_not_found` / `tx_failed`.
3. Ledger close time is inside `[windowStart, windowEnd]`, otherwise `outside_window`. The quote window opens
   `windowStartSkewSeconds` (30 s) before the challenge is issued to tolerate clock skew.
4. It contains a SEP-41 `transfer` event emitted by the quoted SAC contract (`contractId`), otherwise
   `asset_mismatch` (a different asset moved) or `no_transfer_event` / `malformed_event`.
   On the current testnet protocol the SAC puts the classic asset label (`CODE:ISSUER` or `native`) in `topic[3]`;
   the emitting contract is the authoritative asset identifier, and a provided `assetLabel` is cross-checked.
5. `topic[2]` (to) equals `payTo`, otherwise `recipient_mismatch`; optional `from` constraint gives
   `payer_mismatch`.
6. Sum of qualifying transfers is `>= priceBaseUnits`, otherwise `amount_short`.

RPC failures return `rpc_error` instead of throwing; an RPC transport/HTTP/JSON-RPC error is never treated as
`NOT_FOUND` and does not trigger the Horizon fallback. The transaction and its events are read with
`getTransaction` (per-transaction `events.contractEventsXdr`); if a node does not return per-tx events, the
verifier falls back to `getEvents` over the transaction's ledger filtered by contract id and matched on txHash.
Decoding uses `@stellar/stellar-sdk`'s `scValToNative`.

**Horizon fallback for transactions older than RPC retention.** Stellar testnet Soroban RPC retains only 120,960
ledgers (~7 days); `getTransaction` returns `NOT_FOUND` for older transactions. When — and only when — RPC returns
`NOT_FOUND`, the verifier asks Horizon (`STELLAR_HORIZON_URL`, default `https://horizon-testnet.stellar.org`) for
the transaction status/ledger/close time, its operations, and its effects. A fallback transfer is accepted only if
both agree: an `invoke_host_function` operation invoked the quoted SAC contract's `transfer(from, to, amount)`, and
the effects show a matching `account_debited` for `from` and `account_credited` for `to` for the same asset and
amount (the classic asset label is cross-checked against the quote). Classic payments produce effects but no SAC
contract invocation, so they are rejected. If Horizon has no such transaction either, the result is `tx_not_found`;
if Horizon itself fails, the result is `rpc_error`. Every result reports `source: "rpc" | "horizon"` (the
verification report exposes `onchain.source`); on the fallback path an `evidence_source` check and the
`asset_contract` check label state explicitly that Horizon cannot provide the raw SEP-41 contract event XDR
(topic/data/event id), only the contract invocation plus corroborating balance effects.

**Replay protection**: one transaction hash can back at most one receipt (`tx_hash UNIQUE` in SQLite, checked
before signing). Presenting the same tx again returns `402` with `tx_already_used`, and a challenge is bound to
its HTTP method + path and expires with its quote window.

## Tests

```sh
npm test        # 74 tests: canonical JSON, receipts, ledger, verifier (RPC + Horizon fallback), seller/server
npm run typecheck
```

Verifier tests replay **real captured testnet payloads** in `fixtures/` (see `fixtures/README.md` and
`fixtures/manifest.json`): a 0.10 payment, a 0.25 overpayment, a 0.05 underpayment, a classic XLM payment that
emits a native-asset transfer event (asset mismatch), and a `getEvents` response for the fallback path. Horizon
transaction/operations/effects payloads for the same transactions are in `fixtures/horizon/`, captured by
`npm run capture:horizon-fixtures`; the fallback tests cover an aged-out payment, over/underpayment, a classic
payment rejected despite matching effects, effects that do not corroborate the operation, a failed transaction,
`tx_not_found` when both RPC and Horizon lack the hash, and real RPC/Horizon failures reported as `rpc_error`.
Seller/server tests drive the real Express app against those fixtures with a fixed clock, so a full 402 → 200 →
receipt → verify cycle is exercised without network access.

## Evidence

`docs/EVIDENCE.md` is generated by `npm run e2e` and records the committed run: six real testnet payments across
three assets, transaction hashes, ledger numbers, the full signed receipts, every check with observed values,
the replay rejections, and ledger/CSV totals. On 2026-12-22 those six transactions had aged out of the testnet
RPC retention window; `npm run verify:evidence` re-verified all six through the live endpoints with the Horizon
fallback (`valid: true`, `source: horizon`). The result is recorded in [`docs/EVIDENCE.md`](docs/EVIDENCE.md).

| Asset | Resource | Price | Transaction | Ledger | Receipt id |
|---|---|---|---|---|---|
| TUSDC | `GET /api/quote` | 0.1 TUSDC | [`f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c`](https://stellar.expert/explorer/testnet/tx/f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c) | 6249117 | `bfd5972f78c8031228f50ad58e4b51630ef0dc9dbd3bb10669211d595b3b2328` |
| TUSDC | `GET /api/premium/signal` | 0.25 TUSDC | [`3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b`](https://stellar.expert/explorer/testnet/tx/3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b) | 6249118 | `1bd6a76b162571fc111e53eb8d1be976ce2c770ccbe61cf12c59cbe5cfe9ae98` |
| XLM | `GET /api/quote` | 0.5 XLM | [`4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87`](https://stellar.expert/explorer/testnet/tx/4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87) | 6249119 | `d3c40a314224f9f3f2dd708df958a9bbe2e90deedf6632368b0ccc4c25bfb164` |
| XLM | `GET /api/premium/signal` | 1.25 XLM | [`45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0`](https://stellar.expert/explorer/testnet/tx/45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0) | 6249120 | `005996968fc543979f956203f54319ea951050c88263f66be3c973a4cb318bac` |
| USDC | `GET /api/quote` | 0.1 USDC | [`7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715`](https://stellar.expert/explorer/testnet/tx/7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715) | 6249122 | `6aca4ae95290029ad4ed4f65c3f5de917f4c7741b92a9fd0dc3ce276c584b7bb` |
| USDC | `GET /api/premium/signal` | 0.25 USDC | [`88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735`](https://stellar.expert/explorer/testnet/tx/88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735) | 6249123 | `e597c2dcc90c1bd3eedc45ff6240f8993a675ca39c092d6669d31b85d499cfce` |

The full receipt objects, ledger totals and check tables are in [`docs/EVIDENCE.md`](docs/EVIDENCE.md). USDC for the run was
acquired on the Stellar DEX: 5 XLM → 11.81 USDC in
[`3a39a8b77955925cf6f710f39e0f5081ad88e41c98a11c11424f4383acc261e6`](https://stellar.expert/explorer/testnet/tx/3a39a8b77955925cf6f710f39e0f5081ad88e41c98a11c11424f4383acc261e6).

### Demo UI

![Receipt ledger in the demo UI, showing six verified testnet receipts in TUSDC, XLM and USDC](docs/img/demo-index.png)

> [!image-note] Source: local demo server (`npm run demo`, Stellar testnet), captured 2026-12-14 with headless Chrome. This is the receipts UI: paid resource buttons, verified volume per asset and the receipt ledger with explorer and verify links. One look: six payments across three assets were verified, signed and reconciled into one ledger.

### Public verifier

![The verify page reporting VALID RECEIPT for a USDC payment](docs/img/verify-valid.png)

> [!image-note] Source: `/verify?receipt=…` for the 0.10 USDC payment, Stellar testnet, captured 2026-12-14. The page recomputes the canonical hash, checks the Ed25519 signature, re-reads the transaction and shows all five on-chain checks plus the matched transfer. One look: the receipt is valid, signed by the trusted seller key, and backed by `7938d024…` on testnet.

### Why the base demo asset is TUSDC (and what a judge can check)

The self-contained demo mints its own testnet asset so `npm run demo` works with nothing but a friendbot account.
The e2e also pays in native XLM and in Circle's **testnet USDC** — that is the real-asset proof, and it needs no
faucet: the payer sells testnet XLM for USDC with a Stellar DEX path payment (documented in
`scripts/acquire-usdc.ts`). What was tried for Circle's faucet, for the record: `https://faucet.circle.com` is a
reCAPTCHA-protected web app, and Circle's faucet API (`POST https://api.circle.com/v1/faucet/drips`) returns
`401 {"message":"Invalid credentials."}` without an account API key, so neither is a programmatic route. A judge
can check the DEX route themselves: run `npm run acquire:usdc`, or inspect the swap transaction above on
stellar.expert and see XLM paid for USDC issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (Circle's public testnet issuer).

## Repository layout

```
src/
  config.ts              env → AppConfig (refuses anything but testnet)
  env.ts                 tiny .env loader
  verify-service.ts      receipt hash + signature + fresh on-chain re-check report
  stellar/               asset/SAC helpers, transaction submit helpers
  verifier/              chain reader (RPC + Horizon fallback), XDR event decode, pure evaluatePayment
  receipt/               canonical JSON, signing, verification, base64url encoding
  ledger/                node:sqlite ledger, filters, summary, CSV
  x402/wire.ts           x402 headers/body types and base64 helpers
  seller/x402.ts         challenge store + Express paymentGate
  client/x402-client.ts  x402Fetch: 402 → on-chain transfer → retry → receipt
  demo/                  Express app, pages, entrypoint
public/                  style.css, index.js, verify.js
scripts/                 setup-testnet, demo, acquire-usdc, capture-fixtures, capture-horizon-fixtures, reverify-evidence, e2e-testnet
fixtures/                captured testnet payloads + manifest
test/                    vitest suites + fixture readers
docs/EVIDENCE.md         generated proof of the real testnet run (3 assets)
docs/SUBMISSION.md       judge-facing package: pitch, run steps, evidence, gaps
docs/img/                screenshots of the demo UI and the verifier
AGENTS.md                short entry point for AI agents working in this repo
```

## Design notes and honest limitations

- **Stellar x402 binding is ours.** x402 has no finalised Stellar scheme to conform to; this repo implements the
  x402 request/response shape (`402` + `PaymentRequirements`, `PAYMENT-REQUIRED`, `X-PAYMENT`,
  `X-PAYMENT-RESPONSE`, `scheme: "exact"`, `network: "stellar-testnet"`) with a SEP-41 transfer as the payment.
- **Three assets, one code path.** TUSDC is self-issued by the setup script (so the demo is fully self-contained),
  native XLM needs no trustline, and USDC is Circle's public testnet asset acquired on the Stellar DEX. All three
  are verified, receipted and reconciled by the same code, with real transactions in `docs/EVIDENCE.md`. What is
  *not* used: Circle's faucet (web reCAPTCHA + API key, see [Why the base demo asset is TUSDC](#why-the-base-demo-asset-is-tusdc-and-what-a-judge-can-check)).
- **USDC liquidity is someone else's.** The DEX route depends on testnet order-book liquidity for
  `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. It was deep enough on 2026-12-14 (5 XLM bought about 11.8 USDC in both runs that
  day); if the book is empty the acquisition step fails loudly instead of faking a balance.
- **Challenges are in memory** in a single process (capped at 10 000 entries, pruned on use). Restarting the
  server invalidates open quotes; running several seller instances would need a shared challenge store.
- **No authentication or rate limiting** on the REST API. Receipts and verification are public read-only data by
  design; a production deployment would put the seller behind a reverse proxy with rate limits.
- **The demo payer is a convenience.** `POST /api/demo/pay` and `npm run e2e` use the throwaway testnet payer
  key from gitignored `.env` so a judge can reproduce a payment in one click. The seller itself never needs a
  payer key, and the payment is a normal on-chain transfer signed by the payer.
- **Verification needs live RPC or Horizon, and RPC retention is short.** Stellar testnet Soroban RPC keeps only
  120,960 ledgers (~7 days), so `getTransaction` returns `NOT_FOUND` for older payments. `/api/verify` reads the
  transaction from RPC first and, only on `NOT_FOUND`, falls back to Horizon: transaction status/close time, the
  quoted SAC contract's `transfer(from, to, amount)` invocation, and matching `account_debited`/`account_credited`
  effects. Horizon does not carry the raw SEP-41 contract event XDR (topic/data/event id); the fallback labels that
  gap explicitly instead of claiming the event. If RPC/Horizon are unreachable or fail, the report is invalid with
  `rpc_error` rather than trusting the receipt body.
- **Testnet only.** Mainnet configuration is rejected on purpose. Receipt signatures would work unchanged on
  mainnet, but this repository does not implement or test that.
- **Dependency advisory.** `npm audit` reports 5 advisories in the full tree (2 high in the production tree, in
  `axios` pinned by `@stellar/stellar-sdk` 17.5.0). The offered fix is a breaking downgrade of the SDK and is not
  applied; the flow above runs with the advisory in place. See [`docs/VERIFY.md`](docs/VERIFY.md) for the audit
  output.
