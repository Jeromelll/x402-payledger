# Reproducing a verified payment from a clean machine

A transcript of the shortest path a judge can follow. Every command and every output block below was captured in
a fresh temporary directory (`mktemp -d`, nothing reused from the development worktree) on 2026-12-14, against a
fresh clone of the default branch. **Stellar testnet only**; no wallet, account or funds needed.

**Tested commit:** `17bad45` — `17bad45 docs: state what a seller can do today and what is explicitly not built`.
Later commits in this repository update dependencies (a non-breaking `npm audit fix`), documentation and CI; the
code path exercised below is unchanged, and the post-update three-asset run is in [`EVIDENCE.md`](EVIDENCE.md).

Prerequisites: Node.js ≥ 22.13 and npm, plus outbound HTTPS to `https://soroban-testnet.stellar.org` and
`https://friendbot.stellar.org` (friendbot funds the throwaway accounts). The first start also deploys the demo
asset's Stellar Asset Contract, so it takes ~40 s.

## 1. Clone into a scratch directory

```sh
$ export WORK=$(mktemp -d)
$ cd "$WORK"
$ git clone https://github.com/Jeromelll/x402-payledger.git
Cloning into 'x402-payledger'...
$ cd x402-payledger
$ git rev-parse HEAD
17bad45
$ git log --oneline -1
17bad45 docs: state what a seller can do today and what is explicitly not built
```

## 2. Install

```sh
$ npm install
added 169 packages, and audited 170 packages in 4s

41 packages are looking for funding
  run `npm fund` for details

9 vulnerabilities (4 moderate, 3 high, 2 critical)

To address all issues, run:
  npm audit fix

Run `npm audit` for details.
```

That is the complete npm output. The audit advisories it reports are against transitive/dev dependencies and were
not addressed in this round.

## 3. Start the demo

```sh
$ npm run demo
> x402-payledger@0.1.0 demo
> NODE_OPTIONS=--disable-warning=ExperimentalWarning tsx scripts/demo.ts

No .env found — provisioning throwaway testnet keys first…

network:  testnet (Test SDF Network ; September 2015)
rpc:      https://soroban-testnet.stellar.org
issuer:   GAEJNL3FVC47MRM4NQUA2ACGAVXAUCKJHNIABUTEG7CPBXPIX7DLCEE7
seller:   GBRW37OD4LUZ3XPQFV3J7TU6QWDEW7MQ3C4PHYYB47NRJCW4PDSNNMIP
payer:    GDR2BZNVV3BPNPYQQVSXRMIMI76UWHBDQ4YK4PCKVLJEP5GLB45I5SOZ
asset:    TUSDC @ GAEJNL3FVC47MRM4NQUA2ACGAVXAUCKJHNIABUTEG7CPBXPIX7DLCEE7
SAC id:   CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA
funded issuer, seller, payer via friendbot
SAC deployed in tx 06c98debd49ef04c2163ca39d85a6a3985d0256dfb99857039c16d49d8a7c96a
trustline created for GBRW37OD4LUZ3XPQFV3J7TU6QWDEW7MQ3C4PHYYB47NRJCW4PDSNNMIP
trustline created for GDR2BZNVV3BPNPYQQVSXRMIMI76UWHBDQ4YK4PCKVLJEP5GLB45I5SOZ
minted 10000000000 base units (1000 TUSDC) to payer in tx f2e2ec1c8948f81baf39258d359b9270890299e2288f8bf6bb29fada0a400bd1
wrote /private/tmp/payledger-verify.DyC14P/x402-payledger/.env (gitignored)

next: npm run demo  — then open http://localhost:4021

x402 PayLedger seller — Stellar testnet only
  listening      http://localhost:4021  (port 4021)
  pay-to         GBRW37OD4LUZ3XPQFV3J7TU6QWDEW7MQ3C4PHYYB47NRJCW4PDSNNMIP
  asset          TUSDC · SAC CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA
  receipt signer GDOJ2P5LNIOPDWWWOZ42VB3LVEEM3HLSNXVMVWPANQ5JVPQOHCMKWJKL
  ledger         ./data/payledger.sqlite
  rpc            https://soroban-testnet.stellar.org
  demo payer     enabled (GDR2BZNVV3BPNPYQQVSXRMIMI76UWHBDQ4YK4PCKVLJEP5GLB45I5SOZ)
  paid resources /api/quote, /api/premium/signal

Open http://localhost:4021 and click "Pay & fetch" to run a real testnet payment.
```

