# PayBridge – Merchant Payment Integration Demo

A learning and portfolio project that demonstrates a merchant payment integration
using the **Paystack API in test mode**. It is not an integration with Paga.

## Status
Phase 5 complete – secure Paystack connection (test mode) established.

## Tech stack
HTML, CSS, vanilla JavaScript · Node.js · Express.js · Axios · dotenv · SQLite · Postman

## Project structure
    backend/        Express API (routes, controllers, server.js)
    frontend/       Customer payment form and merchant dashboard
    .env            Local secrets (never committed)
    .env.example    Template listing the variables the app needs
    frontend/index.html, css/styles.css, js/app.js   Customer payment form    

## Running locally
    npm install
    cp .env.example .env
    npm run dev

Then open http://localhost:3000 for the payment form, or http://localhost:3000/api/health for the API health check.

## API endpoints
| Method | Path                            | Description                          | Status            |
| ------ | ------------------------------- | ------------------------------------ | ----------------- |
| GET    | /api/health                     | Service status, timestamp and uptime | Working           |
| POST   | /api/payments/initialize        | Validate name, email, amount (naira) | Placeholder (501) |
| GET    | /api/payments/verify/:reference | Verify a payment with Paystack       | Placeholder (501) |
| GET    | /api/transactions/:reference    | Read a stored transaction            | Placeholder (501) |

## Response format
Success: `{ "success": true, "message": "...", "data": { } }`
Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": [ ] } }`

## Configuration
Variables are read from `.env` (never committed). See `.env.example`.
- `PORT` – port the server listens on (default 3000)
- `CORS_ORIGIN` – allowed browser origin (default `*`, restricted later)
- PAYSTACK_SECRET_KEY
- Paystack TEST secret key (sk_test_...), backend only, never committed

## Security notes
- The Paystack secret key lives only in `.env` on the backend.
- `.env` is listed in `.gitignore` and must never be committed.
