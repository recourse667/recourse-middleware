# Recourse

Recourse gives buyers of paid asynchronous jobs a way back to their money. The buyer's payment goes into an on-chain escrow with a deadline. If the buyer accepts the result before the deadline, the seller is paid. At or after the deadline, anyone can relay a refund that goes to the buyer.

Recourse has two parts, in two repositories:

| Repository | Role | Documentation |
|---|---|---|
| [recourse-contract](https://github.com/recourse667/recourse-contract) | Soroban escrow: `open`, `release`, `refund`, `get`, `bump` | [Contract docs](https://github.com/recourse667/recourse-contract/tree/main/docs) |
| [recourse-middleware](https://github.com/recourse667/recourse-middleware) | TypeScript HTTP middleware: quotes, transaction preparation, confirmation, retries, job start | This site (built from its `docs/` folder) |

Status: pre-1.0 (`0.1.0`), unaudited, for testnet and local use only. Not published to npm.

## The problem

On Stellar, the x402 `exact` payment scheme pays the seller directly: a signed token transfer settles to the recipient. For an instant API call that is exactly right. For a job that finishes later, such as a data export or an agent task, the buyer pays first and then has no on-chain way back if the job never arrives.

Recourse is a **separate, opt-in escrow scheme** for those paid asynchronous jobs. It is not part of the x402 specification and does not talk to x402 facilitators. Both the buyer and the seller must choose to support it, and the seller advertises it by answering with a Recourse quote. A plain token transfer to the escrow contract's address creates no escrow record and cannot be recovered through the contract.

## Who it is for

| You are | You want | Start here |
|---|---|---|
| A **service provider** who sells jobs that take a while | To charge up front, with the money held until the buyer accepts or the deadline passes | [Provider guide](guides/providers.md) |
| A **buyer or an agent** paying such a provider | A predictable way to recover funds when a job misses its deadline | [Buyer guide](guides/buyers.md) |
| An **integrator or developer** embedding the library or writing adapters | The exported API, stores and the contract interface | [Integrator guide](guides/integrators.md) and [library reference](reference/library.md) |
| A **reviewer** assessing security or correctness | Guarantees, threat model and the evidence behind them | [Reviewer guide](guides/reviewers.md) and [threat model](security/threat-model.md) |
| A **maintainer or contributor** | Setup, CI, tests, vectors and release steps | [Maintainer guide](guides/maintainers.md) and the [developer guide](developer/setup.md) |

## What it does

- **Quotes** a specific request: network, escrow contract, asset, amount, seller, payer, a deadline and a stable 32-byte request ID. Repeating a request with the same idempotency key returns the same quote, and reusing a key with different inputs is rejected.
- **Prepares transactions** (`open`, `release`, `refund`) as unsigned, simulated XDR. The buyer signs. The service never holds payer keys.
- **Checks the buyer's signed `open`** against the quote before submitting it, and records the transaction hash **before** the network can see it.
- **Confirms on chain**: it reads the escrow from the ledger and starts your job only when every quoted field matches.
- **Starts the job at most once** per funded request, under the guarantees of the job store you plug in.
- **Reconciles** after timeouts, restarts and duplicated deliveries, without ever depositing twice for one request.
- **Reports status** in four phases (`queued`, `unknown`, `confirmed`, `terminal`) so clients can tell "still waiting" from "done".
- **Exposes** Fetch-style HTTP routes, a `guard` for your paid route, and a `node:http` adapter.

## What it does not do

- It does not settle `release` or `refund` itself. Those transactions are signed and sent by the buyer or a relayer. The service reads the result from the chain.
- It does not decide disputes, verify that a job's output is correct, or prove delivery. Release depends only on the buyer's acceptance.
- It does not authenticate callers or rate-limit. Put both in front of the routes.
- It does not talk to an x402 facilitator and is not a replacement for the `exact` scheme.
- It does not store order descriptions or response bodies on chain; only the opaque request ID.
- It has not been run against a live network. Its tests use a mocked RPC. The escrow contract it targets was run on testnet.

The [limitations page](limitations.md) lists the rest, plainly.

## How the contract and middleware fit together

```
Buyer / agent          Your service (recourse-middleware)             Stellar network
-------------          -----------------------------------            ---------------
POST /export           guard() -> quote (idempotent)
 (key, payer)  ------>  state: quoted
              <------  402 + quote (amount, seller, deadline, request id)

POST /recourse/jobs/:id/prepare {action:"open"}
              ------>  EscrowTxBuilder simulates `open`
              <------  { xdr }  unsigned

buyer signs the XDR
POST /recourse/jobs/:id/submit {signedXdr}
              ------>  check signed call == quote
                       store hash (state: submitted)  ---------------> open(...)  -> Funded
                       read escrow, compare to quote  <-------------- escrow entry
                       start the job ONCE (state: running)
```

After that there are two outcomes:

```
 Accepted                                         Timed out
 --------                                         ---------
 job completes (state: completed)                 deadline reached, job not accepted
 buyer: POST .../prepare {action:"accept"}        status shows refundable: true
 buyer signs and sends `release`  ------------>   anyone: POST .../prepare {action:"refund", relayer}
                                  contract        relayer signs and sends `refund` ---> contract
 contract pays the SELLER                         contract pays the stored PAYER
 next status read: released (terminal)            next status read: refunded (terminal)
```

Time rule: `release` works while the ledger time is **strictly before** the deadline; `refund` works **at or after** it. [Concepts](concepts.md) works through the boundary with numbers.

## Pages in this site

- [Concepts and worked examples](concepts.md) and the [glossary](glossary.md)
- [Quick start](quick-start.md): commands and captured output
- Guides for each reader: [providers](guides/providers.md), [buyers](guides/buyers.md), [integrators](guides/integrators.md), [reviewers](guides/reviewers.md), [maintainers](guides/maintainers.md)
- Reference: [library API](reference/library.md), [HTTP routes](reference/http.md), [states and phases](reference/states.md), [contract](reference/contract.md), [errors](reference/errors.md), [configuration](reference/configuration.md), [compatibility](reference/compatibility.md)
- [Threat model](security/threat-model.md), [limitations](limitations.md), [FAQ](faq.md), [troubleshooting](troubleshooting.md)
- [Developer guide](developer/setup.md)
