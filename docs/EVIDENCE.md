# Evidence — real testnet x402 payment, verified, receipted, reconciled

Captured 2026-12-14T16:33:31.133Z by `npm run e2e` (`scripts/e2e-testnet.ts`).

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
| `/api/quote` | 0.1 TUSDC | [`9fc39e20941ceb300ebf025dda7a9b11006152546c81c0228f05d0ecb18624fa`](https://stellar.expert/explorer/testnet/tx/9fc39e20941ceb300ebf025dda7a9b11006152546c81c0228f05d0ecb18624fa) | 6248470 | 2026-12-14T16:33:23.000Z | `e415f57a818a74d322838bc10bcf0236e1abeab11d1cd078b48a430b5bf59bd7` |
| `/api/premium/signal` | 0.25 TUSDC | [`2d75f690c7caa7c42f9d1047fb3050eee55dc318f235c60327a0d49334aeb1f4`](https://stellar.expert/explorer/testnet/tx/2d75f690c7caa7c42f9d1047fb3050eee55dc318f235c60327a0d49334aeb1f4) | 6248471 | 2026-12-14T16:33:28.000Z | `af2d4bceb9a9d5749962642275b16aa916a746b594166df73570924bcd9d4d83` |

Each row came from the full x402 exchange: `GET` without payment → `402` with `PaymentRequirements` and a
`requestId` → client submits a SEP-41 `transfer(payer → payTo, ≥ price)` to the SAC on testnet → client retries
with `X-PAYMENT: base64({txHash, requestId})` → seller verifies the transaction on-chain, signs a receipt, stores
it, and returns `200` with the receipt.

## Verification through the public endpoints

### `/api/quote` — `9fc39e20941ceb300ebf025dda7a9b11006152546c81c0228f05d0ecb18624fa`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`e415f57a818a74d322838bc10bcf0236e1abeab11d1cd078b48a430b5bf59bd7`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T16:32:49.768Z .. 2026-12-14T16:36:19.768Z` | `2026-12-14T16:33:23.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 1000000 base units` | `1000000 base units` |

Evidence read from the chain: tx `9fc39e20941ceb300ebf025dda7a9b11006152546c81c0228f05d0ecb18624fa`, ledger 6248470, closed 2026-12-14T16:33:23.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 1000000 base units of `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` (event transfers: 1).

### `/api/premium/signal` — `2d75f690c7caa7c42f9d1047fb3050eee55dc318f235c60327a0d49334aeb1f4`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`af2d4bceb9a9d5749962642275b16aa916a746b594166df73570924bcd9d4d83`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T16:32:56.308Z .. 2026-12-14T16:36:26.308Z` | `2026-12-14T16:33:28.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 2500000 base units` | `2500000 base units` |

Evidence read from the chain: tx `2d75f690c7caa7c42f9d1047fb3050eee55dc318f235c60327a0d49334aeb1f4`, ledger 6248471, closed 2026-12-14T16:33:28.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 2500000 base units of `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` (event transfers: 1).


The rendered verify page (`GET /verify?receipt=…`) was fetched for each receipt and contained `VALID RECEIPT`.

## Replay protection

Presenting the first transaction hash again with a fresh challenge returned HTTP 402 with code
`tx_already_used` — one on-chain payment backs exactly one receipt.

## Ledger reconciliation

- `GET /api/receipts`: 2 receipts; both receipts from this run are present.
- `GET /api/receipts/summary`: 2 receipts; 2 × TUSDC = 0.35 TUSDC (3500000 base units).
- `GET /api/receipts/e415f57a818a74d322838bc10bcf0236e1abeab11d1cd078b48a430b5bf59bd7`: returned the first record.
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
    "issuedAt": "2026-12-14T16:33:25.318Z",
    "txHash": "9fc39e20941ceb300ebf025dda7a9b11006152546c81c0228f05d0ecb18624fa",
    "ledger": 6248470,
    "closedAt": "2026-12-14T16:33:23.000Z",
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
    "requestId": "ch_412b1731-088c-4e2c-a499-1f3621d25fc5",
    "window": {
      "start": "2026-12-14T16:32:49.768Z",
      "end": "2026-12-14T16:36:19.768Z"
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
  "payloadHash": "e415f57a818a74d322838bc10bcf0236e1abeab11d1cd078b48a430b5bf59bd7",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "QQxddxyr/5rHNH91V49zM92VpSIUKY5enFxYQgeCUBqBsv0sza42GQqgxu5J7uGSXMJpZGtUsjoctg3tK6EyDg=="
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
