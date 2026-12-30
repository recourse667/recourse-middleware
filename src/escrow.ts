import {
  Address,
  Contract,
  Networks,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
  nativeToScVal,
  BASE_FEE,
} from '@stellar/stellar-sdk';
import type { EscrowState, EscrowStatus, Quote } from './types.js';

/** Result of looking a transaction up by hash. */
export type TxLookup = 'NOT_FOUND' | 'SUCCESS' | 'FAILED';

/** Read access to the chain. Implement it over RPC, or mock it in tests. */
export interface ChainReader {
  networkPassphrase(): Promise<string>;
  /** `null` when no live ledger entry exists (never opened, or archived: see README). */
  getEscrow(contract: string, requestId: string): Promise<EscrowState | null>;
  lookupTransaction(hash: string): Promise<TxLookup>;
}

export interface SubmitResult {
  hash: string;
  status: 'PENDING' | 'DUPLICATE' | 'TRY_AGAIN_LATER' | 'ERROR';
}

/** Sends an already signed transaction. Kept apart from signing on purpose. */
export interface Submitter {
  submit(signedXdr: string): Promise<SubmitResult>;
}

/** Signs transaction XDR for a payer. The middleware never holds payer keys. */
export interface Signer {
  publicKey(): string;
  sign(unsignedXdr: string, networkPassphrase: string): Promise<string>;
}

export type RpcServerLike = Pick<
  rpc.Server,
  'getAccount' | 'prepareTransaction' | 'getTransaction' | 'sendTransaction' | 'getLedgerEntries' | 'getNetwork'
>;

export function hexToBytes(hex: string): Buffer {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('requestId must be 64 lowercase hex characters');
  return Buffer.from(hex, 'hex');
}

export function escrowLedgerKey(contract: string, requestId: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Escrow'), xdr.ScVal.scvBytes(hexToBytes(requestId))]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

const STATUS_BY_NUMBER: EscrowStatus[] = ['Funded', 'Released', 'Refunded'];

/** Decode the native form of the contract's `Escrow` struct (see test/vectors.json). */
export function decodeEscrow(native: unknown): EscrowState {
  const e = native as Record<string, unknown>;
  const rawStatus = e.status;
  let status: EscrowStatus | undefined;
  if (typeof rawStatus === 'number') status = STATUS_BY_NUMBER[rawStatus];
  else if (Array.isArray(rawStatus) && typeof rawStatus[0] === 'string') status = rawStatus[0] as EscrowStatus;
  if (!status) throw new Error('unrecognised escrow status');
  const id = e.request_id;
  return {
    requestId: Buffer.from(id as Uint8Array).toString('hex'),
    payer: String(e.payer),
    seller: String(e.seller),
    asset: String(e.asset),
    amount: BigInt(e.amount as bigint | number | string).toString(),
    deadline: Number(e.deadline),
    status,
  };
}

/** RPC-backed reader. */
export class RpcChainReader implements ChainReader {
  constructor(private readonly server: RpcServerLike) {}

  async networkPassphrase() {
    return (await this.server.getNetwork()).passphrase;
  }

  async getEscrow(contract: string, requestId: string) {
    const res = await this.server.getLedgerEntries(escrowLedgerKey(contract, requestId));
    const entry = res.entries[0];
    if (!entry?.val) return null;
    const data = entry.val.type === 'contractData' ? entry.val.contractData : undefined;
    if (!data) return null;
    return decodeEscrow(scValToNative(data.val));
  }

  async lookupTransaction(hash: string): Promise<TxLookup> {
    const r = await this.server.getTransaction(hash);
    if (r.status === 'SUCCESS') return 'SUCCESS';
    if (r.status === 'FAILED') return 'FAILED';
    return 'NOT_FOUND';
  }
}

export class RpcSubmitter implements Submitter {
  constructor(
    private readonly server: RpcServerLike,
    private readonly networkPassphrase: string,
  ) {}
  async submit(signedXdr: string): Promise<SubmitResult> {
    const tx = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
    const r = await this.server.sendTransaction(tx);
    return { hash: r.hash, status: r.status };
  }
}

/** Hash of a signed or unsigned transaction envelope, available before submission. */
export function transactionHash(txXdr: string, networkPassphrase: string): string {
  return Buffer.from(TransactionBuilder.fromXDR(txXdr, networkPassphrase).hash()).toString('hex');
}

/** Builds unsigned, simulated, resource-assembled invocations of the escrow contract. */
export class EscrowTxBuilder {
  constructor(
    private readonly server: RpcServerLike,
    private readonly networkPassphrase: string = Networks.TESTNET,
  ) {}

  private async build(contract: string, source: string, method: string, args: xdr.ScVal[]): Promise<string> {
    const account = await this.server.getAccount(source);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.networkPassphrase })
      .addOperation(new Contract(contract).call(method, ...args))
      .setTimeout(300)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    return prepared.toXDR();
  }

  /** `open`: the payer must sign the returned XDR. */
  prepareOpen(q: Quote): Promise<string> {
    return this.build(q.escrowContract, q.payer, 'open', [
      xdr.ScVal.scvBytes(hexToBytes(q.requestId)),
      new Address(q.payer).toScVal(),
      new Address(q.seller).toScVal(),
      new Address(q.asset).toScVal(),
      nativeToScVal(BigInt(q.amount), { type: 'i128' }),
      nativeToScVal(BigInt(q.deadline), { type: 'u64' }),
    ]);
  }

  /** `release`: the payer accepts the work. Must be signed by the payer. */
  prepareRelease(q: Quote): Promise<string> {
    return this.build(q.escrowContract, q.payer, 'release', [xdr.ScVal.scvBytes(hexToBytes(q.requestId))]);
  }

  /** `refund`: any funded account may relay it. `relayer` pays the fee. */
  prepareRefund(q: Quote, relayer: string): Promise<string> {
    return this.build(q.escrowContract, relayer, 'refund', [xdr.ScVal.scvBytes(hexToBytes(q.requestId))]);
  }
}

/** Names of the fields where chain state differs from the quote (empty when it matches). */
export function compareToQuote(e: EscrowState, q: Quote): string[] {
  const diffs: string[] = [];
  if (e.requestId !== q.requestId) diffs.push('requestId');
  if (e.payer !== q.payer) diffs.push('payer');
  if (e.seller !== q.seller) diffs.push('seller');
  if (e.asset !== q.asset) diffs.push('asset');
  if (e.amount !== q.amount) diffs.push('amount');
  if (e.deadline !== q.deadline) diffs.push('deadline');
  return diffs;
}
