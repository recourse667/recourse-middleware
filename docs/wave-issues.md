# Wave issues

Open tasks, each sized for one contributor in a one-week Wave sprint.
Points: Trivial 100, Medium 150, High 200.

Every task starts from the same setup and must keep CI green:

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build
```

`scripts/create-issues.sh` turns each `## ` section of this page into a GitHub
issue, so keep the layout: a commit-style title, the `Complexity` and `Type`
lines, then `### Summary`, `### Acceptance Criteria` and `### Tech Stack`.

---

## feat(store): database job store with atomic claim

- Complexity: High
- Type: feature

### Summary

`JsonFileJobStore` is single-process only. A `JobStore` over SQLite or Postgres where `createIfAbsent` and `claimHandlerStart` are atomic across processes.

Implementation hints: `src/store.ts`; reuse the cases in `test/store.test.ts` and `test/reconcile.test.ts`.

### Acceptance Criteria

- [ ] Restart and concurrent multi-connection tests show the handler starts at most once per funded request, and the guarantees are documented.
- [ ] CI checks pass

Test command: `npm test`

### Tech Stack

TypeScript, vitest, a SQL driver

---

## test(testnet): live testnet integration test

- Complexity: High
- Type: test

### Summary

All tests use a mocked RPC. Opt-in test that deploys `recourse-contract`, funds two Friendbot accounts and runs the accepted and timed-out paths through the middleware.

Implementation hints: `examples/async-job/server.ts`, `src/escrow.ts`. Skip unless `STELLAR_RPC_URL` is set. Check that `RpcChainReader` decodes the live ledger entry.

### Acceptance Criteria

- [ ] Both payouts succeed on testnet from one documented command.
- [ ] CI checks pass

Test command: `npm test`

### Tech Stack

TypeScript, @stellar/stellar-sdk, Stellar RPC

---

## feat(reconcile): recover a submission that expired unseen

- Complexity: Medium
- Type: feature

### Summary

A transaction dropped before inclusion leaves the job `submitted` forever. Store the transaction's `maxTime`; once the ledger close time passes it and the hash is still unknown and no escrow exists, allow resubmission.

Implementation hints: `submitOpen` and `reconcile` in `src/middleware.ts`. Do not use only the local clock.

### Acceptance Criteria

- [ ] Mock tests show no second deposit before expiry and a successful retry after.
- [ ] CI checks pass

Test command: `npm test`

### Tech Stack

TypeScript, vitest

---

## feat(receipts): settlement receipts

- Complexity: Medium
- Type: feature

### Summary

`settleTxHash` is never filled. Read `released` and `refunded` events with `getEvents` and attach the transaction hash and amount to the status report.

Implementation hints: Topics are `["recourse", name, request_id]`; RPC keeps only a limited event window.

### Acceptance Criteria

- [ ] Mock tests cover both outcomes and a receipt that disagrees with the quote.
- [ ] CI checks pass

Test command: `npm test`

### Tech Stack

TypeScript, @stellar/stellar-sdk

---

## feat(restore): restore archived escrows

- Complexity: Medium
- Type: feature

### Summary

An archived entry reads as absent. Detect it and prepare a `RestoreFootprint` transaction instead of reporting the request as unfunded.

Implementation hints: `rpc.Server.prepareTransaction` and the restore preamble in simulation results.

### Acceptance Criteria

- [ ] A mock test shows an archived escrow is reported distinctly and a restore XDR is returned.
- [ ] CI checks pass

Test command: `npm test`

### Tech Stack

TypeScript, @stellar/stellar-sdk

---

## docs(example): Express adapter example

- Complexity: Trivial
- Type: docs

### Summary

Many services use Express. Short example under `examples/express/` bridging `guard` and `handler`.

Implementation hints: `src/node.ts` already converts `node:http` objects; pin the current Express version.

### Acceptance Criteria

- [ ] The README links it and it type-checks.
- [ ] CI checks pass

Test command: `npm run typecheck`

### Tech Stack

TypeScript, Express
