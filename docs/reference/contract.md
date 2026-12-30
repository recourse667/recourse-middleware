# Contract reference

| Function | Auth | When | Effect |
|---|---|---|---|
| `__constructor(asset)` | deployer | deploy | Fixes the one SEP-41 asset |
| `open(request_id, payer, seller, asset, amount, deadline)` | payer | deadline in the future | Moves `amount` into custody, status Funded |
| `get(request_id)` | none | any time | Returns the escrow |
| `release(request_id)` | payer | ledger time before the deadline | Pays the seller, status Released |
| `refund(request_id)` | none | at or after the deadline | Pays the payer, status Refunded |
| `bump(request_id)` | none | any time | Extends the TTL of the record and instance |

Events carry topics `["recourse", name, request_id]` and a map with `version = 1`: `opened`, `released`, `refunded`.
Full details, storage and TTL notes: the [contract README](https://github.com/recourse667/recourse-contract#readme).
