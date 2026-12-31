# Library API reference

Everything exported from `src/index.ts` of `@recourse667/recourse-middleware` 0.1.0, grouped by source file. The package is ESM only (`"type": "module"`, `exports["."]` with `types` and `import` entries) and needs Node 22.12 or later. It is not published to npm: build it with `npm run build` and install from the folder.

`index.ts` re-exports `types`, `errors`, `quote`, `escrow`, `store` and `middleware` entirely, and only `nodeListener` from `node`.

## `Recourse` (middleware.ts)

```ts
class Recourse {
  constructor(cfg: RecourseConfig)
  quote(req: QuoteRequest): Promise<Quote>
  prepareOpen(requestId: string): Promise<string>
  prepareAccept(requestId: string): Promise<string>
  prepareRefund(requestId: string, relayer: string): Promise<string>
  submitOpen(requestId: string, signedXdr: string): Promise<StatusReport>
  reconcile(requestId: string): Promise<StatusReport>
  guard(req: Request): Promise<{ ok: true; report: StatusReport } | { ok: false; response: Response }>
  requestIdFor(key: string): string
  handler(prefix = '/recourse'): (req: Request) => Promise<Response>
}
```

### `RecourseConfig`

Extends `QuoteConfig` (`network`, `escrowContract`, `asset`, `jobTimeoutSeconds`). See [configuration](configuration.md) for each option in depth.

| Option | Type | Required | Meaning |
|---|---|---|---|
| `network` | `string` | yes | Network passphrase. Checked against `chain.networkPassphrase()` before any reconcile; also used to decode submitted transactions and hash them |
| `escrowContract` | `string` | yes | Escrow contract ID (`C...`) |
| `asset` | `string` | yes | Asset contract ID (`C...`). Must equal the asset the escrow contract was deployed with |
| `jobTimeoutSeconds` | `number` | yes | Deadline = first quote time + this |
| `price` | `(req: QuoteRequest) => Price \| Promise<Price>` | yes | Amount (base units) and seller for a request |
| `chain` | `ChainReader` | yes | Reads the ledger |
| `txBuilder` | `Pick<EscrowTxBuilder, 'prepareOpen' \| 'prepareRelease' \| 'prepareRefund'>` | yes | Builds unsigned transactions |
| `submitter` | `Submitter` | yes | Sends signed transactions |
| `store` | `JobStore` | yes | Durable job records |
| `runner` | `JobRunner` | yes | Your job |
| `now` | `() => number` | no | Unix seconds. Default `Math.floor(Date.now() / 1000)` |
| `log` | `(event: string, requestId: string) => void` | no | Receives event names and request IDs only |

### `quote(req)`

Input `QuoteRequest`: `{ idempotencyKey: string; payer: string; resource: string }`. Steps: all three must be non-empty (else `bad_request`); `payer` must be a valid classic ed25519 address (`StrKey.isValidEd25519PublicKey`, else `bad_request`: "payer must be a classic (G...) account address"); call `price(req)`; compute the fingerprint; if the key exists return its quote or throw `idempotency_conflict` (409); otherwise build a quote with deadline `now + jobTimeoutSeconds` and `createIfAbsent`. `resource` is an opaque label such as `POST /exports/42`; it is part of the fingerprint and never logged.

### `prepareOpen(requestId)`

Returns the unsigned `open` XDR from `txBuilder.prepareOpen(quote)`. Throws `not_found` (404) for an unknown ID and `quote_expired` (409) when `now >= deadline`.

### `prepareAccept(requestId)`

Returns the unsigned `release` XDR (source account: the payer). Throws `not_found`, and `deadline_passed` (409) when `now >= deadline`. The library does not check job state or escrow existence; the contract does.

### `prepareRefund(requestId, relayer)`

Returns the unsigned `refund` XDR (source account: `relayer`). Throws `not_found`, and `deadline_not_reached` (409) when `now < deadline`.

### `submitOpen(requestId, signedXdr)`

Submits the buyer's signed `open`. Sequence:

