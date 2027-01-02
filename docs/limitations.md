# Limitations and known gaps

These are stated plainly so you can decide whether Recourse fits. Each item is a fact about version 0.1.0, not a prediction. Items marked "open issue" have a scoped task in [Wave issues](wave-issues.md).

## Design limits

| Limit | Detail |
|---|---|
| **Release is buyer-only** | A buyer can receive the work, withhold `release` and take the refund after the deadline. No dispute resolution, no delivery attestation. Sellers should price it in |
| **Opt-in scheme** | It is not part of the x402 specification, does not use x402 facilitators and needs support on both sides |
| **Refund is callable, not automatic** | Somebody must send the transaction and pay the fee. No keeper is provided yet |
| **Full amounts only** | Each escrow pays out entirely to one party. No partial release, no top-ups, no deadline extension |
| **One asset per contract deployment** | Fixed at deployment |
| **Classic payers only in the middleware** | `quote` rejects payers that are not `G...` accounts. Contract accounts and muxed addresses are not supported by the HTTP layer |
| **The deadline clock starts at the quote** | Not at funding. Slow funding shortens the job time |

## Middleware limits

| Limit | Detail |
|---|---|
| **Not run on a live network** | Tests use a mocked RPC. The escrow contract it targets was run on testnet; the middleware was not. The example server's testnet flow has not been run end to end |
| **Single-process file store** | `JsonFileJobStore` is safe for one process at a time. Database store: open issue |
| **At-most-once job start** | A crash or exception between the claim and your runner accepting the job leaves it unstarted; the buyer's remedy is the refund. If `runner.start` throws, it is not retried |
| **Job failure is not a state** | `runner.status` returning `'failed'` or `'unknown'` changes nothing. A failed job stays `funded` or `running` until the deadline. Open issue |
| **Unseen expired submissions stay `submitted`** | The prepared transaction has a 300 second window. If it expires without reaching a ledger, nothing marks it failed. Open issue |
| **Archived escrows read as absent** | `RpcChainReader.getEscrow` returns `null`; the report omits `escrow`. No automatic restoration. Open issue |
| **`settleTxHash` is never set** | Release and refund transactions are not sent through the service, so the service does not learn their hashes. Open issue (settlement receipts) |
| **`accept` and `refund` are not submitted by the service** | The caller signs and sends them |
| **No authentication or rate limiting** | Add both in front |
| **Request ID is derived without a secret** | Guessable keys allow status reads and ID squatting. Require unguessable keys. Keyed derivation: open issue |
| **Network passphrase is checked once** | The check is cached after the first success per `Recourse` instance |
| **Dynamic prices conflict** | Changing `price(req)` output for an existing key yields `idempotency_conflict` |
| **No built-in HTTP framework features** | No CORS, no body parsing beyond JSON, no logging beyond the `log` hook. `nodeListener` handles bodies up to 64 KiB |
| **No Express or other framework adapter** | Only `node:http` and the Fetch interface. Open issue |
| **Not on npm** | Install from a local build |

## Contract limits

See the contract's [compatibility and limitations](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/compatibility.md): no admin or upgrade, plain transfers to the contract are unrecoverable, escrows need TTL upkeep, instance writes serialize calls, resource costs not documented yet, restoration shown only in the test host.

## Verification limits

| Item | Status |
|---|---|
| Unit and integration tests | 29 middleware tests and 27 contract tests pass |
| Property or fuzz testing | none |
| External audit | none |
| Live network | contract: one testnet run (2026-12-27); middleware: none |
| Resource and fee measurements | none |
| Wasm build in the documentation run | not repeated locally (needs stellar-cli 30 or later); CI builds it |

## What is planned

The open issues in [Wave issues](wave-issues.md) cover a database job store, a live testnet integration test, recovery of submissions that expired unseen, settlement receipts, restoration of archived escrows, a framework adapter example, job failure reporting and keyed request IDs. Disputes, delivery attestations and a keeper example are later work.
