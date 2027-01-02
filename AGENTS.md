# recourse-middleware agent instructions

## Project context

Recourse is an opt-in escrow scheme for Stellar x402-style paid jobs. A buyer funds an escrow for one
request; before the deadline the buyer can `release` it to the seller, and at or after the deadline
anyone can relay `refund`, which always pays the stored payer. Two repositories make up the project:

| Repository | Holds |
|---|---|
| `recourse667/recourse-contract` | The Soroban escrow: authorization, lifecycle, storage and TTL, SEP-41 custody, events |
| `recourse667/recourse-middleware` (this one) | The TypeScript HTTP layer: quotes, open transaction preparation, confirmation, job reconciliation |

The chain is authoritative for money. This package reads escrow state from the ledger and never holds
payer keys: it prepares unsigned XDR and submits only `open` transactions that match a stored quote.

## Rules for changes

- Read `README.md`, `docs/developer/architecture.md` and `docs/reference/states.md` before changing `src/`.
- Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` before every commit. CI
  also runs `npm run example:demo` on Node 22 and 24.
- `test/vectors.json` is copied from the contract repository's `tests/fixtures/vectors.json`. Do not
  edit it by hand.
- Amounts are `bigint` in code and decimal strings on the wire. No floating point for money.
- The `log` hook receives request IDs and state names only, never quotes, XDR or keys.
- One commit per logical change, Conventional Commits (`type(scope): description`).
- Use local networks or testnet. Keep credentials and private keys outside the repository.
