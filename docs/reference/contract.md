# Escrow contract reference (as the middleware uses it)

The escrow contract is [recourse-contract](https://github.com/recourse667/recourse-contract) 0.1.0 (`soroban-sdk` 30.0.0). Its own documentation is the authority; this page summarises what an integrator of the middleware needs, with links to the full pages.

| Topic | Full page |
|---|---|
| Functions, arguments, checks and ordering | [Contract functions](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/contract.md) |
| Error codes 1 to 11 | [Contract errors](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/errors.md) |
| Events | [Events](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/events.md) |
| Storage, TTL, archival and restoration | [Storage and TTL](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/storage-and-ttl.md) |
| Calling it with the stellar CLI | [Integration guide](https://github.com/recourse667/recourse-contract/blob/main/docs/guides/integration.md) |

## Functions

| Function | Authorization | Time rule | Effect |
|---|---|---|---|
| `__constructor(asset)` | none | deploy | Fixes the one SEP-41 asset for this deployment |
| `asset()` | none | any | Returns that asset |
| `open(request_id, payer, seller, asset, amount, deadline)` | payer, over the exact arguments | `deadline` strictly after ledger time | Moves `amount` from payer to contract, records `Funded`, publishes `opened` |
| `get(request_id)` | none | any | Returns the `Escrow` |
| `release(request_id)` | the stored payer | ledger time strictly before `deadline` | Pays the stored seller, records `Released`, publishes `released` |
| `refund(request_id)` | none | ledger time at or after `deadline` | Pays the stored payer, records `Refunded`, publishes `refunded` |
| `bump(request_id)` | none | any | Extends the TTL of the escrow entry and the instance |

Argument types: `request_id` is `BytesN<32>`, `payer`, `seller` and `asset` are `Address`, `amount` is `i128` (base units, positive), `deadline` is `u64` (Unix seconds).

## Which middleware call builds which function

| Middleware call | Contract function | Transaction source account | Signed by |
|---|---|---|---|
| `prepareOpen` / `{ "action": "open" }` | `open` | the payer | the payer |
| `prepareAccept` / `{ "action": "accept" }` | `release` | the payer | the payer |
| `prepareRefund` / `{ "action": "refund", "relayer" }` | `refund` | the relayer | the relayer |
| `RpcChainReader.getEscrow` | reads the ledger entry directly (does not call `get`) | | |

The middleware does not call `bump`, `get` or `asset`.

## The `Escrow` record

| Field | On-chain type | Decoded by `decodeEscrow` into |
|---|---|---|
| `request_id` | `BytesN<32>` | `requestId`: 64 lowercase hex characters |
| `payer` | `Address` | `payer`: strkey string |
| `seller` | `Address` | `seller`: strkey string |
| `asset` | `Address` | `asset`: strkey string |
| `amount` | `i128` | `amount`: decimal string (via `BigInt`) |
| `deadline` | `u64` | `deadline`: number |
| `status` | `u32` enum | `status`: `0` is `Funded`, `1` is `Released`, `2` is `Refunded` |

## Storage key

Persistent contract data under the key `["Escrow", <32-byte request id>]` (an `ScVal` vector of the symbol `Escrow` and bytes). `escrowLedgerKey(contract, requestId)` builds the `LedgerKey` that `RpcChainReader` fetches. The `key` vector in `test/vectors.json` is the XDR hex of that `ScVal`, checked against the contract's own encoder.

## Events

Topics `["recourse", name, request_id]`, name one of `opened`, `released`, `refunded`; data is a map with `version = 1` and the money fields. The middleware does not consume events; it reads the escrow entry. If you build an indexer, filter on those topics and read `version` first.

## Contract error codes

| Code | Name | Meaning |
|---|---|---|
| 1 | `WrongAsset` | `asset` differs from the deployment's asset |
| 2 | `InvalidAmount` | `amount <= 0` |
| 3 | `InvalidDeadline` | `deadline` not strictly after ledger time |
| 4 | `DuplicateRequest` | a record exists for this request ID, in any state |
| 5 | `NotFound` | no live record for this request ID |
| 6 | `NotFunded` | already `Released` or `Refunded` |
| 7 | `DeadlinePassed` | `release` at or after the deadline |
| 8 | `DeadlineNotReached` | `refund` before the deadline |
| 9 | `SamePayerAndSeller` | payer equals seller |
| 10 | `SellerIsContract` | seller is the escrow contract |
| 11 | `NotInitialized` | no asset configured |

More explanation, causes and fixes: [errors](errors.md).

## Storage lifetime in one paragraph

Each escrow is its own persistent entry with a 30 day target (`TTL_EXTEND_TO = 518,400` ledgers), extended when under 7 days (`TTL_THRESHOLD = 120,960`) on every state-changing call and by `bump`. Records are never deleted, so each is also the uniqueness marker of its request ID, including after restoration. An archived entry reads as absent through `RpcChainReader.getEscrow`; restore it before relying on the status. Restoration has not been exercised against a live network.

## Token behaviour

One SEP-41 asset per deployment, moved with `transfer`. The accounting assumes a transfer moves exactly the amount or fails. Do not configure fee-on-transfer, rebasing or otherwise non-standard tokens. For Stellar Asset Contracts, an issuer with revocable or clawback flags can freeze or claw back the contract's balance, and a payee that cannot receive makes that payout fail while the escrow stays `Funded`.
