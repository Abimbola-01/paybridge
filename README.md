# PayBridge – Merchant Payment Integration Demo

A learning and portfolio project that demonstrates a merchant payment integration
using the **Paystack API in test mode**. It is not an integration with Paga.

## Status
Phase 1 complete – project setup verified.

## Tech stack
HTML, CSS, vanilla JavaScript · Node.js · Express.js · Axios · dotenv · SQLite · Postman

## Project structure
    backend/        Express API (routes, controllers, server.js)
    frontend/       Customer payment form and merchant dashboard
    .env            Local secrets (never committed)

## Running locally
    npm install
    npm run dev

## Security notes
- The Paystack secret key lives only in `.env` on the backend.
- `.env` is listed in `.gitignore` and must never be committed.
