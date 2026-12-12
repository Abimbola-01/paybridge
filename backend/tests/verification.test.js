// backend/tests/verification.test.js
// Run with:  npm test
// Uses Node's built-in test runner (no extra packages) and a FAKE Paystack server on your own computer,
// so it never contacts the real Paystack and needs no secret key.

import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { createPaystackClient, useClientForTesting } from '../services/paystackService.js';
import * as store from '../services/transactionStore.js';
import paymentRoutes from '../routes/paymentRoutes.js';
import { notFoundHandler, errorHandler } from '../middleware/errorHandler.js';

const FAKE_KEY = 'sk_test_FAKEKEYFORTESTSONLY123456';
const REF = 'PB-TEST0001-ABCDEF123456';
const EXPECTED_KOBO = 150050;   // ₦1,500.50

let fakePaystack, appServer, API, paystackUrl;
let paystackCalls;               // how many verify calls the fake Paystack received
let verifyReply;                 // what the fake Paystack should answer next: { httpStatus, body }

function txData(overrides = {}) {
  return { status: 'success', reference: REF, amount: EXPECTED_KOBO, currency: 'NGN', paid_at: '2026-12-08T10:00:00.000Z', gateway_response: 'Successful', ...overrides };
}
function ok200(dataOverrides) { return { httpStatus: 200, body: { status: true, message: 'Verification successful', data: txData(dataOverrides) } }; }

before(async () => {
  mock.method(console, 'log', () => { });     // keep test output readable
  mock.method(console, 'error', () => { });

  fakePaystack = http.createServer((req, res) => {
    paystackCalls++;
    const send = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.headers.authorization !== `Bearer ${FAKE_KEY}`) return send(401, { status: false, message: 'Invalid key' });
    if (!req.url.startsWith('/transaction/verify/')) return send(404, { status: false, message: 'nope' });
    send(verifyReply.httpStatus, verifyReply.body);
  });
  await new Promise((r) => fakePaystack.listen(0, r));
  paystackUrl = `http://127.0.0.1:${fakePaystack.address().port}`;

  const app = express();
  app.use(express.json());
  app.use('/api/payments', paymentRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  appServer = app.listen(0);
  await new Promise((r) => appServer.on('listening', r));
  API = `http://127.0.0.1:${appServer.address().port}/api/payments`;
});

after(async () => { fakePaystack.close(); appServer.close(); mock.restoreAll(); });

beforeEach(async () => {
  await store.clearForTests();
  await store.recordInitialized({ reference: REF, amountKobo: EXPECTED_KOBO, currency: 'NGN' });
  useClientForTesting(createPaystackClient({ baseUrl: paystackUrl, secretKey: FAKE_KEY, timeoutMs: 400, allowInsecureHttp: true }));
  paystackCalls = 0;
  verifyReply = ok200();
});

const verify = async (ref = REF, init) => { const r = await fetch(`${API}/verify/${ref}`, init); return { status: r.status, json: await r.json() }; };

// ---------- the happy path ----------

test('a real, matching, successful payment is verified', async () => {
  const r = await verify();
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.equal(r.json.data.verified, true);
  assert.equal(r.json.data.outcome, 'verified');
  assert.equal(r.json.data.amount, 1500.5);
  assert.equal(r.json.data.currency, 'NGN');
  assert.equal((await store.get(REF)).status, 'paid');
});

test('a confirmed payment is answered from our record, without asking Paystack again', async () => {
  await verify();
  const again = await verify();
  assert.equal(again.json.data.verified, true);
  assert.equal(paystackCalls, 1);
});

test('the response contains only safe fields', async () => {
  const r = await verify();
  assert.deepEqual(Object.keys(r.json.data).sort(), ['amount', 'currency', 'outcome', 'paidAt', 'reference', 'verified']);
});

// ---------- status handling: only "success" can be paid ----------

test('API-level status:true does NOT mean paid: data.status "failed" is rejected', async () => {
  verifyReply = ok200({ status: 'failed', gateway_response: 'Declined' });
  const r = await verify();
  assert.equal(r.json.success, true);              // the API call worked...
  assert.equal(r.json.data.verified, false);       // ...but the payment did not
  assert.equal(r.json.data.outcome, 'failed');
  assert.notEqual((await store.get(REF)).status, 'paid');
});

for (const [paystackStatus, outcome] of [['abandoned', 'abandoned'], ['ongoing', 'pending'], ['pending', 'pending'], ['processing', 'pending'], ['queued', 'pending'], ['reversed', 'reversed'], ['teleported', 'unknown']]) {
  test(`Paystack status "${paystackStatus}" is NOT verified (outcome: ${outcome})`, async () => {
    verifyReply = ok200({ status: paystackStatus });
    const r = await verify();
    assert.equal(r.status, 200);
    assert.equal(r.json.data.verified, false);
    assert.equal(r.json.data.outcome, outcome);
    assert.notEqual((await store.get(REF)).status, 'paid');
  });
}

test('a failed attempt can still be paid later (a retry on the same checkout)', async () => {
  verifyReply = ok200({ status: 'failed' });
  assert.equal((await verify()).json.data.verified, false);
  verifyReply = ok200({ status: 'success' });
  assert.equal((await verify()).json.data.verified, true);
});

// ---------- mismatches are rejected ----------

test('amount mismatch (customer paid LESS) is rejected', async () => {
  verifyReply = ok200({ amount: 100000 });
  const r = await verify();
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'TRANSACTION_MISMATCH');
  assert.deepEqual(r.json.error.details.fields, ['amount']);
  assert.notEqual((await store.get(REF)).status, 'paid');
  assert.equal((await store.get(REF)).flag, 'mismatch');
});

