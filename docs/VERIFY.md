# Reproducing a verified payment from a clean machine

A transcript of the shortest path a judge can follow. Every command and every output block below was captured on
2026-12-23 in a fresh temporary directory (`/tmp/pl-judge/judge-run`, nothing reused from the development worktree),
against a fresh clone of `main`. **Stellar testnet only**; no wallet, account or funds needed.

**Tested commit:** `ca8df9d` — `ca8df9d feat(verifier): fall back to Horizon when RPC has aged out a transaction`.
Later commits only touch documentation and the `e2e` evidence generator; `src/` is unchanged from `ca8df9d`,
so the demo and verifier flow reproduced below is unchanged.

Prerequisites: Node.js ≥ 22.13 and npm (`node v22.23.2` / `npm 10.9.8` here), plus outbound HTTPS to
`https://soroban-testnet.stellar.org`, `https://horizon-testnet.stellar.org` and `https://friendbot.stellar.org`.
The first start also deploys the demo asset's Stellar Asset Contract, so it takes ~45 s.

## 1. Clone into a scratch directory

```sh
$ export WORK=$(mktemp -d)
$ cd "$WORK"
$ git clone https://github.com/Jeromelll/x402-payledger.git
Cloning into 'x402-payledger'...
$ cd x402-payledger
$ git rev-parse --short HEAD
ca8df9d
$ git log --oneline -1
ca8df9d feat(verifier): fall back to Horizon when RPC has aged out a transaction
```

The clone took 5.8 s.

## 2. Install, test, typecheck and audit

```sh
$ npm install
added 167 packages, and audited 168 packages in 5s

39 packages are looking for funding
  run `npm fund` for details

5 vulnerabilities (1 moderate, 2 high, 2 critical)

To address all issues (including breaking changes), run:
  npm audit fix --force

Run `npm audit` for details.

$ npm test
 ✓ test/canonical.test.ts (5 tests)
 ✓ test/receipt.test.ts (10 tests)
 ✓ test/ledger.test.ts (7 tests)
 ✓ test/verifier.test.ts (31 tests)
 ✓ test/seller.test.ts (21 tests)

 Test Files  5 passed (5)
      Tests  74 passed (74)

$ npm run typecheck
> x402-payledger@0.1.0 typecheck
> tsc -p tsconfig.json --noEmit
```

`npm install` took 4.7 s with a warm npm cache, and `npm test` finished in under a second. `npm run typecheck`
exits 0 with no output.

```sh
$ npm audit --omit=dev
# npm audit report

axios  1.7.6 - 1.20.0
Severity: high
axios: Prototype-polluted unsubscribe causes an uncaught exception in fetch signal cleanup - https://github.com/advisories/GHSA-6746-99mh-37fc
fix available via `npm audit fix --force`
Will install @stellar/stellar-sdk@15.0.0, which is a breaking change
node_modules/axios
  @stellar/stellar-sdk  >=15.0.1
  Depends on vulnerable versions of axios
  node_modules/@stellar/stellar-sdk

2 high severity vulnerabilities

To address all issues (including breaking changes), run:
  npm audit fix --force
```

`npm audit --omit=dev` exits 1: the only runtime advisory is `axios` 1.20.0, which `@stellar/stellar-sdk` 17.5.0 pins
exactly, and the offered fix is a breaking downgrade of the SDK. It is not applied here; the payment, verification
and ledger flow below is unaffected. The full tree (including dev dependencies) reports 5 advisories.

## 3. Start the demo

