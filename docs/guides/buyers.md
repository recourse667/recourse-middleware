# Guide for buyers and agents

You are paying a provider for a job that takes time, and you want a way back to your money if the job does not arrive by the deadline. This guide shows how to buy through a Recourse-enabled service, step by step, as a person using `curl` and the `stellar` CLI and as an agent using the JavaScript SDK.

Testnet and local networks only. The unsigned transactions and the example responses below match the library's real output. The full flow against a live network has not been run; see [limitations](../limitations.md).

## Before you start

Check that the provider really offers Recourse. The scheme is opt-in and is not x402 `exact`: the provider's paid route answers with a quote that names an escrow contract, and you fund an on-chain escrow, rather than paying the provider directly. If the provider's response is a plain x402 `exact` payment request, there is no escrow and no refund path.

You need:

| Item | Detail |
|---|---|
| A funded classic account | A `G...` address. The middleware prepares transactions for classic payer accounts only |
| The asset in that account | At least the quoted amount, and a trustline if the asset is not native |
| The `stellar` CLI or the JavaScript SDK | To sign. The provider never has your key |
| Time | The deadline starts at the quote, not when you fund |

## The flow in one picture

```
1 ask the paid route  ->  402 + quote (amount, seller, deadline, request id)
2 prepare `open`      ->  unsigned XDR
3 sign it, submit it  ->  202, state submitted
4 poll status         ->  confirmed -> running -> completed
5a accept: prepare `accept`, sign, send  -> released (seller paid)
5b or wait for the deadline: prepare `refund`, sign, send -> refunded (you are paid back)
```

## Step 1: ask for the job and get a quote

Choose an idempotency key: a long random string that only you know. It identifies this purchase, it is how a retry finds the same quote and escrow, and the on-chain request ID is derived from it (SHA-256 of `recourse/v1/` plus the key), so a guessable key means a guessable ID.

```sh
KEY=$(openssl rand -hex 16)
BUYER=G...your address...
curl -s -X POST http://127.0.0.1:3000/export \
  -H "x-idempotency-key: $KEY" -H "x-payer: $BUYER"
```

The paid route above is the example service's; your provider's route will differ. A provider that uses `guard` answers `402` with a status report. The `quote` inside it is what you are agreeing to:

```json
{
  "requestId": "db5514c67d0a69b8afd050a4c5044a4e93ccdda6e1dbbf839d6b4735226b0906",
  "phase": "queued",
  "state": "quoted",
  "quote": {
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
}
```

(The addresses are synthetic, from a test run.) Read it before you sign anything:

| Field | What to check |
|---|---|
| `network` | The network you intend to use (testnet: `Test SDF Network ; September 2015`) |
| `amount` | Base units as a string. `5000000` is 0.5 of a unit for a 7-decimal asset. Is this the price you expected? |
| `seller` | The party you are paying |
| `payer` | Your address |
| `deadline` | Unix seconds. After this, you can take a refund. Convert it: `date -d @1000600` |
| `escrowContract`, `asset` | The contracts involved. Compare them with what the provider published |

Asking again with the same key returns the **same** quote and deadline. A different payer, resource or price under the same key returns `409 idempotency_conflict`.

If you already know the request ID or you call the built-in route directly, `POST /recourse/quote` with `{ "idempotencyKey": "...", "payer": "G...", "resource": "POST /export" }` returns the bare quote. The `resource` label must match what the provider's route builds (for the `guard` it is `"<METHOD> <path>"`), otherwise the conflict rule above applies.

## Step 2: get the unsigned `open` transaction

```sh
ID=<requestId from the quote>
curl -s -X POST http://127.0.0.1:3000/recourse/jobs/$ID/prepare \
  -H 'content-type: application/json' -d '{"action":"open"}'
# {"xdr":"AAAAAgAAAA..."}
```

This is a simulated, resource-assembled transaction whose single operation calls `open(request_id, payer, seller, asset, amount, deadline)` on the escrow contract with exactly the quoted values. It is built with a 300 second time window, so **sign and submit it within five minutes**. If it expires unseen, ask for a fresh one.

