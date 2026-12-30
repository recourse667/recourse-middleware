/**
 * Local, offline walkthrough of both payout outcomes. The chain is simulated in memory and
 * mirrors the contract's rules; no network, keys or funds are involved.
 */
import {
  MemoryJobStore,
  Recourse,
  type ChainReader,
  type EscrowState,
  type JobRunner,
  type Quote,
} from '../../src/index.js';
import { Keypair, Networks, StrKey } from '@stellar/stellar-sdk';

class LocalChain implements ChainReader {
  private escrows = new Map<string, EscrowState>();
  constructor(private readonly now: () => number) {}

  async networkPassphrase() {
    return Networks.TESTNET;
  }
  async getEscrow(_contract: string, requestId: string) {
    return this.escrows.get(requestId) ?? null;
  }
  async lookupTransaction() {
    return 'NOT_FOUND' as const;
  }

  open(q: Quote) {
    if (this.escrows.has(q.requestId)) throw new Error('DuplicateRequest');
    const { requestId, payer, seller, asset, amount, deadline } = q;
    this.escrows.set(requestId, { requestId, payer, seller, asset, amount, deadline, status: 'Funded' });
  }
  settle(requestId: string, action: 'release' | 'refund') {
    const e = this.escrows.get(requestId);
    if (e?.status !== 'Funded') throw new Error('NotFunded');
    if (action === 'release' && this.now() >= e.deadline) throw new Error('DeadlinePassed');
    if (action === 'refund' && this.now() < e.deadline) throw new Error('DeadlineNotReached');
    e.status = action === 'release' ? 'Released' : 'Refunded';
  }
}

const clock = { t: Math.floor(Date.now() / 1000) };
const chain = new LocalChain(() => clock.t);
const finished = new Set<string>();
const runner: JobRunner = {
  async start({ requestId }) {
    // Pretend only the first job ever finishes.
    if (finished.size === 0) finished.add(requestId);
  },
  async status(requestId) {
    return finished.has(requestId) ? 'completed' : 'running';
  },
};

const contractId = StrKey.encodeContract(Buffer.alloc(32, 1));
const seller = Keypair.random().publicKey();
const recourse = new Recourse({
  network: Networks.TESTNET,
  escrowContract: contractId,
  asset: StrKey.encodeContract(Buffer.alloc(32, 2)),
  jobTimeoutSeconds: 60,
  price: () => ({ amount: 1_000_000n, seller }),
  chain,
  txBuilder: {
    prepareOpen: async () => 'unused-offline',
    prepareRelease: async () => 'unused-offline',
    prepareRefund: async () => 'unused-offline',
  },
  submitter: { submit: async () => ({ hash: '', status: 'PENDING' }) },
  store: new MemoryJobStore(),
  runner,
  now: () => clock.t,
});

const payer = Keypair.random().publicKey();
async function show(label: string, requestId: string) {
  const s = await recourse.reconcile(requestId);
  console.log(`${label}: state=${s.state} phase=${s.phase}${s.refundable ? ' refundable' : ''}`);
  return s;
}

console.log('--- accepted path ---');
const a = await recourse.quote({ idempotencyKey: 'export-1', payer, resource: 'POST /export' });
await show('quoted', a.requestId);
chain.open(a);
await show('escrow funded', a.requestId);
await show('job finished', a.requestId);
chain.settle(a.requestId, 'release');
await show('buyer accepted', a.requestId);

console.log('--- timed-out path ---');
const b = await recourse.quote({ idempotencyKey: 'export-2', payer, resource: 'POST /export' });
chain.open(b);
await show('escrow funded', b.requestId);
clock.t = b.deadline;
await show('deadline reached', b.requestId);
chain.settle(b.requestId, 'refund');
await show('refund submitted', b.requestId);
