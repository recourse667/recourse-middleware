import { describe, expect, it } from 'vitest';
import { MemoryJobStore, transactionHash } from '../src/index.js';
import { NETWORK, quoteReq, rig, signedOpen } from './helpers.js';

describe('confirmation and reconciliation', () => {
  it('stays queued until the escrow exists, then starts the job once', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    expect((await r.svc.reconcile(q.requestId)).phase).toBe('queued');
    expect(r.runner.started).toHaveLength(0);
    r.chain.fund(q);
    const s = await r.svc.reconcile(q.requestId);
    expect(s.phase).toBe('confirmed');
    expect(s.state).toBe('running');
    expect(r.runner.started).toEqual([q.requestId]);
  });

  it('duplicated and concurrent deliveries start the handler at most once', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    r.chain.fund(q);
    await Promise.all(Array.from({ length: 10 }, () => r.svc.reconcile(q.requestId)));
    await r.svc.reconcile(q.requestId);
    expect(r.runner.started).toHaveLength(1);
  });

  it('refuses to run the handler when the escrow differs from the quote', async () => {
    for (const [field, over] of [
      ['amount', { amount: '1' }],
      ['seller', { seller: 'GBOTHER' }],
      ['asset', { asset: 'CBOTHER' }],
      ['deadline', { deadline: 5 }],
      ['payer', { payer: 'GBOTHER' }],
    ] as const) {
      const r = rig();
      const q = await r.svc.quote(quoteReq);
      r.chain.fund(q, over);
      const s = await r.svc.reconcile(q.requestId);
      expect(s.state).toBe('mismatch');
      expect(s.mismatch).toContain(field);
      expect(r.runner.started).toHaveLength(0);
    }
  });

  it('fails loudly on a network mismatch and never starts the job', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    r.chain.fund(q);
    r.chain.passphrase = 'Public Global Stellar Network ; September 2015';
    await expect(r.svc.reconcile(q.requestId)).rejects.toMatchObject({ code: 'network_mismatch' });
    expect(r.runner.started).toHaveLength(0);
  });

  it('reports a completed job and a refundable escrow after the deadline', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    r.chain.fund(q);
    await r.svc.reconcile(q.requestId);
    r.runner.done.add(q.requestId);
    expect((await r.svc.reconcile(q.requestId)).state).toBe('completed');
    r.clock.t = q.deadline;
    const s = await r.svc.reconcile(q.requestId);
    expect(s.refundable).toBe(true);
    await expect(r.svc.prepareAccept(q.requestId)).rejects.toMatchObject({ code: 'deadline_passed' });
    expect(await r.svc.prepareRefund(q.requestId, quoteReq.payer)).toBe('refund-xdr');
  });

  it('reports terminal outcomes from chain state', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    r.chain.fund(q, { status: 'Released' });
    expect((await r.svc.reconcile(q.requestId)).state).toBe('released');
    const r2 = rig();
    const q2 = await r2.svc.quote(quoteReq);
    r2.chain.fund(q2, { status: 'Refunded' });
    const s = await r2.svc.reconcile(q2.requestId);
    expect(s.state).toBe('refunded');
    expect(s.phase).toBe('terminal');
  });

  it('refund is not prepared before the deadline', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    await expect(r.svc.prepareRefund(q.requestId, quoteReq.payer)).rejects.toMatchObject({
      code: 'deadline_not_reached',
    });
  });

  it('expires an unfunded quote past its deadline', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    r.clock.t = q.deadline + 1;
    expect((await r.svc.reconcile(q.requestId)).state).toBe('expired');
    await expect(r.svc.prepareOpen(q.requestId)).rejects.toMatchObject({ code: 'quote_expired' });
  });
});

describe('submission timeouts and restarts', () => {
  it('submission timeout then on-chain success is reconciled without a second deposit', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    const signed = signedOpen(q);
    r.submitter.mode = 'timeout';
    const first = await r.svc.submitOpen(q.requestId, signed);
    expect(first.state).toBe('submitted');
    expect(first.phase).toBe('unknown');
    expect(first.openTxHash).toBe(transactionHash(signed, NETWORK));

    // Transaction lands on chain after the timeout.
    r.chain.fund(q);
    r.chain.txs.set(first.openTxHash as string, 'SUCCESS');
    const done = await r.svc.reconcile(q.requestId);
    expect(done.state).toBe('running');

    // A retry of the same submission must not reach the network again.
    await expect(r.svc.submitOpen(q.requestId, signed)).rejects.toMatchObject({ code: 'already_submitted' });
    expect(r.submitter.calls).toBe(1);
    expect(r.runner.started).toHaveLength(1);
  });

  it('a retry while the first transaction is still unknown is not re-sent', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    const signed = signedOpen(q);
    r.submitter.mode = 'timeout';
    await r.svc.submitOpen(q.requestId, signed);
    await expect(r.svc.submitOpen(q.requestId, signed)).rejects.toMatchObject({ code: 'already_submitted' });
    expect(r.submitter.calls).toBe(1);
  });

  it('a failed transaction allows a fresh submission', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    r.submitter.mode = 'timeout';
    const first = await r.svc.submitOpen(q.requestId, signedOpen(q));
    r.chain.txs.set(first.openTxHash as string, 'FAILED');
    expect((await r.svc.reconcile(q.requestId)).state).toBe('failed');
    r.submitter.mode = 'ok';
    // A fresh attempt is a new transaction (new sequence number), so it has a new hash.
    const again = await r.svc.submitOpen(q.requestId, signedOpen(q, {}, '2'));
    expect(again.state).toBe('submitted');
    expect(r.submitter.calls).toBe(2);
  });

  it('rejects a signed transaction that does not match the quote', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    await expect(r.svc.submitOpen(q.requestId, signedOpen(q, { amount: '1' }))).rejects.toMatchObject({
      code: 'quote_mismatch',
    });
    expect(r.submitter.calls).toBe(0);
  });

  it('a store restart keeps state and still starts the handler only once', async () => {
    const store = new MemoryJobStore();
    const a = rig({ store });
    const q = await a.svc.quote(quoteReq);
    a.chain.fund(q);
    await a.svc.reconcile(q.requestId);
    // New service instance, same durable store, fresh runner and chain handles.
    const b = rig({ store, chain: a.chain, clock: a.clock });
    expect((await b.svc.quote(quoteReq)).requestId).toBe(q.requestId);
    await b.svc.reconcile(q.requestId);
    expect(a.runner.started).toHaveLength(1);
    expect(b.runner.started).toHaveLength(0);
  });
});
