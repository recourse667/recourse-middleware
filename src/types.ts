/** Shared types. Amounts are signed integer base units carried as decimal strings on the wire. */

export const QUOTE_VERSION = 1;

export interface Quote {
  version: typeof QUOTE_VERSION;
  /** 64 hex characters (32 bytes), derived from the idempotency key. */
  requestId: string;
  /** Network passphrase the escrow lives on. */
  network: string;
  escrowContract: string;
  asset: string;
  /** Base units, decimal string. */
  amount: string;
  seller: string;
  payer: string;
  /** Unix seconds. Release must happen strictly before it, refund at or after it. */
  deadline: number;
  /** Human readable decision rule: shown to the buyer, part of the quote. */
  terms: string;
}

export type EscrowStatus = 'Funded' | 'Released' | 'Refunded';

/** Escrow as stored on chain. `requestId` is lowercase hex. */
export interface EscrowState {
  requestId: string;
  payer: string;
  seller: string;
  asset: string;
  amount: string;
  deadline: number;
  status: EscrowStatus;
}

export type JobState =
  | 'quoted' // quote issued, nothing submitted
  | 'submitted' // open transaction handed to the network, outcome not yet known
  | 'funded' // escrow confirmed on chain and matching the quote
  | 'running' // job handler started
  | 'completed' // job finished, waiting for buyer decision
  | 'released' // buyer accepted, seller paid
  | 'refunded' // deadline passed, buyer refunded
  | 'failed' // open transaction failed on chain, a new submission is allowed
  | 'mismatch' // escrow exists but differs from the quote: handler never runs
  | 'expired'; // quote deadline passed with no funded escrow

/** Coarse outcome class so clients can tell "still waiting" from "done". */
export type Phase = 'queued' | 'unknown' | 'confirmed' | 'terminal';

export interface JobRecord {
  quote: Quote;
  /** sha256 of the priced inputs, used to reject a reused idempotency key. */
  fingerprint: string;
  idempotencyKey: string;
  state: JobState;
  openTxHash?: string;
  settleTxHash?: string;
  handlerStarted: boolean;
  createdAt: number;
}

export interface StatusReport {
  requestId: string;
  phase: Phase;
  state: JobState;
  quote: Quote;
  escrow?: EscrowState;
  openTxHash?: string;
  settleTxHash?: string;
  /** Present when `state` is `mismatch`: names the fields that differ. */
  mismatch?: string[];
  /** True when the deadline has passed and the escrow is still funded. */
  refundable?: boolean;
}

export function phaseOf(state: JobState): Phase {
  switch (state) {
    case 'quoted':
    case 'failed':
      return 'queued';
    case 'submitted':
      return 'unknown';
    case 'funded':
    case 'running':
    case 'completed':
      return 'confirmed';
    default:
      return 'terminal';
  }
}
