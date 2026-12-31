# Adding a feature

A walkthrough for a typical change, then two worked examples that match open Wave issues.

## The loop

1. **Write down the rule.** One paragraph in the issue or pull request: what changes for the buyer, the provider or an integrator; which states and errors are affected; what stays the same.
2. **Find the owner module** in [setup](setup.md) ("Where things happen").
3. **Write the failing test first**, in the file that fits (`reconcile.test.ts` for state logic, `http.test.ts` for routes, `quote.test.ts` for quotes and vectors, `store.test.ts` for stores, `escrow.test.ts` for transactions). Use `rig()` and the fakes ([testing](testing-and-ci.md)).
4. **Implement.** Keep the invariants: never start a job without a matching escrow; never re-send a `submitted` transaction; write the hash before submitting; keep `claimHandlerStart` atomic; never log quotes, XDR, resource labels or keys; never echo internal error text.
5. **Run the checks:** `npm run typecheck && npm run lint && npm test && npm run build && npm run example:demo`.
6. **Update the documentation in the same pull request** (see the table below).
7. **Open the pull request** with `Closes #<issue>` and the commands you ran.

## Which docs change with which code

| You changed | Update |
|---|---|
| An export or its signature | [Library reference](../reference/library.md), the README API table, `CHANGELOG.md` |
| A route, status code or response | [HTTP reference](../reference/http.md), re-capture examples |
| A state or transition | [States](../reference/states.md), [concepts](../concepts.md) tables, [glossary](../glossary.md) |
| An error code or message | [Errors](../reference/errors.md), [troubleshooting](../troubleshooting.md) |
| An option or environment variable | [Configuration](../reference/configuration.md), `.env.example`, README table |
| Guarantees or limits | [Threat model](../security/threat-model.md), [limitations](../limitations.md), [reviewer guide](../guides/reviewers.md), README |
| Dependencies or versions | [Compatibility](../reference/compatibility.md), README |
| The contract ABI or encoding | [Contract page](../reference/contract.md), [vectors](vectors.md), and a matching contract pull request |
| A script or command | [Quick start](../quick-start.md), [setup](setup.md), and every code block that mentions it |
| A user-visible behaviour | `CHANGELOG.md` under `Unreleased`, and a worked example if it changes numbers |

## Re-capturing numbers

The numbers in [concepts](../concepts.md) and the examples in [HTTP routes](../reference/http.md) come from running the code with a fixed clock (`1_000_000`), a 600 second timeout, fixed identities and a fake chain, then printing the handler's responses. When behaviour changes, re-run a script of that shape (the helpers in `test/helpers.ts` are the starting point) and update the pages. Do not write numbers from memory.

## Example 1: a database job store (issue "feat(store): database job store with atomic claim")

- Implement `JobStore` (see the [integrator guide](../guides/integrators.md)) in `src/store.ts` or a new file exported from `index.ts`.
- `createIfAbsent` is insert-on-conflict-do-nothing then select by key; `claimHandlerStart` is a conditional update that reports whether it changed one row.
- Tests: run the scenarios of `reconcile.test.ts` and `store.test.ts` with your store, plus a test that opens several connections and calls `claimHandlerStart` concurrently for one request ID, expecting exactly one `true`.
- Docs: the store row in the [threat model](../security/threat-model.md), the [limitations](../limitations.md) entry for the file store, the [library reference](../reference/library.md), the README guarantees, `CHANGELOG.md`.

## Example 2: a settlement receipt (issue "feat(receipts): settlement receipts")

- `settleTxHash` exists in `JobRecord` and `StatusReport` but nothing sets it. Decide how it is learned: from the chain (a ledger lookup) or from the caller (a new route). Keep the rule that the chain is authoritative for money.
- Add the new input to `ChainReader` only if you can implement it in `RpcChainReader` and in `FakeChain`; otherwise it is a breaking interface change and needs a note in the changelog.
- Tests: a funded escrow then released with a known hash yields `settleTxHash` in the report; a missing hash leaves it absent.
- Docs: the `settleTxHash` rows in [HTTP routes](../reference/http.md) and [limitations](../limitations.md).

## Review checklist for your own pull request

- [ ] The new test fails without the change.
- [ ] Both sides of every time boundary are tested.
- [ ] No new place logs request material or returns internal error text.
- [ ] `claimHandlerStart` semantics are untouched, or the change is argued explicitly.
- [ ] Docs, README, changelog and examples are updated, and links resolve.
- [ ] No secrets, keys or `.env` files.
