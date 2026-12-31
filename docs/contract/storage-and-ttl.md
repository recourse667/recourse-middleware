# Storage, TTL and recovery

> This page covers the [recourse-contract](https://github.com/recourse667/recourse-contract) repository. File paths and commands on it refer to that repository.

## Storage layout

The contract uses two kinds of ledger entry. All keys are values of the `DataKey` enum in `src/storage.rs`.

| Key | Durability | Written by | Content |
|---|---|---|---|
| `Asset` | instance | constructor | The configured asset address |
| `Escrow(request_id)` | persistent | `open`, `release`, `refund` | The `Escrow` struct for one request |

In XDR the `Escrow` key is a vector: the symbol `Escrow` followed by the 32 request-ID bytes. For request ID `0x07` repeated 32 times, the hex of the key `ScVal` is

```
0000001000000001000000020000000f00000006457363726f7700000000000d000000200707070707070707070707070707070707070707070707070707070707070707
```

and its base64 form, as accepted by `stellar contract restore --key-xdr`, is

```
AAAAEAAAAAEAAAACAAAADwAAAAZFc2Nyb3cAAAAAAA0AAAAgBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=
```

The first value is the `key` field of `tests/fixtures/vectors.json`, which `tests/vectors.rs` checks against the contract's own encoder. The base64 form was produced from it with `@stellar/stellar-sdk` (`xdr.ScVal.scvVec([scvSymbol('Escrow'), scvBytes(id)]).toXDR('base64')`).

Properties that follow from the layout:

- **One ledger entry per escrow.** Two different requests never write the same contract-data key, so their transactions do not conflict on escrow entries. They do share the token balance entries of the contract and, because every write path also extends the instance TTL, the instance entry. This is a limit on parallelism, not a correctness issue.
- **Records are never deleted.** A terminal escrow stays as `Released` or `Refunded`. That record is the uniqueness marker of its request ID, which is why `open` rejects an ID forever. The cost is that ledger state grows by one entry per request; the entry becomes archived after its TTL lapses.
- **Opaque identifiers only.** Nothing but the request ID, the parties, the asset, the amount, the deadline and the status is stored.

## TTL

Every Soroban ledger entry has a live-until ledger. After that ledger it is no longer live.

| Constant | Value | Wall clock at 5 s per ledger |
|---|---|---|
| `TTL_THRESHOLD` | 120,960 ledgers | 7 days |
| `TTL_EXTEND_TO` | 518,400 ledgers | 30 days |

The constants are ledger counts, not durations. They assume ledgers close about every five seconds. If the network's close time changes, the same counts cover a different wall-clock period.

When the contract extends TTL

| Call | Escrow entry | Instance |
|---|---|---|
| `open` | extended | extended |
| `release` | extended | extended |
| `refund` | extended | extended |
| `bump` | extended | extended |
| `get`, `asset` | no | no |

Each extension is `extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO)`: if fewer than 120,960 ledgers remain, the entry is set to 518,400 ledgers from now; otherwise nothing happens. In the test host a fresh escrow has exactly 518,400 remaining, and after 25 days (432,000 ledgers) it has 86,400 left; `bump` restores it to 518,400.

Consequences

- An escrow with a deadline within about 30 days of `open` is safe without any further action for the normal flow, because `release` or `refund` will find a live entry.
- For a deadline further out, or to be safe against a long delay before anyone relays the refund, call `bump` at least once a week. Anyone can. See [keepers and relayers](keepers.md).
- The contract instance has its own TTL. If it lapses, calls fail until it is restored. Every successful `open`, `release`, `refund` and `bump` refreshes it.

## Archival and restoration

When an entry's TTL lapses, a persistent entry is archived, not deleted: its contents are kept and it must be restored before use. Since Protocol 23 (CAP-0066) the network can restore archived entries automatically inside an `InvokeHostFunction` transaction when the footprint marks them for restoration; the restoration fee is still paid. You can also restore explicitly.

What this contract guarantees about an archived escrow

1. Its contents are intact when restored. `refund` then pays the stored payer the stored amount.
2. A restored record still rejects a second `open` with `DuplicateRequest`, so restoration cannot be used to fund the same request twice. While the entry is archived, the live-state view says the entry is absent; use restoration before relying on `get`.

What the tests show: `archived_escrow_is_restored_refunds_and_stays_unique` opens an escrow, advances the ledger sequence by `TTL_EXTEND_TO + 1` ledgers, moves the clock to the deadline, calls `refund`, checks the payer is made whole (10,000), the contract holds 0 and `get` reports `Refunded`, then checks that `open` with the same ID fails with `DuplicateRequest`. The Soroban test host restores the entry on access, emulating automatic restoration. It does not prove how a live network, an RPC node or a wallet behaves.

Not exercised: archival and restoration have **not** been run against a live network or a local Quickstart. The [Wave issue](https://github.com/recourse667/recourse-contract/blob/main/docs/wave-issues.md) "archive and restore of a funded escrow" asks for that, including an archived contract instance.

### Restoring by hand

If a transaction simulation reports that an entry needs restoration, restore it and retry. With the stellar CLI (flags as printed by `stellar contract restore --help` in stellar-cli 27.1.0; check your version's help):

```sh
# the escrow entry
stellar contract restore --id "$ESCROW_CONTRACT" --durability persistent \
  --key-xdr "$KEY_XDR_BASE64" --source-account "$SOURCE" --network testnet

# the contract instance (no key given)
stellar contract restore --id "$ESCROW_CONTRACT" \
  --source-account "$SOURCE" --network testnet
```

`$KEY_XDR_BASE64` is the base64 key described above, built from your request ID. These commands were not run against a network while writing this page.

### Keeping entries alive without restoring

```sh
stellar contract extend --id "$ESCROW_CONTRACT" --durability persistent \
  --key-xdr "$KEY_XDR_BASE64" --ledgers-to-extend 518400 \
  --source-account "$SOURCE" --network testnet
```

This is the network-level equivalent of `bump` (an `ExtendFootprintTTL` operation). Calling the contract's `bump` is simpler because it needs no key encoding and also extends the instance.

## Failure and recovery table

| Situation | Symptom | Recovery |
|---|---|---|
| Escrow entry archived | `get` / `release` / `refund` fail or the simulation requires restoration; reads that query live state alone see nothing | Restore the entry (automatic in an invoke with the right footprint, or `stellar contract restore`), then call `refund` or `release` |
| Instance archived | Every call fails until restored | Restore the instance (`stellar contract restore --id ...` with no key) |
| Escrow expired before anyone refunded | Funds are still custodied; entry archived | Restore, then `refund` (the deadline has passed, so `release` is no longer possible) |
| Request ID reused after restoration | `DuplicateRequest` | By design; use a new ID |
