# Guide for integrators and developers

This guide is for developers who embed the library in their own stack and replace its parts: a different web framework, a database-backed job store, a custom RPC client, a test double for the chain. Everything here uses the exported API; the [library reference](../reference/library.md) lists every export.

## The shape of the library

`Recourse` is one class. It owns no I/O of its own: every outside effect goes through an interface you can replace.

| Interface | You provide | Library implementation |
|---|---|---|
| `ChainReader` | Network passphrase, escrow lookup, transaction lookup | `RpcChainReader` |
| `Submitter` | Sending an already signed transaction | `RpcSubmitter` |
| `txBuilder` (`Pick<EscrowTxBuilder, 'prepareOpen' \| 'prepareRelease' \| 'prepareRefund'>`) | Building unsigned transactions | `EscrowTxBuilder` |
| `JobStore` | Durable job records and the atomic `claimHandlerStart` | `MemoryJobStore`, `JsonFileJobStore` |
| `JobRunner` | Starting and polling your job | none (yours) |
| `now`, `log` | Clock and logger | wall clock, none |

Signing is deliberately outside the class. The `Signer` interface is exported for your own code, but the library never calls it: the buyer signs `open` and `release`, and a relayer signs `refund`.

## Embedding in a different web framework

`recourse.handler(prefix)` returns `(req: Request) => Promise<Response>`, a standard Fetch handler. Anything that can build a `Request` and send a `Response` can host it. `nodeListener` is the adapter for `node:http`. For other frameworks write a thin adapter in the same way: build a `Request` from the framework's request (method, full URL, headers, body bytes) and write the `Response` back.

A sketch for a framework that already exposes Fetch objects (Hono, Bun, Deno, Cloudflare-style runtimes):

```ts
const routes = recourse.handler('/recourse');
export default {
  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === '/export') {
      const gate = await recourse.guard(req);
      return gate.ok ? Response.json(gate.report, { status: 202 }) : gate.response;
    }
    return routes(req);
  },
};
```

Things the adapter must preserve: the request's path (the handler matches `prefix + '/'`, so mount it at the same prefix you pass), the `x-idempotency-key` and `x-payer` headers for `guard`, and the raw JSON body. The handler returns `404` with `{ "error": "not found" }` for anything outside its prefix or routes.

A reference Express example is an open Wave issue (see [Wave issues](../wave-issues.md)).

## Writing a `JobStore`

The interface:

```ts
interface JobStore {
  getByKey(idempotencyKey: string): Promise<JobRecord | undefined>;
  get(requestId: string): Promise<JobRecord | undefined>;
  createIfAbsent(record: JobRecord): Promise<JobRecord>;
  update(requestId: string, patch: Partial<Omit<JobRecord, 'quote' | 'idempotencyKey'>>): Promise<JobRecord>;
  claimHandlerStart(requestId: string): Promise<boolean>;
}
```

The contract you must honour:

1. **`createIfAbsent` is insert-if-key-unused.** If a record with the same `idempotencyKey` exists, return **the existing** one without modifying it. Two concurrent first requests for one key must end with one stored record, and both callers must get it back.
2. **`claimHandlerStart` is atomic.** For one request ID, exactly one caller in the whole system ever sees `true`, and it sets `handlerStarted = true` in the same atomic step. In SQL that is a compare-and-set: `UPDATE jobs SET handler_started = 1 WHERE request_id = ? AND handler_started = 0` and check that one row changed. This single method is the at-most-once guarantee.
3. **`update` merges a patch** over the stored record and returns the new record. Fields in `JobRecord`: `quote`, `fingerprint`, `idempotencyKey`, `state`, `openTxHash?`, `settleTxHash?`, `handlerStarted`, `createdAt`. A patch with `openTxHash: undefined` must clear it (the library does this after `TRY_AGAIN_LATER`). Throw for an unknown request ID.
4. **Durability.** Once a method resolves, the change survives a crash. In particular the write-ahead `submitted` + `openTxHash` update happens before the network sees the transaction.
5. **Return copies or immutable data**, or at least never rely on the library not mutating them. The library treats returned records as read-only and always writes through `update`.

The built-in `MemoryJobStore` and `JsonFileJobStore` are the reference. `JsonFileJobStore` extends the memory store and rewrites the file after every mutation (temp file then rename); it is safe for one process at a time. A database-backed store is an open Wave issue, and the existing tests (`test/store.test.ts`, `test/reconcile.test.ts`) are the natural conformance suite: run your store through the same scenarios by passing it to the `rig` helper in `test/helpers.ts`.

A skeleton with the structure, not the SQL:

