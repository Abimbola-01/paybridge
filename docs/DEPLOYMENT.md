# Deployment: Render (app) + Turso (database)

**Status: not yet deployed or verified.** Paystack stays in **test mode**.

## Settings to enter on the host (never commit real values)

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_BASE_URL` | the service's `https://` address |
| `PAYSTACK_SECRET_KEY` | test secret key (`sk_test_...`) |
| `PAYSTACK_WEBHOOK_SECRET` | test-mode webhook signing secret (`whsec_...`) |
| `DASHBOARD_PASSWORD` | long random password, different from the local one |
| `TURSO_DATABASE_URL` | from Turso |
| `TURSO_AUTH_TOKEN` | from Turso |
| `TRUST_PROXY` | start with `1`, then verify on the deployed app |

Leave `DATABASE_PATH` and `CORS_ORIGIN` unset. The host supplies `PORT`. Node version comes from `.node-version`.

Build command: `npm ci`. Start command: `npm start`. Health check path: `/api/health`.

## Paystack (test mode)
Webhook URL: `<APP_BASE_URL>/api/webhooks/paystack`. Callback and cancel addresses are built from `APP_BASE_URL`.

## Limitations of the free setup
- The service sleeps after 15 idle minutes; the first request takes about a minute, and a webhook can time out and be retried.
- Local files are lost on restart or redeploy; records live in Turso.
- Rate-limit counters and webhook event memory reset on every restart.
