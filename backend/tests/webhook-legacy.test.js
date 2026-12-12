// backend/tests/webhook-legacy.test.js
// The endpoint when NO signing secret is configured: it falls back to the deprecated X-Paystack-Signature
// header (HMAC-SHA512 of the raw body, keyed with the secret key). Fake secrets only.

import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const SECRET_KEY = 'sk_test_LEGACYMODETESTKEY1234567890';
process.env.PAYSTACK_SECRET_KEY = SECRET_KEY;
process.env.PAYSTACK_WEBHOOK_SECRET = '';          // present-but-empty wins over any value in .env

const { default: express } = await import('express');
const { getWebhookConfig } = await import('../config/env.js');
const store = await import('../services/transactionStore.js');
const eventStore = await import('../services/webhookEventStore.js');
const { default: webhookRoutes } = await import('../routes/webhookRoutes.js');
const { notFoundHandler, errorHandler } = await import('../middleware/errorHandler.js');

const REF = 'PB-LEGACY01-ABCDEF123456';
const KOBO = 50000;
const body = JSON.stringify({ event: 'charge.success', data: { id: 777, status: 'success', reference: REF, amount: KOBO, currency: 'NGN', paid_at: '2026-12-09T11:00:00.000Z' } });
const legacy = (b, key = SECRET_KEY) => crypto.createHmac('sha512', key).update(b).digest('hex');

let server, URL_;
before(async () => {
  for (const level of ['log', 'warn', 'error']) mock.method(console, level, () => { });
  const app = express(); app.use('/api/webhooks', webhookRoutes); app.use(express.json()); app.use(notFoundHandler); app.use(errorHandler);
  server = app.listen(0); await new Promise((r) => server.on('listening', r));
  URL_ = `http://127.0.0.1:${server.address().port}/api/webhooks/paystack`;
});
after(async () => { server.close(); mock.restoreAll(); });
beforeEach(async () => { await store.clearForTests(); eventStore.clearForTests(); await store.recordInitialized({ reference: REF, amountKobo: KOBO, currency: 'NGN' }); });
const send = async (b, headers) => { const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: b }); return { status: r.status, json: await r.json() }; };

test('mode: with no signing secret but a valid test key, PayBridge uses the legacy header', async () => {
  assert.equal(getWebhookConfig().mode, 'legacy');
});

test('legacy: a correctly signed event is processed, then a repeat is a duplicate', async () => {
  const headers = { 'X-Paystack-Signature': legacy(body) };
  const first = await send(body, headers);
  const second = await send(body, headers);
  assert.equal(first.status, 200); assert.equal(first.json.data.result, 'processed');
  assert.equal(second.json.data.result, 'duplicate');
  assert.equal((await store.get(REF)).status, 'paid');
});

test('legacy: rejects missing, wrong-key, tampered and malformed signatures and changes nothing', async () => {
  const cases = [
    {}, { 'X-Paystack-Signature': legacy(body, 'sk_test_attacker') }, { 'X-Paystack-Signature': 'nothex' },
    { 'X-Paystack-Signature': legacy(body.replace('50000', '1')) },
  ];
  for (const headers of cases) { const r = await send(body, headers); assert.equal(r.status, 401); assert.equal(r.json.error.code, 'INVALID_SIGNATURE'); }
  assert.equal((await store.get(REF)).status, 'initialized');
});

test('legacy: the newer Paystack-Signature header alone is not accepted in this mode', async () => {
  const t = Math.floor(Date.now() / 1000);
  const hex = crypto.createHmac('sha512', SECRET_KEY).update(`${t}.`).update(body).digest('hex');
  const r = await send(body, { 'Paystack-Signature': `t=${t},v1=k:${hex}` });
  assert.equal(r.status, 401);
});

test('legacy: amount mismatch is flagged and not marked paid', async () => {
  const b = body.replace('50000', '100');
  const r = await send(b, { 'X-Paystack-Signature': legacy(b) });
  assert.equal(r.json.data.result, 'mismatch');
  assert.notEqual((await store.get(REF)).status, 'paid');
});
