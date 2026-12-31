# Quick start

This page takes you from a clean checkout to a running offline demo of both outcomes, then to a testnet service. Commands are exactly what the repository's scripts run. Output blocks were captured from real runs.

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 22.12 or later (CI runs 22 and 24; the output below was captured on 24.15.0) |
| npm | the one that ships with Node |
| Git | any |

No network access, keys or funds are needed for the offline demo or the tests.

## 1. Install

```sh
git clone https://github.com/recourse667/recourse-middleware
cd recourse-middleware
npm ci
```

`npm ci` installs the exact versions from `package-lock.json`. The only runtime dependency is `@stellar/stellar-sdk` 17.5.0.

## 2. Run the offline demo

```sh
npm run example:demo
```

The demo (`examples/async-job/demo.ts`) replaces the chain with a small in-memory model of the contract's deadline rules and drives the real `Recourse` class through both outcomes. Captured output:

```
> @recourse667/recourse-middleware@0.1.0 example:demo
> tsx examples/async-job/demo.ts

--- accepted path ---
quoted: state=quoted phase=queued
escrow funded: state=completed phase=confirmed
job finished: state=completed phase=confirmed
buyer accepted: state=released phase=terminal
--- timed-out path ---
escrow funded: state=running phase=confirmed
deadline reached: state=running phase=confirmed refundable
refund submitted: state=refunded phase=terminal
```

How to read it:

- `quoted` / `queued`: a quote was issued, nothing is funded.
- In the accepted path, the line `escrow funded` already shows `state=completed`. That is how the demo's toy runner behaves: it finishes the first job as soon as it starts, and the status read that first sees the funded escrow starts the job and then asks the runner for its status in the same call. The second job's runner never finishes, which is why the timed-out path shows `running`.
- `buyer accepted`: the demo's model changed the escrow to `Released`; the next status read reports `released` / `terminal`.
- `deadline reached`: the demo clock moved to the deadline. The escrow is still funded, so the report carries `refundable`.
- `refund submitted`: the model refunded; the next read reports `refunded` / `terminal`.

The demo's identities are random on each run, so IDs differ; the states are deterministic. On a cold cache `tsx` can take over a minute to start (the captured run took 75 seconds wall-clock, nearly all of it start-up).

## 3. Run the checks

These are the same four commands CI runs, in order:

```sh
npm run typecheck     # tsc --noEmit
npm run lint          # eslint .
npm test              # vitest run
npm run build         # tsc -p tsconfig.build.json  -> dist/
```

Results from the documentation run:

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0, no output |
| `npm run lint` | exit 0, no output |
| `npm test` | 5 test files, **29 tests passed** (about 26 seconds, nearly all of it importing the Stellar SDK) |
| `npm run build` | exit 0 (the check build was written to a temporary folder to leave `dist/` alone) |

The test run, one line per file:

```
 ✓ test/quote.test.ts      quotes (4) and contract encoding vectors (5)
 ✓ test/escrow.test.ts     EscrowTxBuilder (2)
 ✓ test/http.test.ts       http handler (4)
 ✓ test/reconcile.test.ts  confirmation and reconciliation (8), submission timeouts and restarts (5)
 ✓ test/store.test.ts      JsonFileJobStore (1)

 Test Files  5 passed (5)
      Tests  29 passed (29)
```

To run one file: `npx vitest run test/reconcile.test.ts`. To see every test name: `npx vitest run --reporter=verbose`.

## 4. Wire it into a service

The smallest useful integration is one `Recourse` object and one gate on your paid route. This is the same shape the testnet example uses (`examples/async-job/server.ts`):

```ts
import { rpc, Networks } from '@stellar/stellar-sdk';
import {
  Recourse, RpcChainReader, RpcSubmitter, EscrowTxBuilder, JsonFileJobStore, nodeListener,
  type JobRunner,
} from '@recourse667/recourse-middleware';

const server = new rpc.Server(process.env.STELLAR_RPC_URL!);
const runner: JobRunner = { /* start() and status() for your job */ } as JobRunner;

const recourse = new Recourse({
  network: Networks.TESTNET,
  escrowContract: process.env.RECOURSE_CONTRACT_ID!,
  asset: process.env.RECOURSE_ASSET_ID!,
  jobTimeoutSeconds: 600,
  price: () => ({ amount: 1_000_000n, seller: process.env.RECOURSE_SELLER! }),
  chain: new RpcChainReader(server),
  txBuilder: new EscrowTxBuilder(server, Networks.TESTNET),
  submitter: new RpcSubmitter(server, Networks.TESTNET),
  store: new JsonFileJobStore('jobs.json'),
  runner,
});
```

The package is not published to npm. To use it from another project, build it (`npm run build`) and install it from the folder (for example `npm install ../recourse-middleware`); `package.json` exports only `./dist/index.js` and its type declarations. `npm pack --dry-run` lists the 19 files that would ship (the compiled `dist/`, `README.md`, `LICENSE` and `package.json`).

The [provider guide](guides/providers.md) walks through the whole integration with a complete, line-by-line example.

## 5. Try the testnet service

Requires a deployed `recourse-contract`, two funded testnet accounts and a testnet RPC URL. See the [contract quick start](https://github.com/recourse667/recourse-contract/blob/main/docs/quick-start.md) for deployment.

```sh
export STELLAR_RPC_URL=<testnet RPC URL>
export STELLAR_NETWORK_PASSPHRASE='Test SDF Network ; September 2015'
export RECOURSE_CONTRACT_ID=<deployed escrow contract id>
export RECOURSE_ASSET_ID=<asset contract id the escrow was deployed with>
export RECOURSE_SELLER=<G... address that receives payouts>
export PORT=3000
npm run example
```

The server listens on `http://127.0.0.1:3000`. The route `/export` is the paid route (it calls `guard`); everything under `/recourse/` is the built-in handler. The curl sequence for both outcomes is in [`examples/async-job/README.md`](https://github.com/recourse667/recourse-middleware/blob/main/examples/async-job/README.md) and explained step by step in the [buyer guide](guides/buyers.md).

**Not run:** the testnet service was not started while writing this documentation, and the repository's own example README says the testnet flow has not been run end to end. The middleware's tests use a mocked RPC, and the middleware has not been run against a live network. The escrow contract it targets was run on testnet; see the [contract documentation](https://github.com/recourse667/recourse-contract/blob/main/docs/quick-start.md). Treat this section as a starting point and expect to debug it.

Never put a real secret key in an environment variable on a shared machine. The service itself never needs one: buyers sign.

## What next

- Understand the numbers: [Concepts](concepts.md).
- Integrate: [Provider guide](guides/providers.md).
- Pay as a buyer or an agent: [Buyer guide](guides/buyers.md).
- Something broke: [Troubleshooting](troubleshooting.md).
