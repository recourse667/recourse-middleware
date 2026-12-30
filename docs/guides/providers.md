# Service providers: add escrow to a paid route

1. Deploy `recourse-contract` with the SEP-41 asset you accept (one asset per deployment).
2. Create a `Recourse` instance with your network, contract ids, a `price` function, a job store and a `JobRunner`.
3. Call `recourse.guard(request)` at the top of the paid route. It answers `402` with a quote until the escrow is confirmed.
4. Use the request id as the deduplication key inside your runner.

The server never holds payer keys: the buyer signs the `open` transaction. Add authentication and rate limiting in front of the routes.
`JsonFileJobStore` is for one process; use a database-backed `JobStore` for several (a Wave issue).
