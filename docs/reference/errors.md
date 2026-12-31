# Errors

There are two families: **middleware errors** (string codes, raised as `RecourseError` and rendered by `handler()`/`guard()`) and **contract errors** (numeric codes 1 to 11, raised on chain). A third class, token and host failures, comes from outside Recourse.

## Middleware errors

`RecourseError` has `code`, `message` and an HTTP `status` (default 400). Over HTTP the body is `{ "error": code, "message": message }`.

| Code | HTTP | Raised by | Cause | Fix |
|---|---|---|---|---|
| `bad_request` | 400 | `quote`, `buildQuote`, `handler` | Missing or empty `idempotencyKey`, `payer` or `resource`; `payer` not a classic `G...` address; unknown `action`; `refund` without `relayer`; missing `signedXdr`; body is not JSON (message `invalid JSON body`) | Send a well-formed request. Payers must be `G...` accounts |
| `idempotency_conflict` | 409 | `quote` | The key was used before with a different payer, resource, price or seller | Use a new key, or send the same inputs. If your `price` function is dynamic, make it stable per key |
| `not_found` | 404 | `prepare*`, `submitOpen`, `reconcile` | No stored request for this ID | Check the ID. Quote first. If a file store was lost, the record is gone |
| `quote_expired` | 409 | `prepareOpen` | `now >= quote.deadline` | Start a new request with a new key |
| `deadline_passed` | 409 | `prepareAccept` | `now >= deadline`; release is no longer possible | Prepare a refund instead |
| `deadline_not_reached` | 409 | `prepareRefund` | `now < deadline` | Wait until the deadline |
| `already_submitted` | 409 | `submitOpen` | The state is not `quoted`, `failed` or `expired` (after a reconcile). Message names the state | Poll `GET /jobs/:id`. Do not resubmit |
| `bad_transaction` | 400 | `submitOpen` | The XDR cannot be decoded for the configured network, has other than one operation, or the operation is not an `invokeContract` call | Submit the transaction returned by `prepare` with `open`, signed |
| `quote_mismatch` | 422 | `submitOpen` | The signed call differs from the quote: wrong contract, function other than `open`, or any of the six arguments | Sign exactly what `prepare` returned. Do not edit the transaction |
| `network_mismatch` | 500 | `reconcile` (and so `GET`, `submit`, `guard`) | The RPC's passphrase differs from `network` | Point the service at the right RPC or fix `network` |
| `bad_price` | 500 | `buildQuote` | Your `price` function returned an amount `<= 0` | Fix the price function |
| `internal_error` | 500 | `handler`, `guard` | Any other thrown value (RPC down, store failure, an error from your runner). Detail is deliberately not returned | Look at your server logs, not the response |

Two non-`RecourseError` responses:

| Response | Cause |
|---|---|
| `404 { "error": "not found" }` | Path outside the prefix, an unsupported method, or a malformed request ID |
| `400 { "error": "x-idempotency-key and x-payer headers are required" }` | `guard` called without those headers |
| `413` (empty body) | `nodeListener` received a body larger than 64 KiB |

Errors thrown directly by library methods (not through `handler`) are `RecourseError` instances, except plain `Error`s from `hexToBytes` (`requestId must be 64 lowercase hex characters`) and `decodeEscrow` (`unrecognised escrow status`), and anything your adapters throw.

## Contract errors (on chain)

They appear as `Error(Contract, #N)` in CLI and simulation output.

| Code | Name | Cause | Fix |
|---|---|---|---|
| 1 | `WrongAsset` | `asset` is not the deployment's asset | Configure `asset` to the one the contract was deployed with |
| 2 | `InvalidAmount` | `amount` is 0 or negative | Positive base units |
| 3 | `InvalidDeadline` | `deadline` is not strictly after ledger time when the transaction lands | A quote close to its deadline can fail this way; start a new request |
| 4 | `DuplicateRequest` | A record exists for this request ID in any state | Use a new key. The earlier escrow, if any, is reported by `GET` |
| 5 | `NotFound` | No live record, or it is archived | Verify the ID; restore archived entries |
| 6 | `NotFunded` | Already `Released` or `Refunded` | Nothing to do |
| 7 | `DeadlinePassed` | `release` at or after the deadline on the ledger | Refund instead |
| 8 | `DeadlineNotReached` | `refund` before the deadline on the ledger | Wait; compare your clock with the ledger's |
| 9 | `SamePayerAndSeller` | Payer equals seller | Use different addresses; check the provider's `price` function |
| 10 | `SellerIsContract` | Seller is the escrow contract | Use a real seller address |
| 11 | `NotInitialized` | No asset configured | Redeploy with the constructor argument |

Full detail: [contract errors](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/errors.md).

How contract errors reach you: a transaction that is simulated or fails on chain carries them in the result. The middleware does not translate them. During `prepareOpen`, `prepareTransaction` simulates and throws on a failing simulation; through the HTTP handler that becomes `500 internal_error`. So a provider whose contract ID is wrong or whose asset differs from the contract's will see `internal_error` on `prepare` and `WrongAsset` in the server-side exception.

## Token and host failures

Not Recourse errors, but they stop an `open`, `release` or `refund`:

| Failure | Typical cause |
|---|---|
| Authorization failure | The signing account is not the payer, or the signed arguments differ |
| Token `transfer` failure on `open` | Insufficient balance, missing trustline, deauthorized payer |
| Token `transfer` failure on `release` or `refund` | Payee cannot receive (trustline, deauthorization). The escrow stays `Funded` |
| Restoration required | An archived entry or the contract instance must be restored |
| Transaction expired | The 300 second window passed before inclusion; the state stays `submitted` |

## Mapping to a client's action

| You see | Do |
|---|---|
| `409 already_submitted` | Poll status |
| `409 deadline_passed` | Switch to refund |
| `409 deadline_not_reached` | Wait |
| `422 quote_mismatch` | Re-fetch `prepare` and sign it unchanged |
| `402` from a paid route | Fund the quote (see [buyer guide](../guides/buyers.md)) |
| `409` from a paid route with `state: mismatch` | Abandon this key; choose a new one |
| `500 network_mismatch` | Operator problem: the service points at the wrong network |
