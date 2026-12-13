# PayBridge QA report (Phase 16)

**Date:** 13 December 2026, updated 14 December 2026
**Verdict:** ready to demonstrate as a Paystack **test-mode** project. It is not production-ready and it is not a Paga integration.

## Scope and method

| Method | What was done | Who |
|---|---|---|
| Automated tests | `npm test`: 140 passed, 0 failed (Node 24, macOS) | Abimbola |
| Independent re-run | Project rebuilt from a source bundle; 140 passed on Node 22, Linux, before and after the Phase 16 fixes | AI assistant |
| Dependency audit | `npm audit`: 0 vulnerabilities (before the Phase 16 fixes, which change no dependencies) | Abimbola |
| Secret scan | Seven key-shaped strings, all in test files with made-up values; no local `.env` value of 8+ characters in the tracked-file bundle | Abimbola |
| Code review | Backend, frontend and documentation reviewed from the bundle | AI assistant |
| Postman collection (Newman, local app, test database) | 31 requests, 65 assertions, 0 failed. A first run had 2 failed assertions in one request: a 404 on verifying the paid reference. Passed with a reference from a new local payment | Abimbola |
| Live tests E1 to E12 | Run on https://paybridge-demo-neyg.onrender.com; reported as pass | Abimbola |

Automated tests use a fake Paystack and an in-memory local database, so they do not exercise Paystack itself or Turso. The live tests cover that gap. Live results were reported by the tester; logs and screenshots are not attached.

## Live test results

| ID | Test | Expected | Result |
|---|---|---|---|
| E1 | Health check | 200 | Pass |
| E2 | Empty payment request | 400 | Pass |
| E3 | Submit empty form | Validation messages | Pass |
| E4 | Successful test card | Status page shows success | Pass |
| E5 | Dashboard against Paystack | Same reference, amount, status | Pass |
| E6 | Render logs | Webhook received and processed | Pass |
| E7 | Declined test card | Shown as failed | Pass |
| E8 | Cancel checkout | Not shown as successful | Pass |
| E9 | Wrong dashboard password | 401 | Pass |
| E10 | Restart service | Records persist | Pass |
| E11 | Dashboard search and filters (Turso) | Correct rows | Pass |
| E12 | Browser console on each page | No security policy errors | Pass |

## Defects found and fixed

All three were low severity. None affected whether a payment was accepted.

| ID | Defect | Fix |
|---|---|---|
| B1 | Cancel page claimed no payment was recorded, although a pending record exists and the page checks nothing | Wording now says the page has not confirmed any payment |
| B2 | Several code comments contradicted current behaviour | Corrected |
| B3 | README diagram showed only SQLite, not Turso | Updated |

## Known limitations and risks

| Limitation | Effect |
|---|---|
| If Paystack "Pass fees to customers" is enabled, the charged amount differs from the requested amount | Genuine payments would be flagged as a mismatch. Keep it off, or change verification to handle fees |
| Unfinished checkouts are never swept | They stay "Pending" |
| Reversals after a payment is marked paid are not tracked | Record stays "Successful" |
| One shared dashboard password | No individual accountability |
| Webhook event memory and rate limits are in RAM | Reset on restart; database still prevents double marking |
| Customer names and emails stored unencrypted | Unsuitable for real customer data |
| Free hosting sleeps when idle | First request is slow; a webhook may need a retry |
| `GET /api/transactions/:reference` returns 501 | Not implemented |

## Not tested

- Duplicate webhook delivery on the live service (covered by automated tests only)
- Webhook retry while the hosted service is asleep
- Load or performance testing, and external penetration testing
