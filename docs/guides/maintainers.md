# Guide for maintainers and contributors

This page is the working agreement for people who change Recourse: how to pick up an issue, what a good pull request contains, how issues are created and triaged, how the two repositories are kept in step, and what a release involves. The mechanics (setup, CI, tests, vectors) have their own pages in the [developer guide](../developer/setup.md).

## Getting started as a contributor

1. Pick an issue from [Wave issues](../wave-issues.md) (or the repository's GitHub issues, which are created from that file). Each has context, affected files, acceptance criteria and a test command, sized for one contributor in a week.
2. Fork and branch from `main`.
3. Set up: `npm ci`, then `npm run typecheck && npm run lint && npm test && npm run build` should pass untouched. See [setup](../developer/setup.md).
4. Make the change in small, focused commits using Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `ci:`).
5. Run the full check again. Run `npm run example:demo` if you touched reconciliation.
6. Open a pull request whose description says `Closes #<issue>` and states what you ran. Credit only people who contributed to the change.

Never commit keys, seed phrases or `.env` files. Testnet and local networks only.

## What a good change contains

| Always | When it applies |
|---|---|
| A test that fails without the change | Any behaviour change or bug fix |
| Updated docs pages and links | Any change to an export, route, state, error, option or script |
| A `CHANGELOG.md` entry under `Unreleased` | Any user-visible change |
| Updated README sections | Anything that changes install, quick start, API table, configuration, guarantees or limits |
| New shared vectors and the matching contract change | Anything touching how the escrow is encoded or keyed |
| A line in the test list of [testing and CI](../developer/testing-and-ci.md) | A new test file |

Public text stays factual. State limits plainly and avoid claims the tests do not back. If the docs and the code disagree, fix the docs in the same pull request or open an issue for the code.

## Reviewing a pull request

- Does it keep the invariants? Never start a job without a matching escrow; never submit a transaction whose outcome might be unknown; never log signed XDR, quotes' resource labels, secrets or keys; the library never reads environment variables.
- Does the test cover both sides of the boundary (before, at and after a deadline; success and failure)?
- Does it keep `JobStore.claimHandlerStart` atomic for every store, including new ones?
- Does it change the public exports? Then the [library reference](../reference/library.md) and changelog must change too.
- Does it need a coordinated contract change? Then there must be a linked pull request in `recourse-contract`.

## The two repositories

| | recourse-contract | recourse-middleware |
|---|---|---|
| Language | Rust, `soroban-sdk` 30.0.0 | TypeScript, `@stellar/stellar-sdk` 17.5.0 |
| Checks | `cargo fmt`, `cargo clippy`, `cargo test`, `stellar contract build` | `tsc --noEmit`, `eslint`, `vitest`, `tsc` build, `example:demo` |
| Shared artifact | `tests/fixtures/vectors.json` | `test/vectors.json` (identical copy) |
| Docs | GitBook site from `docs/` | GitBook site from `docs/` |
| Issues source | `docs/wave-issues.md` | `docs/wave-issues.md` |

A change to the contract's stored value or key changes both. See [shared vectors](../developer/vectors.md).

## Issues and Wave

`docs/wave-issues.md` is the source of the starter issues. Its layout is machine-read by `scripts/create-issues.sh`:

- one `## ` section per issue, with a commit-style title;
- the lines `- Complexity: Trivial|Medium|High` and `- Type: <kind>`;
- the headings `### Summary`, `### Acceptance Criteria` and `### Tech Stack` exactly.

Do not change those headings or the front matter structure. The script creates labels (`complexity:*`, `type:*`) and one issue per section, skips titles that already exist, and `--dry-run` prints what it would do without calling GitHub. Complexity maps to points: Trivial 100, Medium 150, High 200. Scope each issue so that a contributor can finish and verify it within a week: context, affected files, acceptance criteria and a test command.

Follow the Drips maintainer guide and Wave terms when describing participation and assigning work. A pull request must say `Closes #<issue>` so points are tracked.

## Releasing

The project has no tagged release yet. When you cut one, follow [Release checklist](../developer/release.md). In short: green CI on `main`, version bumped in `package.json` and the contract's `Cargo.toml` (compatible pair), changelogs updated, vectors identical, docs and README verified, tag and release notes naming the compatible contract version and the testnet status.

## Documentation upkeep

- Every page must be listed in `docs/SUMMARY.md`, and every relative link must resolve.
- Commands in docs must be real script names (`npm run typecheck`, `lint`, `test`, `build`, `example`, `example:demo`) or real tool invocations.
- Numbers in worked examples must come from running the code or tests. If you change behaviour, re-run and update them. The scratch scripts used to capture the numbers on [concepts](../concepts.md) call `Recourse` and its `handler()` with fixed identities and a fixed clock, the same way the tests do.
- `.gitbook.yaml` sets the root to `./docs/`. Files outside `docs/` cannot be linked relatively from GitBook; use full GitHub URLs for them.
