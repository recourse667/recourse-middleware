# Compatibility matrix

Versions come from `package.json`, `package-lock.json`, the installed packages' own manifests, and the CI workflows of `recourse-middleware` 0.1.0 and `recourse-contract` 0.1.0. Nothing here is a range the project has not exercised.

## Middleware (TypeScript)

| Component | Version | Source / note |
|---|---|---|
| `@recourse667/recourse-middleware` | 0.1.0, not published to npm | `package.json` |
| License | Apache-2.0 | `package.json`, `LICENSE` |
| Module system | ESM only (`"type": "module"`), export map `.` with `types` and `import` | `package.json` |
| Node.js | 22.12.0 or later (`engines`). CI matrix: 22 and 24 | `package.json`, `ci.yml`. Documentation run: 24.15.0 |
| `@stellar/stellar-sdk` | 17.5.0 (exact, runtime dependency; requires Node 22.12.0 or later itself) | `package.json` |
| TypeScript | 6.0.3 | devDependency |
| Target and module | ES2023, NodeNext, strict, `noUncheckedIndexedAccess` | `tsconfig.json` |
| vitest | 5.1.2 | devDependency |
| eslint | 10.16.0 with `@eslint/js` 10.0.1 and `typescript-eslint` 8.74.0 | devDependencies |
| tsx | 4.23.15 (runs the examples) | devDependency |
| `@types/node` | 26.6.11 | devDependency |
| Lockfile | npm `lockfileVersion` 3, installed with `npm ci` in CI | `package-lock.json` |
| Published artifact | `dist/` only (`files: ["dist"]`), 19 files in `npm pack` including README, LICENSE, `package.json` | `npm pack --dry-run` |

## Contract (Rust)

| Component | Version | Source / note |
|---|---|---|
| `recourse-contract` | 0.1.0 (`publish = false`) | `Cargo.toml` |
| `soroban-sdk` | 30.0.0 | `Cargo.toml`, `Cargo.lock` |
| `soroban-env-host` | 30.0.1 | `Cargo.lock` |
| Minimum Rust | 1.91.0 | `rust-version` of `soroban-sdk` 30.0.0 |
| Wasm target | `wasm32v1-none` | CI, `examples/testnet.sh` |
| stellar-cli for Wasm builds | 30.0.0 or later; CI uses 30.0.1 | `soroban-sdk` build check, `ci.yml` |

## Which versions work together

| Middleware | Contract ABI | Notes |
|---|---|---|
| 0.1.0 | `recourse-contract` 0.1.0 | The middleware encodes `open`, `release` and `refund` with the six-argument `open`, 32-byte request IDs, `i128` amounts, `u64` deadlines; and decodes the `Escrow` map with `status` as `u32`. The shared vectors in `test/vectors.json` and the contract's `tests/fixtures/vectors.json` must be byte-identical |

There is one pairing so far. Once releases exist, each release's notes will name the compatible counterpart.

## Networks

| Network | Status |
|---|---|
| Mocked RPC in the test suite | all 29 tests |
| Offline demo (`npm run example:demo`) | runs the real `Recourse` class against an in-memory chain model |
| Stellar testnet | the contract has one recorded run (2026-12-27, native XLM Stellar Asset Contract: `open` then `release`, and a relayed refund). The middleware has not been run against a live network, and the example server's testnet flow has not been run end to end |
| Local Quickstart network | not exercised |
| Mainnet | not supported: unaudited |

The network passphrase is checked at runtime against the RPC server, so a mismatched configuration fails closed.

## Stellar protocol and tooling

| Item | Status |
|---|---|
| Soroban SDK generation | 30 (the contract's `soroban-sdk` major version). Confirm that your target network's protocol version accepts it before deploying |
| Automatic restoration of archived entries inside `InvokeHostFunction` (Protocol 23, CAP-0066) | assumed by the recovery procedure; not exercised on a live network |
| Muxed addresses (`M...`, `W...`) | not handled: the middleware accepts classic `G...` payers only |
| x402 facilitators | not used; Recourse is a separate scheme |
| Stellar RPC methods used | `getNetwork`, `getAccount` (via the SDK), `simulateTransaction` (via `prepareTransaction`), `sendTransaction`, `getTransaction`, `getLedgerEntries` |

## Asset compatibility

| Asset | Works | Caveat |
|---|---|---|
| Native XLM through its Stellar Asset Contract | yes (used in the contract's testnet run) | |
| Other Stellar Asset Contracts | yes | The seller needs a trustline to receive; issuer flags (revocable, clawback) let an issuer freeze or claw back custody |
| Standard SEP-41 token | yes | Must move exactly `amount` or fail |
| Fee-on-transfer, rebasing, non-standard | no | Accounting assumptions break |

## Client environments

The routes use the standard Fetch API objects (`Request`, `Response`, `Headers`) available in Node 22 and in other runtimes, so `handler()` and `guard()` can run anywhere those exist. The `RpcChainReader`, `RpcSubmitter` and `EscrowTxBuilder` depend on `@stellar/stellar-sdk`, `JsonFileJobStore` on `node:fs`, and `requestIdFor` on `node:crypto`, so the library as a whole needs a Node-compatible runtime.