1. Load the record. If its state is not one of `quoted`, `failed`, `expired`, call `reconcile` first (a previous submission may have landed). If it is still not submittable, throw `already_submitted` (409, message `request is <state>; not submitting again`).
2. `assertOpenMatches`: decode with the configured `network`; exactly one `invokeHostFunction` operation of type `invokeContract`; contract equals `escrowContract`; function name `open`; six arguments equal to the quote (request ID bytes as hex, payer, seller, asset, amount, deadline). Errors: `bad_transaction` (400) if undecodable or the wrong shape; `quote_mismatch` (422) if any value differs. Fee-bump transactions are unwrapped.
3. Write-ahead: store `state = 'submitted'` and `openTxHash = transactionHash(signedXdr, network)`.
4. `submitter.submit(signedXdr)`. `ERROR` sets `failed`. `TRY_AGAIN_LATER` sets `quoted` and clears the hash. `PENDING` and `DUPLICATE` keep `submitted`. A thrown error keeps `submitted` and logs `submit_unknown`.
5. Return `reconcile(requestId)`.

### `reconcile(requestId)`

Brings stored state in line with the chain and returns a `StatusReport`. Safe to call at any time, any number of times, concurrently. Full rules are in [states and phases](states.md). It throws `network_mismatch` (500) when the RPC's passphrase differs from `network`, and `not_found` (404). Errors thrown by your `ChainReader` and `JobStore` propagate.

### `guard(req: Request)`

x402-style gate for a paid route. Requires headers `x-idempotency-key` and `x-payer` (else `400` with `{ "error": "x-idempotency-key and x-payer headers are required" }`). The `resource` label is `"<METHOD> <pathname>"` of the request URL. It calls `quote` then `reconcile`. Returns `{ ok: true, report }` when the phase is `confirmed`; otherwise `{ ok: false, response }` where `response` is JSON of the report with status `409` for `mismatch` and `402` for every other state. Errors become JSON error responses as for `handler`.

### `requestIdFor(key)`

Same as the exported function `requestIdFor`.

### `handler(prefix = '/recourse')`

Returns a Fetch-style handler for the four routes under `prefix`. See [HTTP routes](http.md). Any error is converted by the same rules: `SyntaxError` (bad JSON) to `400 bad_request`, `RecourseError` to its code and status, anything else to `500 internal_error` with no detail.

## `JobRunner` (middleware.ts)

```ts
interface JobRunner {
  start(job: { requestId: string; quote: Quote }): Promise<void>;
  status(requestId: string): Promise<'running' | 'completed' | 'failed' | 'unknown'>;
}
```

`start` is called at most once per request (subject to the store). `status` is called while the state is `funded` or `running`: `'completed'` moves the state to `completed`, `'running'` to `running`, the other two change nothing.

## Quotes (quote.ts)

| Export | Signature | Notes |
|---|---|---|
| `Price` | `{ amount: bigint; seller: string }` | `amount` positive, base units |
| `QuoteConfig` | `{ network; escrowContract; asset; jobTimeoutSeconds }` | |
| `QuoteRequest` | `{ idempotencyKey; payer; resource }` | |
| `requestIdFor` | `(key: string) => string` | `sha256("recourse/v1/" + key)` as lowercase hex |
| `fingerprint` | `(req: QuoteRequest, price: Price) => string` | sha256 of `JSON.stringify([payer, resource, amount.toString(), seller])` |
| `decisionTerms` | `(deadline: number) => string` | The plain-language `terms` text |
| `buildQuote` | `(cfg, req, price, nowSeconds) => Quote` | Throws `bad_request` for an empty key, `bad_price` (500) for a non-positive amount |

## Types (types.ts)

| Export | Definition |
|---|---|
| `QUOTE_VERSION` | `1` |
| `Quote` | `{ version: 1; requestId; network; escrowContract; asset; amount (string); seller; payer; deadline (number, unix s); terms }` |
| `EscrowStatus` | `'Funded' \| 'Released' \| 'Refunded'` |
| `EscrowState` | `{ requestId; payer; seller; asset; amount (string); deadline (number); status: EscrowStatus }` |
| `JobState` | `'quoted' \| 'submitted' \| 'funded' \| 'running' \| 'completed' \| 'released' \| 'refunded' \| 'failed' \| 'mismatch' \| 'expired'` |
| `Phase` | `'queued' \| 'unknown' \| 'confirmed' \| 'terminal'` |
| `JobRecord` | `{ quote; fingerprint; idempotencyKey; state; openTxHash?; settleTxHash?; handlerStarted; createdAt }` |
| `StatusReport` | `{ requestId; phase; state; quote; escrow?; openTxHash?; settleTxHash?; mismatch?: string[]; refundable?: boolean }` |
| `phaseOf` | `(state: JobState) => Phase` |