It fails with `409 quote_expired` if the quote's deadline has already passed. Start over with a new key.

## Step 3: check, sign and submit

Before signing, check what you are signing. With the CLI:

```sh
stellar tx decode "$XDR" | head -60
```

The invocation must name the escrow contract from the quote and the function `open`, with your request ID, your address, the seller, the asset, the amount and the deadline. The provider checks the same thing on its side and rejects a mismatch (`422 quote_mismatch`), but you should not depend on that.

Sign with the CLI (testnet):

```sh
SIGNED=$(stellar tx sign --sign-with-key buyer --network testnet "$XDR")
```

or in JavaScript, with a key that you manage yourself:

```ts
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
tx.sign(Keypair.fromSecret(process.env.BUYER_SECRET!)); // testnet key; never commit it
const signedXdr = tx.toXDR();
```

Because you are the transaction's source account, your signature on the transaction also authorizes the `open` call and the nested token transfer (Soroban source-account authorization). Nothing else needs signing.

Then submit it **to the provider**, not directly to the network:

```sh
curl -s -X POST http://127.0.0.1:3000/recourse/jobs/$ID/submit \
  -H 'content-type: application/json' -d "{\"signedXdr\":\"$SIGNED\"}"
```

The provider verifies the transaction, stores its hash, sends it and replies `202` with the status report. A typical reply:

```json
{
  "requestId": "db5514c6...0906",
  "phase": "unknown",
  "state": "submitted",
  "quote": { "...": "as above" },
  "openTxHash": "0601804c54923bfd22da0d8e5d2357fdcf2a3b8f481ddec6914ebbf4b732ae44"
}
```

`phase: "unknown"` means the network has not yet told us the result. That is normal for a few seconds.

Do not submit the same signed transaction again. A second submit while the first is `submitted` or later is refused with `409 already_submitted`, deliberately: it protects you from paying twice. If the transaction truly failed on chain, the state becomes `failed` and you may prepare, sign and submit a fresh one.

## Step 4: poll until the job is done

```sh
curl -s http://127.0.0.1:3000/recourse/jobs/$ID
```

Repeat every few seconds. Watch `state`:

| `state` | Meaning for you | What to do |
|---|---|---|
| `submitted` | The network has not confirmed your `open` | Wait. Do not resubmit |
| `funded` / `running` | Your escrow is confirmed and the provider is working | Wait |
| `completed` | The provider says the job is finished | Check the result, then accept (step 5a) |
| `failed` | Your `open` failed on chain | Prepare and submit a new one, if the quote has not expired |
| `mismatch` | An escrow exists for this ID with terms that differ from the quote; the job will not run | Do not accept. See below |
| `expired` | The quote's deadline passed without a funded escrow | Nothing was taken from you. Start over with a new key |
| `released` / `refunded` | Done | |

When the escrow is on chain, the response also has an `escrow` object:

```json
"escrow": {
  "requestId": "db5514c6...0906",
  "payer": "GBTL47RT...",
  "seller": "GAFVCOWZ...",
  "asset": "CABAEAQC...",
  "amount": "5000000",
  "deadline": 1000600,
  "status": "Funded"
}
```

That object is read from the ledger, not from the provider's memory. If the provider's story and `escrow` disagree, trust `escrow`.

## Step 5a: accept the result (pay the seller)

Do this only when you are satisfied, and **before the deadline**, with margin: ledger time decides, not your clock.

```sh
curl -s -X POST http://127.0.0.1:3000/recourse/jobs/$ID/prepare \
  -H 'content-type: application/json' -d '{"action":"accept"}'
# {"xdr":"..."}

stellar tx sign --sign-with-key buyer --network testnet "$XDR" | stellar tx send --network testnet
```

The transaction calls `release(request_id)` and must be signed by the payer (you). It fails with `409 deadline_passed` at the prepare step if the middleware's clock says the deadline has been reached, and with contract error 7 (`DeadlinePassed`) if the ledger does. After it lands, a status read shows `released` / `terminal` and the seller has the full amount. There is no undo.

