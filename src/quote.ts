import { createHash } from 'node:crypto';
import { RecourseError } from './errors.js';
import { QUOTE_VERSION, type Quote } from './types.js';

export interface Price {
  /** Base units. Must be positive. */
  amount: bigint;
  seller: string;
}

export interface QuoteConfig {
  network: string;
  escrowContract: string;
  asset: string;
  /** Seconds the seller has to finish a job, counted from the first quote. */
  jobTimeoutSeconds: number;
}

export interface QuoteRequest {
  idempotencyKey: string;
  payer: string;
  /** Opaque resource label, for example `POST /exports/42`. Never logged. */
  resource: string;
}

/** Stable 32-byte request ID (hex) derived from the idempotency key. */
export function requestIdFor(idempotencyKey: string): string {
  return createHash('sha256').update(`recourse/v1/${idempotencyKey}`).digest('hex');
}

/** Hash of every input that must be identical when an idempotency key is reused. */
export function fingerprint(req: QuoteRequest, price: Price): string {
  return createHash('sha256')
    .update(JSON.stringify([req.payer, req.resource, price.amount.toString(), price.seller]))
    .digest('hex');
}

export function decisionTerms(deadline: number): string {
  return (
    `The payer may accept before unix time ${deadline}, which pays the seller. ` +
    `At or after ${deadline} the escrow can be refunded to the payer.`
  );
}

export function buildQuote(cfg: QuoteConfig, req: QuoteRequest, price: Price, nowSeconds: number): Quote {
  if (!req.idempotencyKey) throw new RecourseError('bad_request', 'idempotencyKey is required');
  if (price.amount <= 0n) throw new RecourseError('bad_price', 'amount must be positive', 500);
  const deadline = nowSeconds + cfg.jobTimeoutSeconds;
  return {
    version: QUOTE_VERSION,
    requestId: requestIdFor(req.idempotencyKey),
    network: cfg.network,
    escrowContract: cfg.escrowContract,
    asset: cfg.asset,
    amount: price.amount.toString(),
    seller: price.seller,
    payer: req.payer,
    deadline,
    terms: decisionTerms(deadline),
  };
}
