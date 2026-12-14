# Evidence — real testnet x402 payment, verified, receipted, reconciled

Captured 2026-12-14T16:38:14.732Z by `npm run e2e` (`scripts/e2e-testnet.ts`).

Everything below is from **Stellar testnet** only. No mainnet, no real funds.

## Setup

| | |
|---|---|
| Network | `stellar-testnet` (Test SDF Network ; September 2015) |
| RPC | `https://soroban-testnet.stellar.org` |
| Asset | `TUSDC` at issuer `GCSZCVY3BH6AVJV4DDQO7OZIHY2QOERRNQIMJ6C7VUL3CG4R3YYPRPCY` — SEP-41 SAC `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Pay-to (seller) | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Payer | `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` |
| Receipt signer | `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6` |
| Ledger DB | `./data/payledger.sqlite` (2 receipts after this run) |

The asset is a throwaway testnet asset (`TUSDC`) issued by `scripts/setup-testnet.ts`, because
Circle's testnet USDC faucet is not reachable programmatically. The verifier is asset-agnostic — the same
code path verifies testnet USDC when `PAYLEDGER_ASSET_CODE=USDC` and `PAYLEDGER_ASSET_ISSUER` is Circle's
public testnet issuer (its SAC id is the well-known testnet USDC contract).

## Payments

| Resource | Price | Transaction | Ledger | Ledger close (UTC) | Receipt id |
|---|---|---|---|---|---|
| `/api/quote` | 0.1 TUSDC | [`a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549`](https://stellar.expert/explorer/testnet/tx/a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549) | 6248527 | 2026-12-14T16:38:08.000Z | `b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf` |
| `/api/premium/signal` | 0.25 TUSDC | [`08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee`](https://stellar.expert/explorer/testnet/tx/08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee) | 6248528 | 2026-12-14T16:38:13.000Z | `3f24333f8cd53bba200d20b46c98dae634b5440f7632d03e2e26d8c3aa78e3cd` |

Each row came from the full x402 exchange: `GET` without payment → `402` with `PaymentRequirements` and a
`requestId` → client submits a SEP-41 `transfer(payer → payTo, ≥ price)` to the SAC on testnet → client retries
with `X-PAYMENT: base64({txHash, requestId})` → seller verifies the transaction on-chain, signs a receipt, stores
it, and returns `200` with the receipt.

## Verification through the public endpoints

### `/api/quote` — `a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T16:37:35.222Z .. 2026-12-14T16:41:05.222Z` | `2026-12-14T16:38:08.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 1000000 base units` | `1000000 base units` |

Evidence read from the chain: tx `a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549`, ledger 6248527, closed 2026-12-14T16:38:08.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 1000000 base units of `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` (event transfers: 1).

### `/api/premium/signal` — `08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`3f24333f8cd53bba200d20b46c98dae634b5440f7632d03e2e26d8c3aa78e3cd`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T16:37:40.368Z .. 2026-12-14T16:41:10.368Z` | `2026-12-14T16:38:13.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 2500000 base units` | `2500000 base units` |

Evidence read from the chain: tx `08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee`, ledger 6248528, closed 2026-12-14T16:38:13.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 2500000 base units of `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` (event transfers: 1).


The rendered verify page (`GET /verify?receipt=…`) was fetched for each receipt and contained `VALID RECEIPT`.

## Replay protection

Presenting the first transaction hash again with a fresh challenge returned HTTP 402 with code
`tx_already_used` — one on-chain payment backs exactly one receipt.

## Ledger reconciliation

- `GET /api/receipts`: 2 receipts; both receipts from this run are present.
- `GET /api/receipts/summary`: 2 receipts; 2 × TUSDC = 0.35 TUSDC (3500000 base units).
- `GET /api/receipts/b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf`: returned the first record.
- `GET /api/receipts.csv`: 2 data rows; header:
  `receipt_id,tx_hash,ledger,closed_at,issued_at,payer,pay_to,asset_code,asset_contract,amount_base_units,amount_display,price_quoted_base_units,endpoint,request_id,signer,signature`
- `getTransaction` on the RPC independently returned `SUCCESS` for both hashes.

## Receipt for `/api/quote`

```json
{
  "payload": {
    "version": 1,
    "type": "x402-payment-receipt",
    "network": "stellar-testnet",
    "issuedAt": "2026-12-14T16:38:09.480Z",
    "txHash": "a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549",
    "ledger": 6248527,
    "closedAt": "2026-12-14T16:38:08.000Z",
    "payer": "GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING",
    "payTo": "GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX",
    "assetContractId": "CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE",
    "assetCode": "TUSDC",
    "assetIssuer": "GCSZCVY3BH6AVJV4DDQO7OZIHY2QOERRNQIMJ6C7VUL3CG4R3YYPRPCY",
    "decimals": 7,
    "amount": "1000000",
    "amountDisplay": "0.1",
    "priceQuoted": "1000000",
    "endpoint": "GET /api/quote",
    "requestId": "ch_e9b199e0-4252-4444-a466-cf84196bee08",
    "window": {
      "start": "2026-12-14T16:37:35.222Z",
      "end": "2026-12-14T16:41:05.222Z"
    },
    "evidence": {
      "transfers": [
        {
          "from": "GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING",
          "to": "GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX",
          "amount": "1000000",
          "assetContractId": "CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE"
        }
      ]
    }
  },
  "payloadHash": "b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "48lzFF+FdRIuoDsaodag/PBSN3tjcIWywPX9BhfROb9SAixqlWcZ+GHX88nVo/FskjuERBAuxrhm54aKvvNtCw=="
  }
}
```

## What is honest about this evidence

- The payment asset is a self-issued testnet asset, not Circle testnet USDC (see Setup).
- The x402 binding for Stellar (`scheme: "exact"`, `X-PAYMENT`/`PAYMENT-REQUIRED` headers, `requestId`) is this
  project's implementation: it follows the x402 request/response shape, but there is no finalised Stellar x402
  scheme to conform to.
- The demo payer key lives in gitignored `.env` and is used only by the setup/e2e/demo scripts. It is a
  throwaway testnet key.
- The seller server keeps 402 challenges in memory (single process). Restarting the server invalidates open quotes.
