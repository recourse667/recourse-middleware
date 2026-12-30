# Buyers and agents: pay with a refund path

1. Ask for a quote: `POST /recourse/quote` with an idempotency key, your payer address and the resource.
2. Ask for the unsigned `open` transaction, sign it, and send it to `/jobs/:requestId/submit`.
3. Poll `GET /jobs/:requestId`. When the job is complete, accept it by preparing, signing and sending `release` before the deadline.
4. If the status shows `refundable: true`, prepare `refund`. Anyone can submit it, and the funds go to you.

Use unguessable idempotency keys: the request id comes from the key alone.
