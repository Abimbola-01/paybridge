# PayBridge security review (Phase 12)

Scope: all code in this repository including the Phase 11 merchant dashboard, reviewed file by file, then hardened and tested.
PayBridge is a **demo using Paystack test mode**. It is not a Paga integration and must not take real payments.

## Findings and fixes

| # | Finding (evidence before the fix) | Risk | Fix |
|---|---|---|---|
| 1 | `Access-Control-Allow-Origin: *` on every answer | Any website could call the API from a visitor's browser | No CORS headers by default (the pages are same-origin). `CORS_ORIGIN` takes an exact allow list; `*` is refused at startup (`middleware/corsPolicy.js`, `config/env.js`) |
| 2 | No security headers | No clickjacking, MIME-sniffing or script-injection protection | `helmet` with a strict Content-Security-Policy (`script-src 'self'`, `frame-ancestors 'none'`, no inline code), `nosniff`, `Referrer-Policy: no-referrer`, HSTS over https (`middleware/securityHeaders.js`) |
| 3 | 25 rapid requests all answered | Floods, abuse of our Paystack account, database growth | `express-rate-limit`: 120/min on the API, 10/min on initialize, 30/min on verify; webhooks count **failed** requests only (`middleware/rateLimiters.js`) |
| 4 | `name` and `email` accepted `<img onerror=...>` and `<script>` and stored them in SQLite | Stored XSS if any page ever renders them unescaped | Whitespace tidied, control characters and `<>` rejected in names; stricter email grammar. Output encoding is still the real defence (see limitations) (`middleware/validate.js`) |
| 5 | 404 answer echoed the requested path | Reflected content, log confusion | Fixed message, nothing reflected (`middleware/errorHandler.js`) |
| 6 | Unsupported charset or encoding on a request became a 500 | Noisy logs, wrong blame | Parser errors from the client map to 4xx `BAD_REQUEST` |
| 7 | Logs scrubbed keys only | Emails, bearer tokens and `AUTH_` codes could reach logs | `redact()` also masks those; `safeForLog()` strips control characters from request-derived text so log lines cannot be forged |
| 8 | SQLite file created `-rw-r--r--` | Other local users could read customer emails | File mode `0600`, folder `0700` (`database/db.js`) |
| 9 | `.gitignore` missed `*.db-journal`, `*.db-wal`, `*.db-shm` | A database fragment could be committed | Added, plus `backend/data/` |
| 10 | App started happily with an unsafe production setup | Insecure deployment | `NODE_ENV=production` refuses to start unless `APP_BASE_URL` is https, a test key and webhook signing secret are set, and a Turso database is configured (`getProductionProblems`) |
| 11 | No handling for crashes or Ctrl+C | Half-finished requests, raw crash dumps in logs | Redacted fatal handlers, graceful shutdown, request/header timeouts (`server.js`) |
| 12 | `package.json` had no Node requirement; README said Node 20 but `node:sqlite` needs 22.13+ | Confusing failures | `engines` field and README corrected |
| 13 | Placeholder transactions route echoed request input | Minor reflection | Fixed message |
| 14 | `Idempotency-Key` was optional, so a script that omitted it could create duplicate payments on retry | Duplicate payments | Header is now mandatory on `POST /api/payments/initialize`; missing or malformed gives 400 before anything is created (`middleware/validate.js`) |
| 15 | Server construction mixed with `listen()` | The real middleware chain could not be tested | Split into `app.js` (`createApp()`) and `server.js` |
| 16 | **Dashboard password could be guessed without limit** (nothing counted failures) | Anyone could try passwords all day | 10 failed attempts per address per 15 minutes, then 429. Successful logins do not count (`rateLimiters.js`, `app.js`) |
| 17 | Dashboard 503 told strangers to "Set DASHBOARD_PASSWORD in .env" | Information about how the server is set up | Generic "not available" answer; setup advice appears only in the server's start-up message |
| 18 | Production could start with no dashboard password (the dashboard would simply refuse everyone) | Silent misconfiguration | `NODE_ENV=production` refuses to start without a 12+ character `DASHBOARD_PASSWORD` |
| 19 | Failed dashboard logins left no trace | No way to notice guessing | Each rejection logs `[dashboard] rejected a request` (never the password that was tried) |
| 20 | `server.js` opened the database file before the production safety check ran (found by testing) | A refused start still created files | The app is loaded only after the check passes |

## Controls that were already correct (verified, not changed)

