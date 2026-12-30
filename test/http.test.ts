import { describe, expect, it } from 'vitest';
import { CONTRACT, quoteReq, rig } from './helpers.js';

const base = 'http://x/recourse';
const post = (path: string, body: unknown) =>
  new Request(base + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

describe('http handler', () => {
  it('quotes, reports status and prepares transactions', async () => {
    const r = rig();
    const h = r.svc.handler();
    const q = await (await h(post('/quote', quoteReq))).json();
    expect(q.requestId).toMatch(/^[0-9a-f]{64}$/);
    const st = await (await h(new Request(`${base}/jobs/${q.requestId}`))).json();
    expect(st.state).toBe('quoted');
    const prep = await (await h(post(`/jobs/${q.requestId}/prepare`, { action: 'open' }))).json();
    expect(prep.xdr).toBe('open-xdr');
    const conflict = await h(post('/quote', { ...quoteReq, resource: 'other' }));
    expect(conflict.status).toBe(409);
    expect((await h(new Request(`${base}/jobs/${'0'.repeat(64)}`))).status).toBe(404);
    expect((await h(new Request('http://x/other'))).status).toBe(404);
  });

  it('guard answers 402 with a quote until funded, then lets the request through', async () => {
    const r = rig();
    const mk = () =>
      new Request('http://x/export', {
        method: 'POST',
        headers: { 'x-idempotency-key': 'job-9', 'x-payer': quoteReq.payer },
      });
    const first = await r.svc.guard(mk());
    expect(first.ok).toBe(false);
    if (first.ok) throw new Error('unreachable');
    expect(first.response.status).toBe(402);
    const body = await first.response.json();
    r.chain.fund(body.quote);
    const second = await r.svc.guard(mk());
    expect(second.ok).toBe(true);
    expect(r.runner.started).toHaveLength(1);
    const missing = await r.svc.guard(new Request('http://x/export'));
    expect(missing.ok).toBe(false);
  });

  it('answers 400 to malformed JSON and rejects contract payers', async () => {
    const h = rig().svc.handler();
    expect((await h(new Request(`${base}/quote`, { method: 'POST', body: '{' }))).status).toBe(400);
    const res = await h(post('/quote', { ...quoteReq, payer: CONTRACT }));
    expect(res.status).toBe(400);
  });

  it('does not leak internal error text', async () => {
    const r = rig();
    r.chain.networkPassphrase = async () => {
      throw new Error('secret-ish detail');
    };
    const q = await r.svc.quote(quoteReq);
    const res = await r.svc.handler()(new Request(`${base}/jobs/${q.requestId}`));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret-ish');
  });
});
