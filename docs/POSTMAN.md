# PayBridge API testing with Postman

Files in `docs/postman/`:

| File | Contains |
| --- | --- |
| `PayBridge.postman_collection.json` | Requests, automated tests and example responses |
| `PayBridge-Local.postman_environment.json` | Variables, with every secret left empty |

PayBridge uses Paystack **test mode**. It is not a Paga integration.

## Setup

1. `npm install`, then copy `.env.example` to `.env` and fill in your own test values.
2. `npm start`. To keep your real records untouched, use a demo database:
   `DATABASE_PATH=backend/data/postman-demo.db npm start`
3. In Postman choose **Import** and select both JSON files.
4. Select the **PayBridge Local** environment (top right).
5. Enter these as **Current value** only. Never put them in Initial/Shared value.

| Variable | Value |
| --- | --- |
| `dashboardPassword` | `DASHBOARD_PASSWORD` from `.env` |
| `paystackWebhookSecret` | `PAYSTACK_WEBHOOK_SECRET`, if your server has one |
| `paystackTestSecretKey` | Only if the server has no webhook secret: your `sk_test_` key |

6. Run the collection (right-click, **Run collection**) with folders in order, or send requests one by one.

A request whose variable is missing is **skipped**, not passed. Check the run summary.

## Endpoints

| Endpoint | Purpose | Protection |
| --- | --- | --- |
| `GET /api/health` | Is the server running? | None |
| `POST /api/payments/initialize` | Validate, save and create a Paystack checkout | Validation, `Idempotency-Key` |
| `GET /api/payments/verify/:reference` | Ask Paystack and compare with our record | Only known references |
| `GET /api/dashboard?status=&search=` | Retrieve stored transactions | Bearer password |
| `GET /api/transactions/:reference` | **Placeholder, returns 501** | Validation only |
| `POST /api/webhooks/paystack` | Receive Paystack events | HMAC-SHA512 signature |

Each request also has its own description in Postman.

## How the automation works

- A **pre-request script** runs before sending: it makes idempotency keys and signs webhook bodies.
- A **test script** runs after the response: it checks status and fields.
- `reference` is saved by the initialise request and reused by verify and retrieval.

## Verifying a real test payment

Run *Initialise payment*, open `checkoutUrl` from the environment, pay with a Paystack test card,
copy `reference` into `paidReference`, then send *Verify paid payment*.

## Example responses

Open the arrow beside a request. They were captured from the local server. Those marked
"Paystack stubbed" used a stand-in for Paystack, so their checkout URL is a placeholder.

## Command line (optional)

    npx newman run docs/postman/PayBridge.postman_collection.json \
      -e docs/postman/PayBridge-Local.postman_environment.json

Pass secrets with `--env-var name=value`. Be aware that this leaves them in your shell history, and that
Newman report files can contain them, so never commit reports.

## Exporting after changes

Export the collection (**Collection → ⋯ → Export**, v2.1) and the environment. Before committing:

    grep -nE "sk_(test|live)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{10,}" docs/postman/*.json

No output means no key-shaped text was found. This does not detect your dashboard password,
so also open the environment file and confirm the three secret values are empty.
