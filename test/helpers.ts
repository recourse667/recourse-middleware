import { Account, Address, Contract, Keypair, nativeToScVal, Networks, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import {
  Recourse,
  MemoryJobStore,
  type ChainReader,
  type EscrowState,
  type JobRunner,
  type Quote,
  type SubmitResult,
  type Submitter,
  type TxLookup,
  type RecourseConfig,
  type JobStore,
} from '../src/index.js';

export const NETWORK = Networks.TESTNET;
export const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 1));
export const ASSET = StrKey.encodeContract(Buffer.alloc(32, 2));
export const payerKp = Keypair.random();
export const sellerKp = Keypair.random();

export class FakeChain implements ChainReader {
  passphrase: string = NETWORK;
  escrow: EscrowState | null = null;
  txs = new Map<string, TxLookup>();
  async networkPassphrase() {
    return this.passphrase;
  }
  async getEscrow() {
    return this.escrow;
  }
  async lookupTransaction(hash: string): Promise<TxLookup> {
    return this.txs.get(hash) ?? 'NOT_FOUND';
  }
  fund(q: Quote, over: Partial<EscrowState> = {}) {
    this.escrow = {
      requestId: q.requestId,
      payer: q.payer,
      seller: q.seller,
      asset: q.asset,
      amount: q.amount,
      deadline: q.deadline,
      status: 'Funded',
      ...over,
    };
  }
}

export class FakeRunner implements JobRunner {
  started: string[] = [];
  done = new Set<string>();
  async start(job: { requestId: string }) {
    this.started.push(job.requestId);
  }
  async status(id: string) {
    return this.done.has(id) ? ('completed' as const) : ('running' as const);
  }
}

export class FakeSubmitter implements Submitter {
  calls = 0;
  mode: 'ok' | 'timeout' | 'error' = 'ok';
  async submit(): Promise<SubmitResult> {
    this.calls++;
    if (this.mode === 'timeout') throw new Error('timeout');
    return { hash: 'x', status: this.mode === 'error' ? 'ERROR' : 'PENDING' };
  }
}

/** Builds a real signed `open` transaction for a quote (no network needed). */
export function signedOpen(q: Quote, override: Partial<Quote> = {}, sequence = '1'): string {
  const m = { ...q, ...override };
  const acct = new Account(payerKp.publicKey(), sequence);
  const tx = new TransactionBuilder(acct, { fee: '100', networkPassphrase: NETWORK })
    .addOperation(
      new Contract(m.escrowContract).call(
        'open',
        xdr.ScVal.scvBytes(Buffer.from(m.requestId, 'hex')),
        new Address(m.payer).toScVal(),
        new Address(m.seller).toScVal(),
        new Address(m.asset).toScVal(),
        nativeToScVal(BigInt(m.amount), { type: 'i128' }),
        nativeToScVal(BigInt(m.deadline), { type: 'u64' }),
      ),
    )
    .setTimeout(300)
    .build();
  tx.sign(payerKp);
  return tx.toXDR();
}

export interface Rig {
  svc: Recourse;
  chain: FakeChain;
  runner: FakeRunner;
  submitter: FakeSubmitter;
  store: JobStore;
  clock: { t: number };
  cfg: RecourseConfig;
}

export function rig(opts: { store?: JobStore; chain?: FakeChain; runner?: FakeRunner; clock?: { t: number } } = {}): Rig {
  const chain = opts.chain ?? new FakeChain();
  const runner = opts.runner ?? new FakeRunner();
  const submitter = new FakeSubmitter();
  const store = opts.store ?? new MemoryJobStore();
  const clock = opts.clock ?? { t: 1_000_000 };
  const cfg: RecourseConfig = {
    network: NETWORK,
    escrowContract: CONTRACT,
    asset: ASSET,
    jobTimeoutSeconds: 600,
    price: () => ({ amount: 5_000_000n, seller: sellerKp.publicKey() }),
    chain,
    txBuilder: {
      prepareOpen: async () => 'open-xdr',
      prepareRelease: async () => 'release-xdr',
      prepareRefund: async () => 'refund-xdr',
    },
    submitter,
    store,
    runner,
    now: () => clock.t,
  };
  return { svc: new Recourse(cfg), chain, runner, submitter, store, clock, cfg };
}

export const quoteReq = { idempotencyKey: 'job-1', payer: payerKp.publicKey(), resource: 'POST /export' };
