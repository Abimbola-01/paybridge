# Deployment: Render (app) + Turso (database)

Live demo: https://paybridge-demo-neyg.onrender.com (Paystack **test mode**, no real money).

One Render web service serves both the API and the frontend. Records are stored in Turso, because Render's
free plan discards local files on every restart and redeploy.

## Steps

1. **Turso:** create a database, copy its URL, create a read and write token.
2. **Paystack (test mode):** copy the test secret key and generate a webhook signing secret (`whsec_...`).
3. **Render:** New > Web Service, connect the GitHub repository. Runtime Node, region Frankfurt (near the database),
   build `npm ci`, start `npm start`, health check path `/api/health`, instance type Free.
4. Add the settings below, then deploy.
5. Set `APP_BASE_URL` to the address Render actually assigned (it may add a suffix) and redeploy.
6. In Paystack (test mode), set the webhook URL to `<APP_BASE_URL>/api/webhooks/paystack`.
   Callback and cancel addresses need no dashboard setting: the app builds them from `APP_BASE_URL`.

## Settings (entered on Render, never committed)

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_BASE_URL` | the service's `https://` address, no trailing slash |
| `PAYSTACK_SECRET_KEY` | test secret key (`sk_test_...`) |
| `PAYSTACK_WEBHOOK_SECRET` | test-mode signing secret (`whsec_...`) |
| `DASHBOARD_PASSWORD` | long random password |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | from Turso |
| `TRUST_PROXY` | `3` |

Leave `DATABASE_PATH` and `CORS_ORIGIN` unset. Render supplies `PORT`. The Node version comes from `.node-version`.

**Why `TRUST_PROXY=3`:** with `1`, requests from two different networks shared one rate-limit count.
With `3`, they were counted separately and forged `X-Forwarded-For` values were ignored.
Recheck this if the host or its network layout changes.

## Verified on the live service (13 December 2026)

| Check | Result |
|---|---|
| Health check | `ok` |
| Test payment and signed webhook | `charge.success -> processed [signing-secret]` |
| Declined test payment | Shown as Failed |
| Forged webhook signature | `INVALID_SIGNATURE` |
| Dashboard request without password | `401` |
| Records after redeploy | Still present |
| Rate limit: forged addresses, then a second network | Forged addresses ignored; separate count |

Not tested live: duplicate webhook delivery (covered by automated tests) and webhook retry after the service sleeps.

## Limitations

- The free service sleeps after 15 idle minutes; waking takes about a minute, so a webhook can time out and be retried.
  Open `/api/health` before a demo.
- A checkout that is never finished or checked stays "Pending: checkout started". Nothing sweeps old ones.
- Rate-limit counts and webhook event memory reset on every restart.
- The app will not start if Turso is unreachable.
- One shared dashboard password; no user accounts.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `Refusing to start in production` | A required setting is missing; the log names it. |
| Turso `JWT error` or HTTP 400 | Token copied incompletely. Create a new one. |
| Webhook `missing_header` or `no_matching_signature` | No signing secret on Paystack, or the wrong value on Render. |
| Customer returns to the wrong address | `APP_BASE_URL` does not match the service address. |
