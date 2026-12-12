// backend/tests/database.test.js
// Run with:  npm test
// Database behaviour: persistence, duplicates, idempotency after a restart, and failed operations.

import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SECRET_KEY = 'sk_test_DATABASETESTKEY1234567890';
process.env.PAYSTACK_SECRET_KEY = SECRET_KEY;
process.env.PAYSTACK_WEBHOOK_SECRET = '';

const { default: express } = await import('express');
const { openDatabase } = await import('../database/db.js');
const store = await import('../services/transactionStore.js');
const eventStore = await import('../services/webhookEventStore.js');
const idempotency = await import('../utils/idempotencyStore.js');
const { createPaystackClient, useClientForTesting } = await import('../services/paystackService.js');
const { default: paymentRoutes } = await import('../routes/paymentRoutes.js');
const { default: webhookRoutes } = await import('../routes/webhookRoutes.js');
const { errorHandler } = await import('../middleware/errorHandler.js');

let fakePaystack, server, base, calls, paystackDown;
before(async () => {
  for (const level of ['log', 'warn', 'error']) mock.method(console, level, () => { });
  fakePaystack = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      calls++;
      const { reference } = JSON.parse(raw);
      res.writeHead(paystackDown ? 500 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: !paystackDown, data: { reference, access_code: 'a', authorization_url: `https://checkout.paystack.com/${reference}` } }));
    });
  });
  await new Promise((r) => fakePaystack.listen(0, r));
  useClientForTesting(createPaystackClient({ baseUrl: `http://127.0.0.1:${fakePaystack.address().port}`, secretKey: SECRET_KEY, allowInsecureHttp: true }));

  const app = express();
  app.use('/api/webhooks', webhookRoutes);
  app.use(express.json());
  app.use('/api/payments', paymentRoutes);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); fakePaystack.close(); mock.restoreAll(); });
beforeEach(async () => {
  await store.setReadOnlyForTests(false);
  await store.clearForTests(); eventStore.clearForTests(); idempotency.clearForTests();
  calls = 0; paystackDown = false;
});

const details = { name: 'Ada Obi', email: 'ada@example.com', amount: 1500.5 };
async function initialize(body = details, key = 'test-key-0001') {
  const r = await fetch(`${base}/payments/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() };
}

test('a record survives closing and reopening a database file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paybridge-'));
  const file = join(dir, 'test.db');
  let db = openDatabase(file);
  db.prepare("INSERT INTO transactions (reference, amount_kobo, currency, created_at, updated_at) VALUES ('PB-1', 100, 'NGN', 'x', 'x')").run();
  db.close();
  db = openDatabase(file);
  assert.equal(db.prepare('SELECT amount_kobo FROM transactions').get().amount_kobo, 100);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('initialise saves the customer, amount, status and checkout link', async () => {
  const r = await initialize();
  const row = await store.get(r.json.data.reference);
  assert.equal(row.name, 'Ada Obi');
  assert.equal(row.email, 'ada@example.com');
  assert.equal(row.amountKobo, 150050);
  assert.equal(row.status, 'initialized');
  assert.equal(row.authorizationUrl, r.json.data.authorizationUrl);
  assert.ok(row.createdAt && row.updatedAt);
});

test('a duplicate reference is rejected and the first record is unchanged', async () => {
  await store.recordInitialized({ reference: 'PB-DUP', amountKobo: 100, currency: 'NGN' });
  await assert.rejects(() => store.recordInitialized({ reference: 'PB-DUP', amountKobo: 999, currency: 'NGN' }), /UNIQUE constraint/);
  assert.equal((await store.get('PB-DUP')).amountKobo, 100);
});

test('after a restart, the same Idempotency-Key returns the same checkout', async () => {
  const first = await initialize();
  idempotency.clearForTests();                 // what a restart does to the in-memory store
  const second = await initialize();
  assert.equal(second.json.data.reference, first.json.data.reference);
  assert.equal(calls, 1);
});

test('after a restart, reusing a key with different details is still refused', async () => {
  await initialize();
  idempotency.clearForTests();
  const r = await initialize({ ...details, amount: 2000 });
  assert.equal(r.status, 422);
});

test('if Paystack fails, the same key can be retried', async () => {
  paystackDown = true;
  assert.equal((await initialize()).status, 502);
  paystackDown = false;
  assert.equal((await initialize()).status, 201);
});

test('database write failure: safe 500 and Paystack is never called', async () => {
  await store.setReadOnlyForTests(true);
  const r = await initialize();
  assert.equal(r.status, 500);
  assert.equal(r.json.error.code, 'INTERNAL_ERROR');
  assert.ok(!/sqlite|readonly/i.test(JSON.stringify(r.json)));
  assert.equal(calls, 0);
});

test('database failure during a webhook: 500, then the retry succeeds', async () => {
  await store.recordInitialized({ reference: 'PB-HOOK', amountKobo: 100, currency: 'NGN' });
  const body = JSON.stringify({ event: 'charge.success', data: { id: 1, status: 'success', reference: 'PB-HOOK', amount: 100, currency: 'NGN' } });
  const headers = { 'X-Paystack-Signature': crypto.createHmac('sha512', SECRET_KEY).update(body).digest('hex') };
  const send = () => fetch(`${base}/webhooks/paystack`, { method: 'POST', headers, body });

  await store.setReadOnlyForTests(true);
  assert.equal((await send()).status, 500);    // non-200 makes Paystack retry
  await store.setReadOnlyForTests(false);
  const retry = await send();
  assert.equal((await retry.json()).data.result, 'processed');
  assert.equal((await store.get('PB-HOOK')).status, 'paid');
});
