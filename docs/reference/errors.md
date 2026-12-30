# Errors

| Code | Contract error | Meaning |
|---|---|---|
| 1 | `WrongAsset` | The asset is not the one this deployment accepts |
| 2 | `InvalidAmount` | Amount must be positive |
| 3 | `InvalidDeadline` | Deadline must be after the current ledger time |
| 4 | `DuplicateRequest` | An escrow already exists for this request id, in any state |
| 5 | `NotFound` | No escrow for this request id |
| 6 | `NotFunded` | The escrow is already Released or Refunded |
| 7 | `DeadlinePassed` | `release` at or after the deadline |
| 8 | `DeadlineNotReached` | `refund` before the deadline |
| 9 | `SamePayerAndSeller` | Payer and seller must differ |
| 10 | `SellerIsContract` | The seller cannot be the escrow contract |
| 11 | `NotInitialized` | No asset configured; the constructor did not run |

Middleware errors are returned as `{ error, message }` with a `code` such as `already_submitted`, `quote_mismatch` or `bad_transaction`.
