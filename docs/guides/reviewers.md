# Guide for reviewers

This page is for security reviewers, auditors and technical evaluators. It lists what the middleware and the contract claim, where in the code each claim lives, which test backs it, and how to reproduce the evidence. The threat model is on its own page: [Threat model](../security/threat-model.md).

Status: pre-1.0, unaudited. No external review has taken place. The tests are example-based; there is no fuzzing and no formal verification.

## Scope and size

| Component | Files | What it decides |
|---|---|---|
| Contract (`recourse-contract`) | `src/lib.rs`, `src/storage.rs`, `src/events.rs` | Who is paid, when, and whether a request ID can be reused. The only component that moves funds |
| Middleware (`recourse-middleware`) | `src/quote.ts`, `src/escrow.ts`, `src/middleware.ts`, `src/store.ts`, `src/node.ts`, `src/types.ts`, `src/errors.ts` | What the buyer is asked to sign, when the provider's job starts, and how stored state follows the chain |

The middleware cannot move funds. It never holds a key, and every transaction it prepares must be signed by the buyer or a relayer. A bug in the middleware can therefore cause a job to start when it should not, fail to start when it should, or ask the buyer to sign the wrong thing (the buyer can check). It cannot take money.

## Contract guarantees (summary)

The full table, with code and test references, is in the contract's [security review guide](https://github.com/recourse667/recourse-contract/blob/main/docs/guides/reviewers.md). In short:

- `open` needs the payer's authorization over the exact arguments; the transfer and the record are atomic.
- `release` needs the stored payer and `time < deadline`; `refund` needs nothing, needs `time >= deadline`, and always pays the stored payer.
- Terms are immutable; terminal states are final; request IDs are never reusable; no admin and no upgrade path exist.
- Payer-only release means a payer can withhold release and take the refund.

## Middleware claims, code and evidence

| # | Claim | Code | Test |
|---|---|---|---|
| M1 | A repeated idempotency key returns the same quote and deadline; a changed payer, resource, price or seller is rejected | `Recourse.quote`, `sameOrConflict`, `fingerprint` in `src/quote.ts` | `reuses the quote for the same idempotency key, even later`, `rejects a key reused with different inputs` |
| M2 | The request ID is a deterministic SHA-256 of the key under a fixed prefix | `requestIdFor` | `derives a stable 32-byte request id` |
| M3 | A signed `open` is submitted only if it has exactly one operation, an `invokeContract` of `open` on the quoted contract with the six quoted arguments | `assertOpenMatches` | `rejects a signed transaction that does not match the quote` |
| M4 | The transaction hash is stored before the network sees the transaction | `submitOpen`: `store.update({ state: 'submitted', openTxHash })` precedes `submitter.submit` | `submission timeout then on-chain success is reconciled without a second deposit` |
| M5 | A transaction of unknown outcome is never re-sent | `submitOpen`: only `quoted`, `failed`, `expired` are submittable after reconcile | `a retry while the first transaction is still unknown is not re-sent` |
| M6 | The job starts only when the on-chain escrow matches payer, seller, asset, amount, deadline and request ID | `compareToQuote`, then `claimHandlerStart` in `reconcile` | `refuses to run the handler when the escrow differs from the quote` |
| M7 | The job starts at most once per request, including under concurrent deliveries | `JobStore.claimHandlerStart` | `duplicated and concurrent deliveries start the handler at most once`, `a store restart keeps state and still starts the handler only once`, `survives a restart and keeps the at-most-once claim` |
| M8 | The wrong network never starts a job | `checkNetwork` | `fails loudly on a network mismatch and never starts the job` |
| M9 | Release is refused after the deadline and refund before it, by the middleware's clock | `prepareAccept`, `prepareRefund` | `reports a completed job and a refundable escrow after the deadline`, `refund is not prepared before the deadline` |
| M10 | Internal error text is never returned to HTTP clients | `errorResponse` | `does not leak internal error text` |
| M11 | The decoder agrees with the contract's own encoder | `decodeEscrow`, `escrowLedgerKey` | `contract encoding vectors` (5 tests) |
| M12 | An unfunded quote is expired at its deadline | `reconcile` | `expires an unfunded quote past its deadline` |

