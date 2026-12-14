# Evidence — real testnet x402 payments in three assets

Captured 2026-12-14T17:05:55.151Z by `npm run e2e` (`scripts/e2e-testnet.ts`).

Everything below is from **Stellar testnet** only. No mainnet, no real funds.

## Setup

| | |
|---|---|
| Network | `stellar-testnet` (Test SDF Network ; September 2015) |
| RPC | `https://soroban-testnet.stellar.org` |
| Horizon | `https://horizon-testnet.stellar.org` |
| Pay-to (seller) | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Payer | `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` |
| Receipt signer | `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6` |
| Ledger DB | `./data/payledger.sqlite` (6 receipts from this run) |
| USDC | Circle's public testnet issuer, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

The seller ran one instance per asset (same pay-to address, same signer, same ledger) and each instance quoted,
verified, signed and recorded its payments independently. The e2e reset the local ledger before the run, so the
totals below describe exactly the six payments listed.

## Assets

| Code | Issuer | SEP-41 SAC | Quote price | How it was obtained |
|---|---|---|---|---|
| TUSDC | `GCSZCVY3BH6AVJV4DDQO7OZIHY2QOERRNQIMJ6C7VUL3CG4R3YYPRPCY` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | 0.1 TUSDC | self-issued testnet asset, minted by scripts/setup-testnet.ts |
| XLM | native | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | 0.5 XLM | native asset through its SAC, accounts funded by friendbot |
| USDC | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | 0.1 USDC | Circle's public testnet USDC, bought with XLM on the Stellar DEX |

### USDC acquisition (no faucet, no captcha, no API key)

