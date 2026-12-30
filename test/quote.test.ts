import { describe, expect, it } from 'vitest';
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import vectors from './vectors.json' with { type: 'json' };
import { decodeEscrow, escrowLedgerKey, requestIdFor } from '../src/index.js';
import { CONTRACT, quoteReq, rig } from './helpers.js';

describe('quotes', () => {
  it('derives a stable 32-byte request id', () => {
    const id = requestIdFor('job-1');
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(requestIdFor('job-1')).toBe(id);
    expect(requestIdFor('job-2')).not.toBe(id);
  });

  it('reuses the quote for the same idempotency key, even later', async () => {
    const r = rig();
    const a = await r.svc.quote(quoteReq);
    r.clock.t += 50;
    const b = await r.svc.quote(quoteReq);
    expect(b).toEqual(a);
    expect(a.deadline).toBe(1_000_000 + 600);
    expect(a.network).toBe(r.cfg.network);
    expect(a.amount).toBe('5000000');
  });

  it('rejects a key reused with different inputs', async () => {
    const r = rig();
    await r.svc.quote(quoteReq);
    await expect(r.svc.quote({ ...quoteReq, resource: 'POST /other' })).rejects.toMatchObject({
      code: 'idempotency_conflict',
      status: 409,
    });
  });

  it('rejects a bad payer address', async () => {
    const r = rig();
    await expect(r.svc.quote({ ...quoteReq, payer: 'nope' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});

// `vectors.json` is a copy of `recourse-contract/tests/fixtures/vectors.json`, produced by the
// contract's own XDR encoder.
type VectorFile = { funded: string; released: string; refunded: string; key: string };
const v = vectors as VectorFile;

describe('contract encoding vectors', () => {
  for (const [name, status] of [
    ['funded', 'Funded'],
    ['released', 'Released'],
    ['refunded', 'Refunded'],
  ] as const) {
    it(`decodes the contract's ${name} escrow`, () => {
      const e = decodeEscrow(scValToNative(xdr.ScVal.fromXDR(v[name], 'hex')));
      expect(e).toEqual({
        requestId: '07'.repeat(32),
        payer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
        seller: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amount: '5000000',
        deadline: 1_800_000_000,
        status,
      });
    });
  }

  it('builds the same storage key as the contract', () => {
    const key = escrowLedgerKey(CONTRACT, '07'.repeat(32));
    expect(key.type).toBe('contractData');
    if (key.type !== 'contractData') throw new Error('unreachable');
    expect(key.contractData.key.toXDR('hex')).toBe(v.key);
  });

  it('rejects an unknown status', () => {
    expect(() => decodeEscrow({ request_id: new Uint8Array(32), status: 9 })).toThrow();
  });
});
