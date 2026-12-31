# HTTP routes

Routes are served by `recourse.handler(prefix = '/recourse')` and, for the gate, by `recourse.guard(request)`. All bodies are JSON (`content-type: application/json` on responses). Request bodies are parsed as JSON regardless of the request's content type; invalid JSON gives `400 bad_request`.

Every example response below was captured by running the real handler with a fixed clock (`1000000`), a quote deadline of `1000600`, and synthetic identities. Transaction XDR is shortened. The captured request sequence is described on [concepts](../concepts.md).

## Summary

| Method and path | Body | Success | Purpose |
|---|---|---|---|
| `POST {prefix}/quote` | `{ idempotencyKey, payer, resource }` | `200` `Quote` | Create or fetch a quote |
| `GET {prefix}/jobs/{requestId}` | none | `200` `StatusReport` | Reconcile with the chain and report |
| `POST {prefix}/jobs/{requestId}/prepare` | `{ action, relayer? }` | `200` `{ xdr }` | Unsigned `open`, `release` or `refund` transaction |
| `POST {prefix}/jobs/{requestId}/submit` | `{ signedXdr }` | `202` `StatusReport` | Submit the signed `open` |
| any other path under or outside `{prefix}/` | | `404` `{ "error": "not found" }` | |

`{requestId}` must be 64 lowercase hex characters; otherwise the route does not match and the answer is `404 { "error": "not found" }`. The prefix match requires `prefix + '/'`, so `/recourse` alone is `404`.

## Error body

```json
{ "error": "<code>", "message": "<text>" }
```

Codes and statuses are in [errors](errors.md). Unexpected failures (an RPC outage, a store error) are returned as `500 {"error":"internal_error"}` with no message, so internal text is never echoed.

## `POST /quote`

Request:

```json
{ "idempotencyKey": "job-1", "payer": "GBTL47RTFR5EKMZSXWOQU735WBK7LRPPDIDK3JTNTCZZ7NUBBRDTVSK2", "resource": "POST /export" }
```

Response `200`:

```json
{
  "version": 1,
  "requestId": "db5514c67d0a69b8afd050a4c5044a4e93ccdda6e1dbbf839d6b4735226b0906",
  "network": "Test SDF Network ; September 2015",
  "escrowContract": "CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526",
  "asset": "CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ",
  "amount": "5000000",
  "seller": "GAFVCOWZWSJEAFOKBEBO2B4QITJ2YXN6YIYG6BUURQINVDVW4OPS3OL6",
  "payer": "GBTL47RTFR5EKMZSXWOQU735WBK7LRPPDIDK3JTNTCZZ7NUBBRDTVSK2",
  "deadline": 1000600,
  "terms": "The payer may accept before unix time 1000600, which pays the seller. At or after 1000600 the escrow can be refunded to the payer."
}
```

Idempotent: the same key returns the same JSON, including `deadline`, however much later you ask.

| Request | Response |
|---|---|
| Same key, different `resource` (or payer, or price) | `409 { "error": "idempotency_conflict", "message": "idempotency key was used with different inputs" }` |
| `payer` not a classic `G...` address (for example a contract ID) | `400 { "error": "bad_request", "message": "payer must be a classic (G...) account address" }` |
| A missing field | `400 { "error": "bad_request", "message": "idempotencyKey, payer and resource are required" }` |
| Body is not JSON | `400 { "error": "bad_request", "message": "invalid JSON body" }` |

## `GET /jobs/{requestId}`

Always runs `reconcile`, so every read can move the state forward (and can start the job). Response `200` is a `StatusReport`. Right after a quote:

```json
{
  "requestId": "db5514c6...0906",
  "phase": "queued",
  "state": "quoted",
  "quote": { "...": "as above" }
}
```

With a funded escrow and a finished job, at `deadline - 1`:

```json
{
  "requestId": "db5514c6...0906",
  "phase": "confirmed",
  "state": "completed",
  "quote": { "...": "as above" },
  "escrow": {
    "requestId": "db5514c6...0906",
    "payer": "GBTL47RTFR5EKMZSXWOQU735WBK7LRPPDIDK3JTNTCZZ7NUBBRDTVSK2",
    "seller": "GAFVCOWZWSJEAFOKBEBO2B4QITJ2YXN6YIYG6BUURQINVDVW4OPS3OL6",
    "asset": "CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ",
    "amount": "5000000",
    "deadline": 1000600,
    "status": "Funded"
  },
  "openTxHash": "0601804c54923bfd22da0d8e5d2357fdcf2a3b8f481ddec6914ebbf4b732ae44"
}
```

At `deadline` the same read adds `"refundable": true`. After a refund on chain, the state is `refunded`, the phase `terminal` and `escrow.status` is `"Refunded"`.

StatusReport fields:

| Field | Present | Meaning |
|---|---|---|
| `requestId` | always | The request ID |
| `phase` | always | `queued`, `unknown`, `confirmed`, `terminal` |
| `state` | always | One of the ten [job states](states.md) |
| `quote` | always | The stored quote |
| `escrow` | when a live ledger entry exists | The escrow as read from chain |
| `openTxHash` | after a submission | Hash of the submitted `open` transaction |
| `settleTxHash` | never today | Reserved |
| `mismatch` | when `state` is `mismatch` | Names of differing fields, for example `["amount"]` |
| `refundable` | when `escrow.status` is `Funded` and `now >= deadline` | A refund can be relayed |

