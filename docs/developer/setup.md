# Developer guide: setup and repository layout

This guide is for people who change the middleware: maintainers, Wave contributors and integrators who want to read or extend the code.

## Prerequisites

| Tool | Version | Why |
|---|---|---|
| Node.js | 22.12.0 or later (CI runs 22 and 24) | Runtime, tests, examples |
| npm | bundled with Node | Install and scripts |
| Git | any | Clone and branch |
| Rust and stellar-cli | only for the contract | See the [contract developer guide](https://github.com/recourse667/recourse-contract/blob/main/docs/developer/setup.md) |

No Stellar account, key or network access is needed to develop and test the middleware.

## First run

```sh
git clone https://github.com/recourse667/recourse-middleware
cd recourse-middleware
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run example:demo
```

On a shared or slow machine, the first `vitest` run and the demo are dominated by importing `@stellar/stellar-sdk` and can take a minute or more. Use `npx vitest run <file>` to run one test file. If you want temporary files and the npm cache on another drive, set `TMP`, `TEMP` and `npm_config_cache` before running npm.

## Scripts

All scripts are in `package.json`:

| Script | Command | Use |
|---|---|---|
| `npm run build` | `tsc -p tsconfig.build.json` | Compile `src/` to `dist/` with declarations |
| `npm run typecheck` | `tsc --noEmit` | Type-check `src`, `test`, `examples` and the config files |
| `npm run lint` | `eslint .` | ESLint with `@eslint/js` and `typescript-eslint` recommended rules |
| `npm test` | `vitest run` | Run all tests once |
| `npm run example` | `tsx examples/async-job/server.ts` | Testnet example server (needs environment variables) |
| `npm run example:demo` | `tsx examples/async-job/demo.ts` | Offline demo of both outcomes |

## Repository layout

```
recourse-middleware/
  src/
    index.ts        public exports (re-exports types, errors, quote, escrow, store, middleware; nodeListener from node)
    types.ts        Quote, EscrowState, JobState, Phase, JobRecord, StatusReport, phaseOf
    errors.ts       RecourseError
    quote.ts        request ID derivation, fingerprint, terms text, buildQuote
    escrow.ts       ChainReader/Submitter/Signer interfaces, RPC implementations, EscrowTxBuilder, decodeEscrow, compareToQuote
    store.ts        JobStore, MemoryJobStore, JsonFileJobStore
    middleware.ts   Recourse: quote, prepare*, submitOpen, reconcile, guard, handler; JobRunner
    node.ts         nodeListener for node:http
  test/
    helpers.ts      FakeChain, FakeRunner, FakeSubmitter, signedOpen(), rig()
    quote.test.ts   quotes and contract encoding vectors
    escrow.test.ts  EscrowTxBuilder and the ledger key
    http.test.ts    handler and guard
    reconcile.test.ts  confirmation, reconciliation, timeouts and restarts
    store.test.ts   JsonFileJobStore
    vectors.json    copy of the contract's encoding vectors
  examples/async-job/
    demo.ts         offline demo (in-memory chain model)
    server.ts       testnet HTTP service
    README.md       how to run them
  scripts/create-issues.sh   creates GitHub issues from docs/wave-issues.md
  docs/             this GitBook site (root set by .gitbook.yaml)
  .github/workflows/ci.yml, .github/ISSUE_TEMPLATE/task.md
  .env.example      variable names only
  dist/             build output, git-ignored
```

`.gitignore` excludes `node_modules/`, `dist/`, `.env` and `.env.*` (except the example), `*.log`, `jobs.json` and `jobs.json.tmp`. `.gitattributes` forces LF line endings.

## Conventions

- ESM TypeScript with `NodeNext` resolution: relative imports end in `.js` (for example `import ... from './quote.js'`).
- Strict compiler options including `noUncheckedIndexedAccess`.
- Amounts are `bigint` in code and decimal strings on the wire and in stored records.
- The library never reads environment variables, never logs quotes, XDR, resource labels or keys, and never echoes internal error text.
- Commits are Conventional Commits. Pull requests say `Closes #<issue>`.
- No secrets, seed phrases or `.env` files in the repository. Testnet and local networks only.

## Where things happen

If you want to change...  start in:

| Change | File |
|---|---|
| How a quote is built or fingerprinted | `src/quote.ts` |
| The transaction the buyer signs | `EscrowTxBuilder` in `src/escrow.ts` |
| What counts as a matching `open` | `assertOpenMatches` in `src/middleware.ts` |
| When the job starts, state transitions | `reconcile` in `src/middleware.ts` |
| Persistence and the at-most-once claim | `src/store.ts` |
| HTTP routes and status codes | `handler`, `guard`, `errorResponse` in `src/middleware.ts` |
| Decoding of the on-chain escrow | `decodeEscrow`, `escrowLedgerKey` in `src/escrow.ts` |
