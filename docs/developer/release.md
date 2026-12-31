# Release checklist

The project has not published a release yet. `0.1.0` is the version in `package.json` and in the contract's `Cargo.toml`. The package is not published to npm. When a release is cut, work through this list in both repositories.

## Before the release

- [ ] `main` is green on CI in both repositories (middleware: `test (22)` and `test (24)`; contract: `test`).
- [ ] Middleware: `npm ci && npm run typecheck && npm run lint && npm test && npm run build && npm run example:demo` pass locally on a clean checkout.
- [ ] Contract: `cargo fmt --all -- --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked` and `stellar contract build --locked --optimize=false` pass.
- [ ] `test/vectors.json` and the contract's `tests/fixtures/vectors.json` are byte-identical (`cmp`).
- [ ] The documented ABI pairing is right: the middleware release names the contract version it targets, and vice versa.
- [ ] If the contract is deployed for the release, record network (testnet only), contract ID, asset and Wasm hash in the release notes. Do not deploy to mainnet while the project is unaudited.

## Version and changelog

- [ ] `package.json` `version` and the contract's `Cargo.toml` `version` updated according to semantic versioning (pre-1.0: breaking changes bump the minor version).
- [ ] `CHANGELOG.md` in each repository: move `Unreleased` under the new version and date. Call out breaking changes to the HTTP API, library exports, quote format (`QUOTE_VERSION`), event payloads (`EVENT_VERSION`) and the stored contract shape.
- [ ] The changelog page in `docs/project/changelog.md` mirrors the root file.
- [ ] `package-lock.json` and `Cargo.lock` are committed and current.

## Documentation

- [ ] README "verified" statements match what was actually run, with dates. State plainly what was not run (live network, archival and restoration, resource costs).
- [ ] [Compatibility](../reference/compatibility.md) lists the exact versions of the release.
- [ ] Quick start output blocks re-captured if commands or output changed.
- [ ] Worked numbers re-captured if behaviour changed.
- [ ] `docs/SUMMARY.md` lists every page; relative links all resolve; no file outside `docs/` is linked relatively.
- [ ] `.gitbook.yaml` still points to `./docs/` and the GitBook site builds.
- [ ] `docs/wave-issues.md` keeps the structure `scripts/create-issues.sh` parses; run `scripts/create-issues.sh --dry-run` to check.

## Packaging (middleware)

- [ ] `npm run build` produces `dist/`; `npm pack --dry-run` lists only `dist/`, `README.md`, `LICENSE` and `package.json` (19 files at 0.1.0).
- [ ] If publishing to a registry becomes a goal, decide the package name and access first. This is not done today.

## Publishing

- [ ] Tag `vX.Y.Z` in each repository after merging the version commits.
- [ ] Release notes: summary, compatible counterpart version, network status (testnet, which runs were done), known limitations, upgrade notes.
- [ ] Security contact and status line (`pre-1.0, unaudited`) are accurate.

## After the release

- [ ] Triage new issues; keep each Wave issue scoped to one contributor and one week, with context, affected code, acceptance criteria and a test command.
- [ ] Update `docs/wave-issues.md` and re-run `scripts/create-issues.sh` (it skips titles that already exist).
