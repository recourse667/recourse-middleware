# FAQ

## Concepts

**Why not just use the x402 `exact` scheme?**
`exact` pays the seller directly when the payment settles, which suits an instant API call. For a job that finishes later, the buyer then has no on-chain way back if it never arrives. Recourse is a separate, opt-in escrow scheme for that case. It is not part of the x402 specification and does not use x402 facilitators.

**Does Recourse work with x402 facilitators?**
No. Both sides must support Recourse directly: the seller answers with a Recourse quote, the buyer funds the escrow contract.

**What happens if I send tokens straight to the escrow contract?**
No escrow is created, and nothing in the contract can send those tokens out. Fund only through `open`.

**Who decides whether the job was done properly?**
Only the buyer, by calling `release` (accepting) before the deadline. Nothing checks the output. A buyer can take the work and still let the deadline pass for a refund; sellers should price that in.

**Is the refund automatic?**
No. It becomes callable at the deadline. Anyone can send it; the funds always go to the stored payer; the sender pays the fee.

**What exactly happens at the deadline second?**
At ledger time equal to the deadline, `release` is rejected (error 7) and `refund` is allowed. At `deadline - 1`, `release` is allowed and `refund` is rejected (error 8). See [concepts](concepts.md).

**Can the deadline be extended or the amount changed?**
No. Terms are fixed at `open`. Open a new escrow with a new key.

## Using the middleware

**Where does the deadline come from?**
`first quote time + jobTimeoutSeconds`. It is fixed by the first quote and not extended on funding.

**What is the request ID?**
`sha256("recourse/v1/" + idempotencyKey)` as 64 hex characters. It is deterministic and public, so use unguessable keys.

**Can two buyers use the same key?**
No. The ID is global. The second buyer's request is a conflict (`idempotency_conflict`) if its payer, resource, price or seller differs.

**What does `202` from `/submit` mean?**
The service accepted the transaction for processing. The state is usually `submitted` (phase `unknown`). Poll until it is `confirmed`.

**My submit timed out. Can I submit again?**
Not the same transaction: while the state is `submitted` the service refuses with `409 already_submitted`, to prevent a double deposit. Poll `GET /jobs/:id`; if the transaction failed on chain, the state becomes `failed` and you may submit a freshly signed one.

**Why does the status say `submitted` for a long time?**
The network has not shown the transaction or its escrow yet. Possible reasons: slow inclusion, an RPC that lags, or a transaction whose 300 second window expired before inclusion (it then stays `submitted`; request a new `prepare` and ask the provider's operator to look into it, as this is a known gap).

**How do I accept or refund through the service?**
Call `prepare` with `accept` or `refund`, sign, and send the transaction to the network yourself. The service does not submit them; it reads the result from the ledger.

**Who pays the fee?**
The account that is the transaction's source: the payer for `open` and `release`, the relayer for `refund`.

**Can a contract account (`C...`) pay?**
The contract can, but the middleware only accepts classic `G...` payers.

**Is the job started if the transaction succeeded but the escrow differs?**
No. The state becomes `mismatch`, the job does not run, and the report lists the differing fields.

**What if my job fails?**
The job runner's `'failed'` is not a state. The request stays `funded` or `running`. The buyer cannot accept a result that does not exist, and after the deadline can take the refund.

**Does the library call my runner more than once?**
`start` is called at most once per request. `status` is called on every status read while the state is `funded` or `running`.

**Can I run several instances of my service?**
Not with `JsonFileJobStore`. Write a `JobStore` with an atomic `claimHandlerStart` (compare-and-set) on a shared database.

**Does it log my data?**
The `log` hook only receives event names and request IDs. The library does not log quotes, resource labels, XDR or keys.

**Does the library read environment variables?**
No. Only the example server does.

## Status and trust

**Is it audited? Is it on mainnet?**
No and no. It is pre-1.0 and unaudited, for testnet and local use.

**Has it run on a live network?**
The escrow contract has one recorded testnet run (open and release, and a relayed refund). The middleware has not been run against a live network: its tests use a mocked RPC and an offline demo.

**Where do I report a vulnerability?**
GitHub's "Report a vulnerability" on the relevant repository's Security tab. See the [security policy](project/security.md).

**Is there a hosted service?**
No. These are libraries and a contract you run yourself, with your own RPC endpoint and keys.

## Project

**How do I contribute?**
See the [maintainer and contributor guide](guides/maintainers.md) and [Wave issues](wave-issues.md).

**Who maintains it?**
[recourse667](https://github.com/recourse667) on GitHub.
