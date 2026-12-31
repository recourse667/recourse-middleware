# Guide for service providers

You run a service that sells jobs which take a while: an export, a report, an agent task. You want to be paid up front, and your buyers want their money back if the job misses its deadline. This guide shows how to put Recourse in front of one paid route, step by step, with a complete program you can start from.

You will end up with:

- one paid route that answers `402` with a quote until the buyer's escrow is confirmed on chain, then starts your job exactly once;
- the built-in routes under `/recourse` that buyers use to get an unsigned `open` transaction, submit it and poll status;
- a durable job store, so a restart never loses track of a request.

Everything here is testnet or local. The library has not been run against a live network; see [limitations](../limitations.md).

## What you need first

| Need | Detail |
|---|---|
| A deployed escrow contract | One deployment per asset. Deploy [recourse-contract](https://github.com/recourse667/recourse-contract) with the SEP-41 asset you accept; note the contract ID and the asset ID. See the [contract integration guide](https://github.com/recourse667/recourse-contract/blob/main/docs/guides/integration.md) |
| A seller address | A classic `G...` account that will receive payouts. It must be able to receive the asset (for a non-native classic asset that means a trustline), otherwise a `release` fails and the buyer can only take the refund |
| A Stellar RPC endpoint | For testnet, a testnet RPC URL. The library takes it from your configuration and never hardcodes one |
| Node.js 22.12 or later | And the middleware built from source; it is not on npm |
| A job you can start and poll | Something your code can begin by request ID and ask about |

## Step 1: install

```sh
git clone https://github.com/recourse667/recourse-middleware
cd recourse-middleware && npm ci && npm run build
# in your own project:
npm install ../recourse-middleware
```

The package name is `@recourse667/recourse-middleware`. Imports below use that name.

## Step 2: decide your terms

Three decisions go into the `Recourse` configuration:

1. **`price(req)`** returns `{ amount: bigint, seller: string }` in the asset's base units. `req` is `{ idempotencyKey, payer, resource }`. Keep it a **pure function** of the request: if it returns a different amount for the same key on a later call, that call fails with `409 idempotency_conflict`.
2. **`jobTimeoutSeconds`** sets the deadline: first-quote time plus this value. The clock starts at the *quote*, not at funding, so choose a value that covers the time the buyer takes to sign and fund **plus** the time your job needs. If your job needs 5 minutes and buyers typically fund within 1 minute, 600 seconds is a reasonable start.
3. **`network`**, `escrowContract` and `asset`: the network passphrase (testnet: `Networks.TESTNET`), the escrow contract ID and the asset contract ID.

## Step 3: write the job runner

`JobRunner` is how Recourse starts and observes your job. It has two methods:

```ts
interface JobRunner {
  start(job: { requestId: string; quote: Quote }): Promise<void>;
  status(requestId: string): Promise<'running' | 'completed' | 'failed' | 'unknown'>;
}
```

Rules your runner must follow:

- **`start` must be quick and must not throw for ordinary reasons.** Enqueue the work and return. If `start` throws, Recourse logs `runner_start_failed` and **does not call it again** for that request (the start claim has already been consumed). The buyer's recourse is then the refund.
- **Use `requestId` as the deduplication key.** Recourse calls `start` at most once per funded request, but only as strongly as your store's `claimHandlerStart` is atomic, and a crash between the claim and your job being durably queued can still lose the start. Make `start` idempotent anyway.
- **`status` is polled** on every status read while the job is `funded` or `running`. Return `'completed'` when the result is ready. `'running'` keeps the state `running`. `'failed'` and `'unknown'` leave the state where it is; Recourse has no "job failed" state, so a failed job simply never reaches `completed`, the buyer never has a result to accept, and the deadline passes into a refund.

## Step 4: a complete program

This is a complete, minimal service built from the library's exported API. It keeps results in memory for brevity; replace the `jobs` map with your own durable job system.

```ts
import { createServer } from 'node:http';
import { rpc, Networks } from '@stellar/stellar-sdk';
import {
  EscrowTxBuilder,
  JsonFileJobStore,
  nodeListener,
  Recourse,
  RpcChainReader,
  RpcSubmitter,
  type JobRunner,
} from '@recourse667/recourse-middleware';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

const network = Networks.TESTNET;
const server = new rpc.Server(env('STELLAR_RPC_URL'));
const seller = env('RECOURSE_SELLER');

// --- your job system ------------------------------------------------------
type Job = { startedAt: number; result?: string };
const jobs = new Map<string, Job>();

const runner: JobRunner = {
  async start({ requestId }) {
    if (jobs.has(requestId)) return; // idempotent: requestId is the dedup key
    const job: Job = { startedAt: Date.now() };
    jobs.set(requestId, job);
    // do the real work in the background, not inside start()
    setTimeout(() => { job.result = `export for ${requestId}`; }, 5_000);
  },
  async status(requestId) {
    const job = jobs.get(requestId);
    if (!job) return 'unknown';
    return job.result ? 'completed' : 'running';
  },
};

// --- Recourse -------------------------------------------------------------
const recourse = new Recourse({
  network,
  escrowContract: env('RECOURSE_CONTRACT_ID'),
  asset: env('RECOURSE_ASSET_ID'),
  jobTimeoutSeconds: 600,
  price: () => ({ amount: 1_000_000n, seller }), // base units: pure function of the request
  chain: new RpcChainReader(server),
  txBuilder: new EscrowTxBuilder(server, network),
  submitter: new RpcSubmitter(server, network),
  store: new JsonFileJobStore('jobs.json'),
  runner,
  log: (event, requestId) => console.log(event, requestId), // names and IDs only
});

const routes = recourse.handler('/recourse');

// --- HTTP -----------------------------------------------------------------
const listener = nodeListener(async (req) => {
  const path = new URL(req.url).pathname;

  // The paid route: 402 + quote until the escrow is confirmed, then the job runs once.
  if (path === '/export') {
    const gate = await recourse.guard(req);
    if (!gate.ok) return gate.response;
    return Response.json(gate.report, { status: 202 });
  }

  // Fetch the result: only the buyer who knows the request ID can ask, and only
  // once the escrow is confirmed.
  const m = /^\/export\/([0-9a-f]{64})\/result$/.exec(path);
  if (m && req.method === 'GET') {
    const report = await recourse.reconcile(m[1]!);
    if (report.state !== 'completed') return Response.json(report, { status: 409 });
    return Response.json({ result: jobs.get(m[1]!)?.result });
  }

  return routes(req); // /recourse/quote, /recourse/jobs/...
});

createServer((req, res) => {
  listener(req, res).catch(() => { res.writeHead(500).end(); });
}).listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log('listening'));
```

A note on the last route: it calls `reconcile`, which can throw a `RecourseError` (for example `not_found` for an unknown ID). Wrap it as the built-in handler does if you expose it publicly. Because `recourse.handler()` already catches everything and never leaks internal error text, prefer exposing results through your own route only after the same kind of error handling.

### What each piece does

- `recourse.guard(req)` reads two headers, `x-idempotency-key` and `x-payer`. It builds the resource label `"<METHOD> <pathname>"` (here `POST /export`) and calls `quote` and then `reconcile`. If the state is `confirmed` (`funded`, `running` or `completed`) it returns `{ ok: true, report }`. In every other case it returns `{ ok: false, response }`: `400` if a header is missing, `409` for a `mismatch`, `402` with the status report otherwise. Because the resource label includes the method and path, reuse of a key on a different route is an `idempotency_conflict`.
- `recourse.handler('/recourse')` serves `POST /quote`, `GET /jobs/:id`, `POST /jobs/:id/prepare` and `POST /jobs/:id/submit`. See the [HTTP reference](../reference/http.md).
- `nodeListener` adapts the Fetch-style handler to `node:http` and rejects bodies over 64 KiB with `413`.

### The paid route runs on every call

`guard` returns `ok: true` **every time** the request is in `funded`, `running` or `completed`. Your route code therefore runs on every retry of the buyer's request. Do not start work there. The work is started by the runner, once; the route should only report or return a result. After the buyer releases, or after a refund, `guard` returns `402` with the terminal status (`released` or `refunded`) again, so a finished request is never served twice by accident.

## Step 5: what a buyer sees

1. `POST /export` with `x-idempotency-key` and `x-payer` returns `402` and a status report that contains the quote. It also creates the stored quote, so the deadline clock has started.
2. The buyer calls `POST /recourse/jobs/:requestId/prepare` with `{"action":"open"}`, signs the returned XDR and sends it to `POST /recourse/jobs/:requestId/submit`.
3. The service checks the signed transaction against the quote, stores its hash, submits it, and reconciles. The response is `202` with the status report (`submitted` until the chain shows the escrow).
4. When the escrow is on chain, the next status read (or `guard` call) starts your job, once, and reports `running`, then `completed`.
5. The buyer accepts (`release`) or lets the deadline pass (refund). You do nothing. The next status read reports `released` or `refunded`.

Run through the exact requests and responses in the [HTTP reference](../reference/http.md) and the [buyer guide](buyers.md).

## Step 6: production checklist

| Item | Why |
|---|---|
| Authentication and rate limiting in front of every route | The routes have none. `POST /quote` stores a record per new key and `GET /jobs/:id` returns payer, seller and terms |
| Unguessable idempotency keys, required of clients | The request ID is a public function of the key. See the [threat model](../security/threat-model.md) |
| One process per `JsonFileJobStore` file | The file store is safe for one process only. For several processes implement a `JobStore` with compare-and-set (an open Wave issue) |
| Back up and protect the store | It holds quotes with payer addresses and the at-most-once claim flags. Losing it loses the claim state |
| Log names and request IDs only | The `log` hook receives only event names and IDs by design. Do not log signed XDR or keys |
| A runner that is idempotent | The start can be lost, but must never be duplicated |
| Monitor `submitted` | A transaction that expired without reaching a ledger stays `submitted` and is not re-sent automatically (an open Wave issue) |
| Seller can receive the asset | A payout to an account that cannot hold the asset fails; the buyer then waits for the refund |
| Time sync | Run NTP. The deadline you quote and the ledger's clock should agree to within seconds |
| Pin versions | `npm ci` with the committed lock file; see [compatibility](../reference/compatibility.md) |

## Common mistakes

- **Returning a different price for the same key** (dynamic pricing). Result: `409 idempotency_conflict`. Fix: compute the price from stable inputs, or store the price per key.
- **Starting the job inside the paid route.** Result: the work runs on every retry. Fix: start it in `JobRunner.start`.
- **Throwing from `JobRunner.start` for a transient error.** Result: the job never starts and the buyer is refunded. Fix: catch, retry inside your runner, and only throw for a permanent failure.
- **A `jobTimeoutSeconds` that is too short.** Result: the buyer funds near the deadline and the job cannot finish. Fix: allow for funding time plus job time.
- **Using a contract that was deployed for a different asset.** Result: every `open` fails with `WrongAsset` (error 1). Fix: pass the asset the contract was deployed with.
- **Seller address without a trustline.** Result: `release` fails. Fix: add the trustline before going live.
- **Sharing one `jobs.json` between processes.** Result: lost updates and possible double starts. Fix: one process per file, or a database-backed store.
- **Treating `202` from `/submit` as success.** It means "accepted for processing"; the state is usually `submitted`. Wait for `confirmed`.

## Troubleshooting quick list

| Symptom | Likely cause | See |
|---|---|---|
| Every status read returns `500 internal_error` | RPC unreachable or returning errors; the handler never echoes the detail | [Troubleshooting](../troubleshooting.md) |
| `500 network_mismatch` | The RPC server's passphrase differs from `network` | [Troubleshooting](../troubleshooting.md) |
| State stays `submitted` | Transaction not yet in a ledger, or expired unseen | [States](../reference/states.md) |
| State `mismatch` | Someone opened the same request ID with other terms | [Threat model](../security/threat-model.md) |
| `quote_mismatch` on submit | The buyer signed something different from the quote | [Errors](../reference/errors.md) |
