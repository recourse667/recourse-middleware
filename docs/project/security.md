# Security policy

This library is pre-1.0 and unaudited. Do not use it with real funds.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's "Report a vulnerability" feature on the repository (Security tab), not in a public issue. The project aims to acknowledge reports within 7 days.

For the escrow contract, report in [`recourse-contract`](https://github.com/recourse667/recourse-contract) the same way.

## Operating notes

- Never log signed XDR, quotes' resource labels or keys. The library's `log` hook receives only event names and request IDs; do not widen it.
- Use the configured network passphrase for signing and submission, and keep `network` identical in `Recourse`, `EscrowTxBuilder` and `RpcSubmitter`.
- Put authentication and rate limiting in front of the routes. They have none.
- Require unguessable idempotency keys from clients (at least 128 random bits).
- Run a single process per `JsonFileJobStore` file, or use a store with an atomic `claimHandlerStart`.
- Use testnet and local networks only.

## What to include in a report

The request sequence (routes, bodies with secrets removed), the states you observed, the library and Node versions, and, if possible, a failing test in the style of `test/reconcile.test.ts`. Do not include signed XDR or keys.

## Background

The [threat model](../security/threat-model.md) lists what the system aims to guarantee and the known limits, so you can tell a bug from a documented limitation.