DEX path payment: sold 5 XLM, received 58.0437169 USDC (destMin 0.1666667), tx [`9751c68a17134334835851678e8d25abdaa6f6b731763c7764c0ec4fab540b2f`](https://stellar.expert/explorer/testnet/tx/9751c68a17134334835851678e8d25abdaa6f6b731763c7764c0ec4fab540b2f), ledger 6248853.

Trustlines: payer already present, seller already present. Amounts: payer USDC 46.2256677 → 58.0437169.

Why not Circle's faucet: `https://faucet.circle.com` is a reCAPTCHA-protected web app, and Circle's faucet API
(`POST https://api.circle.com/v1/faucet/drips`) answers `401 {"message":"Invalid credentials."}` without an
account API key. The Stellar DEX route needs neither: it trades testnet XLM (from friendbot) for the asset
issued by Circle's public testnet issuer.

## Payments

Each row is the full x402 exchange: `GET` without payment → `402` with `PaymentRequirements` and a `requestId` →
client submits a SEP-41 `transfer(payer → payTo, ≥ price)` to that asset's SAC on testnet → client retries with
`X-PAYMENT: base64({txHash, requestId})` → seller verifies the transaction on-chain, signs a receipt, stores it,
and returns `200` with the receipt.

| Asset | Resource | Price | Transaction | Ledger | Ledger close (UTC) | Matched transfer | Receipt id |
|---|---|---|---|---|---|---|---|
| TUSDC | `/api/quote` | 0.1 TUSDC | [`c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c`](https://stellar.expert/explorer/testnet/tx/c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c) | 6248854 | 2026-12-14T17:05:23.000Z | 0.1 TUSDC | `6b1bbbe36ff389085b79de5ba51fa7a846ec96b885121aab855a3d12637217c8` |
| TUSDC | `/api/premium/signal` | 0.25 TUSDC | [`c357bab5e697b542059697f8788d17b0953cd0417551eee6e06d51c94b07a78b`](https://stellar.expert/explorer/testnet/tx/c357bab5e697b542059697f8788d17b0953cd0417551eee6e06d51c94b07a78b) | 6248855 | 2026-12-14T17:05:28.000Z | 0.25 TUSDC | `4c28941455514061a41de00bc848ab3815082a1ad87ebd575c4d415a298376af` |
| XLM | `/api/quote` | 0.5 XLM | [`0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f`](https://stellar.expert/explorer/testnet/tx/0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f) | 6248856 | 2026-12-14T17:05:33.000Z | 0.5 XLM | `dedda69456f7e22c037143215909e4f057a3f48b1e1b8f82fd6d9de8e5d126ef` |
| XLM | `/api/premium/signal` | 1.25 XLM | [`215605dc3c95d54948d487637acb018527fdce1e72024138748539d4e50c53d6`](https://stellar.expert/explorer/testnet/tx/215605dc3c95d54948d487637acb018527fdce1e72024138748539d4e50c53d6) | 6248857 | 2026-12-14T17:05:38.000Z | 1.25 XLM | `9bd5d2473fe4dd52a5b7c5a695371eef8b915176de4689af26580e123d35a525` |
| USDC | `/api/quote` | 0.1 USDC | [`83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f`](https://stellar.expert/explorer/testnet/tx/83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f) | 6248859 | 2026-12-14T17:05:48.000Z | 0.1 USDC | `ddbdf3fec8d10b271721e9034eada72ba8172e817deb95915c1c45a507a98b8c` |
| USDC | `/api/premium/signal` | 0.25 USDC | [`570d1091ca7b39e4b732c4ef39b860963bfba74f9fe4f9b9ef02406df1013082`](https://stellar.expert/explorer/testnet/tx/570d1091ca7b39e4b732c4ef39b860963bfba74f9fe4f9b9ef02406df1013082) | 6248860 | 2026-12-14T17:05:53.000Z | 0.25 USDC | `47740b69301bd1a00c6205657a4369633ff1b9cba84aa86741dbfbcb24babee5` |

## Verification through the public endpoints

### TUSDC — `c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`6b1bbbe36ff389085b79de5ba51fa7a846ec96b885121aab855a3d12637217c8`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T17:04:50.536Z .. 2026-12-14T17:08:20.536Z` | `2026-12-14T17:05:23.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 1000000 base units` | `1000000 base units` |

Chain evidence: tx `c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c`, ledger 6248854, closed 2026-12-14T17:05:23.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 1000000 base units of `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE`.

The rendered verify page (`GET /verify?receipt=…`) was fetched for this receipt and every receipt below and contained `VALID RECEIPT`.

### XLM — `0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`dedda69456f7e22c037143215909e4f057a3f48b1e1b8f82fd6d9de8e5d126ef`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T17:05:00.764Z .. 2026-12-14T17:08:30.764Z` | `2026-12-14T17:05:33.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 5000000 base units` | `5000000 base units` |

Chain evidence: tx `0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f`, ledger 6248856, closed 2026-12-14T17:05:33.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 5000000 base units of `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

The rendered verify page (`GET /verify?receipt=…`) was fetched for this receipt and every receipt below and contained `VALID RECEIPT`.

### USDC — `83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`ddbdf3fec8d10b271721e9034eada72ba8172e817deb95915c1c45a507a98b8c`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T17:05:11.573Z .. 2026-12-14T17:08:41.573Z` | `2026-12-14T17:05:48.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 1000000 base units` | `1000000 base units` |

Chain evidence: tx `83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f`, ledger 6248859, closed 2026-12-14T17:05:48.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 1000000 base units of `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`.

The rendered verify page (`GET /verify?receipt=…`) was fetched for this receipt and every receipt below and contained `VALID RECEIPT`.


## Replay protection

Presenting a scenario's already-used transaction hash again with a fresh challenge was rejected in every case —
one on-chain payment backs exactly one receipt.

| Asset | Transaction reused | HTTP | Code |
|---|---|---|---|
| TUSDC | [`c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c`](https://stellar.expert/explorer/testnet/tx/c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c) | 402 | `tx_already_used` |
| XLM | [`0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f`](https://stellar.expert/explorer/testnet/tx/0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f) | 402 | `tx_already_used` |
| USDC | [`83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f`](https://stellar.expert/explorer/testnet/tx/83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f) | 402 | `tx_already_used` |

## Ledger reconciliation

- `GET /api/receipts`: 6 receipts; all six receipts from this run are present.
- `GET /api/receipts/summary`: 6 receipts, 1 payer(s); 2 × TUSDC = 0.35 TUSDC (3500000 base units); 2 × XLM = 1.75 XLM (17500000 base units); 2 × USDC = 0.35 USDC (3500000 base units).
- Per endpoint and asset: `GET /api/quote` in TUSDC = 1000000 base units; `GET /api/premium/signal` in TUSDC = 2500000 base units; `GET /api/quote` in XLM = 5000000 base units; `GET /api/premium/signal` in XLM = 12500000 base units; `GET /api/quote` in USDC = 1000000 base units; `GET /api/premium/signal` in USDC = 2500000 base units.
- `GET /api/receipts?asset=USDC`: 2 receipts (asset filter works across assets).
- `GET /api/receipts.csv`: 6 data rows; header:
  `receipt_id,tx_hash,ledger,closed_at,issued_at,payer,pay_to,asset_code,asset_contract,amount_base_units,amount_display,price_quoted_base_units,endpoint,request_id,signer,signature`
- `getTransaction` on the RPC independently returned `SUCCESS` for every transaction above.

## Full receipts

### TUSDC receipt

```json
{
  "payload": {
    "version": 1,
    "type": "x402-payment-receipt",
    "network": "stellar-testnet",
    "issuedAt": "2026-12-14T17:05:23.929Z",
    "txHash": "c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c",
    "ledger": 6248854,
    "closedAt": "2026-12-14T17:05:23.000Z",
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
    "requestId": "ch_c07f1c62-840b-4bf0-b696-7d3ab660e3a8",
    "window": {
      "start": "2026-12-14T17:04:50.536Z",
      "end": "2026-12-14T17:08:20.536Z"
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
  "payloadHash": "6b1bbbe36ff389085b79de5ba51fa7a846ec96b885121aab855a3d12637217c8",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "tOe4TduNftVzVCizPSx/kTyA4ypkmekEXt3VwTRVds9c5xw8uv//faoFiPGlMvTHx0xb9bmnVvhXtfWyQsSTBQ=="
  }
}
```

### XLM receipt

```json
{
  "payload": {
    "version": 1,
    "type": "x402-payment-receipt",
    "network": "stellar-testnet",
    "issuedAt": "2026-12-14T17:05:34.414Z",
    "txHash": "0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f",
    "ledger": 6248856,
    "closedAt": "2026-12-14T17:05:33.000Z",
    "payer": "GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING",
    "payTo": "GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX",
    "assetContractId": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    "assetCode": "XLM",
    "assetIssuer": null,
    "decimals": 7,
    "amount": "5000000",
    "amountDisplay": "0.5",
    "priceQuoted": "5000000",
    "endpoint": "GET /api/quote",
    "requestId": "ch_5b067d67-346d-4eb3-b9e3-5751ca44207e",
    "window": {
      "start": "2026-12-14T17:05:00.764Z",
      "end": "2026-12-14T17:08:30.764Z"
    },
    "evidence": {
      "transfers": [
        {
          "from": "GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING",
          "to": "GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX",
          "amount": "5000000",
          "assetContractId": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"
        }
      ]
    }
  },
  "payloadHash": "dedda69456f7e22c037143215909e4f057a3f48b1e1b8f82fd6d9de8e5d126ef",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "JIWaHvKUsMD4ONbrZAroJh6WDGl93wStOBtMVwMAS0XWgSBKq7Z1LxppwH+mj41RbgamfknwTy/+bPMhYDUBAg=="
  }
}
```

### USDC receipt

```json
{
  "payload": {
    "version": 1,
    "type": "x402-payment-receipt",
    "network": "stellar-testnet",
    "issuedAt": "2026-12-14T17:05:50.142Z",
    "txHash": "83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f",
    "ledger": 6248859,
    "closedAt": "2026-12-14T17:05:48.000Z",
    "payer": "GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING",
    "payTo": "GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX",
    "assetContractId": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    "assetCode": "USDC",
    "assetIssuer": "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    "decimals": 7,
    "amount": "1000000",
    "amountDisplay": "0.1",
    "priceQuoted": "1000000",
    "endpoint": "GET /api/quote",
    "requestId": "ch_1cd6b2bc-fe2a-49de-a238-2de11f11647a",
    "window": {
      "start": "2026-12-14T17:05:11.573Z",
      "end": "2026-12-14T17:08:41.573Z"
    },
    "evidence": {
      "transfers": [
        {
          "from": "GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING",
          "to": "GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX",
          "amount": "1000000",
          "assetContractId": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"
        }
      ]
    }
  },
  "payloadHash": "ddbdf3fec8d10b271721e9034eada72ba8172e817deb95915c1c45a507a98b8c",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "4v2qmW0p36rEbCXTj1k5VfYx5kJaDdeZx4ySSNzPPidJsbPeQfof+oa+C2UYVSaFprh7hwXR/Knx7TS5it9HDA=="
  }
}
```

## Earlier verified runs (superseded, still on chain)

**day-1 run, TUSDC (commit 3617a0f)**

| Resource | Transaction | Ledger | Receipt id |
|---|---|---|---|
| `/api/quote` | [`2ef95cbaf225cd445ec07e017fb4faf709f7b569281e0f0280ea04f612477fe8`](https://stellar.expert/explorer/testnet/tx/2ef95cbaf225cd445ec07e017fb4faf709f7b569281e0f0280ea04f612477fe8) | 6248522 | `f566d6b1feee72750f7894b252efcbc24ff7c1b0b8cabf9fef18aaea39847829` |
| `/api/premium/signal` | [`31a570115c24ad20354cf981d133b6ef85939480e1430ca48db535e1050c1e50`](https://stellar.expert/explorer/testnet/tx/31a570115c24ad20354cf981d133b6ef85939480e1430ca48db535e1050c1e50) | 6248523 | `bb07419edbcf14e97d87ef537630eb79dc06aac725289dd56d61f8a349867971` |

**earlier TUSDC run (commit 07af7ee)**

| Resource | Transaction | Ledger | Receipt id |
|---|---|---|---|
| `/api/quote` | [`a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549`](https://stellar.expert/explorer/testnet/tx/a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549) | 6248527 | `b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf` |
| `/api/premium/signal` | [`08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee`](https://stellar.expert/explorer/testnet/tx/08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee) | 6248528 | `3f24333f8cd53bba200d20b46c98dae634b5440f7632d03e2e26d8c3aa78e3cd` |

## What is honest about this evidence

- All payments are on testnet, from a throwaway payer key in gitignored `.env`.
- TUSDC is self-issued by `scripts/setup-testnet.ts` (the seller's own testnet issuer account). XLM is the native
  asset. USDC is Circle's public testnet asset, obtained through the Stellar DEX as described above.
- The x402 binding for Stellar (`scheme: "exact"`, `PAYMENT-REQUIRED`/`X-PAYMENT` headers, `requestId`) is this
  project's implementation: it follows the x402 request/response shape, but there is no finalised Stellar x402
  scheme to conform to.
- The seller keeps 402 challenges in memory (single process). Restarting the server invalidates open quotes.
- The e2e resets the local SQLite ledger before running so the totals match this document. Re-running it creates
  new testnet payments and rewrites this file.
