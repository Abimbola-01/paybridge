# PayBridge database

SQLite, using Node's built-in `node:sqlite` module (needs Node 22.13 or newer; Node still labels it experimental). No extra dependency.
File: `backend/data/paybridge.db` (ignored by Git, created readable by the owner only). Override with `DATABASE_PATH`.

### Hosted database (Turso)
If `TURSO_DATABASE_URL` is set and `DATABASE_PATH` is empty, the same SQL runs on a Turso database over HTTPS
(driver: `@tursodatabase/serverless`). `TURSO_AUTH_TOKEN` authenticates the connection. Check it with `npm run check:database`.
The store functions are async in both cases. Records in the local file are not copied to Turso.

## Table: transactions

| Column | Meaning |
|---|---|
| reference | Primary key, so duplicates are impossible |
| idempotency_key | Unique; recognises a retried request even after a restart |
| customer_name, customer_email | Customer details |
| amount_kobo, currency | What we asked Paystack to charge |
| status | initialized, paid, failed, abandoned, pending, reversed, unknown |
| authorization_url | Hosted checkout link |
| created_at, updated_at, last_checked_at, paid_at | UTC timestamps |
| paid_via | verify or webhook, whichever confirmed first |
| flag | `mismatch` if Paystack's details disagreed with ours |

## Flow
1. Initialise: save the row, call Paystack, save the checkout link.
2. Verify: read the row, ask Paystack, compare, update.
3. Webhook: check the signature, compare with the row, update.

A paid row is never changed again.

## Decisions and limits
- The row is saved before calling Paystack, so a database failure never leaves an untracked checkout.
- Local `node:sqlite` is synchronous and Turso adds a network round trip per query: both fine for a demo.
- If Turso is unreachable, the app will not start; while running, requests needing the database answer 500.
- Webhook event memory is still in RAM. After a restart a repeat is answered `already_paid`.
- A reversal after `paid` is not recorded.
- `GET /api/transactions/:reference` is not implemented (it would need access control).
- Names and emails are stored unencrypted; the file permission (0600) is the only protection. See `docs/SECURITY.md`.
- Hosts with temporary disks (such as Render's free plan) lose a local file, so production requires Turso.
- The dashboard (`GET /api/dashboard`) reads this table behind a password. Totals are computed in SQL, in kobo.
