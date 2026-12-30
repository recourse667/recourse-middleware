# Reviewers and integrators

- The contract has no admin and no upgrade entry point. Payer, seller, amount and deadline cannot change after `open`.
- `open` needs the payer's authorization for the exact arguments; `release` needs the payer; `refund` needs nobody and always pays the stored payer.
- Records are never deleted, so each escrow is also the uniqueness marker for its request id, including after restoration.
- Token transfers that fail revert the whole call and leave state unchanged.
- Fee-on-transfer and rebasing tokens are not supported. A Stellar Asset Contract issuer with clawback or freeze flags can still affect the contract's balance.
- Archival and restoration have not been exercised against a live network.
