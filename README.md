# PayBridge – Merchant Payment Integration Demo

PayBridge is a learning and portfolio project that demonstrates how a merchant website accepts online
payments through a payment provider's API. It uses the **Paystack API in test mode** only.

> **It is not a Paga integration.** It demonstrates API-integration skills (authentication, hosted
> checkout, validation, error handling, duplicate protection) using Paystack's public test environment.
> No real money moves.

## Status

**Phase 12 complete (security and error handling).** Customers pay with Paystack test mode, the server verifies
payments (directly and by signed webhook), transactions are stored in SQLite, merchants see them on a
password-protected dashboard, and the whole app has been reviewed and hardened.
See `docs/SECURITY.md` for findings, fixes, tests and the honest list of remaining limitations.

### What works today
- Customer payment form with client-side and server-side validation
- Payment initialisation: unique reference, naira converted to kobo, hosted Paystack checkout
- Server-side verification against Paystack, compared with PayBridge's own record (status, amount, currency, reference)
- Webhooks with signature verification (`Paystack-Signature`, legacy header fallback), duplicate-safe
- SQLite storage; a paid record is never changed again
- Password-protected merchant dashboard: totals, successful value, search and status filter (guesses are rate limited)
- Duplicate protection (mandatory `Idempotency-Key`), restricted CORS, security headers, rate limits, redacted logs
- `npm test`: automated tests against a fake Paystack (no real keys needed)

### Not built yet
- Postman collection, deployment and final QA are later phases

## Tech stack

HTML, CSS and vanilla JavaScript (frontend) · Node.js and Express 5 (backend) · Axios (HTTP client) ·
dotenv (configuration) · Paystack API, test mode · SQLite · Postman (planned) · Git and GitHub

## How it works

    Browser (payment form)
        │  name, email, amount in naira
        ▼
    Express backend ── validates input ── converts naira to kobo ── creates a unique reference
        │  POST /transaction/initialize (secret key, backend only)
        ▼
    Paystack API ── returns a one-time checkout URL
        ▼
    Browser is redirected to Paystack's hosted checkout (card details never touch PayBridge)
        ├─ customer pays   → Paystack redirects to /payment-complete.html?reference=...
        ├─ customer cancels → Paystack redirects to /payment-cancelled.html?reference=...
        └─ customer closes the tab → nothing returns to PayBridge (needs verification / webhooks)

The Paystack secret key is read only by the backend. The frontend never sees it.

## Project structure

    paybridge/
    ├── backend/
    │   ├── server.js                      Starts the server, shutdown and crash handling
    │   ├── app.js                         Builds the Express app (middleware order lives here)
    │   ├── config/env.js                  The only file that reads .env
    │   ├── routes/                        Maps URLs to controllers
    │   │   ├── paymentRoutes.js
    │   │   └── transactionRoutes.js
    │   ├── middleware/
    │   │   ├── validate.js                Input validation and sanitising
    │   │   ├── securityHeaders.js         helmet / CSP, no-store
    │   │   ├── corsPolicy.js              CORS allow list
    │   │   ├── rateLimiters.js            Request limits
    │   │   └── errorHandler.js            404 and central error handling
    │   ├── controllers/
    │   │   ├── paymentController.js       Initialise (real); verify (placeholder)
    │   │   └── transactionController.js   Placeholder
    │   ├── services/
    │   │   └── paystackService.js         The only code that talks to Paystack
    │   ├── utils/
    │   │   ├── apiResponse.js             Consistent JSON responses
    │   │   ├── checkoutUrls.js            Callback and cancel URLs
    │   │   ├── idempotencyStore.js        Duplicate-request protection
    │   │   ├── redact.js                  Scrubs key-shaped text from logs
    │   │   └── reference.js               Unique payment references
    │   └── scripts/
    │       └── checkPaystack.js           npm run check:paystack
    ├── frontend/
    │   ├── index.html                     Customer payment form
    │   ├── payment-complete.html          Page shown after checkout
    │   ├── payment-cancelled.html         Page shown after a cancelled checkout
    │   ├── css/styles.css
    │   └── js/
    │       ├── app.js                     Form validation, API call, redirect
    │       └── complete.js                Shows the reference on both return pages
    ├── .env                               Your private settings (never committed)
    ├── .env.example                       Template listing the settings the app needs
    ├── .gitignore
    ├── package.json
    └── README.md

