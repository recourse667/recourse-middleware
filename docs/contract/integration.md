# Integration guide: calling the contract

> This page covers the [recourse-contract](https://github.com/recourse667/recourse-contract) repository. File paths and commands on it refer to that repository.

This guide shows each contract function as a `stellar contract invoke` command, what each argument means, and what to expect back. It is for people who talk to the contract directly: a buyer's agent, a keeper script, a test harness, or an integrator who is building something other than the TypeScript middleware.

If you run an HTTP service, the [middleware](https://github.com/recourse667/recourse-middleware) builds these transactions for you. The commands here are the same calls it prepares.

Testnet and local networks only. The commands below were written from the contract source and the CLI's help output. Only `examples/testnet.sh` ships in the repository; it was not run while preparing this documentation, so treat the commands as a reference to verify on your own testnet account first.

## Setup

```sh
# keys live in the CLI's store, never in files you commit
stellar keys generate buyer  --network testnet --fund
stellar keys generate seller --network testnet --fund

export NET=testnet
export BUYER=$(stellar keys address buyer)
export SELLER=$(stellar keys address seller)
```

Build and deploy (stellar-cli 30 or later; see [quick start](https://github.com/recourse667/recourse-contract/blob/main/docs/quick-start.md)):

```sh
stellar contract build
export ASSET=$(stellar contract id asset --asset native --network $NET)
export ESCROW=$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/recourse_contract.wasm \
  --source buyer --network $NET -- --asset "$ASSET")
echo "$ESCROW"
```

The text after the lone `--` is the constructor's arguments: `--asset` is the `asset` parameter of `__constructor`. The native asset's Stellar Asset Contract is used here so no issuer setup is needed. Any SEP-41 token works if it behaves like a standard token; see [compatibility](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/compatibility.md).

## Choosing a request ID

The request ID is 32 bytes, written as 64 lowercase hex characters. The contract accepts any value and refuses reuse. Two common ways to get one:

```sh
# random
export REQ=$(openssl rand -hex 32)

# derived from an idempotency key, the way recourse-middleware does it
export REQ=$(printf 'recourse/v1/%s' "job-1" | sha256sum | cut -d' ' -f1)
echo "$REQ"   # db5514c67d0a69b8afd050a4c5044a4e93ccdda6e1dbbf839d6b4735226b0906
```

The second value is the real output for the key `job-1`; it equals what `requestIdFor('job-1')` in the middleware returns. Derive it that way only if the key is unguessable (see the [security review guide](https://github.com/recourse667/recourse-contract/blob/main/docs/guides/reviewers.md)).

## `asset`: read the configured token

```sh
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- asset
```

Returns the token contract ID. Read-only, so no fee is charged. Use it to confirm you are passing the right `--asset` to `open`.

## `open`: fund an escrow

```sh
export DEADLINE=$(( $(date +%s) + 600 ))     # ten minutes from now, in Unix seconds

stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- open \
  --request_id "$REQ" \
  --payer "$BUYER" \
  --seller "$SELLER" \
  --asset "$ASSET" \
  --amount 10000000 \
  --deadline "$DEADLINE"
```

| Flag | Meaning |
|---|---|
| `--source buyer` | The key that signs the transaction. It must be the payer, so that the payer's authorization is present. |
| `--request_id` | 64 hex characters |
| `--payer`, `--seller` | Addresses. Payer and seller must differ; the seller cannot be the contract |
| `--asset` | Must equal the configured asset |
| `--amount` | Positive integer in base units. `10000000` is 1 XLM for the native asset (7 decimals) |
| `--deadline` | Unix seconds, strictly later than the ledger time when the transaction lands |

Success returns nothing (`null`) and moves the amount from the buyer to the contract. Failures show `Error(Contract, #N)`; see [errors](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/errors.md). The usual first-time errors are `#1` (wrong asset), `#3` (deadline already passed) and `#4` (ID reused).

Pick a deadline with room: a transaction simulated now lands a few ledgers later, and a deadline that has passed by then gives `#3`.

## `get`: read the record

```sh
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- get --request_id "$REQ"
```

Returns the `Escrow` as JSON, with fields `amount`, `asset`, `deadline`, `payer`, `request_id`, `seller` and `status`. How large integers such as `amount` are printed (quoted or not) depends on the CLI version. `status` is the integer 0, 1 or 2 (`Funded`, `Released`, `Refunded`). An unknown ID fails with `#5`.

## `release`: the payer accepts

```sh
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- release --request_id "$REQ"
```

Only the stored payer can authorize this, so `--source` must be the payer's key. It succeeds only while the ledger time is before the deadline. At or after the deadline it fails with `#7`. On success the seller receives the full amount and `get` reports status `1`.

## `refund`: anyone relays it after the deadline

```sh
# any funded account can be the source; the funds go to the stored payer regardless
stellar contract invoke --id "$ESCROW" --source seller --network $NET -- refund --request_id "$REQ"
```

Before the deadline this fails with `#8`. At or after it, the full amount goes to the stored payer and `get` reports status `2`. The submitter pays the transaction fee and receives nothing from the contract. If the payer cannot currently receive the token (for example a deauthorized trustline), the call fails and the escrow stays `Funded`; retry once the payer can receive.

## `bump`: keep an escrow alive

```sh
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- bump --request_id "$REQ"
```

Extends the TTL of the escrow and of the contract instance if less than 7 days remain (up to 30 days). Anyone can call it. See [storage and TTL](storage-and-ttl.md) and [keepers and relayers](keepers.md).

## Reading the ledger directly

If you build your own client, you can read an escrow without calling the contract: fetch the persistent contract-data entry for the key `["Escrow", <32 bytes>]` with RPC `getLedgerEntries`, and decode the value as a map. The encodings are pinned by `tests/fixtures/vectors.json`; see [shared vectors](https://github.com/recourse667/recourse-contract/blob/main/docs/developer/vectors.md). A missing entry means either "never opened" or "archived", and you cannot tell them apart from the read alone.

## A complete accepted-path session

```sh
REQ=$(openssl rand -hex 32)
DEADLINE=$(( $(date +%s) + 600 ))
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- open \
  --request_id "$REQ" --payer "$BUYER" --seller "$SELLER" --asset "$ASSET" \
  --amount 10000000 --deadline "$DEADLINE"
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- get --request_id "$REQ"
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- release --request_id "$REQ"
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- get --request_id "$REQ"
```

This is the sequence in `examples/testnet.sh`, without the build and deploy steps. The second `get` should show `"status": 1`.

## A complete timed-out-path session

Use a short deadline (for example 120 seconds), wait it out, then relay the refund from the seller's account:

```sh
REQ=$(openssl rand -hex 32)
DEADLINE=$(( $(date +%s) + 120 ))
stellar contract invoke --id "$ESCROW" --source buyer --network $NET -- open \
  --request_id "$REQ" --payer "$BUYER" --seller "$SELLER" --asset "$ASSET" \
  --amount 10000000 --deadline "$DEADLINE"
# before the deadline: this fails with Error(Contract, #8)
stellar contract invoke --id "$ESCROW" --source seller --network $NET -- refund --request_id "$REQ"
sleep 130
stellar contract invoke --id "$ESCROW" --source seller --network $NET -- refund --request_id "$REQ"
stellar contract invoke --id "$ESCROW" --source seller --network $NET -- get --request_id "$REQ"   # status 2
```

Ledger time can lag wall-clock time by a few seconds, so if the first refund after the sleep still reports `#8`, wait a little longer.

## Authorization tree for wallets and agents

The `open` transaction carries one authorization from the payer. Its root is the call `open(request_id, payer, seller, asset, amount, deadline)` on the escrow contract, and under it the token call `transfer(payer, escrow_contract, amount)` on the asset contract. Exactly this tree is what `open_succeeds_with_exactly_the_payer_signed_terms` mocks. If you sign Soroban authorization entries yourself (for example from an agent that does not use the transaction's source account), sign this tree and nothing broader. Simulation returns the entries you must sign.

For `release` the tree is only `release(request_id)`: the contract pays out of its own balance, so no token authorization from the payer is needed.

## Integration checklist

- [ ] Read `asset` and pass the same value to `open`.
- [ ] Choose request IDs that nobody else can predict or front-run (see [security review guide](https://github.com/recourse667/recourse-contract/blob/main/docs/guides/reviewers.md)).
- [ ] Pick the deadline to cover the time the job needs plus the time `open` takes to land.
- [ ] Sign `open` as the payer; sign `release` as the payer; let anyone relay `refund`.
- [ ] After a timeout or a restart, call `get` before sending anything again. Never re-send `open` blindly: a landed transaction makes the retry fail with `#4`, which is safe, but a stale retry after a failure still costs a fee.
- [ ] Plan `bump` calls for deadlines longer than a week.
