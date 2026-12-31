# Glossary

| Term | Definition |
|---|---|
| **Accept** | The buyer's decision that the job's result is good. On chain it is the contract's `release`. In the HTTP API the action is named `accept`; in the library it is `prepareAccept`. |
| **Archived entry** | A persistent ledger entry whose time to live has lapsed. Its contents are kept but it must be restored before use. `RpcChainReader.getEscrow` returns `null` for it. |
| **Asset** | The one SEP-41 token contract an escrow deployment accepts. Fixed at deployment. |
| **Base units** | The smallest indivisible unit of an asset, as an integer. 7 decimal places for classic assets and native XLM wrapped as Stellar Asset Contracts. |
| **Buyer** | The party that pays for a job. In contract terms, the payer. |
| **Chain reader** | The `ChainReader` interface: network passphrase, escrow lookup and transaction lookup. `RpcChainReader` is the RPC implementation. |
| **Confirmed** | Phase meaning the escrow exists on chain and every quoted field matches. |
| **Deadline** | Unix seconds. `release` is allowed strictly before it, `refund` at or after it. Set by the first quote: first-quote time plus `jobTimeoutSeconds`. |
| **Escrow** | The on-chain record that binds payer, seller, asset, amount and deadline to a request ID, with a status of `Funded`, `Released` or `Refunded`. |
| **Escrow contract** | The Soroban contract in [recourse-contract](https://github.com/recourse667/recourse-contract). One deployment per asset. |
| **Fingerprint** | SHA-256 over `[payer, resource, amount, seller]`, stored with a quote. Used to reject an idempotency key reused with different inputs. |
| **Guard** | `Recourse.guard(request)`: a one-call gate for a paid route. Answers 402 with a quote until the escrow is confirmed. |
| **Handler** | Your job code, run through the `JobRunner`. "Handler start" means `runner.start(...)`. |
| **Idempotency key** | A client-chosen string that identifies one purchase. The request ID is derived from it. Sent as `idempotencyKey` in the quote body or the `x-idempotency-key` header. |
| **Job runner** | The `JobRunner` interface you implement: `start({ requestId, quote })` and `status(requestId)`. |
| **Job store** | The `JobStore` interface that persists job records and provides the atomic `claimHandlerStart`. |
| **Ledger time** | The close time (Unix seconds) of the ledger that contains a transaction. The contract's only clock. |
| **Mismatch** | State reached when an on-chain escrow exists for the request ID but differs from the quote. The job never runs. |
| **Network passphrase** | The string that identifies a Stellar network and is part of every transaction signature. Testnet: `Test SDF Network ; September 2015`. |
| **Payer** | The address that funds the escrow and may release it. A classic `G...` address in the middleware. |
| **Phase** | Coarse class of a job state: `queued`, `unknown`, `confirmed`, `terminal`. |
| **Prepare** | Build an unsigned, simulated transaction for the buyer or relayer to sign. |
| **Quote** | The fixed terms for one request: network, contract, asset, amount, seller, payer, deadline, request ID and a plain-language `terms` sentence. |
| **Reconcile** | Bring stored job state in line with the chain. Safe to call at any time, repeatedly. Every status read does it. |
| **Refund** | The contract call that pays the stored payer at or after the deadline. Anyone can send it. |
| **Refundable** | Flag on a status report: the deadline has passed and the escrow is still `Funded`. |
| **Relayer** | The account that signs and pays the fee for a `refund` transaction. |
| **Release** | The contract call, authorized by the payer, that pays the seller before the deadline. |
| **Request ID** | 64 hex characters (32 bytes) naming one escrow. Derived from the idempotency key. |
| **Resource label** | The free-text `resource` of a quote request, such as `POST /export`. Part of the fingerprint. Never logged. |
| **RPC** | Stellar RPC, the JSON-RPC service the middleware uses to simulate, send and read. |
| **Seller** | The party paid on release. Chosen by your `price` function. |
| **Signer** | `Signer` interface for signing transaction XDR. Exported for integrators; the library never calls it, because the buyer signs. |
| **State** | One of the ten job states, from `quoted` to `expired`. |
| **Submitter** | The `Submitter` interface that sends an already signed transaction. Separate from signing on purpose. |
| **TTL** | Time to live in ledgers of a ledger entry. |
| **Unknown** | Phase `unknown` (state `submitted`): a transaction was handed to the network and its result is not yet known. |
| **Write-ahead** | Storing the transaction hash before submitting, so that a crash during submission can never lose track of what may have been sent. |
