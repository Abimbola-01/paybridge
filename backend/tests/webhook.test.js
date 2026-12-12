// backend/tests/webhook.test.js
// Run with:  npm test
// Tests the webhook endpoint in "signing secret" mode (the newer Paystack-Signature header), the
// signature functions, duplicate handling, and safe logging. Uses FAKE secrets: no real Paystack, no real keys.

import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import util from 'node:util';

// Set BEFORE the app modules load (config is read once, at import time). Settings already present in the
// environment win over .env, so your real .env is never used by this test.
const SECRET_KEY = 'sk_test_WEBHOOKTESTSECRETKEY1234567890';
const SIGNING_SECRET = 'whsec_WEBHOOKTESTSIGNINGSECRET1234567890';
process.env.PAYSTACK_SECRET_KEY = SECRET_KEY;
process.env.PAYSTACK_WEBHOOK_SECRET = SIGNING_SECRET;

const { default: express } = await import('express');
const { config } = await import('../config/env.js');
const store = await import('../services/transactionStore.js');
const eventStore = await import('../services/webhookEventStore.js');
const { default: webhookRoutes } = await import('../routes/webhookRoutes.js');
const { default: paymentRoutes } = await import('../routes/paymentRoutes.js');
const { notFoundHandler, errorHandler } = await import('../middleware/errorHandler.js');
const { verifySigningSecretSignature, verifyLegacySignature, TOLERANCE_SECONDS } = await import('../utils/webhookSignature.js');

const REF = 'PB-WHTEST01-ABCDEF123456';
const KOBO = 150050;
const nowSec = () => Math.floor(Date.now() / 1000);
const hmac = (secret, ...parts) => { const h = crypto.createHmac('sha512', secret); parts.forEach((p) => h.update(p)); return h.digest('hex'); };
const signHeader = (body, { t = nowSec(), secret = SIGNING_SECRET, kid = 'whk_test1234' } = {}) => `t=${t},v1=${kid}:${hmac(secret, `${t}.`, body)}`;

const SENSITIVE = ['customer.private@example.com', 'AUTH_secretauthorizationcode', '4081', 'Ada Private Name'];
function eventBody(overrides = {}, dataOverrides = {}) {
  return JSON.stringify({
    event: 'charge.success',
    data: {
      id: 302961, domain: 'test', status: 'success', reference: REF, amount: KOBO, currency: 'NGN',
      paid_at: '2026-12-09T10:00:00.000Z', gateway_response: 'Successful', channel: 'card',
      customer: { email: 'customer.private@example.com', first_name: 'Ada Private Name' },
      authorization: { authorization_code: 'AUTH_secretauthorizationcode', last4: '4081', bin: '408408' },
      ...dataOverrides,
    },
    ...overrides,
  });
}

