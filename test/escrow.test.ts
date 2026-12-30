import { Account, Address, scValToNative, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { EscrowTxBuilder, escrowLedgerKey, type RpcServerLike } from '../src/index.js';
import { CONTRACT, NETWORK, payerKp, quoteReq, rig } from './helpers.js';

describe('EscrowTxBuilder', () => {
  it('encodes open with the exact quoted tuple', async () => {
    const r = rig();
    const q = await r.svc.quote(quoteReq);
    const server = {
      getAccount: async () => new Account(payerKp.publicKey(), '5'),
      prepareTransaction: async (tx: unknown) => tx,
    } as unknown as RpcServerLike;
    const txXdr = await new EscrowTxBuilder(server, NETWORK).prepareOpen(q);
    const { TransactionBuilder, scValToNative } = await import('@stellar/stellar-sdk');
    const tx = TransactionBuilder.fromXDR(txXdr, NETWORK);
    const op = tx.operations[0]!;
    expect(op.type).toBe('invokeHostFunction');
    if (op.type !== 'invokeHostFunction') throw new Error('unreachable');
    expect(op.func.type).toBe('hostFunctionTypeInvokeContract');
    if (op.func.type !== 'hostFunctionTypeInvokeContract') throw new Error('unreachable');
    const inv = op.func.invokeContract;
    expect(String(inv.functionName)).toBe('open');
    expect(Address.fromScAddress(inv.contractAddress).toString()).toBe(CONTRACT);
    const args = inv.args.map((a: xdr.ScVal) => scValToNative(a));
    expect(Buffer.from(args[0] as Uint8Array).toString('hex')).toBe(q.requestId);
    expect(args.slice(1, 4).map(String)).toEqual([q.payer, q.seller, q.asset]);
    expect(args[4]).toBe(BigInt(q.amount));
    expect(args[5]).toBe(BigInt(q.deadline));
  });

  it('builds the persistent ledger key the contract uses', () => {
    const key = escrowLedgerKey(CONTRACT, 'ab'.repeat(32));
    expect(key.type).toBe('contractData');
    if (key.type !== 'contractData') throw new Error('unreachable');
    const cd = key.contractData;
    expect(cd.durability.name).toBe('persistent');
    expect(cd.key.type).toBe('scvVec');
    if (cd.key.type !== 'scvVec') throw new Error('unreachable');
    const native = scValToNative(cd.key) as [string, Uint8Array];
    expect(native[0]).toBe('Escrow');
    expect(Buffer.from(native[1]).toString('hex')).toBe('ab'.repeat(32));
  });
});
