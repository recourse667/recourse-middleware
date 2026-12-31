# Security and threat model

Status: pre-1.0, unaudited. Use testnet and local networks only. Do not use it with real funds. To report a vulnerability, use GitHub's "Report a vulnerability" feature on the relevant repository's Security tab (not a public issue); see the [security policy](../project/security.md).

This page states what the system protects, who can do what, and where its limits are. The contract's own model is on its [security review guide](https://github.com/recourse667/recourse-contract/blob/main/docs/guides/reviewers.md); this page covers the whole system, including the middleware.

## Assets

| Asset | Where it lives |
|---|---|
| The buyer's tokens in custody | The escrow contract's balance |
| The buyer's signing key | With the buyer. The middleware never has it |
| The seller's work and the right to start it | The provider's job runner |
| Quote and status data (payer, seller, amount, terms) | The job store, and the HTTP responses |
| Service availability | The provider's routes and RPC |

## Trust boundaries

```
 buyer  ---- signs ---->  [ HTTP routes: no auth, no rate limit ]  ---->  Recourse (middleware)
                                                                            |           |
                                                                       JobStore     Stellar RPC ----> ledger / escrow contract
                                                                       JobRunner
```

- The **contract** is the only component that moves money, and it enforces its rules itself, whoever calls it.
- The **middleware** only prepares and checks transactions and decides when the provider's job starts. It trusts the RPC endpoint for ledger state, the store for its records, and the runner for the job.
- The **buyer** is trusted only with their own funds.

## Actors and what they can do

| Actor | Can | Cannot |
|---|---|---|
| Buyer (payer) | Sign `open` for the quoted terms; `release` before the deadline; withhold `release` and take the refund | Change terms after `open`; release at or after the deadline |
| Seller / provider | Receive the payout after `release`; run the job; relay a refund | Release alone; stop a refund after the deadline; change the amount, deadline or payer |
| Relayer (anyone) | Send `refund` at or after the deadline, paying the fee | Redirect the refund; release |
| Unauthenticated HTTP client | Create quotes, read status of any request ID it can name, request unsigned transactions | Spend funds; start a job without a matching escrow |
| Deployer | Choose the asset once | Upgrade, pause, withdraw, or alter escrows (no such functions exist) |
| Token issuer (Stellar Asset Contracts) | Freeze or claw back balances if the asset has those flags | Be prevented by Recourse |
| RPC operator | Return false ledger state to the middleware | Move funds. But a lying RPC can make the job start without funding, or hide a real escrow |

## Threats and responses

### T1: Buyer-only release

Release depends only on the payer's authorization. A buyer can receive the work, never call `release`, and take the refund after the deadline. This is a property of the design, not a defect. Sellers should price it in: for example by keeping jobs low value, or by relying on reputation outside the protocol. Dispute resolution and delivery attestations are not part of this release.

### T2: Refund relay

At or after the deadline anyone can call `refund`, and the funds always go to the stored payer. This lets a buyer with a lost key, an offline agent or a third-party service recover funds, and it gives a relayer nothing. A refund is **callable** at the deadline; nobody is obliged to send it. Plan for a buyer-side relayer.

### T3: Request ID guessability and squatting

`requestId = sha256("recourse/v1/" + idempotencyKey)` is public and unkeyed.

- Anyone who can guess a key (`order-1`, a sequential number, an email address) can compute the ID, read `GET /jobs/:id` (payer, seller, amount, terms, state), and open that ID on chain first with their own terms.
- A squatted ID makes the buyer's `open` fail with `DuplicateRequest` (contract error 4). The middleware sees an escrow that differs from the quote, sets `mismatch` and does not start the job. The squatter's own funds sit in the escrow and are refundable to the squatter at the deadline. No other party's funds are at risk.
- Mitigation: require clients to use unguessable keys, at least 128 random bits.
- Also relevant: the ID is global to the store, so two buyers who pick the same key collide, and the second gets `idempotency_conflict`.

### T4: A buyer signs something other than the quote

`submitOpen` rejects a signed transaction whose operation is not an `open` on the quoted contract with exactly the quoted six arguments (`quote_mismatch`, 422). Even without that check, the contract binds the payer's authorization to the exact arguments. The buyer should still check the quote before signing; see the [buyer guide](../guides/buyers.md).

### T5: Double deposit or double start after a timeout