test('amount mismatch (customer paid MORE) is also rejected', async () => {
  verifyReply = ok200({ amount: 999999 });
  assert.equal((await verify()).json.error.code, 'TRANSACTION_MISMATCH');
});

test('currency mismatch is rejected', async () => {
  verifyReply = ok200({ currency: 'USD' });
  const r = await verify();
  assert.equal(r.status, 409);
  assert.deepEqual(r.json.error.details.fields, ['currency']);
});

test('reference mismatch is rejected', async () => {
  verifyReply = ok200({ reference: 'SOMEONE-ELSES-REF' });
  const r = await verify();
  assert.equal(r.status, 409);
  assert.deepEqual(r.json.error.details.fields, ['reference']);
});

test('several mismatches are all reported (field names only, never the values)', async () => {
  verifyReply = ok200({ amount: 1, currency: 'GHS', reference: 'OTHER' });
  const r = await verify();
  assert.deepEqual(r.json.error.details.fields.sort(), ['amount', 'currency', 'reference']);
  const text = JSON.stringify(r.json);
  assert.ok(!text.includes('150050') && !text.includes('GHS'), 'no expected or actual values in the response');
});

test('a non-numeric amount is treated as a mismatch', async () => {
  verifyReply = ok200({ amount: 'lots' });
  assert.deepEqual((await verify()).json.error.details.fields, ['amount']);
});

// ---------- invalid references ----------

test('a malformed reference is rejected before anything else', async () => {
  const r = await verify('bad%20ref%21');
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'VALIDATION_ERROR');
  assert.equal(paystackCalls, 0);
});

test('a well-formed reference we never created is "unknown", and Paystack is NOT contacted', async () => {
  const r = await verify('PB-THIS-WAS-NEVER-PAID');
  assert.equal(r.status, 404);
  assert.equal(r.json.error.code, 'UNKNOWN_REFERENCE');
  assert.equal(paystackCalls, 0);
});

// ---------- provider problems ----------

test('Paystack says the reference is not found: safe 404, nothing marked paid', async () => {
  verifyReply = { httpStatus: 404, body: { status: false, message: 'Transaction reference not found' } };
  const r = await verify();
  assert.equal(r.status, 404);
  assert.equal(r.json.error.code, 'PAYMENT_PROVIDER_ERROR');
  assert.notEqual((await store.get(REF)).status, 'paid');
});

test('wrong API key: customer gets a generic 502 and no key leaks', async () => {
  useClientForTesting(createPaystackClient({ baseUrl: paystackUrl, secretKey: 'sk_test_WRONGWRONGWRONG', timeoutMs: 400, allowInsecureHttp: true }));
  const r = await verify();
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, 'PAYMENT_PROVIDER_ERROR');
  const text = JSON.stringify(r.json);
  assert.ok(!text.includes('WRONGWRONG') && !/key/i.test(r.json.error.message));
});

test('Paystack unreachable: 502, nothing marked paid', async () => {
  useClientForTesting(createPaystackClient({ baseUrl: 'http://127.0.0.1:1', secretKey: FAKE_KEY, timeoutMs: 400, allowInsecureHttp: true }));
  const r = await verify();
  assert.equal(r.status, 502);
  assert.notEqual((await store.get(REF)).status, 'paid');
});

test('a malformed Paystack response is refused, not trusted', async () => {
  verifyReply = { httpStatus: 200, body: { status: true, message: 'ok' } };   // no data object
  const r = await verify();
  assert.equal(r.status, 502);
  assert.notEqual((await store.get(REF)).status, 'paid');
});

// ---------- the browser cannot declare a payment successful ----------

test('query strings and headers cannot change the result', async () => {
  verifyReply = ok200({ status: 'abandoned' });
  const r = await verify(`${REF}?status=success&amount=${EXPECTED_KOBO}&verified=true`, { headers: { 'X-Status': 'success' } });
  assert.equal(r.json.data.verified, false);
  assert.equal(r.json.data.outcome, 'abandoned');
});

test('there is no route that accepts a status from the client (POST/PUT/PATCH are not routable)', async () => {
  for (const method of ['POST', 'PUT', 'PATCH']) {
    const res = await fetch(`${API}/verify/${REF}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'success', verified: true, amount: EXPECTED_KOBO }) });
    assert.equal(res.status, 404);
  }
  assert.notEqual((await store.get(REF)).status, 'paid');
});

test('only a real Paystack "success" can ever mark a payment paid', async () => {
  for (const status of ['failed', 'abandoned', 'pending', 'ongoing', 'reversed']) {
    verifyReply = ok200({ status });
    await verify();
    assert.notEqual((await store.get(REF)).status, 'paid', `status ${status} must not mark paid`);
  }
});

// ---------- initialise records what we expect ----------

test('initialising a payment records the expected amount and currency in our ledger', async () => {
  // A fake Paystack that also answers /transaction/initialize
  const init = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; }); req.on('end', () => {
      const body = JSON.parse(raw);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: true, message: 'Authorization URL created', data: { authorization_url: 'https://checkout.paystack.com/xyz', access_code: 'a', reference: body.reference } }));
    });
  });
  await new Promise((r) => init.listen(0, r));
  useClientForTesting(createPaystackClient({ baseUrl: `http://127.0.0.1:${init.address().port}`, secretKey: FAKE_KEY, allowInsecureHttp: true }));
  const res = await fetch(`${API}/initialize`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'ledger-test-0001' }, body: JSON.stringify({ name: 'Ada Obi', email: 'ada@example.com', amount: 1500.5 }) });
  const json = await res.json();
  init.close();
  assert.equal(res.status, 201);
  const record = await store.get(json.data.reference);
  assert.equal(record.amountKobo, 150050);
  assert.equal(record.currency, 'NGN');
  assert.equal(record.status, 'initialized');
});