```ts
import type { JobRecord, JobStore } from '@recourse667/recourse-middleware';

export class SqlJobStore implements JobStore {
  async getByKey(key: string): Promise<JobRecord | undefined> { /* SELECT ... WHERE idempotency_key = ? */ return undefined; }
  async get(requestId: string): Promise<JobRecord | undefined> { /* SELECT ... WHERE request_id = ? */ return undefined; }
  async createIfAbsent(record: JobRecord): Promise<JobRecord> {
    // INSERT ... ON CONFLICT (idempotency_key) DO NOTHING, then SELECT by key and return it
    return record;
  }
  async update(requestId: string, patch: Partial<Omit<JobRecord, 'quote' | 'idempotencyKey'>>): Promise<JobRecord> {
    // UPDATE only the columns present in `patch`; RETURNING the row; throw if no row
    throw new Error(`unknown request ${requestId} (${Object.keys(patch).length} fields)`);
  }
  async claimHandlerStart(requestId: string): Promise<boolean> {
    // UPDATE jobs SET handler_started = 1 WHERE request_id = ? AND handler_started = 0; return rowsChanged === 1
    return false;
  }
}
```

## Writing a `ChainReader`

```ts
interface ChainReader {
  networkPassphrase(): Promise<string>;
  getEscrow(contract: string, requestId: string): Promise<EscrowState | null>;
  lookupTransaction(hash: string): Promise<'NOT_FOUND' | 'SUCCESS' | 'FAILED'>;
}
```

- `networkPassphrase` is compared once (and cached on success) with the configured `network`. A mismatch throws `network_mismatch` (HTTP 500) and nothing starts.
- `getEscrow` must return `null` when no live entry exists. It must return a fully decoded `EscrowState`: `requestId` as lowercase hex, `amount` as a decimal string, `deadline` as a number, `status` as `'Funded' | 'Released' | 'Refunded'`. Use `decodeEscrow(scValToNative(entry.val))` on the contract-data value and `escrowLedgerKey(contract, requestId)` to build the key; both are exported and tested against the contract's own vectors.
- `lookupTransaction` should return `'NOT_FOUND'` whenever the answer is not definitely success or failure. The library keeps the state `submitted` for `NOT_FOUND`.

Why `getEscrow` returning `null` for archived entries matters: the library cannot tell "never opened" from "archived". While a request is `running` and its entry is archived, status reads still report the stored state but omit the `escrow` object. A reader that restores archived entries before reading would close that gap (an open Wave issue).

## Writing a `Submitter`

```ts
interface Submitter { submit(signedXdr: string): Promise<{ hash: string; status: 'PENDING' | 'DUPLICATE' | 'TRY_AGAIN_LATER' | 'ERROR' }>; }
```

How the library reacts to each outcome:

| Result | State change |
|---|---|
| `PENDING` or `DUPLICATE` | stays `submitted`; reconcile decides |
| `ERROR` | `failed` (a new, freshly signed submission is allowed) |
| `TRY_AGAIN_LATER` | back to `quoted`, hash cleared (the network did not take it) |
| the call throws (timeout, transport error) | stays `submitted`, logs `submit_unknown` |

The hash the library stores comes from `transactionHash(signedXdr, network)`, computed locally before submission, not from `SubmitResult.hash`.

## Preparing transactions yourself

`EscrowTxBuilder` is a thin class over three steps: `getAccount`, build, `prepareTransaction` (simulate and assemble). If you simulate through your own infrastructure, pass any object with `prepareOpen(quote)`, `prepareRelease(quote)` and `prepareRefund(quote, relayer)` returning base64 XDR strings as `txBuilder`. The library only requires that `prepareOpen` return a transaction whose single operation is the `open` call with the quoted values, because `submitOpen` checks the signed transaction against the quote with exactly those fields.

## Testing your integration

The repository's tests show the pattern: fakes for chain, runner and submitter, an injected clock, and a store.

```ts
const clock = { t: 1_000_000 };
const recourse = new Recourse({
  network: Networks.TESTNET, escrowContract, asset, jobTimeoutSeconds: 600,
  price: () => ({ amount: 5_000_000n, seller }),
  chain: fakeChain,               // implements ChainReader
  txBuilder: { prepareOpen: async () => 'open-xdr', prepareRelease: async () => 'release-xdr', prepareRefund: async () => 'refund-xdr' },
  submitter: fakeSubmitter,       // implements Submitter
  store: new MemoryJobStore(),
  runner: fakeRunner,
  now: () => clock.t,
});
```

Then drive the clock and the fake chain: set `fakeChain.escrow` to the quote's terms to simulate a funded escrow, advance `clock.t` to the deadline to make an escrow refundable, and assert on `recourse.reconcile(requestId)`. The helper `test/helpers.ts` also builds a real signed `open` transaction without a network (`signedOpen`), which you can reuse to test `submitOpen`.

## Reading escrow state without the library

You can also query the ledger directly. The escrow lives in persistent contract data under the key `["Escrow", <32 bytes>]`; the value is a map with the fields `amount`, `asset`, `deadline`, `payer`, `request_id`, `seller` and `status` (`0`, `1`, `2`). The contract repository's [storage page](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/storage-and-ttl.md) has the byte-level key and the [events page](https://github.com/recourse667/recourse-contract/blob/main/docs/reference/events.md) has the receipts. [Shared vectors](../developer/vectors.md) pin the encodings.

## Versioning and stability

The library is `0.1.0` and not published to npm. Everything exported from `src/index.ts` is public, but no stability promise is made before 1.0. Pin by commit or by tarball, and read the [changelog](../project/changelog.md) when you update. Quote format is versioned (`QUOTE_VERSION = 1`, field `version`).
