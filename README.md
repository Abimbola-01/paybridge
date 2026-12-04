# PayBridge – Merchant Payment Integration Demo

A learning and portfolio project that demonstrates a merchant payment integration
using the **Paystack API in test mode**. It is not an integration with Paga.

## Status
Phase 6 complete – customers can start a Paystack test payment and are redirected to hosted checkout.
Payment verification (Phase 7) is not built yet, so a payment is not yet confirmed by the server.

## Tech stack
HTML, CSS, vanilla JavaScript · Node.js · Express.js · Axios · dotenv · SQLite (planned) · Postman

## Project structure
    backend/
      server.js               App entry point
      config/env.js           The only file that reads .env
      routes/                 Maps URLs to controllers
      middleware/             Input validation and error handling
      controllers/            Logic behind each route
      services/               paystackService.js: the only code that talks to Paystack
      utils/                  Response helpers, references, idempotency, log redaction
      scripts/                Command-line tools (npm run check:paystack)
    frontend/
      index.html              Customer payment form
      payment-complete.html   Page Paystack sends the customer back to
      css/, js/               Styles and browser scripts
    .env                      Local secrets (never committed)
    .env.example              Template listing the variables the app needs

## Running locally
    npm install
    cp .env.example .env
    (open .env in your editor and add your Paystack TEST secret key)
    npm run dev

Then open http://localhost:3000 for the payment form, or http://localhost:3000/api/health for the health check.

Check the connection to Paystack (prints no secrets):

    npm run check:paystack

## Configuration
Variables are read from `.env` (never committed). See `.env.example`.
- `PORT` – port the server listens on (default 3000)
- `APP_BASE_URL` – public address of this app, used for the Paystack return page (default `http://localhost:<PORT>`; set to your https address when deployed)
- `CORS_ORIGIN` – allowed browser origin (default `*`, restricted later)
- `PAYSTACK_SECRET_KEY` – Paystack TEST secret key (`sk_test_...`), backend only. Live keys are refused.

## API endpoints
| Method | Path                            | Description                                                                                                          | Status            |
| ------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------- |
| GET    | /api/health                     | Service status, timestamp and uptime                                                                                 | Working           |
| POST   | /api/payments/initialize        | Validates name, email and amount (naira), creates a Paystack transaction, returns `reference` and `authorizationUrl` | Working           |
| GET    | /api/payments/verify/:reference | Verify a payment with Paystack                                                                                       | Placeholder (501) |
| GET    | /api/transactions/:reference    | Read a stored transaction                                                                                            | Placeholder (501) |
| GET    | /payment-complete.html          | Return page after checkout; shows the reference, does not confirm payment                                            | Working           |

## Response format
Success: `{ "success": true, "message": "...", "data": { } }`
Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": [ ] } }`

## Duplicate protection
Send an `Idempotency-Key` header (8 to 64 characters: letters, numbers, hyphen, underscore) with
`POST /api/payments/initialize`. The same key and the same details return the same checkout without
creating a second Paystack transaction. The same key with different details returns 422.
The store is in memory (resets on restart) until the database is added in Phase 9.

## Testing with Paystack test cards
Use only in test mode (from Paystack's Test Payments documentation):
- Successful card: `4084 0840 8408 4081`, any future expiry date, CVV `408`
- Declined card: `4084 0800 0000 5408`, CVV `001`

## Security notes
- The Paystack secret key lives only in `.env` on the backend, is read only in `backend/config/env.js`, is never printed, and is never sent to the browser.
- `.env` is listed in `.gitignore` and must never be committed.
- Only test keys are accepted; live keys are refused.
- Amounts are validated on the backend and sent to Paystack in kobo (whole numbers).
- A redirect back from checkout is not proof of payment. Payments must be verified from the server (Phase 7).