let server, WEBHOOK_URL, API;
const logs = [];
before(async () => {
  for (const level of ['log', 'warn', 'error']) mock.method(console, level, (...a) => { logs.push(a.map((x) => (typeof x === 'string' ? x : util.inspect(x))).join(' ')); });
  const app = express();
  app.use('/api/webhooks', webhookRoutes);       // BEFORE express.json(), exactly like server.js
  app.use(express.json());
  app.use('/api/payments', paymentRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise((r) => server.on('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  WEBHOOK_URL = `${base}/api/webhooks/paystack`; API = `${base}/api/payments`;
});
after(async () => { server.close(); mock.restoreAll(); });
beforeEach(async () => {
  await store.clearForTests(); eventStore.clearForTests(); logs.length = 0;
  await store.recordInitialized({ reference: REF, amountKobo: KOBO, currency: 'NGN' });
});

const send = async (body, headers = {}) => {
  const r = await fetch(WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  return { status: r.status, json: await r.json() };
};
const sendSigned = (body, opts) => send(body, { 'Paystack-Signature': signHeader(body, opts) });

// =====================================================================
// 1. Signature function (the Paystack-Signature scheme)
// =====================================================================
const raw = (s) => Buffer.from(s);

test('signature: a correctly signed body is accepted', async () => {
  const body = eventBody();
  assert.deepEqual(verifySigningSecretSignature(raw(body), signHeader(body), [SIGNING_SECRET]), { ok: true });
});

test('signature: a body changed by even one character is rejected', async () => {
  const body = eventBody();
  const header = signHeader(body);
  const result = verifySigningSecretSignature(raw(body.replace('150050', '150051')), header, [SIGNING_SECRET]);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no_matching_signature');
});

test('signature: signed with the wrong secret is rejected', async () => {
  const body = eventBody();
  assert.equal(verifySigningSecretSignature(raw(body), signHeader(body, { secret: 'whsec_somebodyelse' }), [SIGNING_SECRET]).ok, false);
});

test('signature: changing the timestamp invalidates the signature (the timestamp is signed)', async () => {
  const body = eventBody();
  const t = nowSec();
  const header = signHeader(body, { t });
  const forged = header.replace(`t=${t}`, `t=${t + 5}`);
  assert.equal(verifySigningSecretSignature(raw(body), forged, [SIGNING_SECRET]).ok, false);
});

test(`signature: timestamps further than ${TOLERANCE_SECONDS}s from now are rejected (replay protection), nearer ones accepted`, async () => {
  const body = eventBody();
  const now = nowSec();
  const at = (t) => verifySigningSecretSignature(raw(body), signHeader(body, { t }), [SIGNING_SECRET], now);
  assert.equal(at(now - 301).reason, 'timestamp_out_of_window');
  assert.equal(at(now + 301).reason, 'timestamp_out_of_window');
  assert.equal(at(now - 299).ok, true);
  assert.equal(at(now + 299).ok, true);
});

test('signature: during secret rotation (two v1 entries) either valid one is enough', async () => {
  const body = eventBody(); const t = nowSec();
  const oldSecret = 'whsec_OLDSECRET'; const newSecret = SIGNING_SECRET;
  const header = `t=${t},v1=whk_old:${hmac(oldSecret, `${t}.`, body)},v1=whk_new:${hmac(newSecret, `${t}.`, body)}`;
  assert.equal(verifySigningSecretSignature(raw(body), header, [newSecret]).ok, true);
  assert.equal(verifySigningSecretSignature(raw(body), header, ['whsec_neither', oldSecret]).ok, true);
  assert.equal(verifySigningSecretSignature(raw(body), header, ['whsec_neither']).ok, false);
});

test('signature: unknown extra fields in the header are ignored', async () => {
  const body = eventBody(); const t = nowSec();
  const header = `${signHeader(body, { t })},v2=future:abcdef,extra=1`;
  assert.equal(verifySigningSecretSignature(raw(body), header, [SIGNING_SECRET]).ok, true);
});

test('signature: malformed, missing or odd headers are all rejected without crashing', async () => {
  const body = eventBody(); const t = nowSec(); const good = hmac(SIGNING_SECRET, `${t}.`, body);
  const cases = {
    missing: undefined, empty: '', garbage: 'hello', 'no t': `v1=k:${good}`, 'no v1': `t=${t}`,
    'duplicate t': `t=${t},t=${t},v1=k:${good}`, 'non-numeric t': `t=abc,v1=k:${good}`,
    'short signature': `t=${t},v1=k:abcd`, 'upper-case hex': `t=${t},v1=k:${good.toUpperCase()}`,
    'no key id separator': `t=${t},v1=${good}`, 'non-hex 128 chars': `t=${t},v1=k:${'z'.repeat(128)}`,
  };
  for (const [name, header] of Object.entries(cases)) {
    assert.equal(verifySigningSecretSignature(raw(body), header, [SIGNING_SECRET]).ok, false, name);
  }
});

test('signature: a body that was parsed and re-serialised no longer matches (why we need the RAW bytes)', async () => {
  const original = '{"event":"charge.success","data":{"amount":1.50,"reference":"X"}}';
  const header = signHeader(original);
  const reserialised = JSON.stringify(JSON.parse(original));   // 1.50 becomes 1.5
  assert.notEqual(original, reserialised);
  assert.equal(verifySigningSecretSignature(raw(original), header, [SIGNING_SECRET]).ok, true);
  assert.equal(verifySigningSecretSignature(raw(reserialised), header, [SIGNING_SECRET]).ok, false);
});

test('signature: a body that is not a raw Buffer is rejected', async () => {
  const body = eventBody();
  assert.equal(verifySigningSecretSignature(JSON.parse(body), signHeader(body), [SIGNING_SECRET]).reason, 'body_not_raw');
});

// =====================================================================
// 2. Legacy signature function (X-Paystack-Signature, deprecated)
// =====================================================================
test('legacy signature: valid accepted; wrong key, tampered body, odd headers rejected', async () => {
  const body = eventBody(); const good = hmac(SECRET_KEY, body);
  assert.equal(verifyLegacySignature(raw(body), good, SECRET_KEY).ok, true);
  assert.equal(verifyLegacySignature(raw(body), hmac('sk_test_other', body), SECRET_KEY).ok, false);
  assert.equal(verifyLegacySignature(raw(body + ' '), good, SECRET_KEY).ok, false);
  for (const h of [undefined, '', 'nothex', good.slice(0, 100), good.toUpperCase()]) assert.equal(verifyLegacySignature(raw(body), h, SECRET_KEY).ok, false);
});

// =====================================================================
// 3. The endpoint: invalid signatures are rejected and change nothing
// =====================================================================
test('endpoint: a valid signed charge.success marks the payment paid via the webhook', async () => {
  const r = await sendSigned(eventBody());
  assert.equal(r.status, 200);
  assert.equal(r.json.data.result, 'processed');
  const record = await store.get(REF);
  assert.equal(record.status, 'paid');
  assert.equal(record.paidVia, 'webhook');
  assert.equal(record.paidAt, '2026-12-09T10:00:00.000Z');
});

test('endpoint: after a webhook payment, the verify endpoint confirms it from our record (no Paystack call needed)', async () => {
  await sendSigned(eventBody());
  const res = await fetch(`${API}/verify/${REF}`);
  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.data.verified, true);
  assert.equal(json.data.amount, 1500.5);
});

const mustReject = async (name, makeRequest) => {
  const r = await makeRequest();
  assert.equal(r.status, 401, `${name}: status`);
  assert.equal(r.json.error.code, 'INVALID_SIGNATURE', `${name}: code`);
  assert.equal(r.json.error.message, 'Invalid signature.', `${name}: message reveals nothing`);
  assert.equal((await store.get(REF)).status, 'initialized', `${name}: nothing changed`);
};

test('endpoint: rejects a missing signature', async () => mustReject('missing', () => send(eventBody())));
test('endpoint: rejects an empty body that carries a signature made for some OTHER body', async () => mustReject('empty body, wrong signature', () => send('', { 'Paystack-Signature': signHeader(eventBody()) })));
test('endpoint: an empty body with no signature is rejected too', async () => mustReject('empty body, no signature', () => send('')));
test('endpoint: an empty body that IS validly signed is authentic but not JSON, so it gets 400 (and never crashes)', async () => {
  const r = await send('', { 'Paystack-Signature': signHeader('') });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'INVALID_JSON');
});
test('endpoint: rejects a body tampered after signing', async () => mustReject('tampered', async () => {
  const body = eventBody(); const header = signHeader(body);
  return send(body.replace('"amount":150050', '"amount":1'), { 'Paystack-Signature': header });
}));
test('endpoint: rejects a signature made with the wrong secret', async () => mustReject('wrong secret', () => { const b = eventBody(); return send(b, { 'Paystack-Signature': signHeader(b, { secret: 'whsec_attacker' }) }); }));
test('endpoint: rejects a replayed webhook with an old timestamp', async () => mustReject('stale', () => { const b = eventBody(); return send(b, { 'Paystack-Signature': signHeader(b, { t: nowSec() - 1000 }) }); }));
test('endpoint: rejects garbage in the signature header', async () => mustReject('garbage', () => send(eventBody(), { 'Paystack-Signature': 'sha512=totally-not-valid' })));

test('endpoint: DOWNGRADE PROTECTION: with a signing secret configured, a valid deprecated X-Paystack-Signature alone is NOT enough', async () => mustReject('downgrade', () => {
  const b = eventBody();
  return send(b, { 'X-Paystack-Signature': hmac(SECRET_KEY, b) });
}));

test('endpoint: a rejected webhook is logged with a reason but never with the signature or body', async () => {
  const b = eventBody();
  await send(b, { 'Paystack-Signature': signHeader(b, { secret: 'whsec_attacker' }) });
  const text = logs.join('\n');
  assert.match(text, /rejected: invalid signature \(no_matching_signature\)/);
  assert.ok(!text.includes('whsec_attacker') && !text.includes('customer.private@example.com'));
});

test('endpoint: if express.json() ran BEFORE the webhook route, even valid signatures would fail (why route order matters)', async () => {
  const wrongOrder = express();
  wrongOrder.use(express.json());
  wrongOrder.use('/api/webhooks', webhookRoutes);
  wrongOrder.use(errorHandler);
  const s = wrongOrder.listen(0); await new Promise((r) => s.on('listening', r));
  const body = eventBody();
  const res = await fetch(`http://127.0.0.1:${s.address().port}/api/webhooks/paystack`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Paystack-Signature': signHeader(body) }, body });
  s.close();
  assert.equal(res.status, 401);
});

// =====================================================================
// 4. Duplicates and idempotency
// =====================================================================
test('duplicate: the exact same event delivered again is recognised and changes nothing', async () => {
  const body = eventBody();
  const first = await sendSigned(body);
  const paidAtAfterFirst = (await store.get(REF)).paidAt;
  const second = await sendSigned(body);
  assert.equal(first.json.data.result, 'processed');
  assert.equal(second.status, 200);                       // still 200 so Paystack stops retrying
  assert.equal(second.json.data.result, 'duplicate');
  assert.equal((await store.get(REF)).paidAt, paidAtAfterFirst);
});

test('duplicate: a Paystack RETRY (new timestamp, new signature, same event) is also a duplicate', async () => {
  const body = eventBody();
  await sendSigned(body, { t: nowSec() - 120 });
  const retry = await sendSigned(body, { t: nowSec() });
  assert.equal(retry.json.data.result, 'duplicate');
});

test('duplicate: 10 identical events arriving at the same moment are processed exactly once', async () => {
  const body = eventBody();
  const results = await Promise.all(Array.from({ length: 10 }, () => sendSigned(body)));
  const counts = results.reduce((acc, r) => ({ ...acc, [r.json.data.result]: (acc[r.json.data.result] || 0) + 1 }), {});
  assert.deepEqual(counts, { processed: 1, duplicate: 9 });
  assert.equal((await store.get(REF)).status, 'paid');
});

test('idempotent state: even if the duplicate record is lost (e.g. restart), marking paid again changes nothing', async () => {
  await sendSigned(eventBody());
  const before = await store.get(REF);
  eventStore.clearForTests();                              // simulate a restart wiping the event memory
  const again = await sendSigned(eventBody());
  assert.equal(again.json.data.result, 'already_paid');
  assert.deepEqual(await store.get(REF), before);                // identical record: paidAt, paidVia untouched
});

test('idempotent state: a different event for an already-paid payment (e.g. a resend with another id) changes nothing', async () => {
  await sendSigned(eventBody());
  const before = await store.get(REF);
  const r = await sendSigned(eventBody({}, { id: 999999 }));
  assert.equal(r.json.data.result, 'already_paid');
  assert.deepEqual(await store.get(REF), before);
});

test('idempotent state: if the customer verified first, the later webhook is a no-op', async () => {
  await store.markPaid(REF, '2026-12-09T09:59:00.000Z', 'verify');
  const r = await sendSigned(eventBody());
  assert.equal(r.json.data.result, 'already_paid');
  assert.equal((await store.get(REF)).paidVia, 'verify');
  assert.equal((await store.get(REF)).paidAt, '2026-12-09T09:59:00.000Z');
});

// =====================================================================
// 5. Safe status updates: only a genuine, matching success marks paid
// =====================================================================
test('safety: amount mismatch is flagged, answered 200, and NOT marked paid', async () => {
  const r = await sendSigned(eventBody({}, { amount: 100 },).replace('"amount":150050', '"amount":100'));
  assert.equal(r.status, 200);
  assert.equal(r.json.data.result, 'mismatch');
  assert.equal((await store.get(REF)).status, 'initialized');
  assert.equal((await store.get(REF)).flag, 'mismatch');
});

test('safety: currency mismatch is NOT marked paid', async () => {
  const r = await sendSigned(eventBody({}, { currency: 'USD' }));
  assert.equal(r.json.data.result, 'mismatch');
  assert.notEqual((await store.get(REF)).status, 'paid');
});

test('safety: a reference PayBridge never created is acknowledged and ignored (other apps on the same account)', async () => {
  const r = await sendSigned(eventBody({}, { reference: 'SOME-OTHER-APPS-PAYMENT' }));
  assert.equal(r.status, 200);
  assert.equal(r.json.data.result, 'ignored');
  assert.equal((await store.get(REF)).status, 'initialized');
});

test('safety: a charge.success whose status is not "success" does not mark paid', async () => {
  const r = await sendSigned(eventBody({}, { status: 'failed' }));
  assert.equal(r.json.data.result, 'ignored');
  assert.notEqual((await store.get(REF)).status, 'paid');
});

test('safety: other event types are acknowledged (200) and ignored', async () => {
  for (const event of ['refund.processed', 'transfer.success', 'charge.dispute.create', 'subscription.create']) {
    const r = await sendSigned(eventBody({ event }));
    assert.equal(r.status, 200, event);
    assert.equal(r.json.data.result, 'ignored', event);
  }
  assert.equal((await store.get(REF)).status, 'initialized');
});

test('safety: unexpected payload shapes never crash the endpoint', async () => {
  for (const body of ['{}', '{"event":"charge.success"}', '{"event":"charge.success","data":null}', '{"event":"charge.success","data":{"reference":123}}', '{"event":"charge.success","data":{"reference":"bad ref!"}}', '[]', '"just a string"', '123']) {
    const r = await sendSigned(body);
    assert.equal(r.status, 200, body);
    assert.equal(r.json.data.result, 'ignored', body);
  }
});

test('safety: a correctly signed body that is not valid JSON gets 400', async () => {
  const r = await sendSigned('{not json');
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'INVALID_JSON');
});

test('safety: an oversized body is refused (413) before any signature work', async () => {
  const big = 'x'.repeat(300 * 1024);
  const r = await send(big, { 'Paystack-Signature': signHeader(big) });
  assert.equal(r.status, 413);
});

test('safety: the webhook route only accepts POST', async () => {
  const res = await fetch(WEBHOOK_URL);
  assert.equal(res.status, 404);
});

// =====================================================================
// 6. Logging: no sensitive information, ever
// =====================================================================
test('logging: processing a real-looking event logs only the event, our reference and the result', async () => {
  const body = eventBody();
  const header = signHeader(body);
  await send(body, { 'Paystack-Signature': header });
  await send(body, { 'Paystack-Signature': header });          // duplicate too
  const text = logs.join('\n');
  assert.match(text, /\[webhook\] charge\.success ref=PB-WHTEST01-ABCDEF123456 -> processed/);
  assert.match(text, /-> duplicate/);
  for (const secretValue of [...SENSITIVE, SECRET_KEY, SIGNING_SECRET, header, header.split('v1=')[1], 'sk_test_', 'whsec_', 'Paystack-Signature']) {
    assert.ok(!text.includes(secretValue), `log must not contain: ${secretValue.slice(0, 25)}`);
  }
});

test('logging: a mismatch is logged as an error with field NAMES, not values', async () => {
  await sendSigned(eventBody({}, { amount: 100 }).replace('"amount":150050', '"amount":100'));
  const text = logs.join('\n');
  assert.match(text, /-> mismatch \(amount\)/);
  assert.ok(!text.includes('150050') && !text.includes('customer.private@example.com'));
});

test('logging: the responses never contain secrets or customer data either', async () => {
  const body = eventBody();
  const r = await send(body, { 'Paystack-Signature': signHeader(body) });
  const text = JSON.stringify(r.json);
  for (const s of [...SENSITIVE, SECRET_KEY, SIGNING_SECRET]) assert.ok(!text.includes(s));
});

test('config: the signing secret is hidden from console.log and JSON.stringify', async () => {
  assert.ok(!JSON.stringify(config).includes('whsec_'));
  assert.ok(!util.inspect(config, { depth: 5 }).includes('whsec_'));
});