`npm run demo` notices there is no `.env`, provisions throwaway testnet keys (three accounts funded by friendbot,
the demo asset's SAC deployed, 1000 TUSDC minted to the payer), writes `.env` with mode `0600`, then serves on
port 4021. In this run the server answered after ~43 s; later starts are immediate.

```sh
$ curl -s http://127.0.0.1:4021/api/health | python3 -m json.tool
{
    "ok": true,
    "network": "stellar-testnet",
    "rpcUrl": "https://soroban-testnet.stellar.org",
    "payTo": "GBRW37OD4LUZ3XPQFV3J7TU6QWDEW7MQ3C4PHYYB47NRJCW4PDSNNMIP",
    "asset": {
        "code": "TUSDC",
        "issuer": "GAEJNL3FVC47MRM4NQUA2ACGAVXAUCKJHNIABUTEG7CPBXPIX7DLCEE7",
        "contractId": "CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA",
        "decimals": 7
    },
    "assetLabel": "TUSDC:GAEJNL3FVC47MRM4NQUA2ACGAVXAUCKJHNIABUTEG7CPBXPIX7DLCEE7",
    "signer": "GDOJ2P5LNIOPDWWWOZ42VB3LVEEM3HLSNXVMVWPANQ5JVPQOHCMKWJKL",
    "receipts": 0
}
```

Healthy, and the ledger is empty at this point (`"receipts": 0`).

## 4. The one-click payment

Open <http://localhost:4021> and click **“Pay 0.1 TUSDC → GET /api/quote”**. The button sends exactly the request
below; it is written as `curl` here so the output can be quoted:

```sh
$ curl -s -X POST http://127.0.0.1:4021/api/demo/pay \
    -H 'content-type: application/json' \
    -d '{"path":"/api/quote"}' > pay.json
$ python3 pay_summary.py
ok: True | status: 200 | path: /api/quote
  request: GET /api/quote
  challenge 402: quote 1000000 base units of CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA to GBRW37OD4LUZ3XPQFV3J7TU6QWDEW7MQ3C4PHYYB47NRJCW4PDSNNMIP (request ch_673eb48e-71e5-47cc-ade6-70e2fe05973f)
  paid: SEP-41 transfer confirmed at ledger 6249003
  retry: GET /api/quote with x-payment header
  response 200: served; receipt e34646b9fa1a901f30f291a9c0c683129d490b98f68056d1c86f40bd702333d5
tx:       2442be7b84ba593eb9907ec142ea3686b4cc41e33ba63743a377cd45d9fc2fab
receipt:  e34646b9fa1a901f30f291a9c0c683129d490b98f68056d1c86f40bd702333d5
explorer: https://stellar.expert/explorer/testnet/tx/2442be7b84ba593eb9907ec142ea3686b4cc41e33ba63743a377cd45d9fc2fab
```

The steps are the whole x402 exchange: request → `402` challenge → on-chain SEP-41 transfer → retry with
`X-PAYMENT` → `200` with a signed receipt. The transaction is on Stellar testnet:
<https://stellar.expert/explorer/testnet/tx/2442be7b84ba593eb9907ec142ea3686b4cc41e33ba63743a377cd45d9fc2fab>.

## 5. `/verify` says VALID RECEIPT

The receipt is the `receipt` object in that response. The page takes it as base64url in the query string, which
is exactly what the demo UI links to:

```sh
$ python3 receipt_extract.py
receipt id: e34646b9fa1a901f30f291a9c0c683129d490b98f68056d1c86f40bd702333d5
$ curl -s "$(cat verify-url.txt)" | grep -o "VALID RECEIPT" | head -1
VALID RECEIPT
$ curl -s "$(cat verify-url.txt)" | grep -c ">pass<" || true
7
$ curl -s "$(cat verify-url.txt)" | grep -c ">fail<" || true
0
```

The same verdict as JSON:

```sh
$ curl -s -X POST http://127.0.0.1:4021/api/verify \
    -H 'content-type: application/json' \
    --data-binary @verify-request.json > verify.json
$ python3 verify_summary.py
valid: True
hash valid: True | signature valid: True | trusted signer: True
signer: GDOJ2P5LNIOPDWWWOZ42VB3LVEEM3HLSNXVMVWPANQ5JVPQOHCMKWJKL
on-chain valid: True
  tx_status: pass (SUCCESS)
  time_window: pass (2026-12-14T17:17:48.000Z)
  asset_contract: pass (CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA)
  recipient: pass (GBRW37OD4LUZ3XPQFV3J7TU6QWDEW7MQ3C4PHYYB47NRJCW4PDSNNMIP)
  amount: pass (1000000 base units)
evidence: 2442be7b84ba593eb9907ec142ea3686b4cc41e33ba63743a377cd45d9fc2fab | ledger 6249003 | 1000000 base units | 2026-12-14T17:17:48.000Z
```

All five on-chain checks pass (`tx_status`, `time_window`, `asset_contract`, `recipient`, `amount`); the canonical
hash matches and the Ed25519 signature is valid and signed by the seller's configured key (`trusted: true`).

## 6. Ledger reconciliation

```sh
$ curl -s http://127.0.0.1:4021/api/receipts/summary | python3 -m json.tool
{
    "count": 1,
    "payers": 1,
    "assets": [
        {
            "assetContractId": "CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA",
            "assetCode": "TUSDC",
            "count": 1,
            "amount": "1000000"
        }
    ],
    "endpoints": [
        {
            "endpoint": "GET /api/quote",
            "assetContractId": "CBHCVGNQTII6X3DJGFK4QCQG77IISIPKFRDNTYCFXIPET2BAEADQKSLA",
            "count": 1,
            "amount": "1000000"
        }
    ],
    "firstClosedAt": "2026-12-14T17:17:48.000Z",
    "lastClosedAt": "2026-12-14T17:17:48.000Z",
    "generatedAt": "2026-12-14T17:17:51.173Z"
}
$ curl -s http://127.0.0.1:4021/api/receipts.csv | head -2
receipt_id,tx_hash,ledger,closed_at,issued_at,payer,pay_to,asset_code,asset_contract,amount_base_units,amount_display,price_quoted_base_units,endpoint,request_id,signer,signature
e34646b9fa1a901f30f291a9c0c683129d490b98f68056d1c86f40bd702333d5,2442be7b84ba593eb9907ec142ea3686b4cc41e33ba63743a377cd45d9fc2fab,6249003,2026-12-14T1…
```

The CSV row is truncated here at 150 characters; the real row also carries the full signature and request id.
Amounts are integer base units (7 decimals), never floats.

## 7. Stop

`Ctrl-C`. The throwaway keys and the SQLite ledger remain in the temp directory and are not used anywhere else.

## Notes

- `npm test` runs 64 tests. The CI workflow (`.github/workflows/ci.yml`) runs `npm ci` and `npm test` on Node 22
  for every push and pull request; see the Actions tab of the repository.
- **No secret value appears in this transcript.** The three testnet secret keys and the receipt signing seed live
  only in the temp directory's gitignored `.env` (mode `0600`), are never printed by the setup or demo scripts,
  and were absent from every captured output, so nothing needed redaction. Every key shown above is a public
  testnet address.
- This transcript was produced at `17bad45`. Later commits update dependencies (non-breaking audit fixes),
  documentation and CI, not the flow reproduced here.
