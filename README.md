# PayBridge – Merchant Payment Integration Demo

PayBridge shows how a merchant website takes an online payment through a payment provider's API: create a
payment on the server, send the customer to a hosted checkout, then confirm the result before trusting it.
It is a learning and portfolio project built on the **Paystack API in test mode**.

**Live demo:** https://paybridge-demo-neyg.onrender.com (test mode; the first load may be slow)

> **This is not a Paga integration.** No real money moves, and it must not be used to take real payments.

## Screenshots

| Payment form | Merchant dashboard (made-up demo data) |
| --- | --- |
| ![Payment form](docs/screenshots/payment-form.png) | ![Merchant dashboard](docs/screenshots/dashboard.png) |

## Features

- Payment form validated in the browser and again on the server
- Hosted Paystack checkout, so card details never touch PayBridge
- Server-side verification of status, amount, currency and reference
- Signed webhooks with duplicate-safe processing
- SQLite storage; a paid record is never changed again
- Password-protected dashboard with totals, search and status filter
- Mandatory `Idempotency-Key`, rate limits, security headers, restricted CORS, redacted logs
- Automated tests and a Postman collection

## Technology

| Part | Used for |
| --- | --- |
| HTML, CSS, JavaScript | Payment form, return pages and dashboard (no framework) |
| Node.js, Express 5 | Backend API |
| Axios | HTTP calls from the backend to Paystack |
| dotenv | Loads private settings from `.env` |
| helmet, cors, express-rate-limit | Security headers, cross-origin rules, request limits |
| SQLite (`node:sqlite`) | Transaction records |
| Paystack API (test mode) | Checkout, verification, webhooks |
| Postman, Git, GitHub | API testing and version control |

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|JSON over HTTP| E[Express backend]
    B -->|enters card details| C[Paystack hosted checkout]
    E -->|secret key| P[Paystack API]
    P -->|signed webhook| E
    E --> D[("SQLite (local) or Turso (deployed)")]
    M[Merchant dashboard] -->|Bearer password| E
```

The backend is layered: **routes** map URLs, **middleware** checks requests, **controllers** handle them,
**services** hold the Paystack, database and verification logic.

## Payment flow

```mermaid
sequenceDiagram
    participant C as Customer
    participant S as PayBridge server
    participant P as Paystack
    C->>S: POST /api/payments/initialize
    S->>S: validate, convert to kobo, save record
    S->>P: initialize transaction (secret key)
    P-->>S: checkout URL
    S-->>C: reference and authorizationUrl
    C->>P: pay on Paystack's page
    P-->>C: redirect to /payment-complete.html
    C->>S: GET /api/payments/verify/:reference
    S->>P: verify transaction (skipped if already paid)
    P-->>S: status, amount, currency
    S-->>C: outcome
    P->>S: POST /api/webhooks/paystack (independent of the browser)
    S->>S: check signature, compare, update record
```

The webhook can arrive before or after the redirect. Whichever confirms first marks the record paid.

## Getting started

You need Node.js 22.13 or newer (developed on Node 24) and a Paystack account in **Test mode**.

```bash
git clone https://github.com/Abimbola-01/paybridge.git
cd paybridge
npm install
cp .env.example .env      # then set PAYSTACK_SECRET_KEY and DASHBOARD_PASSWORD
npm run check:paystack    # checks the key without printing it
npm run dev
```

Open http://localhost:3000 for the payment form and http://localhost:3000/dashboard.html for the dashboard.
Restart the server after editing `.env`.

## Configuration

Settings come from `.env` (see `.env.example`).

| Variable              | Required | Meaning                                                                                                                                     |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `PAYSTACK_SECRET_KEY` | Yes      | Paystack **test** secret key (`sk_test_...`). Backend only. Live keys are refused.                                                          |
| `PORT`                | No       | Port the server listens on (default `3000`).                                                                                                |
| `APP_BASE_URL`        | No       | Public address of this app, used for the checkout return pages. Default `http://localhost:<PORT>`. Set to your https address when deployed. |
| `CORS_ORIGIN`         | No       | Comma-separated exact origins allowed to call the API from a browser. Empty (default) = same-origin only. `*` is refused.                  |
| `PAYSTACK_WEBHOOK_SECRET` | Recommended | Webhook signing secret (`whsec_...`). Required in production.                                                                           |
| `DATABASE_PATH`       | No       | SQLite file (default `backend/data/paybridge.db`).                                                                                          |
| `TURSO_DATABASE_URL`  | Deployed | Hosted Turso database address. Used only when `DATABASE_PATH` is empty.                                                                     |
| `TURSO_AUTH_TOKEN`    | Deployed | Token for that database. Keep it private.                                                                                                   |
| `TRUST_PROXY`         | No       | Number of reverse proxies in front of the app (default `0`; `1` behind a single tunnel, `3` on Render) so rate limits see real client addresses. |
| `NODE_ENV`            | No       | `production` makes the server refuse to start with an unsafe setup.                                                                         |
| `DASHBOARD_PASSWORD`  | For the dashboard | At least 12 characters. Without it the dashboard refuses all requests; in production the server will not start without it. |

