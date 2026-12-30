# Concepts and worked examples

**Request id.** An opaque 32-byte value chosen from the buyer's idempotency key. It names one escrow and is never reused.

**Escrow.** Payer, seller, asset, amount and deadline are fixed when the escrow is opened. Only the status changes:
`Funded`, then `Released` or `Refunded`. Both end states are final.

**Deadline.** A ledger timestamp in unix seconds. `release` works strictly before it; `refund` works at or after it.

## Worked example: both outcomes

A seller charges 1,000,000 base units (0.1 XLM at 7 decimals) for a job with a 600 second deadline, first quoted at time T.
The deadline is T + 600.

| Time | Action | Result |
|---|---|---|
| T | Buyer signs `open`; the contract moves 1,000,000 from the buyer into custody | Funded |
| T + 590 | Buyer calls `release` | Seller receives 1,000,000. Status Released |
| T + 600 or later (if never released) | Anyone calls `refund` | Buyer receives 1,000,000. Status Refunded |
| T + 599 vs T + 600 | `release` at 599 works, at 600 fails with `DeadlinePassed`; `refund` at 599 fails with `DeadlineNotReached`, at 600 works | One decision per escrow |

## Why the job starts late

The middleware starts the job only after on-chain escrow state matches every quoted field. After a timeout it checks the
transaction and the escrow before sending again, so the buyer is never charged twice for one request.

## What the buyer risks

Acceptance is the release condition. A buyer can receive the work, never call `release`, and take the refund after the deadline.
Sellers should price that in. Dispute resolution is not part of this release.
