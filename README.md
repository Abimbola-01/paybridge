# PayBridge – Merchant Payment Integration Demo

PayBridge is a learning and portfolio project that demonstrates how a merchant website accepts online
payments through a payment provider's API. It uses the **Paystack API in test mode** only.

> **It is not a Paga integration.** It demonstrates API-integration skills (authentication, hosted
> checkout, validation, error handling, duplicate protection) using Paystack's public test environment.
> No real money moves.

## Status

**Phase 11 (merchant dashboard) built.** Customers can pay with Paystack test mode, the server verifies
payments (directly and by signed webhook), transactions are stored in SQLite, and merchants can see them.

### What works today
- Customer payment form with client-side and server-side validation
- Payment initialisation, hosted checkout and duplicate-request protection
- Server-side verification and signature-checked webhooks
- SQLite transaction storage
- Password-protected merchant dashboard: totals, successful value, search and status filter

### Not built yet
- Security hardening (restricted CORS, rate limiting, security headers)
- Postman collection, deployment, final QA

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
    │   ├── server.js                      App entry point
    │   ├── config/env.js                  The only file that reads .env
    │   ├── routes/                        Maps URLs to controllers
    │   │   ├── paymentRoutes.js
    │   │   └── transactionRoutes.js
    │   ├── middleware/
    │   │   ├── validate.js                Input validation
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

Requires Node.js 20.11 or newer (developed on Node 24) and a free Paystack account with **Test mode** enabled.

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
| `CORS_ORIGIN`         | No       | Allowed browser origin (default `*`; will be restricted later).                                                                             |
| `DASHBOARD_PASSWORD` | For the dashboard | At least 12 characters. Without it the dashboard refuses all requests. |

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
| GET    | `/api/payments/verify/:reference` | Verify a payment with Paystack                                                                               | Placeholder (501) |
| GET    | `/api/transactions/:reference`    | Read a stored transaction                                                                                    | Placeholder (501) |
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

Optional header: `Idempotency-Key` (8 to 64 characters: letters, numbers, hyphen, underscore).

Example:

    curl -X POST http://localhost:3000/api/payments/initialize \
      -H 'Content-Type: application/json' \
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
| 400           | `VALIDATION_ERROR`       | Input failed validation; `details` lists each field                                                  |
| 400           | `INVALID_JSON`           | Request body is not valid JSON                                                                       |
| 404           | `ROUTE_NOT_FOUND`        | No such route                                                                                        |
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
| Pays           | Redirects to `/payment-complete.html?trxref=...&reference=...`                           | "Awaiting confirmation" (payment not yet verified)         |
| Cancels        | Redirects to `/payment-cancelled.html?reference=...` (set with `metadata.cancel_action`) | "Cancelled"                                                |
| Card declined  | Shows the error on Paystack's own page; the customer can retry or cancel                 | Nothing until they return                                  |
| Closes the tab | Nothing is sent back                                                                     | Nothing. Only Paystack knows the transaction was abandoned |

**A redirect back from Paystack does not prove payment.** Anyone can type the return address into a browser.
Payments must be verified from the server by asking Paystack, which is the next step in the project.

## Duplicate protection

Send an `Idempotency-Key` header with `POST /api/payments/initialize`. The same key with the same details
returns the same checkout without creating a second Paystack transaction. The same key with different
details returns `422`. The payment form sends a fresh key for each payment attempt and re-uses it on retries.

The store is in memory (entries expire after 30 minutes and it resets on restart) until the database is added.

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

- The Paystack secret key lives only in `.env`, is read only in `backend/config/env.js`, and is never printed or sent to the browser.
- `.env` is listed in `.gitignore` and must never be committed.
- Only test keys are accepted. A `sk_live_` key or a public `pk_` key is refused at startup.
- The key is hidden from `console.log` and `JSON.stringify`, and a `redact()` helper scrubs key-shaped text from logs.
- Raw HTTP library errors (which contain request headers) are never logged or returned; they are converted to safe errors.
- All requests to Paystack use HTTPS, a 15-second timeout, and never follow redirects.
- Input is validated on the backend even though the form also validates it. The browser is never trusted.
- The checkout URL is accepted only if it is an `https` address on `paystack.com`, on both the backend and the frontend.
- Customers see generic payment-provider errors. Detail goes to the server log only.
- Not yet in place: restricted CORS, rate limiting, security headers, webhook signature verification.

## Known limitations

- Payments are not verified by the server, so PayBridge cannot yet tell success from failure.
- No database: references and the duplicate-protection cache are lost on restart.
- Webhooks cannot reach `localhost`; testing them will need a tunnel or a deployed address.
- This is a demonstration project and must not be used to take real payments.
