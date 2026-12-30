# HTTP routes and statuses

Routes live under the prefix passed to `recourse.handler(prefix = '/recourse')`.

| Route | Body | Returns |
|---|---|---|
| `POST /quote` | `{ idempotencyKey, payer, resource }` | `Quote` |
| `GET /jobs/:requestId` | | `StatusReport` |
| `POST /jobs/:requestId/prepare` | `{ action: "open" \| "accept" \| "refund", relayer? }` | `{ xdr }` unsigned |
| `POST /jobs/:requestId/submit` | `{ signedXdr }` | `StatusReport`, `202` |

| Phase | States |
|---|---|
| `queued` | `quoted`, `failed` (open failed on chain; resubmission allowed) |
| `unknown` | `submitted` |
| `confirmed` | `funded`, `running`, `completed` |
| `terminal` | `released`, `refunded`, `mismatch`, `expired` |

`refundable: true` is added when the escrow is still funded at or after the deadline. `accept` and `refund` transactions are
signed and sent by the caller directly.