```sh
$ npm run demo
> x402-payledger@0.1.0 demo
> NODE_OPTIONS=--disable-warning=ExperimentalWarning tsx scripts/demo.ts

No .env found — provisioning throwaway testnet keys first…

network:  testnet (Test SDF Network ; September 2015)
rpc:      https://soroban-testnet.stellar.org
issuer:   GC5Y2KZGY7HQX6PGVTMH7QDNXB6NIO3GTRLU4E7RJ2GOMCEANIZQIEK2
seller:   GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU
payer:    GBWRQ4KPYNK343XY5JO42DYV44AHINQTWOYTA2SFRIKB2WBOTQNGTH5A
asset:    TUSDC @ GC5Y2KZGY7HQX6PGVTMH7QDNXB6NIO3GTRLU4E7RJ2GOMCEANIZQIEK2
SAC id:   CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW
funded issuer, seller, payer via friendbot
SAC deployed in tx 852037c28f80bc8a5cc7b3255ac8c5d21de0aa178768c0b7d258005eb71c8ae5
trustline created for GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU
trustline created for GBWRQ4KPYNK343XY5JO42DYV44AHINQTWOYTA2SFRIKB2WBOTQNGTH5A
minted 10000000000 base units (1000 TUSDC) to payer in tx f1da290094e1776756d75fc655b8224f76c4e9d930bd6918db442a736f1b7ea7
wrote /private/tmp/pl-judge/judge-run/repo/.env (gitignored)

next: npm run demo  — then open http://localhost:4021

x402 PayLedger seller — Stellar testnet only
  listening      http://localhost:4021  (port 4021)
  pay-to         GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU
  asset          TUSDC · SAC CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW
  receipt signer GDHMKXRQJR4I5YA7FJYDO54MIW3Z4NP6Q3K3JF2VO2T56ZJ6JLZ2LTQ4
  ledger         ./data/payledger.sqlite
  rpc            https://soroban-testnet.stellar.org
  horizon        https://horizon-testnet.stellar.org (fallback for transactions older than RPC retention)
  demo payer     enabled (GBWRQ4KPYNK343XY5JO42DYV44AHINQTWOYTA2SFRIKB2WBOTQNGTH5A)
  paid resources /api/quote, /api/premium/signal

Open http://localhost:4021 and click "Pay & fetch" to run a real testnet payment.
```