- Secrets only in `.env`; read only in `config/env.js`; non-enumerable; live and public keys refused.
- Browser never decides payment status. `verify` takes only the reference, asks Paystack, and compares status, amount, currency and reference with PayBridge's own database record.
- Webhooks: signature checked on the raw body, constant-time compare, 5-minute timestamp window, no downgrade to the legacy header when a signing secret exists.
- Dashboard: password compared in constant time (both sides hashed first), fails closed when unset or under 12 characters, answers are `no-store`, and the route is mounted **before** CORS so no other website can ever read it, even one on the allow list.
- Dashboard page code: every customer-supplied value is shown with `textContent`, never as HTML; the password is kept only in memory (not in browser storage); queries use named parameters and plain-text `instr()` search, so `%`, `_` and SQL text are only text; the idempotency key and checkout link are never sent.
- `UPDATE ... WHERE status <> 'paid'` makes "mark paid" atomic and single-winner, so webhook retries and verify/webhook races cannot pay twice.
- Every SQL statement uses `?` placeholders. Callback URLs come from config, never from the `Host` header. Checkout URLs must be https `*.paystack.com`.

## Tests (`npm test`: 140 tests)

The 93 earlier tests (original suite plus dashboard tests) still pass. `backend/tests/security.test.js` adds 31 and `backend/tests/dashboard-security.test.js` adds 13, run against the real `createApp()` and a fake Paystack:

- mandatory `Idempotency-Key`: missing, empty, too short, too long, bad characters all refused with nothing created
- invalid requests: 24 bad payloads, bad JSON, wrong content type, oversize body, bad charset, bad references, path traversal, dotfiles
- status manipulation: client-chosen reference/status/amount/callback ignored; query strings and headers cannot make `verify` say "paid"; wrong-amount "success" rejected
- duplicate events: 5 simultaneous initialize calls with one key make 1 Paystack transaction; same webhook 6 times at once is processed once; duplicate after a simulated restart is `already_paid`; webhook and verify racing
- invalid webhook signatures: 9 forgery variants all 401 and change nothing; response never says why
- dashboard (13 tests): lockout after 10 wrong guesses (even for the right password), successful logins never counted, 13 kinds of bad credential (Basic scheme, password in URL or cookie, truncated, huge...), no data in refusals, no setup hints, production refuses to start without a password, no cross-origin access even from an allow-listed site, repeated or odd query parameters, SQL and wildcard text, no password or customer data in logs, hostile markup stored in a record, and guards that fail the build if browser code ever uses `innerHTML` or similar, or if any page needs an inline script or style
- missing credentials: no keys gives 503 and refused webhooks; live/public/malformed keys refused; production refuses an unsafe start; `CORS_ORIGIN=*` and bad `TRUST_PROXY` stop the app
- CORS, security headers, rate limits (including "genuine webhooks are never throttled")
- logs: secrets, emails and injected newlines never reach logs or responses

Six controls were also deliberately broken (security headers, webhook signature check, name validation, dashboard lockout, dashboard-before-CORS ordering, and `textContent` replaced by `innerHTML`) and the tests failed each time.

## Remaining limitations (honest list)

1. **The dashboard has one shared password.** No individual accounts, no sessions that expire, no logout, no record of who looked. Fine for a demo; a real merchant product needs proper logins (and ideally two-factor).
2. **The lockout is per network address.** A guesser spread over many addresses is not stopped, and while one address is locked out the real owner behind it is locked out too for up to 15 minutes. The real protection is a **long random password**: only the length (12+) is checked, so a weak but long password is accepted. Generate one with `openssl rand -base64 24`.
3. **The password travels in an `Authorization` header on every dashboard request.** That is safe only over https, which production mode enforces but local `http://localhost` does not need. Search words (which may be an email address) travel in the URL, and a hosting provider or tunnel may log URLs.
4. **The dashboard page (`/dashboard.html`) itself is public;** only the data needs the password. Rows saved before Phase 12 may contain unfiltered text, which is why the page displays everything as text.
5. **No authentication on `initialize` and `verify`.** Anyone can start a test payment. Rate limits reduce abuse but do not remove it. A real merchant would tie payments to a logged-in customer or order.
6. **Rate-limit counters and webhook event memory are in RAM.** They reset on restart and are not shared between servers. The database still prevents double payment.
7. **`TRUST_PROXY` must match reality.** Behind a single tunnel set `1`; on Render this app needed `3`. Wrong values weaken rate limiting.
8. **Not covered:** refunds, reversals and disputes after a payment is marked paid (the record stays `paid`); CSRF (not needed: no cookies yet); Paystack IP allow-listing (the signature is the control); automated dependency updates; no external penetration test.
9. **CSP checked by test and header inspection, not in a browser.** Open DevTools and confirm no "Refused to ..." messages on each page.
10. **Idempotency keys are client-chosen.** A client that generates a fresh key for every retry still creates duplicates; the key protects only retries that reuse it. The web form does this correctly.
11. **Customer names and emails are stored in plain text** in SQLite (file permissions only). No encryption at rest, no retention or deletion policy.
12. `node:sqlite` is still marked experimental by Node and prints a warning on start.
13. Test mode only. Live keys are deliberately refused; going live needs a separate review (PCI scope, logging, monitoring, key rotation).
