# Evidence — real testnet x402 payments in three assets

Captured 2026-12-14T17:27:51.408Z by `npm run e2e` (`scripts/e2e-testnet.ts`).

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

DEX path payment: sold 5 XLM, received 69.5075709 USDC (destMin 0.1666667), tx [`3a39a8b77955925cf6f710f39e0f5081ad88e41c98a11c11424f4383acc261e6`](https://stellar.expert/explorer/testnet/tx/3a39a8b77955925cf6f710f39e0f5081ad88e41c98a11c11424f4383acc261e6), ledger 6249116.

Trustlines: payer already present, seller already present. Amounts: payer USDC 57.6937169 → 69.5075709.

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
| TUSDC | `/api/quote` | 0.1 TUSDC | [`f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c`](https://stellar.expert/explorer/testnet/tx/f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c) | 6249117 | 2026-12-14T17:27:18.000Z | 0.1 TUSDC | `bfd5972f78c8031228f50ad58e4b51630ef0dc9dbd3bb10669211d595b3b2328` |
| TUSDC | `/api/premium/signal` | 0.25 TUSDC | [`3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b`](https://stellar.expert/explorer/testnet/tx/3a46cfc3f9bbedeabeb7d7089edee8a28b678d8feff3b659689deb48c8882d5b) | 6249118 | 2026-12-14T17:27:23.000Z | 0.25 TUSDC | `1bd6a76b162571fc111e53eb8d1be976ce2c770ccbe61cf12c59cbe5cfe9ae98` |
| XLM | `/api/quote` | 0.5 XLM | [`4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87`](https://stellar.expert/explorer/testnet/tx/4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87) | 6249119 | 2026-12-14T17:27:28.000Z | 0.5 XLM | `d3c40a314224f9f3f2dd708df958a9bbe2e90deedf6632368b0ccc4c25bfb164` |
| XLM | `/api/premium/signal` | 1.25 XLM | [`45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0`](https://stellar.expert/explorer/testnet/tx/45c7c233298cfa153c190f2b54b6675a6d89eab07bc0c6e9a3ce8648cbe8fed0) | 6249120 | 2026-12-14T17:27:33.000Z | 1.25 XLM | `005996968fc543979f956203f54319ea951050c88263f66be3c973a4cb318bac` |
| USDC | `/api/quote` | 0.1 USDC | [`7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715`](https://stellar.expert/explorer/testnet/tx/7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715) | 6249122 | 2026-12-14T17:27:43.000Z | 0.1 USDC | `6aca4ae95290029ad4ed4f65c3f5de917f4c7741b92a9fd0dc3ce276c584b7bb` |
| USDC | `/api/premium/signal` | 0.25 USDC | [`88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735`](https://stellar.expert/explorer/testnet/tx/88632883d050877c4a6e9d7c1e791426a1ffa85ac45823a1723d2dd0ec6f7735) | 6249123 | 2026-12-14T17:27:48.000Z | 0.25 USDC | `e597c2dcc90c1bd3eedc45ff6240f8993a675ca39c092d6669d31b85d499cfce` |

## Verification through the public endpoints

### TUSDC — `f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`bfd5972f78c8031228f50ad58e4b51630ef0dc9dbd3bb10669211d595b3b2328`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T17:26:46.391Z .. 2026-12-14T17:30:16.391Z` | `2026-12-14T17:27:18.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` | `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 1000000 base units` | `1000000 base units` |

Chain evidence: tx `f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c`, ledger 6249117, closed 2026-12-14T17:27:18.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 1000000 base units of `CD5DOWYIXV2UW7ZIWL6MH4PB47GXCG5KIL6LIHDQSTN76KALORP5YPYE`.

The rendered verify page (`GET /verify?receipt=…`) was fetched for this receipt and every receipt below and contained `VALID RECEIPT`.

### XLM — `4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`d3c40a314224f9f3f2dd708df958a9bbe2e90deedf6632368b0ccc4c25bfb164`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T17:26:56.240Z .. 2026-12-14T17:30:26.240Z` | `2026-12-14T17:27:28.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 5000000 base units` | `5000000 base units` |

Chain evidence: tx `4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87`, ledger 6249119, closed 2026-12-14T17:27:28.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 5000000 base units of `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

The rendered verify page (`GET /verify?receipt=…`) was fetched for this receipt and every receipt below and contained `VALID RECEIPT`.

### USDC — `7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715`

Signature: **valid** (Ed25519, signer `GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6`, trusted: true). Canonical hash: **valid** (`6aca4ae95290029ad4ed4f65c3f5de917f4c7741b92a9fd0dc3ce276c584b7bb`). On-chain re-check: **valid**.

| Check | Result | Expected | Observed |
|---|---|---|---|
| Transaction exists and succeeded on chain | pass | `SUCCESS` | `SUCCESS` |
| Ledger close time inside the allowed window | pass | `2026-12-14T17:27:06.524Z .. 2026-12-14T17:30:36.524Z` | `2026-12-14T17:27:43.000Z` |
| SEP-41 transfer event on the quoted asset contract | pass | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Transfer recipient is the quoted pay-to address | pass | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` | `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX` |
| Transferred amount is at least the quoted price | pass | `>= 1000000 base units` | `1000000 base units` |

Chain evidence: tx `7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715`, ledger 6249122, closed 2026-12-14T17:27:43.000Z, payer `GBNUYPGKEZCWU7SK2DBZ7XHQM56VHT6KGE7CGP7VNXR4UBUNKGTUJING` → pay-to `GBHTFVMXBJKMEFMANNHHQAD6322W3UDGKBLHXM56NTVCQNLBD7RB2KDX`, matched transfer 1000000 base units of `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`.

The rendered verify page (`GET /verify?receipt=…`) was fetched for this receipt and every receipt below and contained `VALID RECEIPT`.


## Replay protection

Presenting a scenario's already-used transaction hash again with a fresh challenge was rejected in every case —
one on-chain payment backs exactly one receipt.

| Asset | Transaction reused | HTTP | Code |
|---|---|---|---|
| TUSDC | [`f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c`](https://stellar.expert/explorer/testnet/tx/f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c) | 402 | `tx_already_used` |
| XLM | [`4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87`](https://stellar.expert/explorer/testnet/tx/4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87) | 402 | `tx_already_used` |
| USDC | [`7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715`](https://stellar.expert/explorer/testnet/tx/7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715) | 402 | `tx_already_used` |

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
    "issuedAt": "2026-12-14T17:27:20.064Z",
    "txHash": "f2c9f4741c32c6e83605157216640408f7ad40163f327be49d7e7c740e9a983c",
    "ledger": 6249117,
    "closedAt": "2026-12-14T17:27:18.000Z",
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
    "requestId": "ch_0ef29ffc-ba85-49fe-b36c-dbc4cfae41b8",
    "window": {
      "start": "2026-12-14T17:26:46.391Z",
      "end": "2026-12-14T17:30:16.391Z"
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
  "payloadHash": "bfd5972f78c8031228f50ad58e4b51630ef0dc9dbd3bb10669211d595b3b2328",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "U3Qnjmoi5kJFpxa5rAAn62dRSxSd80skmQH1LGT3casMFtv/jU1WScW9T4KRcityzpjSf9nL8qtCIt65OW+gDw=="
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
    "issuedAt": "2026-12-14T17:27:30.012Z",
    "txHash": "4f545cf4ac65390f8f8ec3cdc8fee37cc1a0995134258801ec6d1ceda16b1f87",
    "ledger": 6249119,
    "closedAt": "2026-12-14T17:27:28.000Z",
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
    "requestId": "ch_47c0c025-cc23-45ca-8662-897b148107b7",
    "window": {
      "start": "2026-12-14T17:26:56.240Z",
      "end": "2026-12-14T17:30:26.240Z"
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
  "payloadHash": "d3c40a314224f9f3f2dd708df958a9bbe2e90deedf6632368b0ccc4c25bfb164",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "IS8Vwh4FH8cy04Dc1gWiq7ZHiOnM5of05GKqsMzhPYe4w4qjahdSy8eWoQ17sEd9ON7NQqsGOKKUdUJZvevbDw=="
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
    "issuedAt": "2026-12-14T17:27:45.525Z",
    "txHash": "7938d0240853d538990039d1e3559812cf17506def02f081f8d8ef68641a8715",
    "ledger": 6249122,
    "closedAt": "2026-12-14T17:27:43.000Z",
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
    "requestId": "ch_ab5705d2-8a9d-4332-8bd6-5e86664c5ca7",
    "window": {
      "start": "2026-12-14T17:27:06.524Z",
      "end": "2026-12-14T17:30:36.524Z"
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
  "payloadHash": "6aca4ae95290029ad4ed4f65c3f5de917f4c7741b92a9fd0dc3ce276c584b7bb",
  "canonicalization": "json-sorted-keys-v1",
  "signature": {
    "algorithm": "ed25519",
    "publicKey": "GCZUNLJ5DMWWBXDTDRMLDPBRFLOW7VMZWDMDVQA7A2HZSXYH4EY523O6",
    "value": "YgpSc8i6+K6kgvg+k72+0H5YfCL2hdmUzj6Bab3SLab3/t9I7JSpbbwl1FqevtuvMixw0dSeBEe4J8ktq0RaCg=="
  }
}
```

## Earlier verified runs (superseded, still on chain)

**three-asset run (commit 2af286a)**

USDC for this run was bought on the Stellar DEX: 5 XLM -> 23.29 USDC in `9751c68a17134334835851678e8d25abdaa6f6b731763c7764c0ec4fab540b2f` (ledger 6248853).

| Asset | Resource | Transaction | Ledger | Receipt id |
|---|---|---|---|---|
| TUSDC | `/api/quote` | [`c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c`](https://stellar.expert/explorer/testnet/tx/c00a4fde4e74b505fab121e98aa90d080d09ddd911f53498b1d966819f5dfb9c) | 6248854 | `6b1bbbe36ff389085b79de5ba51fa7a846ec96b885121aab855a3d12637217c8` |
| TUSDC | `/api/premium/signal` | [`c357bab5e697b542059697f8788d17b0953cd0417551eee6e06d51c94b07a78b`](https://stellar.expert/explorer/testnet/tx/c357bab5e697b542059697f8788d17b0953cd0417551eee6e06d51c94b07a78b) | 6248855 | `4c28941455514061a41de00bc848ab3815082a1ad87ebd575c4d415a298376af` |
| XLM | `/api/quote` | [`0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f`](https://stellar.expert/explorer/testnet/tx/0486c185e62c3adbdbe375e1303ef94bca203a68505446560bab107f1f8ce83f) | 6248856 | `dedda69456f7e22c037143215909e4f057a3f48b1e1b8f82fd6d9de8e5d126ef` |
| XLM | `/api/premium/signal` | [`215605dc3c95d54948d487637acb018527fdce1e72024138748539d4e50c53d6`](https://stellar.expert/explorer/testnet/tx/215605dc3c95d54948d487637acb018527fdce1e72024138748539d4e50c53d6) | 6248857 | `9bd5d2473fe4dd52a5b7c5a695371eef8b915176de4689af26580e123d35a525` |
| USDC | `/api/quote` | [`83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f`](https://stellar.expert/explorer/testnet/tx/83784a64d0ae74fd5c26cfd2073600e59a58d7a432a05db2cc37d92188f7097f) | 6248859 | `ddbdf3fec8d10b271721e9034eada72ba8172e817deb95915c1c45a507a98b8c` |
| USDC | `/api/premium/signal` | [`570d1091ca7b39e4b732c4ef39b860963bfba74f9fe4f9b9ef02406df1013082`](https://stellar.expert/explorer/testnet/tx/570d1091ca7b39e4b732c4ef39b860963bfba74f9fe4f9b9ef02406df1013082) | 6248860 | `47740b69301bd1a00c6205657a4369633ff1b9cba84aa86741dbfbcb24babee5` |

**day-1 run, TUSDC (commit 3617a0f)**

| Asset | Resource | Transaction | Ledger | Receipt id |
|---|---|---|---|---|
| TUSDC | `/api/quote` | [`2ef95cbaf225cd445ec07e017fb4faf709f7b569281e0f0280ea04f612477fe8`](https://stellar.expert/explorer/testnet/tx/2ef95cbaf225cd445ec07e017fb4faf709f7b569281e0f0280ea04f612477fe8) | 6248522 | `f566d6b1feee72750f7894b252efcbc24ff7c1b0b8cabf9fef18aaea39847829` |
| TUSDC | `/api/premium/signal` | [`31a570115c24ad20354cf981d133b6ef85939480e1430ca48db535e1050c1e50`](https://stellar.expert/explorer/testnet/tx/31a570115c24ad20354cf981d133b6ef85939480e1430ca48db535e1050c1e50) | 6248523 | `bb07419edbcf14e97d87ef537630eb79dc06aac725289dd56d61f8a349867971` |

**earlier TUSDC run (commit 07af7ee)**

| Asset | Resource | Transaction | Ledger | Receipt id |
|---|---|---|---|---|
| TUSDC | `/api/quote` | [`a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549`](https://stellar.expert/explorer/testnet/tx/a993ee62129b30e1e28ab0429c14c677f1d52dd292e41b2c6afbf83dc922b549) | 6248527 | `b43a711f19a744cee738ab2873aee232d5c84f29d2fff12bcf51e534a1c959cf` |
| TUSDC | `/api/premium/signal` | [`08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee`](https://stellar.expert/explorer/testnet/tx/08e118a4b1bc0fe49faaf12338fdef0ef3499817bf233c7a40b2845ab8f58fee) | 6248528 | `3f24333f8cd53bba200d20b46c98dae634b5440f7632d03e2e26d8c3aa78e3cd` |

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
