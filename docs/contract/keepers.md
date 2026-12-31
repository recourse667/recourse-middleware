# Keepers and relayers

> This page covers the [recourse-contract](https://github.com/recourse667/recourse-contract) repository. File paths and commands on it refer to that repository.

Two jobs in a Recourse deployment are not done by the contract itself:

1. **Relaying refunds.** A refund becomes *callable* at the deadline. Somebody must send the transaction and pay its fee.
2. **Keeping storage alive.** Escrow entries and the contract instance have a time to live and must be extended or restored.

Neither needs a privileged account. `refund` and `bump` require no authorization, and refunds always go to the stored payer. Whoever has an interest, the buyer, the seller, a buyer's agent or a dedicated service, can run them. There is no keeper example script in the repository yet; the middleware offers the matching building blocks and this page describes the loop you would write.

## What a relayer must know

For each escrow to watch you need the escrow contract ID, the request ID and the deadline. Sources, in order of convenience:

- the middleware's quote and status responses (`GET /recourse/jobs/:requestId` reports `refundable: true` once the deadline has passed and the escrow is still funded);
- the contract's `opened` events (topics `["recourse", "opened", request_id]`, with `deadline` in the data);
- `get(request_id)` on the contract.

## A refund loop

```
every minute:
  for each tracked escrow still believed Funded:
    e = get(request_id)                      # read-only simulation
    if e.status != Funded:  stop tracking     # someone else settled it
    elif now >= e.deadline: send refund(request_id) from your funded account
```

Points to get right:

- **Use the ledger's clock, not yours.** Contract time is the closing ledger's timestamp. If your clock is ahead you will send a refund that fails with `DeadlineNotReached` (error 8) and pay for the attempt. Add a small margin, or read the latest ledger's close time from RPC.
- **Treat `NotFunded` (6) as success.** Another relayer, or the buyer, got there first. The money is where it should be.
- **Treat `DeadlinePassed`, `DuplicateRequest` and similar as bugs in your tracking**, not as reasons to retry.
- **A failed payout is not final.** If the payer cannot currently receive the token, `refund` fails and the escrow stays `Funded`. Retry with a back-off; do not mark it done.
- **Fees.** The relayer pays the fee for its own transaction and receives nothing from the contract. Budget for it. A buyer-side agent usually relays its own refunds.

## A TTL loop

`bump` extends the escrow entry and the contract instance. The thresholds are 7 days (extend when fewer ledgers remain) and 30 days (extend to).

```
every day:
  for each tracked escrow with deadline more than ~6 days away, or not yet settled:
    bump(request_id)       # does nothing if more than 7 days remain
```

Rules of thumb:

- A deadline within a few days of `open` needs no `bump`: the entry starts at 30 days.
- For longer deadlines, bump at least weekly. The contract treats a bump with more than 7 days remaining as a no-op extension, but the transaction still costs a fee, so there is no gain in bumping more often than daily.
- A terminal escrow (`Released` or `Refunded`) still occupies its request ID. You do not need to keep it alive for correctness of funds, only if you want `get` to answer and `open` to keep rejecting the ID without restoration; in any case restoration preserves both.

## When an entry is already archived

Restore it and then refund. See [storage and TTL](storage-and-ttl.md) for the key encoding and the restore command. Restoration is paid by the submitting account.

## Building blocks in the middleware

- `Recourse.prepareRefund(requestId, relayer)` returns an unsigned `refund` transaction with the relayer as source account, once the deadline has been reached.
- `RpcChainReader.getEscrow(contract, requestId)` reads and decodes the escrow from the ledger (returns `null` for an absent or archived entry).

See the [middleware integrator guide](../guides/integrators.md).

## Not provided yet

An off-the-shelf keeper (event-driven refund and bump service) is future work. Automatic refunds do not exist: if nobody relays, the funds stay in custody, safe but unclaimed, until someone does.
