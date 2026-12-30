import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { JobRecord } from './types.js';

/**
 * Durable job-state adapter. Guarantee required from implementations: `claimHandlerStart`
 * is atomic, so for one request ID exactly one caller ever sees `true`.
 */
export interface JobStore {
  /** Key is the idempotency key. */
  getByKey(idempotencyKey: string): Promise<JobRecord | undefined>;
  get(requestId: string): Promise<JobRecord | undefined>;
  /** Insert only if the idempotency key is unused. Returns the stored record. */
  createIfAbsent(record: JobRecord): Promise<JobRecord>;
  update(requestId: string, patch: Partial<Omit<JobRecord, 'quote' | 'idempotencyKey'>>): Promise<JobRecord>;
  /** Atomically flips `handlerStarted` from false to true. */
  claimHandlerStart(requestId: string): Promise<boolean>;
}

export class MemoryJobStore implements JobStore {
  protected records = new Map<string, JobRecord>();
  protected byKey = new Map<string, string>();

  async getByKey(key: string) {
    const id = this.byKey.get(key);
    return id ? this.records.get(id) : undefined;
  }
  async get(requestId: string) {
    return this.records.get(requestId);
  }
  async createIfAbsent(record: JobRecord) {
    const existing = await this.getByKey(record.idempotencyKey);
    if (existing) return existing;
    this.records.set(record.quote.requestId, record);
    this.byKey.set(record.idempotencyKey, record.quote.requestId);
    await this.persist();
    return record;
  }
  async update(requestId: string, patch: Partial<JobRecord>) {
    const cur = this.records.get(requestId);
    if (!cur) throw new Error(`unknown request ${requestId}`);
    const next = { ...cur, ...patch } as JobRecord;
    this.records.set(requestId, next);
    await this.persist();
    return next;
  }
  async claimHandlerStart(requestId: string) {
    // No await between the check and the write, so this is atomic in one process.
    const cur = this.records.get(requestId);
    if (!cur || cur.handlerStarted) return false;
    this.records.set(requestId, { ...cur, handlerStarted: true });
    await this.persist();
    return true;
  }
  protected async persist(): Promise<void> {}
}

/**
 * JSON file adapter that survives restarts. Guarantee: at-most-once handler start across
 * restarts of a single process at a time. It is NOT safe for several processes sharing one
 * file; use a database adapter with compare-and-set for that.
 */
export class JsonFileJobStore extends MemoryJobStore {
  constructor(private readonly path: string) {
    super();
    if (existsSync(path)) {
      const rows = JSON.parse(readFileSync(path, 'utf8')) as JobRecord[];
      for (const r of rows) {
        this.records.set(r.quote.requestId, r);
        this.byKey.set(r.idempotencyKey, r.quote.requestId);
      }
    }
  }
  protected override async persist() {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.records.values()]));
    renameSync(tmp, this.path);
  }
}
