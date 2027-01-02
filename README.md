# recourse-middleware

[![CI](https://github.com/recourse667/recourse-middleware/actions/workflows/ci.yml/badge.svg)](https://github.com/recourse667/recourse-middleware/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/recourse667/recourse-middleware)](https://github.com/recourse667/recourse-middleware/releases)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-GitBook-blue)](https://joseph-6.gitbook.io/recourse-middleware-documentation/)

TypeScript HTTP middleware that escrows Stellar x402-style payments for asynchronous jobs, with
a deadline-based refund path.

## Why it matters for Stellar

The standard x402 `exact` scheme on Stellar pays the seller directly. For work that finishes
later, buyers need their money back if the job never arrives. Recourse is an **opt-in escrow
scheme** on top of [`recourse-contract`](https://github.com/recourse667/recourse-contract).
It is not part of the x402 specification and does not talk to x402 facilitators: both buyer and
seller must support it.

Status: pre-1.0, unaudited, testnet and local use only. Not published to npm.

## Install

```sh
git clone https://github.com/recourse667/recourse-middleware
cd recourse-middleware
npm install
npm run build
```

Node 22.12 or later.

## 5-minute quick start

```sh
npm run example:demo   # offline: accepted path and timed-out path
```

Wiring it into a service:

```ts
import { rpc, Networks } from '@stellar/stellar-sdk';
import {
  Recourse, RpcChainReader, RpcSubmitter, EscrowTxBuilder, JsonFileJobStore, nodeListener,
} from '@recourse667/recourse-middleware';

const server = new rpc.Server(process.env.STELLAR_RPC_URL!);
const recourse = new Recourse({
  network: Networks.TESTNET,
  escrowContract, asset,
  jobTimeoutSeconds: 600,
  price: () => ({ amount: 1_000_000n, seller }),
  chain: new RpcChainReader(server),
  txBuilder: new EscrowTxBuilder(server, Networks.TESTNET),
  submitter: new RpcSubmitter(server, Networks.TESTNET),
  store: new JsonFileJobStore('jobs.json'),
  runner,            // your JobRunner: start({ requestId, quote }), status(requestId)
});

const gate = await recourse.guard(request);   // 402 + quote until the escrow is confirmed
if (!gate.ok) return gate.response;
```

See [examples/async-job](examples/async-job/README.md).

## Flow

1. Buyer calls the paid route with `x-idempotency-key` and `x-payer`; gets `402` with a quote.
2. Server prepares the unsigned `open` transaction; the **buyer signs** it.
3. Server checks the signed call equals the quote, stores the hash, submits.
4. The job starts only after on-chain escrow state matches every quoted field.
5. Buyer accepts (`release`) before the deadline, or anyone refunds at or after it.

## API

### HTTP routes (`recourse.handler(prefix = '/recourse')`)

| Route | Body | Returns |
|---|---|---|
| `POST /quote` | `{ idempotencyKey, payer, resource }` | `Quote` |
| `GET /jobs/:requestId` | | `StatusReport` |
| `POST /jobs/:requestId/prepare` | `{ action: "open" \| "accept" \| "refund", relayer? }` | `{ xdr }` unsigned |
| `POST /jobs/:requestId/submit` | `{ signedXdr }` (the `open` transaction) | `StatusReport`, `202` |

`accept` and `refund` transactions are signed and sent by the caller directly; the next status
read picks up the result from chain.

### Status values

| Phase | States |
|---|---|
| `queued` | `quoted`, `failed` (open failed on chain; resubmission allowed) |
| `unknown` | `submitted` |
| `confirmed` | `funded`, `running`, `completed` |
| `terminal` | `released`, `refunded`, `mismatch`, `expired` |

`refundable: true` is added when the escrow is still funded at or after the deadline.

### Library

| Export | Purpose |
|---|---|
| `Recourse` | `quote`, `prepareOpen`, `prepareAccept`, `prepareRefund`, `submitOpen`, `reconcile`, `guard`, `handler` |
| `RpcChainReader`, `RpcSubmitter`, `EscrowTxBuilder` | Stellar RPC implementations |
| `ChainReader`, `Submitter`, `Signer`, `JobRunner`, `JobStore` | Interfaces you can replace |
| `MemoryJobStore`, `JsonFileJobStore` | Job stores |
| `nodeListener` | Adapter for `node:http` |

## Configuration

| Option | Meaning |
|---|---|
| `network` | Network passphrase. Compared with the RPC server's before anything is trusted |
| `escrowContract`, `asset` | Contract IDs |
| `jobTimeoutSeconds` | Deadline = first quote time + this |
| `price(req)` | Returns `{ amount: bigint, seller }` in base units |
| `store`, `runner`, `chain`, `txBuilder`, `submitter` | Adapters |
| `now`, `log` | Optional clock and logger (`log` receives event names and request IDs only) |

The library reads no environment variables. The example server's are listed in `.env.example`.

## Guarantees and limits

- The handler is started **at most once** per funded request, as far as the store's
  `claimHandlerStart` is atomic. `JsonFileJobStore` is safe for one process at a time only.
- At-most-once means a crash or a thrown error between the claim and your runner accepting the
  job leaves it unstarted; the buyer's recourse is the refund. Use `requestId` for
  deduplication inside your runner.
- A submission that times out is recorded as `submitted` and never re-sent until the chain says
  it failed. If a transaction expires without ever reaching a ledger it stays `submitted`.
- The request ID comes from the idempotency key alone. Use unguessable keys: someone who knows
  a key can read its quote status or open the on-chain ID first (the middleware then reports
  `mismatch` and does not run the job).
- The routes have no authentication or rate limiting. Add both in front.
- An archived escrow entry reads as absent. Restore it (see the contract README) before relying
  on the status.
- `settleTxHash` is not populated yet.

## Compatibility

`@stellar/stellar-sdk` 17.5.0, TypeScript 6.0, Node 22.12+. Contract ABI: `recourse-contract`
0.1.0. Middleware tests use a mocked RPC; the middleware itself has not been run against a live network. The escrow contract it targets was run on testnet (see its README).

## Security

The server never holds payer keys. See [SECURITY.md](SECURITY.md).

## Documentation

Documentation sites:

- [Recourse project documentation](https://joseph-6.gitbook.io/recourse-documentation/): how the contract and middleware fit together, money and risk, roadmap
- [Recourse middleware documentation](https://joseph-6.gitbook.io/recourse-middleware-documentation/): this repository's `docs/` folder

GitBook documentation (source in [docs/](docs/README.md), root set by `.gitbook.yaml`):

| Reader | Start here |
|---|---|
| Everyone | [Introduction](docs/README.md), [concepts with worked numbers](docs/concepts.md), [quick start](docs/quick-start.md), [glossary](docs/glossary.md) |
| Service provider | [Provider guide](docs/guides/providers.md) with a complete program |
| Buyer or agent | [Buyer guide](docs/guides/buyers.md) |
| Integrator | [Integrator guide](docs/guides/integrators.md), [library API](docs/reference/library.md), [HTTP routes](docs/reference/http.md), [states and phases](docs/reference/states.md), [configuration](docs/reference/configuration.md), [errors](docs/reference/errors.md) |
| Reviewer | [Reviewer guide](docs/guides/reviewers.md), [threat model](docs/security/threat-model.md), [limitations](docs/limitations.md), [compatibility](docs/reference/compatibility.md) |
| Maintainer or contributor | [Maintainer guide](docs/guides/maintainers.md), [developer guide](docs/developer/setup.md), [release checklist](docs/developer/release.md) |
| Troubleshooting | [FAQ](docs/faq.md), [troubleshooting](docs/troubleshooting.md) |

The escrow contract's documentation is in [recourse-contract](https://github.com/recourse667/recourse-contract/tree/main/docs).

## Maintainer

[recourse667](https://github.com/recourse667)

[![Contributors](https://contrib.rocks/image?repo=recourse667/recourse-middleware)](https://github.com/recourse667/recourse-middleware/graphs/contributors)

## Contributing and license

[CONTRIBUTING.md](CONTRIBUTING.md), [docs/wave-issues.md](docs/wave-issues.md). Apache-2.0.
