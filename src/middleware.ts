import { Address, scValToNative, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import {
  compareToQuote,
  transactionHash,
  type ChainReader,
  type EscrowTxBuilder,
  type Submitter,
} from './escrow.js';
import { RecourseError } from './errors.js';
import { buildQuote, fingerprint, requestIdFor, type Price, type QuoteConfig, type QuoteRequest } from './quote.js';
import type { JobStore } from './store.js';
import { phaseOf, type JobRecord, type JobState, type Quote, type StatusReport } from './types.js';

/** Runs the paid job. `requestId` is the deduplication key. */
export interface JobRunner {
  start(job: { requestId: string; quote: Quote }): Promise<void>;
  status(requestId: string): Promise<'running' | 'completed' | 'failed' | 'unknown'>;
}

export interface RecourseConfig extends QuoteConfig {
  price(req: QuoteRequest): Price | Promise<Price>;
  chain: ChainReader;
  txBuilder: Pick<EscrowTxBuilder, 'prepareOpen' | 'prepareRelease' | 'prepareRefund'>;
  submitter: Submitter;
  store: JobStore;
  runner: JobRunner;
  /** Unix seconds. Injectable for tests. */
  now?: () => number;
  /** Receives request IDs and state names only. Never quotes, XDR or keys. */
  log?: (event: string, requestId: string) => void;
}

const SUBMITTABLE: JobState[] = ['quoted', 'failed', 'expired'];

export class Recourse {
  private readonly now: () => number;
  private networkChecked = false;

  constructor(private readonly cfg: RecourseConfig) {
    this.now = cfg.now ?? (() => Math.floor(Date.now() / 1000));
  }

  /** Issue a quote, or return the existing one for a repeated idempotency key. */
  async quote(req: QuoteRequest): Promise<Quote> {
    if (!req.idempotencyKey || !req.payer || !req.resource) {
      throw new RecourseError('bad_request', 'idempotencyKey, payer and resource are required');
    }
    if (!StrKey.isValidEd25519PublicKey(req.payer)) {
      throw new RecourseError('bad_request', 'payer must be a classic (G...) account address');
    }
    const price = await this.cfg.price(req);
    const fp = fingerprint(req, price);
    const existing = await this.cfg.store.getByKey(req.idempotencyKey);
    if (existing) return this.sameOrConflict(existing, fp);
    const quote = buildQuote(this.cfg, req, price, this.now());
    const stored = await this.cfg.store.createIfAbsent({
      quote,
      fingerprint: fp,
      idempotencyKey: req.idempotencyKey,
      state: 'quoted',
      handlerStarted: false,
      createdAt: this.now(),
    });
    return this.sameOrConflict(stored, fp);
  }

  private sameOrConflict(rec: JobRecord, fp: string): Quote {
    if (rec.fingerprint !== fp) {
      throw new RecourseError('idempotency_conflict', 'idempotency key was used with different inputs', 409);
    }
    return rec.quote;
  }

  private async load(requestId: string): Promise<JobRecord> {
    const rec = await this.cfg.store.get(requestId);
    if (!rec) throw new RecourseError('not_found', 'unknown request', 404);
    return rec;
  }

  /** Unsigned `open` transaction XDR. The caller signs it. */
  async prepareOpen(requestId: string): Promise<string> {
    const rec = await this.load(requestId);
    if (this.now() >= rec.quote.deadline) throw new RecourseError('quote_expired', 'quote deadline has passed', 409);
    return this.cfg.txBuilder.prepareOpen(rec.quote);
  }

  /** Unsigned `release` transaction XDR: the buyer accepts a completed job. */
  async prepareAccept(requestId: string): Promise<string> {
    const rec = await this.load(requestId);
    if (this.now() >= rec.quote.deadline) {
      throw new RecourseError('deadline_passed', 'release is no longer possible; refund instead', 409);
    }
    return this.cfg.txBuilder.prepareRelease(rec.quote);
  }

  /** Unsigned `refund` transaction XDR, only once the deadline has been reached. */
  async prepareRefund(requestId: string, relayer: string): Promise<string> {
    const rec = await this.load(requestId);
    if (this.now() < rec.quote.deadline) {
      throw new RecourseError('deadline_not_reached', 'refund opens at the deadline', 409);
    }
    return this.cfg.txBuilder.prepareRefund(rec.quote, relayer);
  }

  /** Check a signed `open` transaction matches the quote, write ahead, then submit. */
  async submitOpen(requestId: string, signedXdr: string): Promise<StatusReport> {
    let rec = await this.load(requestId);
    if (!SUBMITTABLE.includes(rec.state)) {
      // A previous submission may have landed even if we never saw the answer.
      const st = await this.reconcile(requestId);
      if (!SUBMITTABLE.includes(st.state)) {
        throw new RecourseError('already_submitted', `request is ${st.state}; not submitting again`, 409);
      }
      rec = await this.load(requestId);
    }
    this.assertOpenMatches(signedXdr, rec.quote);
    const hash = transactionHash(signedXdr, this.cfg.network);
    // Write-ahead: persist the hash before the network can possibly see the transaction.
    await this.cfg.store.update(requestId, { state: 'submitted', openTxHash: hash });
    try {
      const res = await this.cfg.submitter.submit(signedXdr);
      if (res.status === 'ERROR') await this.cfg.store.update(requestId, { state: 'failed' });
      else if (res.status === 'TRY_AGAIN_LATER') {
        await this.cfg.store.update(requestId, { state: 'quoted', openTxHash: undefined });
      }
    } catch {
      // Timeout or transport error: the outcome is unknown. Keep `submitted`; reconcile decides.
      this.cfg.log?.('submit_unknown', requestId);
    }
    return this.reconcile(requestId);
  }

  private assertOpenMatches(signedXdr: string, q: Quote): void {
    let tx;
    try {
      tx = TransactionBuilder.fromXDR(signedXdr, this.cfg.network);
    } catch {
      throw new RecourseError('bad_transaction', 'could not decode transaction');
    }
    const ops = 'innerTransaction' in tx ? tx.innerTransaction.operations : tx.operations;
    const op = ops[0];
    if (ops.length !== 1 || op?.type !== 'invokeHostFunction') {
      throw new RecourseError('bad_transaction', 'expected exactly one invokeHostFunction operation');
    }
    // stellar-sdk 17 exposes HostFunction arms as plain properties, not js-xdr accessors.
    const inv = op.func.type === 'hostFunctionTypeInvokeContract' ? op.func.invokeContract : undefined;
    if (!inv) {
      throw new RecourseError('bad_transaction', 'expected invokeContract host function');
    }
    const contract = Address.fromScAddress(inv.contractAddress).toString();
    const fn = String(inv.functionName);
    const a = inv.args.map((v: xdr.ScVal) => scValToNative(v));
    const ok =
      contract === q.escrowContract &&
      fn === 'open' &&
      a.length === 6 &&
      Buffer.from(a[0] as Uint8Array).toString('hex') === q.requestId &&
      String(a[1]) === q.payer &&
      String(a[2]) === q.seller &&
      String(a[3]) === q.asset &&
      String(a[4]) === q.amount &&
      String(a[5]) === String(q.deadline);
    if (!ok) throw new RecourseError('quote_mismatch', 'transaction does not match the quote', 422);
  }

  private async checkNetwork(): Promise<void> {
    if (this.networkChecked) return;
    const actual = await this.cfg.chain.networkPassphrase();
    if (actual !== this.cfg.network) {
      throw new RecourseError('network_mismatch', 'RPC network differs from the configured network', 500);
    }
    this.networkChecked = true;
  }

  /**
   * Bring stored state in line with the chain. Safe to call at any time, any number of times,
   * including after a restart or a duplicated delivery.
   */
  async reconcile(requestId: string): Promise<StatusReport> {
    await this.checkNetwork();
    let rec = await this.load(requestId);
    const q = rec.quote;
    const set = async (state: JobState, extra: Partial<JobRecord> = {}) => {
      if (rec.state !== state || Object.keys(extra).length) {
        rec = await this.cfg.store.update(requestId, { state, ...extra });
        this.cfg.log?.(state, requestId);
      }
    };
    const escrow = await this.cfg.chain.getEscrow(q.escrowContract, q.requestId);
    let mismatch: string[] | undefined;
    // Reload after the chain read: a concurrent call may have moved the record on.
    rec = await this.load(requestId);

    if (escrow) {
      const diffs = compareToQuote(escrow, q);
      if (diffs.length) {
        mismatch = diffs;
        await set('mismatch');
      } else if (escrow.status === 'Released') {
        await set('released');
      } else if (escrow.status === 'Refunded') {
        await set('refunded');
      } else {
        if (!rec.handlerStarted) await set('funded');
        if (await this.cfg.store.claimHandlerStart(requestId)) {
          try {
            await this.cfg.runner.start({ requestId, quote: q });
            await set('running');
          } catch {
            this.cfg.log?.('runner_start_failed', requestId);
          }
        }
        rec = await this.load(requestId);
        if (rec.handlerStarted && (rec.state === 'funded' || rec.state === 'running')) {
          // Also repairs a `funded` written late by a concurrent call.
          const job = await this.cfg.runner.status(requestId);
          if (job === 'completed') await set('completed');
          else if (job === 'running') await set('running');
        }
      }
    } else if (rec.state === 'submitted' && rec.openTxHash) {
      // NOT_FOUND, or SUCCESS but not readable yet, stays `submitted` (unknown).
      if ((await this.cfg.chain.lookupTransaction(rec.openTxHash)) === 'FAILED') await set('failed');
    } else if (this.now() >= q.deadline && rec.state === 'quoted') {
      await set('expired');
    }

    const refundable = escrow?.status === 'Funded' && this.now() >= q.deadline;
    return {
      requestId,
      phase: phaseOf(rec.state),
      state: rec.state,
      quote: q,
      ...(escrow ? { escrow } : {}),
      ...(rec.openTxHash ? { openTxHash: rec.openTxHash } : {}),
      ...(rec.settleTxHash ? { settleTxHash: rec.settleTxHash } : {}),
      ...(mismatch ? { mismatch } : {}),
      ...(refundable ? { refundable } : {}),
    };
  }

  /**
   * x402-style gate for a paid route. Returns `ok: true` once the escrow is confirmed and
   * the job runs, otherwise a ready-made `402`/`409` response carrying the quote or status.
   */
  async guard(req: Request): Promise<{ ok: true; report: StatusReport } | { ok: false; response: Response }> {
    const key = req.headers.get('x-idempotency-key');
    const payer = req.headers.get('x-payer');
    if (!key || !payer) {
      return { ok: false, response: json({ error: 'x-idempotency-key and x-payer headers are required' }, 400) };
    }
    try {
      const resource = `${req.method} ${new URL(req.url).pathname}`;
      const quote = await this.quote({ idempotencyKey: key, payer, resource });
      const report = await this.reconcile(quote.requestId);
      if (report.phase === 'confirmed') return { ok: true, report };
      return { ok: false, response: json(report, report.state === 'mismatch' ? 409 : 402) };
    } catch (err) {
      return { ok: false, response: errorResponse(err) };
    }
  }

  requestIdFor(key: string): string {
    return requestIdFor(key);
  }

  /**
   * Route handler for the escrow flow, mounted under `prefix`:
   * `POST /quote`, `GET /jobs/:id`, `POST /jobs/:id/prepare`, `POST /jobs/:id/submit`.
   */
  handler(prefix = '/recourse'): (req: Request) => Promise<Response> {
    return async (req) => {
      try {
        const path = new URL(req.url).pathname;
        if (!path.startsWith(prefix + '/')) return json({ error: 'not found' }, 404);
        const rest = path.slice(prefix.length).split('/').filter(Boolean);
        if (req.method === 'POST' && rest.length === 1 && rest[0] === 'quote') {
          const body = (await req.json()) as QuoteRequest;
          return json(await this.quote(body), 200);
        }
        if (rest[0] === 'jobs' && rest[1] && /^[0-9a-f]{64}$/.test(rest[1])) {
          const id = rest[1];
          if (req.method === 'GET' && rest.length === 2) return json(await this.reconcile(id), 200);
          if (req.method === 'POST' && rest[2] === 'prepare') {
            const body = (await req.json()) as { action: string; relayer?: string };
            if (body.action === 'open') return json({ xdr: await this.prepareOpen(id) }, 200);
            if (body.action === 'accept') return json({ xdr: await this.prepareAccept(id) }, 200);
            if (body.action === 'refund' && body.relayer) {
              return json({ xdr: await this.prepareRefund(id, body.relayer) }, 200);
            }
            throw new RecourseError('bad_request', 'action must be open, accept or refund (with relayer)');
          }
          if (req.method === 'POST' && rest[2] === 'submit') {
            const body = (await req.json()) as { signedXdr?: string };
            if (!body.signedXdr) throw new RecourseError('bad_request', 'signedXdr is required');
            return json(await this.submitOpen(id, body.signedXdr), 202);
          }
        }
        return json({ error: 'not found' }, 404);
      } catch (err) {
        return errorResponse(err);
      }
    };
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function errorResponse(err: unknown): Response {
  if (err instanceof SyntaxError) return json({ error: 'bad_request', message: 'invalid JSON body' }, 400);
  if (err instanceof RecourseError) return json({ error: err.code, message: err.message }, err.status);
  // Never echo internal error text: it can contain request material.
  return json({ error: 'internal_error' }, 500);
}
