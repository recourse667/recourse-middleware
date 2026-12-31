# Contributing

Contributions are welcome through pull requests on [recourse667/recourse-middleware](https://github.com/recourse667/recourse-middleware).

## Workflow

1. Fork the repository and branch from `main`.
2. Make small, focused commits using Conventional Commits: `feat:`, `fix:`, `test:`, `docs:`, `ci:`.
3. Before opening a pull request, run the checks CI runs:
   ```sh
   npm run typecheck && npm run lint && npm test && npm run build
   ```
   and `npm run example:demo` if you changed reconciliation.
4. Put `Closes #<issue>` in the pull request description so Wave points are tracked. Credit only people who contributed to the change.
5. Never commit keys, seed phrases or `.env` files. Use testnet and local networks only.

## Where to start

Open starter issues, each sized for one contributor in a one-week Wave, are in [Wave issues](../wave-issues.md) with context, affected files, acceptance criteria and a test command. The [maintainer and contributor guide](../guides/maintainers.md) explains review expectations; the [developer guide](../developer/setup.md) covers setup, tests, CI and how to add a feature.

## Documentation changes

This folder is published as a GitBook site (`.gitbook.yaml` sets the root to `./docs/`). Every page must be listed in `SUMMARY.md` and every relative link must resolve. Update the docs in the same pull request as the code. See [adding a feature](../developer/adding-a-feature.md) for which pages change with which code.

The repository's `CONTRIBUTING.md` is the canonical short version of this page.
