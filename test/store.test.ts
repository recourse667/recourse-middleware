import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JsonFileJobStore } from '../src/index.js';
import { quoteReq, rig } from './helpers.js';

describe('JsonFileJobStore', () => {
  it('survives a restart and keeps the at-most-once claim', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'recourse-'));
    try {
      const path = join(dir, 'jobs.json');
      const a = rig({ store: new JsonFileJobStore(path) });
      const q = await a.svc.quote(quoteReq);
      a.chain.fund(q);
      await a.svc.reconcile(q.requestId);
      const reopened = new JsonFileJobStore(path);
      expect((await reopened.get(q.requestId))?.handlerStarted).toBe(true);
      expect(await reopened.claimHandlerStart(q.requestId)).toBe(false);
      expect((await reopened.getByKey('job-1'))?.quote.requestId).toBe(q.requestId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
