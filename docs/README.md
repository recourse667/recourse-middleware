# Recourse

Recourse gives buyers of paid asynchronous jobs a way back to their money. The buyer's payment goes into an on-chain
escrow with a deadline. If the buyer accepts the result before the deadline, the seller is paid. At or after the
deadline, anyone can relay a refund to the buyer.

It is an opt-in escrow scheme next to Stellar x402: the standard `exact` scheme pays the seller directly, so both buyer and seller
must support Recourse. A plain token transfer to the escrow contract creates no escrow and cannot be recovered through it.

| Repository | Role |
|---|---|
| [recourse-contract](https://github.com/recourse667/recourse-contract) | Soroban escrow: `open`, `release`, `refund`, `get`, `bump` |
| [recourse-middleware](https://github.com/recourse667/recourse-middleware) | HTTP middleware: quotes, transaction preparation, confirmation, retries. This site is built from its `docs/` folder |

## What is verified

- Contract: formatting, clippy and 27 local Soroban tests pass; Wasm builds.
- Contract on testnet (2026-12-27): `open` and `release` paid the seller in full; an escrow with a short deadline was
  refunded by a relayer other than the payer.
- Middleware: typecheck, lint, 29 tests, build, and an offline demo of both paths pass. The middleware has not been run against a live network.

Not audited. Use testnet and local networks only.
