# Async job example

## Offline: both outcomes in one command

```sh
npm install
npm run example:demo
```

The chain is simulated in memory with the contract's deadline rules. It shows the **accepted**
path (quoted, funded, completed, released) and the **timed-out** path (funded, deadline reached,
refundable, refunded). No network or keys are used.

## Testnet service

1. In `recourse-contract`, build and deploy against an asset (see its `examples/testnet.sh`).
2. Set the variables in `.env.example` in your shell. Use the testnet passphrase.
3. `npm run example`
4. Drive the flow:

```sh
# 402 with a quote
curl -i -X POST http://127.0.0.1:3000/export -H 'x-idempotency-key: demo-1' -H "x-payer: $BUYER"
# unsigned open transaction (use the requestId from the quote)
curl -X POST http://127.0.0.1:3000/recourse/jobs/$ID/prepare -d '{"action":"open"}'
# sign with your wallet or `stellar tx sign`, then submit
curl -X POST http://127.0.0.1:3000/recourse/jobs/$ID/submit -d "{\"signedXdr\":\"$SIGNED\"}"
# poll status
curl http://127.0.0.1:3000/recourse/jobs/$ID
# accept (before the deadline) or refund (at or after it): sign and send with the stellar CLI
curl -X POST http://127.0.0.1:3000/recourse/jobs/$ID/prepare -d '{"action":"accept"}'
curl -X POST http://127.0.0.1:3000/recourse/jobs/$ID/prepare -d "{\"action\":\"refund\",\"relayer\":\"$BUYER\"}"
```

The testnet flow has **not** been run end to end yet; treat it as a starting point.