- The transaction hash is stored **before** submission, and a request whose state is `submitted` is never re-sent. A retry yields `409 already_submitted`.
- For a request that is not `quoted`, `failed` or `expired`, `submitOpen` reconciles with the chain first, so a submission that landed is found and refused as `already_submitted`. For the others, a duplicate `open` that reaches the chain is rejected by the contract (see the last bullet) and the next reconcile finds the real escrow.
- The job starts only after the chain shows a matching `Funded` escrow, and at most once per request through `claimHandlerStart`.
- Contract-level backstop: a second `open` for a funded request ID fails with `DuplicateRequest`, so a duplicate deposit cannot happen even if the middleware were wrong.

### T6: Store guarantees

| Store | At-most-once start | Survives restart | Several processes |
|---|---|---|---|
| `MemoryJobStore` | yes, within one process | no | no |
| `JsonFileJobStore` | yes, across restarts of one process at a time | yes (temp file and rename, no fsync) | **no**: lost updates and double starts possible |
| Your database store | only as strong as your atomic `claimHandlerStart` | yes | yes, with compare-and-set |

At-most-once means a crash between the claim and the runner accepting the job leaves the job unstarted. The buyer's remedy is the refund. The runner should deduplicate on `requestId` anyway.

### T7: Wrong network or contract

`network` is compared with the RPC's passphrase before any reconcile, and the passphrase is part of every signature, so a transaction prepared for one network cannot be replayed on another. Quotes carry `network`, `escrowContract` and `asset`, so a buyer can check them against what the provider published. A provider that points `asset` at a token the contract was not deployed with will see `WrongAsset` on every `open`.

### T8: Unauthenticated routes and resource exhaustion

The routes have no authentication, rate limiting or CORS policy. `POST /quote` creates a stored record for every new key. `GET /jobs/:id` reconciles with the chain, so an attacker with valid IDs can generate RPC load. The listener caps request bodies at 64 KiB. Put authentication, rate limits and request quotas in front of the service.

### T9: Information leakage

- Responses never include internal error text (`internal_error` only); a test asserts it.
- The `log` hook receives event names and request IDs only. The `resource` label, quotes, XDR and keys are never logged by the library. Do not add them in your own hook or middleware.
- Status responses reveal payer, seller, amount and terms to anyone who knows the request ID. On chain, the same fields are public anyway.

### T10: Clock disagreement

The middleware compares its wall clock with the quote's deadline; the contract compares ledger time. Near the deadline they can disagree by seconds. The consequence is a failed transaction (no loss of funds): `release` rejected on chain with error 7, or a `refund` rejected with error 8 and retried. Run NTP and accept early.

### T11: Unsupported tokens

Do not configure fee-on-transfer, rebasing or otherwise non-standard tokens: the contract's accounting assumes `transfer` moves exactly the amount or fails. With a Stellar Asset Contract, issuer flags (revocable, clawback) let the issuer freeze or claw back custody, and a payee that cannot receive makes that payout fail; the escrow stays `Funded` and the other outcome remains available only while its time window is open.

### T12: Storage expiry

Escrows are persistent entries with a TTL. An archived entry reads as absent through `RpcChainReader.getEscrow`; restore it before relying on the status. Restoration preserves the record and the uniqueness of the request ID (shown in the contract's test host only). Long-deadline escrows need `bump` calls.

### T13: Direct transfers to the contract

Tokens sent to the escrow contract by an ordinary transfer create no escrow and cannot be recovered through the contract.

### T14: A malicious or faulty RPC

The middleware trusts the RPC's answers: ledger entries, transaction status and network passphrase. A malicious RPC could report an escrow that does not exist (starting a job unfunded) or hide one. It cannot move funds. Use an RPC you operate or trust; there is no proof verification.

## Properties the system aims to keep

1. The middleware never holds a payer key and never moves funds.
2. A job never starts without a matching, funded escrow on the configured network.
3. A job starts at most once per request, under the store's documented guarantee.
4. A transaction of unknown outcome is never re-sent.
5. A request ID is funded at most once, ever (contract).
6. After the deadline, only a refund to the stored payer is possible; before it, only a release to the stored seller by the payer (contract).
7. Public errors reveal nothing internal.

## What is not covered

- Delivery correctness. Nothing checks that the job's output is good.
- Disputes. There is none.
- Denial of service against the provider.
- Anything on a live network beyond the contract's recorded testnet run.
- Third-party audit, fuzzing and formal verification: none has been done.
