# Concepts and worked examples

Every number on this page was produced by running the library or the contract tests, with the clock and identities fixed so you can reproduce them. Where the page says "captured", the value came from running the code (see [Quick start](quick-start.md) for how).

## Amounts are base units

`Price.amount` is a `bigint` in the asset's smallest unit. On the wire it travels as a **decimal string** (`"5000000"`) so no JSON number loses precision. The contract takes an `i128`. A Stellar Asset Contract for a classic asset or native XLM has 7 decimal places, so `5000000` is 0.5 of a whole unit and `10000000` is 1.

`amount` must be strictly positive. The middleware throws `bad_price` (HTTP 500: a server configuration error, not the buyer's fault) if your `price` function returns zero or a negative.

## Request ID derivation

The request ID names one escrow on chain. The middleware derives it from the idempotency key:

```
requestId = hex( SHA-256( "recourse/v1/" + idempotencyKey ) )
```

Captured values:

| Idempotency key | Request ID |
|---|---|
| `job-1` | `db5514c67d0a69b8afd050a4c5044a4e93ccdda6e1dbbf839d6b4735226b0906` |
| `job-2` | `33c0a8f0f6889967aa9636334f6e7e43b64dd466f9c352569929dad7c6a8d9f3` |
| `export-1` | `47804eedfdd4deb9b57c51d9ba56af5e9b1d60a96820d8db23fdba117b394127` |

You can check one in a shell: `printf 'recourse/v1/%s' job-1 | sha256sum` prints the first value.

Properties that follow:

- It is **deterministic**: the same key always gives the same ID, which is how a retried request finds its existing quote and escrow.
- It is **not secret**: anyone who knows or guesses the key can compute the ID. Use unguessable keys (for example 128 random bits). See the [threat model](security/threat-model.md).
- It is **global**: the ID does not include the payer, the resource or the seller. Two different buyers using the same key would collide. The second one's quote request is rejected with `idempotency_conflict` if its inputs differ.

## Quote fields

A quote is created on the first request for a key and never changes. Captured, with the clock at `1000000` and `jobTimeoutSeconds: 600`:

```json
{
  "version": 1,
  "requestId": "db5514c67d0a69b8afd050a4c5044a4e93ccdda6e1dbbf839d6b4735226b0906",
  "network": "Test SDF Network ; September 2015",
  "escrowContract": "CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526",
  "asset": "CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ",
  "amount": "5000000",
  "seller": "GAFVCOWZWSJEAFOKBEBO2B4QITJ2YXN6YIYG6BUURQINVDVW4OPS3OL6",
  "payer": "GBTL47RTFR5EKMZSXWOQU735WBK7LRPPDIDK3JTNTCZZ7NUBBRDTVSK2",
  "deadline": 1000600,
  "terms": "The payer may accept before unix time 1000600, which pays the seller. At or after 1000600 the escrow can be refunded to the payer."
}
```

The identities in these examples are synthetic: the keypairs were derived from fixed bytes for this documentation, and the contract and asset IDs are placeholder contract addresses (`0x01` and `0x02` repeated). None holds funds.

`deadline = time of the first quote + jobTimeoutSeconds` (here `1000000 + 600`). It is fixed by the first quote. Asking again later, even much later, returns the same deadline.

### The fingerprint

When an idempotency key is reused, the middleware recomputes a fingerprint and compares it with the stored one:

```
fingerprint = hex( SHA-256( JSON( [ payer, resource, amount-as-string, seller ] ) ) )
```

For the quote above, the captured fingerprint is `1eee742592cb8d00bf2850155660fed886a5c8d76d19a0fce1f20a396e282975`. If the payer, the resource label, the price or the seller differs on a repeat request, the request fails with `409 idempotency_conflict`. Notably, **if your `price` function returns a different amount for the same key (dynamic pricing), repeat requests conflict**. Price must be a pure function of the request, or you must pin the quote per key.

## The deadline, worked out

Take the quote above: `deadline = 1000600`. The contract's rule is `release` while `time < deadline`, `refund` while `time >= deadline`. The middleware applies the same comparison before it prepares a transaction, using its own clock. The first two rows were captured by running the HTTP handler with the clock set to each value; the third row follows from the same comparisons (`>=` against the deadline) and was captured for the two `prepare` calls:

| Clock | `prepare` `accept` (release) | `prepare` `refund` | Status read |
|---|---|---|---|
| `deadline - 1` = 1000599 | `200` with `{ "xdr": ... }` | `409 deadline_not_reached` ("refund opens at the deadline") | `state: completed`, no `refundable` |
| `deadline` = 1000600 | `409 deadline_passed` ("release is no longer possible; refund instead") | `200` with `{ "xdr": ... }` | `state: completed`, `"refundable": true` |
| `deadline + 1` = 1000601 | `409 deadline_passed` | `200` with `{ "xdr": ... }` | `refundable: true` while the escrow is still `Funded` |

The middleware's clock and the ledger's clock are different clocks. The middleware compares `Date.now()` (seconds) with the quote's deadline; the contract compares the closing ledger's timestamp. Near the boundary they can disagree by a few seconds in either direction: the middleware may prepare a `release` that the contract then rejects with `DeadlinePassed`, or refuse a `refund` that the ledger would accept. For `release`, accept early. For `refund`, retry a few seconds later.

The deadline is not extended when the escrow is funded. If the buyer funds at `deadline - 10` seconds, the job has ten seconds. Choose `jobTimeoutSeconds` to cover both the time the buyer takes to fund and the time the job takes.

## Job states, in one table

The full state machine is on the [states and phases](reference/states.md) page. In short:

| Phase | States | Meaning |
|---|---|---|
| `queued` | `quoted`, `failed` | Nothing is funded yet. A new submission is allowed |
| `unknown` | `submitted` | A transaction was handed to the network and its result is not yet known |
| `confirmed` | `funded`, `running`, `completed` | The escrow is on chain and matches the quote |
| `terminal` | `released`, `refunded`, `mismatch`, `expired` | Nothing more will happen to this request |

## Why the job starts late

The middleware starts the job only after the on-chain escrow matches every quoted field: request ID, payer, seller, asset, amount and deadline. A submission that returned `PENDING` is not enough, and neither is a hash found by `getTransaction`. If an escrow exists but differs from the quote (for example someone opened the same ID with a different amount), the state becomes `mismatch` and the job never runs.

After a timeout, a crash or a duplicated delivery, the middleware looks at the transaction and the escrow before it does anything else. It never sends a second `open` for a request whose first submission might have landed.

## A worked example: submission timeout, then success

This is the test `submission timeout then on-chain success is reconciled without a second deposit`, step by step:

| Step | Action | State after | Notes |
|---|---|---|---|
| 1 | Buyer asks for a quote | `quoted` (queued) | |
| 2 | Buyer submits a signed `open`; the RPC call times out | `submitted` (unknown) | Hash was stored first (`transactionHash(signed, network)`), so the middleware knows which transaction to look for |
| 3 | The transaction lands on chain; the chain reader now returns the escrow | | |
| 4 | Any `GET /jobs/:id` | `running` (confirmed) | The job is started exactly once |
| 5 | Buyer submits the same signed XDR again | rejected `409 already_submitted` | The submitter was called exactly once in total |

## What the buyer risks

Acceptance is the only release condition. A buyer can receive the work, never call `release`, and take the refund after the deadline. A seller should price that in. Dispute resolution and delivery attestations are not part of this release. See the [threat model](security/threat-model.md).

## Counting what the middleware guarantees

| Property | Mechanism | Evidence |
|---|---|---|
| One quote per key | `JobStore.createIfAbsent` | `reuses the quote for the same idempotency key, even later` |
| Key reuse with other inputs is rejected | fingerprint comparison | `rejects a key reused with different inputs` |
| Signed `open` equals the quote | `assertOpenMatches` | `rejects a signed transaction that does not match the quote` |
| No second deposit after a timeout | hash written before submit; `submitted` is never re-sent | `a retry while the first transaction is still unknown is not re-sent` |
| Job starts at most once | `JobStore.claimHandlerStart` | `duplicated and concurrent deliveries start the handler at most once` |
| No job on a mismatched escrow | `compareToQuote` | `refuses to run the handler when the escrow differs from the quote` |
| Wrong network is refused | passphrase check | `fails loudly on a network mismatch and never starts the job` |