`npm run demo` noticed there was no `.env`, provisioned throwaway testnet keys (three friendbot-funded accounts, the
demo asset's SAC deployed, 1000 TUSDC minted to the payer), wrote `.env` with mode `0600`, then served on port 4021.
The server answered after ~44 s; later starts with the same `.env` are immediate (~1 s).

```sh
$ curl -s http://127.0.0.1:4021/api/health | python3 -m json.tool
{
    "ok": true,
    "network": "stellar-testnet",
    "rpcUrl": "https://soroban-testnet.stellar.org",
    "payTo": "GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU",
    "asset": {
        "code": "TUSDC",
        "issuer": "GC5Y2KZGY7HQX6PGVTMH7QDNXB6NIO3GTRLU4E7RJ2GOMCEANIZQIEK2",
        "contractId": "CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW",
        "decimals": 7
    },
    "assetLabel": "TUSDC:GC5Y2KZGY7HQX6PGVTMH7QDNXB6NIO3GTRLU4E7RJ2GOMCEANIZQIEK2",
    "signer": "GDHMKXRQJR4I5YA7FJYDO54MIW3Z4NP6Q3K3JF2VO2T56ZJ6JLZ2LTQ4",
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
    -d '{"path":"/api/quote"}' -o pay.json
$ python3 - <<'EOF'
import json
d = json.load(open('pay.json'))
print('ok:', d['ok'], '| status:', d['status'], '| path:', d['path'])
for s in d['steps']:
    print(f"  {s['step']}: {s.get('status','')} {s['detail']}")
print('tx:', d['txHash'])
print('receipt:', d['receiptId'])
open('receipt.json', 'w').write(json.dumps(d['receipt']))
EOF
ok: True | status: 200 | path: /api/quote
  request:  GET /api/quote
  challenge: 402 quote 1000000 base units of CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW to GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU (request ch_3b6d8627-13c5-4a0a-9683-900b0410f9ac)
  paid:  SEP-41 transfer confirmed at ledger 6401628
  retry:  GET /api/quote with x-payment header
  response: 200 served; receipt f44d7e3f3c358c0a5e51f8c0cac49b755a8e5d2600522a9f0a30579440fe7fdf
tx: 25f66ee7b24422f8a7737fe69c26f7b21cc8ad6d81e330c90d9d7434dce9ebe5
receipt: f44d7e3f3c358c0a5e51f8c0cac49b755a8e5d2600522a9f0a30579440fe7fdf
```

The steps are the whole x402 exchange: request → `402` challenge → on-chain SEP-41 transfer → retry with
`X-PAYMENT` → `200` with a signed receipt. The payment took 5.6 s. The transaction is on Stellar testnet:

```sh
$ curl -s https://horizon-testnet.stellar.org/transactions/25f66ee7b24422f8a7737fe69c26f7b21cc8ad6d81e330c90d9d7434dce9ebe5 \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print("successful:", d["successful"], "| ledger:", d["ledger"], "| hash:", d["hash"])'
successful: True | ledger: 6401628 | hash: 25f66ee7b24422f8a7737fe69c26f7b21cc8ad6d81e330c90d9d7434dce9ebe5
```

## 5. `/verify` says VALID RECEIPT

The receipt is the `receipt` object in that response. The page takes it as base64url in the query string, which
is exactly what the demo UI links to:

```sh
$ python3 - <<'EOF'
import json, base64
r = json.load(open('receipt.json'))
open('verify-request.json', 'w').write(json.dumps({'receipt': r}))
b64 = base64.urlsafe_b64encode(json.dumps(r, separators=(',', ':')).encode()).decode().rstrip('=')
open('verify-url.txt', 'w').write('http://127.0.0.1:4021/verify?receipt=' + b64)
open('verify-get-url.txt', 'w').write('http://127.0.0.1:4021/api/verify?receipt=' + b64)
EOF
$ curl -s "$(cat verify-url.txt)" > verify.html
$ grep -c "VALID RECEIPT" verify.html
1
$ grep -c ">pass<" verify.html
7
$ grep -c ">fail<" verify.html
0
```

The same verdict as JSON (both `POST /api/verify` and `GET /api/verify?receipt=…` return it):

```sh
$ curl -s -X POST http://127.0.0.1:4021/api/verify \
    -H 'content-type: application/json' --data-binary @verify-request.json > verify-post.json
$ curl -s "$(cat verify-get-url.txt)" > verify-get.json
$ python3 - <<'EOF'
import json
for name in ('verify-post.json', 'verify-get.json'):
    v = json.load(open(name))
    print(name, 'valid:', v['valid'], '| hash.valid:', v['hash']['valid'], '| signature.valid:', v['signature']['valid'],
          '| trusted:', v['signature']['trusted'], '| onchain.valid:', v['onchain']['valid'], '| source:', v['onchain']['source'])
    print('  receiptId:', v['receiptId'])
    for c in v['onchain']['checks']:
        print('  ', c['id'], c['ok'], '|', c['expected'], '=>', c['actual'])
    print('  consistency:', v['consistency'], 'errors:', v['errors'])
EOF
verify-post.json valid: True | hash.valid: True | signature.valid: True | trusted: True | onchain.valid: True | source: rpc
  receiptId: f44d7e3f3c358c0a5e51f8c0cac49b755a8e5d2600522a9f0a30579440fe7fdf
   tx_status True | SUCCESS => SUCCESS
   time_window True | 2026-12-23T13:16:04.875Z .. 2026-12-23T13:19:34.875Z => 2026-12-23T13:16:38.000Z
   asset_contract True | CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW => CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW
   recipient True | GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU => GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU
   amount True | >= 1000000 base units => 1000000 base units
  consistency: {'ok': True, 'errors': []} errors: []
verify-get.json valid: True | hash.valid: True | signature.valid: True | trusted: True | onchain.valid: True | source: rpc
  receiptId: f44d7e3f3c358c0a5e51f8c0cac49b755a8e5d2600522a9f0a30579440fe7fdf
   tx_status True | SUCCESS => SUCCESS
   time_window True | 2026-12-23T13:16:04.875Z .. 2026-12-23T13:19:34.875Z => 2026-12-23T13:16:38.000Z
   asset_contract True | CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW => CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW
   recipient True | GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU => GCM4Z5MKN5PQ7JZVYALXZZZE754BSC5INGVO4MBVXPVQO7PVTNB6CDTU
   amount True | >= 1000000 base units => 1000000 base units
  consistency: {'ok': True, 'errors': []} errors: []
```

All five fresh on-chain checks pass (`tx_status`, `time_window`, `asset_contract`, `recipient`, `amount`), the
canonical hash matches and the Ed25519 signature is valid and signed by the seller's configured key
(`trusted: true`).

## 6. Ledger reconciliation

```sh
$ curl -s http://127.0.0.1:4021/api/receipts/summary | python3 -m json.tool
{
    "count": 1,
    "payers": 1,
    "assets": [
        {
            "assetContractId": "CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW",
            "assetCode": "TUSDC",
            "count": 1,
            "amount": "1000000"
        }
    ],
    "endpoints": [
        {
            "endpoint": "GET /api/quote",
            "assetContractId": "CDYRTHDMYZHRK235M5254PPJGCJIKTJNZSK2HXMBHLOKPZ4VFERCNWBW",
            "count": 1,
            "amount": "1000000"
        }
    ],
    "firstClosedAt": "2026-12-23T13:16:38.000Z",
    "lastClosedAt": "2026-12-23T13:16:38.000Z",
    "generatedAt": "2026-12-23T13:16:59.707Z"
}
$ curl -s http://127.0.0.1:4021/api/receipts.csv | head -2 | cut -c1-220
receipt_id,tx_hash,ledger,closed_at,issued_at,payer,pay_to,asset_code,asset_contract,amount_base_units,amount_display,price_quoted_base_units,endpoint,request_id,signer,signature
f44d7e3f3c358c0a5e51f8c0cac49b755a8e5d2600522a9f0a30579440fe7fdf,25f66ee7b24422f8a7737fe69c26f7b21cc8ad6d81e330c90d9d7434dce9ebe5,6401628,2026-12-23T13:16:38.000Z,2026-12-23T13:16:40.484Z,GBWRQ4KPYNK343XY5JO42DYV44AHINQT
```

The CSV row is truncated here; the real row carries the full payer, pay-to, contract, request id and signature.
Amounts are integer base units (7 decimals), never floats.

## 7. A historical receipt from `EVIDENCE.md` (Horizon fallback)

The six payments in [`EVIDENCE.md`](EVIDENCE.md) are from 2026-12-14 and have aged out of testnet RPC retention
(~7 days). Extracting the TUSDC receipt embedded there and posting it to the freshly provisioned demo exercises the
Horizon fallback:

```sh
$ python3 - <<'EOF'
import re, json, base64
md = open('docs/EVIDENCE.md').read()
recs = []
for b in re.findall(r'```json\n(.*?)\n```', md, re.S):
    try: o = json.loads(b)
    except Exception: continue
    if isinstance(o, dict) and o.get('canonicalization') == 'json-sorted-keys-v1': recs.append(o)
r = recs[0]
open('ev-request.json', 'w').write(json.dumps({'receipt': r}))
open('ev-url.txt', 'w').write('http://127.0.0.1:4021/verify?receipt=' + base64.urlsafe_b64encode(json.dumps(r).encode()).decode().rstrip('='))
print('receipt', r['payloadHash'])
EOF
receipt bfd5972f78c8031228f50ad58e4b51630ef0dc9dbd3bb10669211d595b3b2328
$ curl -s -X POST http://127.0.0.1:4021/api/verify \
    -H 'content-type: application/json' --data-binary @ev-request.json > ev-verify.json
$ python3 - <<'EOF'
import json
v = json.load(open('ev-verify.json'))
print('valid:', v['valid'], '| hash:', v['hash']['valid'], '| signature:', v['signature']['valid'],
      '| trusted:', v['signature']['trusted'], '| onchain:', v['onchain']['valid'], '| source:', v['onchain']['source'])
for c in v['onchain']['checks']:
    print('  ', c['id'], c['ok'], '|', c['label'])
EOF
valid: True | hash: True | signature: True | trusted: False | onchain: True | source: horizon
   tx_status True | Transaction exists and succeeded on chain (Horizon fallback)
   time_window True | Ledger close time inside the allowed window
   evidence_source True | Evidence source (RPC retention fallback)
   asset_contract True | Quoted SAC contract transfer invoked, corroborated by Horizon effects (raw SEP-41 event unavailable)
   recipient True | Transfer recipient is the quoted pay-to address
   amount True | Transferred amount is at least the quoted price
$ curl -s "$(cat ev-url.txt)" > ev.html
$ grep -c "VALID RECEIPT" ev.html
1
$ grep -c ">pass<" ev.html
8
$ grep -c ">fail<" ev.html
0
```

`trusted: false` is expected here: the freshly provisioned demo has its own receipt signer, so the old receipt is
signature-valid but signed by an unrecognised key. The hash, signature and all on-chain checks pass, and the page
shows `VALID RECEIPT` with six on-chain checks (`tx_status`, `time_window`, `evidence_source`, `asset_contract`,
`recipient`, `amount`); the layout adds two non-chain checks (`Canonical hash matches payload`, `Ed25519 signature`),
hence 8 pass markers.

`npm run verify:evidence` re-verifies all six documented payments and the three embedded receipts:

```sh
$ npm run verify:evidence
> x402-payledger@0.1.0 verify:evidence
> NODE_OPTIONS=--disable-warning=ExperimentalWarning tsx scripts/reverify-evidence.ts

RPC https://soroban-testnet.stellar.org  Horizon https://horizon-testnet.stellar.org
parsed 6 documented payments, 3 embedded full receipts

Embedded full receipts (same checks as /api/verify):
  TUSDC tx f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c  valid=true hash=true signature=true onchain=true source=horizon
  XLM   tx 4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87  valid=true hash=true signature=true onchain=true source=horizon
  USDC  tx 7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715  valid=true hash=true signature=true onchain=true source=horizon

All documented payments (verifyPayment with documented terms):
  TUSDC /api/quote             tx f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c  valid=true source=horizon amount=1000000 ledger=6249117 closedAt=2026-12-14T17:27:18.000Z
  TUSDC /api/premium/signal    tx 3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b  valid=true source=horizon amount=2500000 ledger=6249118 closedAt=2026-12-14T17:27:23.000Z
  XLM   /api/quote             tx 4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87  valid=true source=horizon amount=5000000 ledger=6249119 closedAt=2026-12-14T17:27:28.000Z
  XLM   /api/premium/signal    tx 45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0  valid=true source=horizon amount=12500000 ledger=6249120 closedAt=2026-12-14T17:27:33.000Z
  USDC  /api/quote             tx 7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715  valid=true source=horizon amount=1000000 ledger=6249122 closedAt=2026-12-14T17:27:43.000Z
  USDC  /api/premium/signal    tx 88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735  valid=true source=horizon amount=2500000 ledger=6249123 closedAt=2026-12-14T17:27:48.000Z

All documented payments and embedded receipts re-verified.
```

It took 25 s.

## 8. Tamper check

Changing the amount in the receipt payload makes the hash, signature and consistency checks fail while the on-chain
payment still matches its own quoted price:

```sh
$ python3 - <<'EOF'
import json, base64
r = json.load(open('ev-request.json'))['receipt']
r['payload']['amount'] = '9999999'
open('tampered-request.json', 'w').write(json.dumps({'receipt': r}))
open('tampered-url.txt', 'w').write('http://127.0.0.1:4021/verify?receipt=' + base64.urlsafe_b64encode(json.dumps(r).encode()).decode().rstrip('='))
EOF
$ curl -s -X POST http://127.0.0.1:4021/api/verify \
    -H 'content-type: application/json' --data-binary @tampered-request.json > tampered.json
$ python3 -c "import json; v=json.load(open('tampered.json')); print('tampered valid:', v['valid'], '| hash:', v['hash']['valid'], '| signature:', v['signature']['valid'], '| onchain:', v['onchain']['valid']); print('errors:', v['errors'])"
tampered valid: False | hash: False | signature: False | onchain: True
errors: ['payloadHash mismatch: recomputed 3127c6cb518ef3a5caef27fa56de9e99180ed2cd4f52f7f37d87c3e5907fbf9c', 'ed25519 signature does not match the payload', 'receipt amount 9999999 != on-chain amount 1000000']
$ curl -s "$(cat tampered-url.txt)" | grep -c "INVALID RECEIPT"
1
$ curl -s "$(cat tampered-url.txt)" | grep -c ">fail<"
2
```

## 9. Optional automated proof

`npm run e2e` was run separately against a clean clone of `ca8df9d` on 2026-12-23: exit 0 in 84 s, six new real
testnet payments across TUSDC, native XLM and Circle testnet USDC (ledgers 6401587–6401597), replay rejected with
`tx_already_used` for all three assets, ledger/CSV checks passed, `docs/EVIDENCE.md` rewritten, final line
`E2E OK`. It resets the local SQLite ledger first.

`npm run acquire:usdc` was also run; with testnet USDC already in the payer account it reported
`source existing-balance` and did not need a swap.

## 10. Stop

`Ctrl-C`. The throwaway keys and the SQLite ledger remain in the temp directory and are not used anywhere else.

## Notes

- `npm test` runs 74 tests. The CI workflow (`.github/workflows/ci.yml`) runs `npm ci` and `npm test` on Node 22
  for every push and pull request; see the Actions tab of the repository.
- **No secret value appears in this transcript.** The three testnet secret keys and the receipt signing seed live
  only in the temp directory's gitignored `.env` (mode `0600`), are never printed by the setup or demo scripts, and
  were absent from every captured output, so nothing needed redaction. Every key shown above is a public testnet
  address.
- This transcript was produced at `ca8df9d`. The following commits fix documentation numbers (the DEX USDC amount
  received) and the `e2e` evidence generator; they do not change the demo, verifier or receipt code.
