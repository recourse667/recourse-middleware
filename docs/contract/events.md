# Events

> This page covers the [recourse-contract](https://github.com/recourse667/recourse-contract) repository. File paths and commands on it refer to that repository.

The contract publishes one event per lifecycle transition. The events are the contract's receipts: an indexer or a buyer's agent can follow them instead of polling `get`. They are defined in `src/events.rs` with the `#[contractevent]` macro and are part of the contract specification embedded in the Wasm.

`bump`, `get` and `asset` publish nothing.

## Shape

| Part | Content |
|---|---|
| Topic 0 | Symbol `recourse` |
| Topic 1 | Symbol: the event name, `opened`, `released` or `refunded` |
| Topic 2 | Bytes (32): the request ID |
| Data | A map from field name (symbol) to value. Keys are sorted alphabetically in the XDR map |

Filtering by request ID is therefore a topic filter on the third position. Filtering by `["recourse", "refunded"]` gives every refund.

Every payload carries `version`, a `u32` equal to `EVENT_VERSION` (currently `1`). `EVENT_VERSION` is bumped whenever a payload field is added, removed or retyped, so a consumer should read `version` first and refuse versions it does not know.

## `opened`

Published at the end of a successful `open`.

| Data key | Type | Value |
|---|---|---|
| `amount` | `i128` | Escrowed base units |
| `asset` | `Address` | The configured asset |
| `deadline` | `u64` | Unix seconds |
| `payer` | `Address` | Funding address |
| `seller` | `Address` | Payee on release |
| `version` | `u32` | `1` |

## `released`

Published at the end of a successful `release`.

| Data key | Type | Value |
|---|---|---|
| `amount` | `i128` | Paid out |
| `seller` | `Address` | Who received it |
| `version` | `u32` | `1` |

## `refunded`

Published at the end of a successful `refund`.

| Data key | Type | Value |
|---|---|---|
| `amount` | `i128` | Paid back |
| `payer` | `Address` | Who received it |
| `version` | `u32` | `1` |

## A real example

This is the `opened` event captured by running `open(request_id = 0x07 x 32, amount = 500, deadline = 2000)` in the Soroban test host (addresses in the test host are synthetic). It is printed in the host's debug form, trimmed for width:

```
topics: [ Symbol(recourse), Symbol(opened), Bytes(0707...07) ]
data:   Map {
          amount   : I128(500),
          asset    : Address(Contract(CBEPDNVYXQGW...)),
          deadline : U64(2000),
          payer    : Address(...),
          seller   : Address(...),
          version  : U32(1)
        }
```

The matching `released` event for the same ID carried `amount = 500`, `seller` and `version = 1`. The `refunded` event of another escrow carried `amount = 500`, `payer` and `version = 1`.

The test `lifecycle_events_are_versioned_receipts` builds each expected event from the public `Opened`, `Released` and `Refunded` structs and compares it with what the host recorded, for an escrow that is opened then released, and one that is opened then refunded at its deadline.

## Consuming events through Stellar RPC

Use the RPC `getEvents` method with a contract filter for your escrow contract ID and topic filters such as `["recourse", "opened", "*"]`-style patterns (topics are XDR `ScVal`s, base64 encoded). Decode the data map with `scValToNative` from `@stellar/stellar-sdk`. Event retention on RPC nodes is limited, so for a long-lived record keep your own copy. The middleware does not read events; it reads the escrow from the ledger.

Because the events contain the payer, seller and amount, they are public. The contract stores only the opaque request ID, never an order description or a response body.

## Compatibility rules for changes

If you add a field to an event, change `EVENT_VERSION` in the same pull request, update this page and extend `lifecycle_events_are_versioned_receipts`. The open Wave issue "event receipt fixtures" in [wave issues](https://github.com/recourse667/recourse-contract/blob/main/docs/wave-issues.md) asks for decoded fixtures of every event so that downstream decoders are tested against bytes produced by the contract.
