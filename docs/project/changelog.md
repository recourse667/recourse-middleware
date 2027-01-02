# Changelog

All notable changes follow [Keep a Changelog](https://keepachangelog.com) and [Semantic Versioning](https://semver.org). The canonical file is `CHANGELOG.md` in the repository root; this page mirrors it.

## [Unreleased]

### Added
- GitBook documentation in `docs/`: concepts, quick start, guides for each reader, full reference, threat model and developer guide.
- Documentation sites for the project and for this repository, linked from the README.
- Two Wave issues: job failure reporting and keyed request IDs.

## [0.1.0] - 2026-12-30

### Added
- Idempotent quotes with stable request IDs.
- Unsigned `open`, `release` and `refund` transaction preparation.
- Chain reconciliation, write-ahead submission and at-most-once job start.
- In-memory and JSON file job stores, Fetch-style routes, `guard`, and a `node:http` adapter.
- Offline demo of the accepted and timed-out paths, and a testnet example server.

[Unreleased]: https://github.com/recourse667/recourse-middleware/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/recourse667/recourse-middleware/releases/tag/v0.1.0
