# States and phases

A job record has one of ten **states**. Each state belongs to one of four **phases**, a coarse class that tells a client whether it is still waiting or done. `phaseOf(state)` is the mapping.

## Phases

| Phase | Meaning | States | What a client should do |
|---|---|---|---|
| `queued` | Nothing is funded yet and nothing is in flight | `quoted`, `failed` | Prepare, sign and submit `open` |
| `unknown` | A transaction was handed to the network and its result is not known | `submitted` | Wait and poll. Never resubmit |
| `confirmed` | The escrow is on chain and matches the quote | `funded`, `running`, `completed` | Wait for completion, then accept or let the deadline pass |
| `terminal` | Nothing more will happen to this request | `released`, `refunded`, `mismatch`, `expired` | Stop polling |

## States

| State | Phase | Set when |
|---|---|---|
| `quoted` | queued | A quote was issued, or the network answered `TRY_AGAIN_LATER` to a submission |
| `submitted` | unknown | `submitOpen` stored the transaction hash. Stays until the chain shows the escrow or the transaction is seen to have failed |
| `funded` | confirmed | A matching `Funded` escrow was read and the handler has not started yet (a transient state: the same `reconcile` call normally moves on) |
| `running` | confirmed | `runner.start` returned, or `runner.status` returned `'running'` |
| `completed` | confirmed | `runner.status` returned `'completed'` |
| `released` | terminal | The escrow on chain is `Released` and matches the quote |
| `refunded` | terminal | The escrow on chain is `Refunded` and matches the quote |
| `failed` | queued | The network answered `ERROR` to a submission, or `getTransaction` reported `FAILED` for the stored hash |
| `mismatch` | terminal | An escrow exists for the request ID but differs from the quote in at least one field. The job never starts |
| `expired` | terminal | No escrow exists, the state was `quoted`, and `now >= deadline` |

A `failed` request can be submitted again with a newly signed transaction. An `expired` request can still be passed to `submitOpen` (the state is submittable), but the contract will reject an `open` whose deadline has passed (error 3, `InvalidDeadline`), so start a new quote with a new key instead.

## What `reconcile` does

`reconcile(requestId)` runs on every `GET /jobs/:id`, after every `submitOpen`, and inside `guard`. In order:

1. Check once that the RPC's network passphrase equals the configured `network`. Throw `network_mismatch` otherwise. (After one success it is not checked again.)
2. Load the record, read the escrow from the ledger, and reload the record (a concurrent call may have advanced it).
3. **If an escrow exists:**
   1. Compare it with the quote (`requestId`, `payer`, `seller`, `asset`, `amount`, `deadline`). If any differ, set `mismatch` and report the field names.
   2. Else if its status is `Released`, set `released`. If `Refunded`, set `refunded`.
   3. Else (`Funded`): if the handler has not started, set `funded`; then `claimHandlerStart`. Only the caller that wins the claim calls `runner.start`; on success it sets `running`. If `start` throws, `runner_start_failed` is logged and the state stays `funded`; the claim is consumed and `start` will not be called again. Then, if the handler has started and the state is `funded` or `running`, ask `runner.status`: `'completed'` sets `completed`, `'running'` sets `running`, `'failed'` and `'unknown'` change nothing.
4. **If no escrow exists:** if the state is `submitted` with a stored hash, look the transaction up; `FAILED` sets `failed`; `NOT_FOUND` and `SUCCESS` leave it `submitted` (a `SUCCESS` whose escrow is not readable yet stays unknown until the entry can be read). Otherwise, if the state is `quoted` and `now >= deadline`, set `expired`.
5. Build the report. `refundable` is true when the escrow is `Funded` and `now >= deadline`.

State only moves forward through these rules, with two exceptions: `TRY_AGAIN_LATER` sends `submitted` back to `quoted`, and a `failed` request goes to `submitted` on a new submission.

## Transition table

Rows are the current state; columns are what the chain or caller shows next.

| From \ Event | submit accepted (`PENDING`, `DUPLICATE`, timeout) | submit `ERROR` | submit `TRY_AGAIN_LATER` | escrow matches, `Funded` | escrow differs | escrow `Released` | escrow `Refunded` | tx `FAILED` | quote deadline passes, no escrow |
|---|---|---|---|---|---|---|---|---|---|
| `quoted` | `submitted` | `failed` | `quoted` | `funded` then `running` (job starts) | `mismatch` | `released` | `refunded` | n/a | `expired` |
| `submitted` | n/a (refused: `already_submitted`) | n/a | n/a | `funded` then `running` | `mismatch` | `released` | `refunded` | `failed` | stays `submitted` |
| `failed` | `submitted` | `failed` | `quoted` | `funded` then `running` | `mismatch` | `released` | `refunded` | n/a | stays `failed` |
| `funded` | n/a | n/a | n/a | stays; polls runner | `mismatch` | `released` | `refunded` | n/a | n/a |
| `running` | n/a | n/a | n/a | `completed` when runner says so | `mismatch` | `released` | `refunded` | n/a | n/a |
| `completed` | n/a | n/a | n/a | stays | `mismatch` | `released` | `refunded` | n/a | n/a |
| `released`, `refunded`, `mismatch`, `expired` | final (no rule moves them, except that an `expired` quote whose escrow is later found moves according to the escrow rules) | | | | | | | | |

Notes on the table:

- "escrow differs" and the settlement rows apply to any state, because the chain is the authority: if the buyer funds, releases or refunds without going through `submitOpen` (for example directly with the CLI), the next reconcile still reaches the right state and starts the job exactly once.
- A `Released` or `Refunded` escrow is reported as `released` or `refunded` even if the handler never started.
- After `mismatch`, the state does not recover. Use a new request.

## Example timelines

**Accepted path** (captured from the demo and tests):

```
quoted -> (buyer funds) -> funded -> running -> completed -> (buyer releases) -> released
phase: queued -> confirmed ........................................................ terminal
```

**Timed-out path**:

```
quoted -> (buyer funds) -> running -> (deadline reached; refundable: true) -> (anyone refunds) -> refunded
```

**Timeout during submission** (test `submission timeout then on-chain success is reconciled without a second deposit`):

```
quoted -> submitted (timeout, phase unknown) -> (escrow appears) -> running
          a second submit of the same XDR: 409 already_submitted, submitter called once in total
```

**Failed submission**:

```
quoted -> submitted -> failed (tx FAILED) -> submitted (new signed XDR) -> running
```

## Job states versus escrow status

The contract's three statuses (`Funded`, `Released`, `Refunded`) are a subset of what the job tracks. The job state adds everything the contract cannot know: that a quote exists, that a submission is in flight, that your job started or finished, that the escrow differs from the quote, and that a quote lapsed.
