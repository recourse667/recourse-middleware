# Configuration

## Library options

The library reads **no environment variables**. Everything is passed to `new Recourse({...})`.

| Option | Type | Default | Details |
|---|---|---|---|
| `network` | `string` | none | The network passphrase, for example `Networks.TESTNET` (`Test SDF Network ; September 2015`). Compared with the RPC server's passphrase on the first `reconcile`; a mismatch throws `network_mismatch` and nothing runs. Also used to decode and hash submitted transactions, and copied into every quote |
| `escrowContract` | `string` | none | Contract ID of the deployed escrow. Copied into every quote; used for ledger reads and as the target of every prepared call |
| `asset` | `string` | none | Contract ID of the SEP-41 asset. Must be the asset the escrow contract was deployed with; otherwise every `open` fails with `WrongAsset` |
| `jobTimeoutSeconds` | `number` | none | Deadline = first quote time + this. Not extended on funding. Applies to every quote the process makes |
| `price(req)` | function | none | `(req: QuoteRequest) => Price \| Promise<Price>`. `Price = { amount: bigint, seller: string }` in base units. Called on every `quote()` including repeats; must return the same value for the same key, else `idempotency_conflict` |
| `chain` | `ChainReader` | none | Ledger reads. `new RpcChainReader(server)` |
| `txBuilder` | `{ prepareOpen, prepareRelease, prepareRefund }` | none | `new EscrowTxBuilder(server, network)` |
| `submitter` | `Submitter` | none | `new RpcSubmitter(server, network)` |
| `store` | `JobStore` | none | `new MemoryJobStore()` for tests; `new JsonFileJobStore('jobs.json')` for one process |
| `runner` | `JobRunner` | none | Your job |
| `now` | `() => number` | `() => Math.floor(Date.now() / 1000)` | Unix seconds. Inject for tests |
| `log` | `(event, requestId) => void` | none | Called with state names (`funded`, `running`, `completed`, `released`, `refunded`, `mismatch`, `failed`, `expired`) and the events `submit_unknown` and `runner_start_failed`, plus the request ID. Never receives quotes, XDR, keys or resource labels |

The same `network` string is also passed to `EscrowTxBuilder` and `RpcSubmitter`. Keep all three identical. `EscrowTxBuilder` defaults its passphrase to testnet if you omit it, so always pass it.

### Fixed constants

| Constant | Value | Where |
|---|---|---|
| Quote version | `1` | `QUOTE_VERSION` |
| Request ID prefix | `recourse/v1/` | `requestIdFor` |
| Prepared transaction window | 300 seconds | `EscrowTxBuilder` (`setTimeout(300)`) |
| Transaction base fee | `BASE_FEE` of the SDK; the simulation adds the resource fee | `EscrowTxBuilder` |
| Maximum request body in `nodeListener` | 64 KiB | `node.ts` |
| Request ID format | 64 lowercase hex characters | `handler` route match, `hexToBytes` |

## Example server environment variables

`examples/async-job/server.ts` reads these (names are listed in `.env.example`; the file holds names only):

| Variable | Required | Meaning |
|---|---|---|
| `STELLAR_RPC_URL` | yes | Stellar RPC endpoint (testnet) |
| `STELLAR_NETWORK_PASSPHRASE` | yes | `Test SDF Network ; September 2015` for testnet |
| `RECOURSE_CONTRACT_ID` | yes | Deployed escrow contract ID |
| `RECOURSE_ASSET_ID` | yes | Asset contract ID the escrow was deployed with |
| `RECOURSE_SELLER` | yes | `G...` address that receives payouts |
| `PORT` | no | Listen port; default `3000`. The server binds `127.0.0.1` only |

The example hard-codes `jobTimeoutSeconds: 600`, a price of `1_000_000n` base units, `JsonFileJobStore('jobs.json')` (created in the working directory, git-ignored) and a toy runner that completes five seconds after start. A missing variable stops the server with `missing environment variable <NAME>`.

## Environment for development

| Variable | Used by | Purpose |
|---|---|---|
| `TMP`, `TEMP`, `npm_config_cache` | npm and tools (optional) | Redirect temporary and cache folders, useful on shared machines |
| `UPDATE_VECTORS=1` | contract repository's `vectors` test | Regenerate shared vectors |

None of these are read by the library.

## Tool configuration files

| File | Content |
|---|---|
| `package.json` | scripts `build`, `typecheck`, `lint`, `test`, `example`, `example:demo`; `engines.node >=22.12.0`; exact dependency versions |
| `tsconfig.json` | `target ES2023`, `module NodeNext`, `strict`, `noUncheckedIndexedAccess`, `noEmit`; includes `src`, `test`, `examples`, `vitest.config.ts`, `eslint.config.js` |
| `tsconfig.build.json` | extends the above with `noEmit: false`, `outDir: dist`, `rootDir: src`, `declaration: true`; includes `src` only |
| `eslint.config.js` | `@eslint/js` recommended plus `typescript-eslint` recommended; ignores `dist` and `node_modules` |
| `vitest.config.ts` | tests in `test/**/*.test.ts`; `testTimeout` 30 seconds (cold SDK imports are slow on Windows) |
| `.gitbook.yaml` | `root: ./docs/`, `readme: README.md`, `summary: SUMMARY.md` |
| `.github/workflows/ci.yml` | CI, see [testing and CI](../developer/testing-and-ci.md) |

## Choosing `jobTimeoutSeconds`

The deadline clock starts at the first quote. A buyer who needs `F` seconds to sign and fund leaves `jobTimeoutSeconds - F` seconds for the job. Work backwards: pick the longest job time you promise, add a generous funding allowance (minutes, not seconds, for human buyers), and add a margin for ledger-clock differences. Longer deadlines also mean longer exposure for a seller who is paid late, and escrows longer than 30 days need `bump` calls (see the contract's [storage page](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/storage-and-ttl.md)).
