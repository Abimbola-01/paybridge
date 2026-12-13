# PayBridge technical report

## Summary

PayBridge is a merchant payment demo built on the **Paystack API in test mode**. A customer enters name, email and amount, pays on Paystack's hosted page, and PayBridge confirms the result from its own server before recording it. It is not a Paga integration and no real money moves.

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|1 payment details| S[Express server]
    S -->|2 initialise, secret key| P[Paystack API]
    B -->|3 pays| C[Paystack checkout]
    P -->|4 signed webhook| S
    B -->|5 ask status| S
    S -->|6 verify| P
    S <--> D[(SQLite or Turso)]
    M[Merchant dashboard] -->|password| S
```

Steps 4 and 5 are independent: either may happen first, and both lead to the same checks.

| Layer | Folder | Job |
|---|---|---|
| Frontend | `frontend/` | Forms and result pages; holds no secrets |
| Routes | `backend/routes/` | Map method and URL to handlers |
| Middleware | `backend/middleware/` | Validation, password, rate limits, headers, errors |
| Controllers | `backend/controllers/` | Request logic |
| Services | `backend/services/` | Paystack calls, verification, webhooks, records |
| Database | `backend/database/` | Local SQLite or hosted Turso behind one interface |

## Key decisions

| Decision | Reason | Trade-off |
|---|---|---|
| Hosted checkout | Card details never reach PayBridge | Less control over the payment page |
| Save record before calling Paystack | No checkout exists without a record | Failed attempts remain as "Pending" |
| Store money as whole kobo | Avoids decimal rounding errors | Convert for display |
| Verify on the server | Browser data can be forged | An extra API call |
| Mandatory `Idempotency-Key` | Retries do not create duplicate payments | Clients must generate and reuse a key |
| Signed webhooks on raw bytes | Proves origin and integrity | Webhook route must run before JSON parsing |
| Never change a paid record | Safe against repeats and races | Later reversals are not recorded |
| Turso when deployed | The free host discards local files | Network delay per query |

## Data

One table, `transactions`, keyed by `reference`, with a unique `idempotency_key`, amount in kobo, currency, status, timestamps, `paid_via` (verify or webhook) and a mismatch `flag`. See `docs/DATABASE.md`.

## Security

Secrets come from environment variables; live keys are refused; input is validated on the server; SQL uses placeholders; the dashboard needs a password with failed attempts limited; helmet headers, same-origin CORS, rate limits and redacted logs are applied. See `docs/SECURITY.md`.

## Testing and deployment

140 automated tests, plus live tests E1 to E12 (see `docs/QA-REPORT.md`). Deployed on Render with Turso (see `docs/DEPLOYMENT.md`). The API is described in the README and in the Postman collection (`docs/POSTMAN.md`).

## Before real use

Individual user accounts, handling of fees, reversals and refunds, a sweep of stale pending payments, data protection for customer details, monitoring, an independent security review and the provider's go-live approval.