The `accept` and `refund` transactions are not submitted through the provider; you (or a relayer) send them directly. The provider's status endpoint picks up the result from the ledger.

## Step 5b: take the refund

If you never accept, the escrow becomes refundable at the deadline. A status read then shows `"refundable": true`:

```json
{ "phase": "confirmed", "state": "completed", "refundable": true, "...": "..." }
```

Prepare the refund. `relayer` is the account that will sign and pay the fee; it can be you or anyone else. The money goes to the payer stored in the escrow either way.

```sh
curl -s -X POST http://127.0.0.1:3000/recourse/jobs/$ID/prepare \
  -H 'content-type: application/json' -d "{\"action\":\"refund\",\"relayer\":\"$BUYER\"}"
stellar tx sign --sign-with-key buyer --network testnet "$XDR" | stellar tx send --network testnet
```

Before the deadline, prepare fails with `409 deadline_not_reached` ("refund opens at the deadline"). A `refund` request without `relayer` fails with `400 bad_request`. After the transaction lands, the status shows `refunded` and your balance is restored.

If you do not send the refund, nobody else is obliged to. It is callable by anyone but automatic for no one. Either send it yourself or arrange for a relayer.

## What if the status says `mismatch`?

An escrow exists on chain for your request ID, but at least one of request ID, payer, seller, asset, amount or deadline differs from the quote, and the provider did not start the job. The report's `mismatch` array names the fields. The usual cause is someone else opening your guessable ID first with their own terms. Do not fund or accept anything under that ID; pick a new unguessable key. If that escrow was yours and you funded it with different terms by hand, it can still be refunded to its payer at its deadline.

## An agent loop in TypeScript

A minimal buyer loop using `fetch` and the SDK. It performs the steps above; production code should add timeouts, retries with back-off, and safe storage of the key.

```ts
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';

const BASE = 'http://127.0.0.1:3000';
const buyer = Keypair.fromSecret(process.env.BUYER_SECRET!); // testnet only

async function post(path: string, body: unknown) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const key = crypto.randomUUID() + crypto.randomUUID(); // unguessable
const first = await fetch(`${BASE}/export`, {
  method: 'POST',
  headers: { 'x-idempotency-key': key, 'x-payer': buyer.publicKey() },
});
const { requestId, quote } = await first.json();   // 402 report

// Policy check before spending anything
if (quote.amount !== '1000000') throw new Error('unexpected price');

const { body: prep } = await post(`/recourse/jobs/${requestId}/prepare`, { action: 'open' });
const tx = TransactionBuilder.fromXDR(prep.xdr, Networks.TESTNET);
tx.sign(buyer);
await post(`/recourse/jobs/${requestId}/submit`, { signedXdr: tx.toXDR() });

for (;;) {
  const s = await (await fetch(`${BASE}/recourse/jobs/${requestId}`)).json();
  if (s.state === 'completed') break;                       // then accept (omitted)
  if (['mismatch', 'expired', 'failed', 'released', 'refunded'].includes(s.state)) break;
  if (s.refundable) break;                                  // then refund (omitted)
  await new Promise((r) => setTimeout(r, 3000));
}
```

## Common mistakes

| Mistake | Consequence | Fix |
|---|---|---|
| Guessable idempotency key (`order-1`) | Others can compute your request ID, read your status, or squat the ID | Use 128 random bits |
| Signing without reading the quote | You may agree to a price or seller you did not intend | Check amount, seller, deadline and network |
| Waiting until the last second to accept | The ledger can close at the deadline before your transaction lands: `DeadlinePassed` | Accept with margin, or take the refund |
| Resubmitting the same signed `open` | `409 already_submitted` | Poll status instead |
| Sending tokens directly to the escrow contract | They are unrecoverable and no escrow exists | Only fund through `open` |
| Expecting an automatic refund | None exists | Send the `refund` yourself or use a relayer |
| Signing an expired unsigned XDR | The network rejects it; the state stays `submitted` | Request a fresh `prepare` |

## Troubleshooting

See [troubleshooting](../troubleshooting.md) for a symptom table, and [errors](../reference/errors.md) for every code.