Errors: unknown ID `404 { "error": "not_found", "message": "unknown request" }`; wrong network `500 { "error": "network_mismatch", ... }`; any other failure `500 { "error": "internal_error" }`.

## `POST /jobs/{requestId}/prepare`

Request body `{ "action": "open" | "accept" | "refund", "relayer"?: string }`.

| Action | Needs | Success | Failures |
|---|---|---|---|
| `open` | | `200 { "xdr": "<unsigned open>" }` | `409 quote_expired` when `now >= deadline`; `404 not_found` |
| `accept` | | `200 { "xdr": "<unsigned release>" }`. The transaction's source account is the payer | `409 deadline_passed` ("release is no longer possible; refund instead") when `now >= deadline` |
| `refund` | `relayer` (a `G...` account that signs and pays the fee) | `200 { "xdr": "<unsigned refund>" }` | `409 deadline_not_reached` ("refund opens at the deadline") when `now < deadline` |

Anything else, including `refund` without `relayer`, is `400 { "error": "bad_request", "message": "action must be open, accept or refund (with relayer)" }`.

The XDR is base64 of a prepared (simulated, resource-assembled) transaction with a 300 second window. The middleware does not validate `relayer` beyond requiring it to be present; an invalid account fails when the transaction is built (`500 internal_error`).

## `POST /jobs/{requestId}/submit`

Request body `{ "signedXdr": "<base64 signed open transaction>" }`. Response `202` with a StatusReport. After a successful submission, immediately:

```json
{
  "requestId": "db5514c6...0906",
  "phase": "unknown",
  "state": "submitted",
  "quote": { "...": "as above" },
  "openTxHash": "0601804c54923bfd22da0d8e5d2357fdcf2a3b8f481ddec6914ebbf4b732ae44"
}
```

| Situation | Response |
|---|---|
| Missing `signedXdr` | `400 bad_request` ("signedXdr is required") |
| Not decodable as a transaction for the configured network | `400 { "error": "bad_transaction", "message": "could not decode transaction" }` |
| Not exactly one `invokeContract` operation | `400 bad_transaction` |
| Does not equal the quote (any field, the contract or the function) | `422 { "error": "quote_mismatch", "message": "transaction does not match the quote" }` |
| Request already `submitted`, funded, finished or otherwise not submittable | `409 { "error": "already_submitted", "message": "request is submitted; not submitting again" }` (the state name varies) |
| The network answered `ERROR` | `202`, `"state": "failed"`, `"phase": "queued"`; a new signed transaction may be submitted |
| The network answered `TRY_AGAIN_LATER` | `202`, `"state": "quoted"`, no `openTxHash`; try again |
| The call timed out | `202`, `"state": "submitted"`, `"phase": "unknown"` |

The three `202` rows were captured: the `ERROR` and timeout reports had a populated `openTxHash` (`06816ce1...` and `3d75aa96...`, different because each signed transaction used a different sequence number); the `TRY_AGAIN_LATER` report had none.

`accept` and `refund` transactions are not submitted here. The caller signs them and sends them to the network (for example `stellar tx send`); the next `GET` reflects the result.

## `guard(request)` responses

For the paid route, `guard` is not part of `handler()`; call it yourself. With headers `x-idempotency-key` and `x-payer`:

| Situation | Response from `gate.response` |
|---|---|
| A header missing | `400 { "error": "x-idempotency-key and x-payer headers are required" }` |
| First call, or any state in `quoted`, `submitted`, `failed`, `expired`, `released`, `refunded` | `402` with the StatusReport (so the buyer finds the quote) |
| `mismatch` | `409` with the StatusReport, `"state": "mismatch"`, `"mismatch": ["amount"]` |
| `funded`, `running`, `completed` | `gate.ok === true`; your route runs |
| Quote conflict, bad payer | the same `409` / `400` error bodies as `POST /quote` |

A captured first `402`, trimmed:

```json
{
  "requestId": "e407e89a48c98710845601583506429ffe6d425fad35bfb3eb68f533365d7309",
  "phase": "queued",
  "state": "quoted",
  "quote": { "amount": "5000000", "deadline": 2000600, "...": "..." }
}
```

## curl cheat sheet

```sh
H='content-type: application/json'
curl -s -X POST localhost:3000/recourse/quote -H "$H" \
  -d '{"idempotencyKey":"job-1","payer":"G...","resource":"POST /export"}'
curl -s localhost:3000/recourse/jobs/$ID
curl -s -X POST localhost:3000/recourse/jobs/$ID/prepare -H "$H" -d '{"action":"open"}'
curl -s -X POST localhost:3000/recourse/jobs/$ID/submit  -H "$H" -d "{\"signedXdr\":\"$SIGNED\"}"
curl -s -X POST localhost:3000/recourse/jobs/$ID/prepare -H "$H" -d '{"action":"accept"}'
curl -s -X POST localhost:3000/recourse/jobs/$ID/prepare -H "$H" -d "{\"action\":\"refund\",\"relayer\":\"$G\"}"
```

## Security notes for the routes

There is no authentication, no rate limiting and no CORS handling. `GET /jobs/{requestId}` returns payer, seller and terms to anyone who knows the ID. The listener limits request bodies to 64 KiB. Put the routes behind your gateway. See the [threat model](../security/threat-model.md).