## API

Success and error responses share one shape:

```json
{ "success": true, "message": "...", "data": {} }
{ "success": false, "error": { "code": "...", "message": "...", "details": [] } }
```

`details` appears on validation errors.

| Method | Path | Description | Protection |
| --- | --- | --- | --- |
| GET | `/api/health` | Status, timestamp and uptime | None |
| POST | `/api/payments/initialize` | Creates a checkout | Validation, `Idempotency-Key` |
| GET | `/api/payments/verify/:reference` | Verifies a payment | Known references only |
| POST | `/api/webhooks/paystack` | Receives Paystack events | HMAC-SHA512 signature |
| GET | `/api/dashboard` | Totals and transactions | Bearer password |
| GET | `/api/transactions/:reference` | **Placeholder, returns 501** | Validation only |

Pages served by the same server: `/`, `/payment-complete.html`, `/payment-cancelled.html`, `/dashboard.html`.

### `POST /api/payments/initialize`

Request body (JSON):

| Field    | Type   | Rules                                                                                                      |
| -------- | ------ | ---------------------------------------------------------------------------------------------------------- |
| `name`   | string | 2 to 100 characters                                                                                        |
| `email`  | string | A valid email address                                                                                      |
| `amount` | number | Naira (not kobo), between 100 and 1,000,000, at most 2 decimal places. Must be a JSON number, not a string |

**Required header:** `Idempotency-Key` (8 to 64 characters: letters, numbers, hyphen, underscore). Use a new unique value for each payment attempt (for example a UUID). A request without it is refused with `400`.

Example:

    curl -X POST http://localhost:3000/api/payments/initialize \
      -H 'Content-Type: application/json' \
      -H "Idempotency-Key: $(uuidgen)" \
      -d '{"name":"Ada Obi","email":"ada@example.com","amount":1500.50}'

Success (HTTP 201):

    {
      "success": true,
      "message": "Payment initialised. Redirect the customer to authorizationUrl.",
      "data": {
        "reference": "PB-MXACBKW5-63F978B41273",
        "authorizationUrl": "https://checkout.paystack.com/xxxxxxxxxx"
      }
    }

The amount is converted to kobo (the smallest unit Paystack uses; 1 naira = 100 kobo) by the backend.
The ₦100 to ₦1,000,000 range is PayBridge's own demo limit, not a Paystack rule.

### `GET /api/payments/verify/:reference`

Success (200): `data` holds `reference`, `verified`, `outcome`, `amount` (naira), `currency` and `paidAt`.
`outcome` is `verified`, `failed`, `abandoned`, `pending`, `reversed` or `unknown`.
**Only `verified: true` means paid.** A 200 response alone does not.

### `POST /api/webhooks/paystack`

With `PAYSTACK_WEBHOOK_SECRET` set, the `Paystack-Signature` header is required (timestamped, replay
protected). Without it, the legacy `x-paystack-signature` header is checked using the secret key.
The signature is computed over the raw request bytes. Only `charge.success` changes a record.
A valid event returns 200 with `data.result`: `processed`, `already_paid`, `duplicate`, `ignored` or `mismatch`.

### `GET /api/dashboard?status=&search=`

Header: `Authorization: Bearer <DASHBOARD_PASSWORD>`. `status` is `all`, `successful`, `pending`, `failed`
or `not_completed`; `search` matches name, email or reference. Returns `summary`, `matching`, `limit`,
up to 100 `transactions` and `generatedAt`. Amounts are in kobo.

### Error codes

| HTTP          | `error.code`             | Meaning                                                                                              |
| ------------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| 400           | `VALIDATION_ERROR`       | Input failed validation, including a missing or malformed `Idempotency-Key`; `details` lists each field                                                  |
| 400           | `INVALID_JSON`           | Request body is not valid JSON                                                                       |
| 400           | `BAD_REQUEST`            | Other client mistakes (4xx) such as an unsupported charset                                           |
| 401           | `INVALID_SIGNATURE`      | Webhook signature missing or wrong                                                                   |
| 404           | `ROUTE_NOT_FOUND`        | No such route                                                                                        |
| 404           | `UNKNOWN_REFERENCE`      | PayBridge never created this reference                                                               |
| 409           | `TRANSACTION_MISMATCH`   | Paystack's details disagree with our record                                                          |
| 429           | `RATE_LIMITED`           | Too many requests; see the `Retry-After` header                                                      |
| 503           | `WEBHOOK_NOT_CONFIGURED` | No webhook secret or key available to verify with                                                    |
| 413           | `PAYLOAD_TOO_LARGE`      | Request body over 10 KB                                                                              |
| 422           | `IDEMPOTENCY_CONFLICT`   | Same `Idempotency-Key` reused with different details                                                 |
| 501           | `NOT_IMPLEMENTED`        | Endpoint is a placeholder                                                                            |
| 502, 503, 504 | `PAYMENT_PROVIDER_ERROR` | Paystack could not be reached or had a problem (customer sees a generic message; details are logged) |
| 500           | `INTERNAL_ERROR`         | Unexpected server error                                                                              |

