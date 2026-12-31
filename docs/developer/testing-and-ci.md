# Testing and CI

## How the tests are built

Tests are vitest files in `test/` (`include: ['test/**/*.test.ts']`, `testTimeout` 30 seconds because cold imports of `@stellar/stellar-sdk` are slow on some machines). There is no network access. The chain, the submitter and the job runner are fakes in `test/helpers.ts`, and the clock is injected.

| Helper | What it is |
|---|---|
| `FakeChain` | Implements `ChainReader`. Set `chain.escrow` to simulate ledger state (`fund(quote, overrides)` copies the quote's terms), `chain.txs` for transaction lookups, `chain.passphrase` for the network |
| `FakeRunner` | Implements `JobRunner`. Records `started` request IDs; add to `done` to make `status` return `'completed'` |
| `FakeSubmitter` | Implements `Submitter`. `mode` is `'ok'` (answers `PENDING`), `'timeout'` (throws) or `'error'` (answers `ERROR`); counts `calls` |
| `signedOpen(quote, override?, sequence?)` | Builds a real, signed `open` transaction XDR for a quote with the SDK, no network needed. Different `sequence` values give different hashes |
| `rig(options?)` | Builds a `Recourse` with all fakes, a `MemoryJobStore` and a clock starting at `1_000_000`, a 600 second timeout and a price of `5_000_000n` |
| Fixed identities | `CONTRACT` and `ASSET` are placeholder contract addresses (`0x01` and `0x02` bytes); `payerKp` and `sellerKp` are random keypairs per run |

## What each file covers

| File | Tests | Covers |
|---|---|---|
| `test/quote.test.ts` | 9 | Stable 32-byte request ID; same quote on repeat even later; conflict on changed inputs; bad payer; and the shared contract vectors: decoding `funded`, `released` and `refunded` escrows, the storage key, rejection of an unknown status |
| `test/escrow.test.ts` | 2 | `EscrowTxBuilder.prepareOpen` encodes exactly the quoted tuple; `escrowLedgerKey` is a persistent `["Escrow", bytes]` key |
| `test/http.test.ts` | 4 | Handler: quote, status, prepare, conflict, 404s; `guard` returns 402 until funded then lets the request through and starts the job once; malformed JSON and a contract payer give 400; internal error text is not leaked |
| `test/reconcile.test.ts` | 13 | Queued until funded then starts once; ten concurrent reconciles start once; mismatch on each of amount, seller, asset, deadline, payer; network mismatch; completed and refundable after the deadline; terminal outcomes; no early refund; expiry; submission timeout then success without a second deposit; retry while unknown not re-sent; failed transaction allows a fresh submission; signed transaction not matching the quote rejected; store restart |
| `test/store.test.ts` | 1 | `JsonFileJobStore` survives a restart and keeps the at-most-once claim |

Total: 29 tests in 5 files.

## Running tests

```sh
npm test                                   # everything, once
npx vitest run test/reconcile.test.ts      # one file
npx vitest run -t "mismatch"               # tests whose name matches
npx vitest run --reporter=verbose          # every test name
npx vitest                                 # watch mode
```

## Writing a test

1. Start from `rig()`; it returns `{ svc, chain, runner, submitter, store, clock, cfg }`.
2. Get a quote: `const q = await r.svc.quote(quoteReq)` (`quoteReq` is exported from helpers).
3. Set the world: `r.chain.fund(q)` for a funded escrow, `r.chain.fund(q, { amount: '1' })` for a mismatch, `r.clock.t = q.deadline` to move time.
4. Act: `await r.svc.reconcile(q.requestId)`, `r.svc.submitOpen(q.requestId, signedOpen(q))`, `r.svc.handler()(new Request(...))`.
5. Assert on the report (`state`, `phase`, `refundable`, `mismatch`) and on the fakes (`r.runner.started`, `r.submitter.calls`).
6. Test both sides of boundaries (deadline minus one, at, after) and the unhappy path.
7. For a new `JobStore`, run the scenarios of `reconcile.test.ts` and `store.test.ts` against it by passing it as `rig({ store })`.

Use a distinct idempotency key per scenario when you share a store, since the request ID comes from the key.

## What the tests do not cover

A live RPC; real transaction simulation (`prepareTransaction` is faked in `escrow.test.ts`); several processes sharing a store; archival and restoration; any property outside the listed cases. See the [reviewer guide](../guides/reviewers.md).

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request. One job, `test`, on `ubuntu-latest`, with a matrix of Node `22` and `24`:

| Step | Command | Fails when |
|---|---|---|
| Checkout | `actions/checkout@v4` | |
| Node | `actions/setup-node@v4` with `node-version` from the matrix and `cache: npm` | |
| Install | `npm ci` | the lockfile does not match `package.json` |
| Typecheck | `npm run typecheck` | any type error in `src`, `test`, `examples` or config files |
| Lint | `npm run lint` | any ESLint error |
| Test | `npm test` | any test fails |
| Build | `npm run build` | the build config does not compile `src/` |
| Demo | `npm run example:demo` | the offline demo throws, which checks that both outcomes still work end to end |

The two matrix entries appear as checks named `test (22)` and `test (24)`. If you configure required checks for `main`, use those names and update them when the matrix changes.

CI does not run a testnet job, does not publish, and has no secrets. A live testnet integration test is an open Wave issue; it should be opt-in and skipped unless `STELLAR_RPC_URL` is set.

## Running CI's checks locally

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build && npm run example:demo
```

Results of one such run (Node 24.15.0): typecheck, lint and build exit 0, 29 tests pass in 5 files, and the demo prints both outcomes (see [quick start](../quick-start.md)).