## Getting started

Requires Node.js 22.13 or newer (developed on Node 24; the built-in `node:sqlite` module needs it) and a free Paystack account with **Test mode** enabled.

1. Install dependencies:

       npm install

2. Create your private settings file:

       cp .env.example .env

3. Open `.env` in your editor and set `PAYSTACK_SECRET_KEY` to your Paystack **test** secret key
   (it starts with `sk_test_`). Do not use quotes. Never share or commit this file.

4. Check the connection to Paystack (prints no secrets):

       npm run check:paystack

   Expected: `Result   : OK - Paystack is reachable and accepted the key.`

5. Start the server:

       npm run dev

6. Open http://localhost:3000 for the payment form.

Scripts: `npm start` (run once), `npm run dev` (restarts on code changes; restart manually after editing `.env`),
`npm run check:paystack` (connection check).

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
| `TRUST_PROXY`         | No       | Number of reverse proxies in front of the app (default `0`; use `1` behind a tunnel or host proxy) so rate limits see real client addresses. |
| `NODE_ENV`            | No       | `production` makes the server refuse to start with an unsafe setup.                                                                         |
| `DASHBOARD_PASSWORD`  | For the dashboard | At least 12 characters. Without it the dashboard refuses all requests; in production the server will not start without it. |

## API

All responses are JSON in one of two shapes:

    Success: { "success": true,  "message": "...", "data": { } }
    Error:   { "success": false, "error": { "code": "...", "message": "...", "details": [ ] } }

### Endpoints

| Method | Path                              | Description                                                                                                  | Status            |
| ------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------- |
| GET    | `/api/health`                     | Service status, timestamp and uptime                                                                         | Working           |
| GET    | `/api/dashboard?status=&search=`  | Totals and the newest 100 transactions. Needs `Authorization: Bearer <DASHBOARD_PASSWORD>` | Working |
| GET    | `/dashboard.html`                 | Merchant dashboard page | Working |
| POST   | `/api/payments/initialize`        | Validates the customer's details, creates a Paystack transaction, returns `reference` and `authorizationUrl` | Working           |
| GET    | `/api/payments/verify/:reference` | Asks Paystack, compares with our record, returns `verified` and `outcome`                                    | Working           |
| POST   | `/api/webhooks/paystack`          | Paystack events; signature required                                                                          | Working           |
| GET    | `/api/transactions/:reference`    | Read a stored transaction (needs access control first)                                                       | Placeholder (501) |
| GET    | `/`                               | Customer payment form                                                                                        | Working           |
| GET    | `/payment-complete.html`          | Page Paystack sends customers to after checkout. Shows the reference. Does **not** confirm payment           | Working           |
| GET    | `/payment-cancelled.html`         | Page customers reach if they cancel checkout                                                                 | Working           |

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

## Merchant dashboard

Set `DASHBOARD_PASSWORD` in `.env`, restart, and open http://localhost:3000/dashboard.html.

| Dashboard group | Stored statuses                  |
| --------------- | -------------------------------- |
| Successful      | `paid`                           |
| Pending         | `initialized`, `pending`, `unknown` |
| Failed          | `failed`                         |
| Not completed   | `abandoned`, `reversed`          |

Figures are PayBridge's own records, not a live query to Paystack. A checkout the customer closed stays
Pending until it is verified or a webhook arrives. The password has no attempt limit yet.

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

## Testing with Paystack test mode

Use only Paystack's documented test details in Test mode:

- Successful card: `4084 0840 8408 4081`, any future expiry date, CVV `408`
- Declined card: `4084 0800 0000 5408`, CVV `001`
- Test mode checkout also offers *Success*, *Bank Authentication* and *Declined* shortcuts

After each test, compare what the customer saw with the status in your Paystack dashboard (Test mode, Transactions).
Quick checks:

    curl http://localhost:3000/api/health
    npm run check:paystack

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

    npm test

Runs 137 tests with a fake Paystack and an in-memory database. It never touches your real database or keys.

## Known limitations

- No login: anyone can start a test payment (rate limited). See `docs/SECURITY.md` for the full list.
- Rate-limit counters reset on restart; run one server instance.
- Webhooks cannot reach `localhost` without a tunnel or a deployed address.
- This is a demonstration project and must not be used to take real payments.