## Dashboard status groups

| Group | Stored statuses |
| --- | --- |
| Successful | `paid` |
| Pending | `initialized`, `pending`, `unknown` |
| Failed | `failed` |
| Not completed | `abandoned`, `reversed` |

Figures come from PayBridge's own records, not a live query to Paystack.

## Checkout journeys

A customer can leave Paystack's checkout in four ways. Only the first two return to PayBridge.

| Journey        | What Paystack does                                                                       | What PayBridge shows                                       |
| -------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Pays           | Redirects to `/payment-complete.html?trxref=...&reference=...`                           | Checks with the server, then shows confirmed, failed, pending or unknown         |
| Cancels        | Redirects to `/payment-cancelled.html?reference=...` (set with `metadata.cancel_action`) | "Cancelled"                                                |
| Card declined  | Shows the error on Paystack's own page; the customer can retry or cancel                 | Nothing until they return                                  |
| Closes the tab | Nothing is sent back                                                                     | Nothing. Only Paystack knows the transaction was abandoned |

**A redirect back from Paystack does not prove payment.** Anyone can type the return address into a browser.
PayBridge therefore verifies every payment from the server by asking Paystack.

## Duplicate protection

`POST /api/payments/initialize` requires an `Idempotency-Key` header. The same key with the same details
returns the same checkout without creating a second Paystack transaction. The same key with different
details returns `422`. The payment form sends a fresh key for each payment attempt and re-uses it on retries.

The in-memory store covers concurrent requests; the database (unique `idempotency_key`) covers restarts.

## Security notes

Full review: `docs/SECURITY.md`. In short:

- Secrets live only in `.env`, are read only in `backend/config/env.js`, and never reach the browser or logs.
- Only test keys are accepted. `NODE_ENV=production` refuses an unsafe start.
- The browser is never trusted: input is validated on the server, and payment status comes only from Paystack plus our own record.
- Webhooks are verified on the raw body with a constant-time compare and a timestamp window; repeats cannot pay twice.
- CORS is same-origin only unless you list exact origins. Responses carry a strict Content-Security-Policy and other helmet headers; API answers are `no-store`.
- Rate limits: 120/min API, 10/min initialize, 30/min verify; only rejected webhooks count. The dashboard allows 10 wrong passwords per address per 15 minutes.
- Logs are scrubbed of keys, emails, tokens and control characters. Customers see generic provider errors.
- The SQLite file is created readable by its owner only.

## Testing

### Automated

```bash
npm test
```

140 tests run against a fake Paystack and an in-memory database, so no real keys are needed.

### Manual, with Paystack test cards

| Result | Card number | CVV |
| --- | --- | --- |
| Success | `4084 0840 8408 4081` | `408` |
| Declined | `4084 0800 0000 5408` | `001` |

Use any future expiry date. See [Paystack's test payments guide](https://paystack.com/docs/payments/test-payments/).

### Postman

See [docs/POSTMAN.md](docs/POSTMAN.md).

### Webhooks without a tunnel

With the server running, and using a reference you created:

```bash
npm run webhook:simulate -- --reference PB-XXXX --amount 1500.50
```

This is a locally signed, simulated event, not a real payment. To receive real test webhooks, expose the server
with a tunnel such as cloudflared and set that URL plus `/api/webhooks/paystack` in your Paystack Test settings.

### Sample dashboard data

```bash
DATABASE_PATH=backend/data/dashboard-demo.db node backend/scripts/seedDemo.js
DATABASE_PATH=backend/data/dashboard-demo.db npm start
```

## Project structure

```
backend/
  app.js, server.js    Express setup and startup
  config/              Environment variables (read in one place)
  routes/  middleware/  controllers/  services/  database/  utils/
  scripts/             Connection check, webhook simulator, demo data
  tests/               Automated tests
frontend/              Pages, CSS and browser JavaScript
docs/                  Security, database, Postman and screenshots
```

## Known limitations

- Deployed as a test-mode demo on Render with Turso; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for steps and limitations.
- No customer login: anyone can start a test payment (rate limited).
- The dashboard has one shared password and no sessions or audit trail.
- `GET /api/transactions/:reference` is not implemented.
- Refunds, reversals and disputes after payment are not tracked.
- Rate-limit counters and webhook event memory reset on restart; run one server instance.
- Customer names and emails are stored unencrypted.
- `node:sqlite` is experimental and prints a warning on start.
- Webhooks cannot reach `localhost` without a tunnel.

Details: [docs/SECURITY.md](docs/SECURITY.md) and [docs/DATABASE.md](docs/DATABASE.md).