`settleTxHash` exists in the types but is never set by the library today.

## Errors (errors.ts)

```ts
class RecourseError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400)
}
```

`name` is `'RecourseError'`. Codes are listed in [errors](errors.md).

## Chain access (escrow.ts)

| Export | Description |
|---|---|
| `TxLookup` | `'NOT_FOUND' \| 'SUCCESS' \| 'FAILED'` |
| `ChainReader` | `networkPassphrase()`, `getEscrow(contract, requestId)`, `lookupTransaction(hash)` |
| `SubmitResult` | `{ hash: string; status: 'PENDING' \| 'DUPLICATE' \| 'TRY_AGAIN_LATER' \| 'ERROR' }` |
| `Submitter` | `submit(signedXdr): Promise<SubmitResult>` |
| `Signer` | `publicKey(): string; sign(unsignedXdr, networkPassphrase): Promise<string>`. Exported for your own code; the library does not call it |
| `RpcServerLike` | `Pick<rpc.Server, 'getAccount' \| 'prepareTransaction' \| 'getTransaction' \| 'sendTransaction' \| 'getLedgerEntries' \| 'getNetwork'>`. Pass an `rpc.Server` or a test double |
| `hexToBytes(hex)` | 64 lowercase hex characters to a 32-byte `Buffer`; throws otherwise |
| `escrowLedgerKey(contract, requestId)` | `xdr.LedgerKey` for contract data `["Escrow", bytes]`, persistent |
| `decodeEscrow(native)` | `scValToNative` output of the `Escrow` map to `EscrowState`. Accepts `status` as `0`/`1`/`2` or as a `['Funded', ...]` array; throws `unrecognised escrow status` otherwise |
| `RpcChainReader(server)` | `networkPassphrase()` from `getNetwork()`; `getEscrow` via `getLedgerEntries`, `null` when no entry; `lookupTransaction` maps `SUCCESS` and `FAILED`, everything else (including `NOT_FOUND`) to `'NOT_FOUND'` |
| `RpcSubmitter(server, networkPassphrase)` | Decodes the XDR with the passphrase and calls `sendTransaction`; returns the server's `hash` and `status` |
| `transactionHash(xdr, passphrase)` | Hex hash of a signed or unsigned envelope, available before submission |
| `EscrowTxBuilder(server, passphrase = Networks.TESTNET)` | `prepareOpen(q)`, `prepareRelease(q)`, `prepareRefund(q, relayer)` |
| `compareToQuote(escrow, quote)` | Names of fields that differ: any of `requestId`, `payer`, `seller`, `asset`, `amount`, `deadline` |

`EscrowTxBuilder` builds each transaction with `getAccount(source)`, a single `invokeContract` operation, fee `BASE_FEE`, `setTimeout(300)`, then `prepareTransaction` (simulate and assemble resources and authorization). The source is the payer for `open` and `release` and the relayer for `refund`. The returned string is base64 XDR of the prepared, unsigned transaction.

## Stores (store.ts)

| Export | Description |
|---|---|
| `JobStore` | `getByKey`, `get`, `createIfAbsent`, `update`, `claimHandlerStart` (see the [integrator guide](../guides/integrators.md)) |
| `MemoryJobStore` | In-process maps. `claimHandlerStart` is atomic within one process (no `await` between check and write) |
| `JsonFileJobStore(path)` | Loads the file at construction if it exists (`JSON.parse`; a corrupt file throws), then writes the whole file after each change via `path + '.tmp'` and rename. At-most-once across restarts of a single process; not safe for several processes sharing a file |

## Node adapter (node.ts)

`nodeListener(handler)` returns `(incoming: IncomingMessage, outgoing: ServerResponse) => Promise<void>`. It buffers the body up to 64 KiB (`413` with an empty body above that), rebuilds a `Request` from `http://<Host header or localhost><url>`, copies string-valued headers, omits the body for `GET` and `HEAD`, awaits the handler and writes the status, headers and body.
