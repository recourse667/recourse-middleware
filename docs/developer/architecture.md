# Architecture

## Overview

```
                          +---------------------------------------------+
 buyer / agent  -HTTP-->  |  your HTTP server                           |
                          |    guard(req)      handler('/recourse')     |
                          |        \                 /                  |
                          |         v               v                   |
                          |          class Recourse (middleware.ts)     |
                          |   quote  prepare*  submitOpen  reconcile    |
                          +--+------+-------------+------------+--------+
                             |      |             |            |
                         JobStore  txBuilder   Submitter    ChainReader      JobRunner
                         (store.ts) (escrow.ts) (escrow.ts)  (escrow.ts)     (yours)
                             |      |             |            |
                          file/db   +------ Stellar RPC -------+
                                                  |
                                       recourse-contract (ledger)
```

`Recourse` has no I/O of its own. Everything outside the process goes through five interfaces and a clock, so each can be replaced in tests or in production.

## Modules

| Module | Responsibility | Depends on |
|---|---|---|
| `types.ts` | Shared data types and `phaseOf` | none |
| `errors.ts` | `RecourseError(code, message, status)` | none |
| `quote.ts` | `requestIdFor`, `fingerprint`, `decisionTerms`, `buildQuote` | `node:crypto`, types, errors |
| `escrow.ts` | Chain and submission interfaces; RPC implementations; transaction builder; escrow decoding; quote comparison | `@stellar/stellar-sdk`, types |
| `store.ts` | `JobStore` and two implementations | `node:fs`, types |
| `middleware.ts` | The `Recourse` class and `JobRunner` | everything above |
| `node.ts` | `nodeListener` | `node:http` types |
| `index.ts` | Public surface | all |

## Data model

`JobRecord` is the only persistent object. It holds the quote (immutable), the fingerprint, the idempotency key, the state, `openTxHash` (set before submission), `handlerStarted` (flipped once by the atomic claim) and `createdAt`. The chain is authoritative for money; the record is authoritative for what the middleware has done (what it signed off on, what it sent, whether it started the job).

## Request lifecycle

1. **Quote.** `quote()` computes the request ID from the key, calls `price`, checks the fingerprint if the key exists, builds the quote with `deadline = now + jobTimeoutSeconds`, and `createIfAbsent`s the record in state `quoted`.
2. **Prepare.** `prepareOpen` returns the unsigned XDR from `EscrowTxBuilder`: `getAccount(payer)`, one `invokeContract` operation with the six quoted arguments, `setTimeout(300)`, `prepareTransaction` (simulate and assemble).
3. **Submit.** `submitOpen` checks the signed XDR against the quote, writes `submitted` and the hash, calls `Submitter.submit`, and returns `reconcile`.
4. **Reconcile.** Reads the escrow through `ChainReader`, compares it with the quote, and moves the state. When the escrow is funded and matching, one caller wins `claimHandlerStart` and starts the `JobRunner`. Later calls poll `JobRunner.status`.
5. **Decide.** The buyer's `release` or anybody's `refund` happens directly against the contract. The next `reconcile` reads the new status.

Every one of the entry points that reads state (`GET`, `submit`, `guard`) calls `reconcile`, so the system self-heals after a crash, a timeout or a duplicated delivery: the chain is read again and the same rules apply.

## Design decisions

| Decision | Reason |
|---|---|
| Buyer signs; the server never holds keys | Removes custody risk from the middleware; keeps signer and submitter separate |
| Write-ahead of the transaction hash | If the process dies during submission, the hash is already stored, so a restart knows what to look for |
| Never re-send a `submitted` transaction | The outcome may be unknown; re-sending could deposit twice. The contract's `DuplicateRequest` is a backstop, not the plan |
| Start the job only on a matching chain read | A signed XDR or a `PENDING` answer is not custody. Only the ledger is |
| Atomic `claimHandlerStart` as the only at-most-once mechanism | One narrow, testable guarantee any store can provide |
| At-most-once rather than at-least-once start | Duplicates cost the seller work; a lost start costs the buyer only a refund |
| Idempotency key to deterministic request ID | A retried request finds the same quote and the same escrow without extra state |
| Fingerprint on key reuse | A key cannot be reused for a different purchase |
| `accept` and `refund` not submitted by the service | Those transactions are the buyer's and relayers' decisions; the service reads the outcome |
| Error text never returned | A caught exception can contain request material |
| Network passphrase check before any reconcile | Fail closed on a misconfigured RPC |

## Concurrency model

Within one process, `MemoryJobStore.claimHandlerStart` is atomic because the check and the write happen with no `await` between them. `reconcile` reloads the record after reading the chain to avoid acting on a stale copy, and `Promise.all` of ten reconciles for one funded request starts the handler once (a test asserts it). Across processes, atomicity is the store's job; `JsonFileJobStore` does not provide it.

## Extension points

Replace any of `ChainReader`, `Submitter`, `txBuilder`, `JobStore`, `JobRunner`, `now` and `log` in `RecourseConfig`. See the [integrator guide](../guides/integrators.md).

## The contract side

The contract repository's `src/lib.rs` (functions), `src/storage.rs` (records and TTL) and `src/events.rs` (receipts) define the ABI the middleware encodes. The shared vectors keep the encodings in step ([vectors](vectors.md)).