## Things to check, and where they are weakest

These are not defects in the sense of a failing test; they are the places where a reviewer should spend time.

1. **`assertOpenMatches` checks the call, not the transaction envelope.** It verifies the operation (contract, function, six arguments) and that there is exactly one operation. It does not check the transaction's source account, fee, sequence number, time bounds, signatures or authorization entries. If the payer's authorization is wrong the chain rejects it (`failed`); the middleware's check exists to stop the service from submitting something that is not the quoted `open`.
2. **The operation's own source account is not inspected.** A buyer-side transaction with a different operation source is accepted by the check, and then governed by the chain's rules.
3. **Fee-bump transactions are accepted** (the inner transaction's operations are checked). The stored hash is that of the submitted envelope.
4. **`reconcile` trusts the RPC.** Escrow state is whatever `getLedgerEntries` returns. There is no proof verification. Use an RPC you trust.
5. **The network check is cached after the first success** (`networkChecked`). It is not repeated if the RPC endpoint later changes behind the same object.
6. **Job-runner failure is invisible to state.** `runner.status` returning `'failed'` or `'unknown'` leaves the state unchanged; there is no "job failed" state. The consequence is that a failed job stays `funded` or `running` until the deadline, then `refundable`.
7. **At-most-once, not exactly-once.** The claim is consumed before `runner.start` is called. A crash in between, or a thrown error, leaves the job unstarted forever for that request. This is intentional: duplicates are avoided, and the buyer's remedy is the refund.
8. **`JsonFileJobStore` writes are not fsynced.** It writes a temp file and renames it. It protects against a torn file, not against power loss. The in-memory claim is set before the file write; if the write throws (for example the disk is full), the exception propagates and memory is ahead of disk.
9. **No authentication, no rate limit.** `POST /quote` creates a record per distinct key without limit.
10. **Request ID guessability** (see below).
11. **The default clock is the server's wall clock.** A wrong clock changes quoted deadlines and prepare-time checks. Contract time is the ledger's.
12. **A submitted transaction that expires unseen stays `submitted`** forever, because the library only learns `FAILED` for a transaction the network executed and failed. `prepareOpen` builds a 300 second window. (Open Wave issue.)

## Request ID guessability

`requestId = sha256("recourse/v1/" + key)` has no secret input. Anyone who knows or can enumerate keys can compute IDs, then:

- read `GET /recourse/jobs/:id` (payer, seller, amount, terms, state);
- open that ID on chain first with different terms, which makes the real buyer's `open` fail with `DuplicateRequest` and makes the middleware report `mismatch`. The squatter's own funds stay in the escrow until the deadline and are then refundable to the squatter. No third party's funds are at risk.

The mitigation is operational: require unguessable keys (128 random bits) of clients. A keyed derivation would remove the dependency but is not implemented.

## Reproducing the evidence

```sh
# middleware
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run example:demo
npx vitest run --reporter=verbose        # every test name

# contract
cargo test --locked                      # 27 tests
cargo clippy --locked --all-targets -- -D warnings
```

Documented runs of these commands, with their results, are in the [quick start](../quick-start.md) of this site and in the contract's quick start.

To check that the two repositories agree on bytes, compare `test/vectors.json` here with `tests/fixtures/vectors.json` in the contract repository; they must be identical. See [shared vectors](../developer/vectors.md).

## What has not been verified

- The middleware against a live network (Stellar RPC, a real ledger). Its tests use a mocked `getLedgerEntries`, `getTransaction` and `sendTransaction`.
- Archival and restoration of escrow entries on a live network.
- Behaviour under real concurrency across processes (the file store is single-process by design).
- Resource costs and fees.
- Any property outside the listed tests: there is no fuzzing, no property testing, no formal model.

## Reporting

Report suspected vulnerabilities privately through GitHub's "Report a vulnerability" on the relevant repository's Security tab. See the [security policy](../project/security.md).
