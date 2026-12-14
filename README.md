# x402 PayLedger

**For every 402 → 200 exchange, prove on-chain that the money arrived, then sign a receipt anyone can verify.**

PayLedger is a seller-side toolkit for [x402](https://www.x402.org/)-style paid APIs on **Stellar testnet**. It
turns a quoted price into an on-chain check, a canonical Ed25519-signed receipt, and a reconcilable SQLite ledger.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit).

## What is in the box

| Piece | What it does |
|---|---|
| **Verifier** (`src/verifier/`) | Given a transaction hash, quoted price, asset contract id, pay-to address and time window, reads the transaction from Stellar RPC, decodes its contract events and returns a structured verdict with the checks it ran. |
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
- Outbound HTTPS to Stellar **testnet** (`https://soroban-testnet.stellar.org`) and to friendbot
  (`https://friendbot.stellar.org`, for funding throwaway accounts).
- No Stellar account, wallet or mainnet funds are needed — the setup script creates three throwaway testnet
  accounts and a throwaway testnet asset for you.

This project is **testnet only**. `STELLAR_NETWORK` must be `testnet`; anything else makes the server refuse to
start.

### Environment variables

Copy `.env.example` to `.env` and fill it in, or let `npm run setup:testnet` write `.env` for you (it is
gitignored). **Never commit `.env`.** Only `.env.example` belongs in git.

| Variable | Required | Meaning |
|---|---|---|
| `STELLAR_NETWORK` | yes | Must be `testnet`. |
| `STELLAR_RPC_URL` | no | Soroban RPC endpoint. Default `https://soroban-testnet.stellar.org`. |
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
gitignored `.env`), and then starts the server. First start takes ~35 s; later starts are immediate. You can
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

Equivalent without the button, from a terminal (server running in another terminal):

```sh
# 1. ask for a quote — you get 402 + PaymentRequirements + requestId
curl -i http://localhost:4021/api/quote

# 2. the whole flow, automated (uses the demo payer from .env, writes docs/EVIDENCE.md)
npm run e2e
```

`npm run e2e` starts a seller app, pays for both paid resources with your funded testnet payer, verifies both
receipts through `/api/verify` and `/verify`, checks the replay rejection, checks the ledger REST endpoints and
CSV, and rewrites `docs/EVIDENCE.md` with the tx hashes and receipts from that run. It wrote the committed
evidence (two testnet transactions, see [docs/EVIDENCE.md](docs/EVIDENCE.md)).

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

RPC failures return `rpc_error` instead of throwing. The transaction and its events are read with
`getTransaction` (per-transaction `events.contractEventsXdr`); if a node does not return per-tx events, the
verifier falls back to `getEvents` over the transaction's ledger filtered by contract id and matched on txHash.
Decoding uses `@stellar/stellar-sdk`'s `scValToNative`.

**Replay protection**: one transaction hash can back at most one receipt (`tx_hash UNIQUE` in SQLite, checked
before signing). Presenting the same tx again returns `402` with `tx_already_used`, and a challenge is bound to
its HTTP method + path and expires with its quote window.

## Tests

```sh
npm test        # 64 tests: canonical JSON, receipts, ledger, verifier, seller/server
npm run typecheck
```

Verifier tests replay **real captured testnet payloads** in `fixtures/` (see `fixtures/README.md` and
`fixtures/manifest.json`): a 0.10 payment, a 0.25 overpayment, a 0.05 underpayment, a classic XLM payment that
emits a native-asset transfer event (asset mismatch), and a `getEvents` response for the fallback path. Fixtures
were captured by `scripts/capture-fixtures.ts`. Seller/server tests drive the real Express app against those
fixtures with a fixed clock, so a full 402 → 200 → receipt → verify cycle is exercised without network access.

## Evidence

`docs/EVIDENCE.md` is generated by `npm run e2e` and records the real testnet run: transaction hashes, ledger
numbers, the full signed receipt, every check with observed values, the replay rejection, and ledger/CSV totals.

Committed run (Stellar testnet, 2026-12-14):

- `GET /api/quote` — 0.1 TUSDC — tx `a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549` (ledger 6248527), receipt `b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf`
- `GET /api/premium/signal` — 0.25 TUSDC — tx `08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee` (ledger 6248528), receipt `3f24333f8cd53bba200d20b46c98dae634b5440f7632d03e2e26d8c3aa78e3cd`

## Repository layout

```
src/
  config.ts              env → AppConfig (refuses anything but testnet)
  env.ts                 tiny .env loader
  verify-service.ts      receipt hash + signature + fresh on-chain re-check report
  stellar/               asset/SAC helpers, transaction submit helpers
  verifier/              chain reader (RPC), XDR event decode, pure evaluatePayment
  receipt/               canonical JSON, signing, verification, base64url encoding
  ledger/                node:sqlite ledger, filters, summary, CSV
  x402/wire.ts           x402 headers/body types and base64 helpers
  seller/x402.ts         challenge store + Express paymentGate
  client/x402-client.ts  x402Fetch: 402 → on-chain transfer → retry → receipt
  demo/                  Express app, pages, entrypoint
public/                  style.css, index.js, verify.js
scripts/                 setup-testnet, capture-fixtures, e2e-testnet
fixtures/                captured testnet payloads + manifest
test/                    vitest suites + fixture readers
docs/EVIDENCE.md         generated proof of the real testnet run
```

## Design notes and honest limitations

- **Stellar x402 binding is ours.** x402 has no finalised Stellar scheme to conform to; this repo implements the
  x402 request/response shape (`402` + `PaymentRequirements`, `PAYMENT-REQUIRED`, `X-PAYMENT`,
  `X-PAYMENT-RESPONSE`, `scheme: "exact"`, `network: "stellar-testnet"`) with a SEP-41 transfer as the payment.
- **The evidence run uses a self-issued testnet asset (`TUSDC`), not Circle testnet USDC.** Circle's faucet is
  not reachable programmatically, so the demo asset is issued by the setup script. The verifier is asset-agnostic:
  setting `PAYLEDGER_ASSET_CODE=USDC` and `PAYLEDGER_ASSET_ISSUER` to Circle's public testnet issuer derives the
  well-known testnet USDC SAC contract id and verifies it the same way. That configuration has not been exercised
  end to end here because the payer would need testnet USDC.
- **Challenges are in memory** in a single process (capped at 10 000 entries, pruned on use). Restarting the
  server invalidates open quotes; running several seller instances would need a shared challenge store.
- **No authentication or rate limiting** on the REST API. Receipts and verification are public read-only data by
  design; a production deployment would put the seller behind a reverse proxy with rate limits.
- **The demo payer is a convenience.** `POST /api/demo/pay` and `npm run e2e` use the throwaway testnet payer
  key from gitignored `.env` so a judge can reproduce a payment in one click. The seller itself never needs a
  payer key, and the payment is a normal on-chain transfer signed by the payer.
- **Verification needs the RPC.** `/api/verify` re-reads the chain; if the RPC is unreachable the report is
  invalid with `rpc_error` rather than trusting the receipt body.
- **Testnet only.** Mainnet configuration is rejected on purpose. Receipt signatures would work unchanged on
  mainnet, but this repository does not implement or test that.
