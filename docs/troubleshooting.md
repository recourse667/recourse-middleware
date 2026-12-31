# Troubleshooting

Find the symptom, check the likely cause, apply the fix. Codes refer to [errors](reference/errors.md).

## Running the project

| Symptom | Cause | Fix |
|---|---|---|
| `npm run example:demo` seems to hang for a minute | `tsx` cold start and the Stellar SDK import (the documented run took 75 seconds, nearly all of it start-up) | Wait. Later runs are faster |
| `Unsupported engine` or syntax errors on install | Node older than 22.12 | Use Node 22.12 or later |
| `npm test` times out on the first file | Cold SDK import | `vitest.config.ts` sets a 30 second timeout; re-run, or run one file with `npx vitest run test/quote.test.ts` |
| `npm ci` fails with a lockfile error | `package.json` and `package-lock.json` differ | Do not hand-edit one; run `npm install` to update the lockfile and commit both |
| `tsc` cannot find `dist/` types in another project | Package not built | Run `npm run build` in this repository first |
| Cannot import `@recourse667/recourse-middleware` | Not on npm | `npm install ../recourse-middleware` after building |
| Example server stops with `missing environment variable X` | Variable unset | Set the variables listed in [configuration](reference/configuration.md) |
| `jobs.json` is not where you expect | The example stores it in the working directory | Run from the folder you want, or pass another path to `JsonFileJobStore` |
| Lint or tests behave differently on Windows | Line endings or path separators | Respect `.gitattributes`; use forward slashes in configs |

## Quotes and status

| Symptom | Cause | Fix |
|---|---|---|
| `409 idempotency_conflict` on a repeated request | Different payer, resource, price or seller for the same key | Send identical inputs, or use a new key. In `guard`, the resource is `"<METHOD> <path>"`, so changing the method or path changes the fingerprint |
| `409 idempotency_conflict` that appears later for the same inputs | Your `price` function returns a different amount now | Make pricing stable per key |
| `400 bad_request` "payer must be a classic (G...) account address" | A contract address or malformed string | Use a `G...` account |
| `404 not_found` for a known request | The store lost the record (new file, wrong path), or the request ID is wrong | Check the store path; request IDs are 64 lowercase hex characters |
| `404 not found` (no code) | Path outside the prefix, wrong method, or malformed request ID | Use `/recourse/...`; check the ID format |
| `500 network_mismatch` | The RPC's passphrase differs from `network` | Point `STELLAR_RPC_URL` and `network` at the same network |
| `500 internal_error` on any route | RPC unreachable, store failure, a runner error, or `prepareTransaction` failing simulation. The detail is intentionally hidden | Check the server logs and your RPC; run the failing call in a script to see the exception |
| `500 internal_error` on `prepare` | Simulation failed: wrong contract ID, an asset the contract was not deployed with (`WrongAsset`), unfunded payer account, or an invalid relayer | Verify contract and asset IDs, and that the payer account exists on the network |
| State `quoted` forever | The buyer never funded | Expected until the deadline; then `expired` |
| State `expired` | The deadline passed with no escrow | Start a new request with a new key |

## Submission and confirmation

| Symptom | Cause | Fix |
|---|---|---|
| `422 quote_mismatch` | The signed transaction is not the quoted `open` | Sign exactly what `prepare` returned; do not rebuild or edit it |
| `400 bad_transaction` | Undecodable XDR, wrong network passphrase, or more than one operation | Submit the signed XDR from `prepare`, built for the same network |
| `409 already_submitted` | The state is already `submitted` or later | Poll the status; do not resubmit |
| `409 quote_expired` on `prepare` | `now >= deadline` | New request, new key |
| State `submitted` for minutes | Transaction not yet visible, an RPC lag, or the 300 second window expired before inclusion | Poll. If you suspect expiry, check the hash on a network explorer; there is no automatic recovery (open issue) |
| State `failed` | The network answered `ERROR`, or the stored hash is `FAILED` on chain | Get a fresh `prepare`, sign and submit again. Check the payer's balance, trustline and sequence |
| State `mismatch` | An escrow exists for this ID with other terms | Do not proceed. Use a new, unguessable key. See the [threat model](security/threat-model.md) |
| Job does not start though the escrow is funded | `reconcile` has not run since, or `runner.start` threw (logged `runner_start_failed`; the claim is consumed), or the status has `escrow` missing because it is archived | Read status (`GET /jobs/:id`) to trigger reconcile; check logs; restore an archived entry |
| Job started twice | Two processes sharing one `jobs.json`, or a custom store with a non-atomic `claimHandlerStart` | One process per file store; fix the store |
| `guard` keeps returning `402` after the buyer paid | The state is `submitted`, `failed`, `quoted` or terminal. `402` is returned for every non-confirmed state | Look at `state` in the body |
| `guard` returns `409` | `mismatch` | See above |

## Releasing and refunding

| Symptom | Cause | Fix |
|---|---|---|
| `409 deadline_passed` on `accept` | The deadline has been reached by the service's clock | Prepare a refund |
| Contract error 7 (`DeadlinePassed`) when sending a release | The ledger's time reached the deadline before your transaction was included | Refund instead. Accept earlier next time |
| `409 deadline_not_reached` on `refund` | Too early | Wait for the deadline |
| Contract error 8 (`DeadlineNotReached`) when sending a refund | The ledger clock is slightly behind your clock | Retry in a few seconds |
| Contract error 6 (`NotFunded`) | Someone already settled it | Check status: `released` or `refunded` |
| Release or refund fails in the token transfer | The payee cannot receive: no trustline or deauthorized | Fix the payee's side. The escrow stays `Funded`; retry |
| `refund` prepare fails with `internal_error` | `relayer` is not a funded account on the network | Use a funded `G...` account |
| Status shows no `escrow` but the state is `running` | The entry is archived (reads as absent) | Restore it; see the contract's [storage page](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/storage-and-ttl.md) |
| Status does not show `released` after the release transaction | The transaction has not landed, or reads from a lagging RPC | Poll again; verify the transaction on the network |

## Debugging tips

- Reproduce in a test. The helpers in `test/helpers.ts` give you a fake chain, runner and submitter and an injected clock; set `chain.escrow` to simulate any ledger state.
- Pass a `log` function to `Recourse` to see state changes and request IDs.
- Call `reconcile(requestId)` directly in a script to see the exception that `handler()` would hide behind `internal_error`.
- Compare `test/vectors.json` with the contract repository's `tests/fixtures/vectors.json` if decoding fails after a contract change; they must be identical.
- Never paste signed XDR, secrets or full quotes with real addresses into a public issue.
