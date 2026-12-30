# Architecture

```
buyer -> POST /quote ------------------> Recourse (quote, idempotent)
buyer <- unsigned open <---------------- EscrowTxBuilder
buyer signs, POST /submit -------------> check tx == quote, store hash, Submitter -> Stellar RPC
                                          ChainReader.getEscrow -> matches quote? -> JobRunner.start (once)
buyer -> release (before deadline)  or  anyone -> refund (at/after deadline) -> Recourse contract
```

Shared encoding vectors (`test/vectors.json`, copied from the contract's `tests/fixtures/vectors.json`) pin the XDR of the stored
escrow and its storage key. Regenerate them with `UPDATE_VECTORS=1 cargo test --test vectors` in the contract repo and copy the file.
