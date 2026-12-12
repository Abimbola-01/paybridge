// backend/tests/security.test.js
// Run with:  npm test
// Phase 12 tests. They exercise the REAL application (createApp from backend/app.js: the same middleware chain
// the server uses) against a FAKE Paystack on your own computer. No real Paystack, no real keys, no real money.
//
// What is covered: invalid requests, missing credentials, duplicate payment/webhook events, invalid webhook
// signatures, frontend manipulation of payment status, CORS, security headers, rate limits, safe logging.

import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Fake secrets, set BEFORE the app loads (config is read once at import time).
const SECRET_KEY = 'sk_test_SECURITYTESTKEY1234567890';
const SIGNING_SECRET = 'whsec_SECURITYTESTSIGNING1234567890';
process.env.PAYSTACK_SECRET_KEY = SECRET_KEY;
process.env.PAYSTACK_WEBHOOK_SECRET = SIGNING_SECRET;
process.env.CORS_ORIGIN = '';

const { createApp } = await import('../app.js');
const { createRateLimiters } = await import('../middleware/rateLimiters.js');
const { createPaystackClient, useClientForTesting } = await import('../services/paystackService.js');
const store = await import('../services/transactionStore.js');
const eventStore = await import('../services/webhookEventStore.js');
const { redact, safeForLog } = await import('../utils/redact.js');

const PROJECT_ROOT = path.join(import.meta.dirname, '..', '..');
const nowSec = () => Math.floor(Date.now() / 1000);
const hmac = (secret, ...parts) => { const h = crypto.createHmac('sha512', secret); parts.forEach((p) => h.update(p)); return h.digest('hex'); };
const signHeader = (body, { t = nowSec(), secret = SIGNING_SECRET } = {}) => `t=${t},v1=whk_test:${hmac(secret, `${t}.`, body)}`;

// ---------- a fake Paystack ----------
let fakePaystack, paystackUrl, initializeCalls, verifyCalls, verifyReply;
function startFakePaystack() {
  return new Promise((resolve) => {
    fakePaystack = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const send = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
        if (req.url === '/transaction/initialize') {
          initializeCalls.push(JSON.parse(raw));
          const body = JSON.parse(raw);
          return send(200, { status: true, message: 'ok', data: { authorization_url: 'https://checkout.paystack.com/abc123', access_code: 'x', reference: body.reference } });
        }
        if (req.url.startsWith('/transaction/verify/')) {
          verifyCalls.push(req.url);
          return send(200, { status: true, message: 'ok', data: verifyReply });
        }
        return send(404, { status: false, message: 'nope' });
      });
    });
    fakePaystack.listen(0, () => { paystackUrl = `http://127.0.0.1:${fakePaystack.address().port}`; resolve(); });
  });
}

let server, BASE;
const logs = [];
async function startApp(options) {
  const app = createApp(options);
  const s = app.listen(0);
  await new Promise((r) => s.on('listening', r));
  return { s, base: `http://127.0.0.1:${s.address().port}` };
}

before(async () => {
  for (const level of ['log', 'warn', 'error']) mock.method(console, level, (...a) => { logs.push(a.map(String).join(' ')); });
  await startFakePaystack();
  // The general tests fire many requests, so they run with rate limiting switched off. The dedicated
  // rate-limit tests below build their own server with the REAL limiters.
  const passThrough = (req, res, next) => next();
  ({ s: server, base: BASE } = await startApp({ limiters: { api: passThrough, initialize: passThrough, verify: passThrough, webhookFailures: passThrough, dashboardFailures: passThrough } }));
});
after(async () => { server.close(); fakePaystack.close(); mock.restoreAll(); });

beforeEach(async () => {
  await store.clearForTests();
  eventStore.clearForTests();
  initializeCalls = [];
  verifyCalls = [];
  verifyReply = { status: 'abandoned', reference: 'x', amount: 0, currency: 'NGN' };
  logs.length = 0;
  useClientForTesting(createPaystackClient({ baseUrl: paystackUrl, secretKey: SECRET_KEY, timeoutMs: 1000, allowInsecureHttp: true }));
});

// Sends a fresh Idempotency-Key by default (the header is mandatory). Pass { 'Idempotency-Key': null } to omit it.
const post = (body, headers = {}, base = BASE) => {
  const h = { 'Content-Type': 'application/json', 'Idempotency-Key': `auto-${crypto.randomUUID()}`, ...headers };
  for (const k of Object.keys(h)) if (h[k] === null) delete h[k];
  return fetch(`${base}/api/payments/initialize`, { method: 'POST', headers: h, body: typeof body === 'string' ? body : JSON.stringify(body) });
};
const good = { name: 'Ada Obi', email: 'ada@example.com', amount: 1500.5 };
const keyOf = () => `key-${crypto.randomUUID()}`;

// =====================================================================
// 1. Invalid requests are rejected with a clean 4xx and never reach Paystack
// =====================================================================

test('invalid input: a table of bad payloads all get 400 VALIDATION_ERROR and never reach Paystack', async () => {
  const bad = [
    {}, { ...good, name: undefined }, { ...good, name: 'A' }, { ...good, name: 'x'.repeat(101) },
    { ...good, name: '<img src=x onerror=alert(1)>' }, { ...good, name: 'Ada\u0000Obi' },
    { ...good, email: 'not-an-email' }, { ...good, email: '<script>alert(1)</script>@x.co' },
    { ...good, email: 'a..b@example.com' }, { ...good, email: '.ab@example.com' }, { ...good, email: `${'a'.repeat(65)}@example.com` },
    { ...good, email: 'a b@example.com' }, { ...good, email: 'ada@example' },
    { ...good, amount: '1500' }, { ...good, amount: -5 }, { ...good, amount: 0 }, { ...good, amount: 99.99 },
    { ...good, amount: 1000000.01 }, { ...good, amount: 1e21 }, { ...good, amount: 10.123 }, { ...good, amount: null },
    { ...good, amount: [500] }, { ...good, name: { $ne: 1 } }, { ...good, email: ['a@b.co'] },
  ];
  for (const payload of bad) {
    const r = await post(payload);
    assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(payload).slice(0, 80)}`);
    assert.equal((await r.json()).error.code, 'VALIDATION_ERROR');
  }
  assert.equal(initializeCalls.length, 0, 'Paystack must never be contacted for invalid input');
  assert.equal(await store.get('anything'), null);
});

test('invalid input: names are tidied, unusual but legitimate names still work', async () => {
  for (const name of ["  Ada   Obi\n", "Adébáyọ̀ O'Brien-Smith", '李小龍', 'Zoë Ñandú']) {
    const r = await post({ ...good, name }, { 'Idempotency-Key': keyOf() });
    assert.equal(r.status, 201, `expected 201 for ${name}`);
  }
  // whitespace (including newlines) was collapsed before being stored and sent on
  assert.equal(initializeCalls[0].metadata.includes('"value":"Ada Obi"'), true);
});

test('invalid input: malformed JSON, wrong content type, oversized body and odd charsets are handled cleanly', async () => {
  let r = await post('{"name": ');
  assert.equal(r.status, 400); assert.equal((await r.json()).error.code, 'INVALID_JSON');

  r = await fetch(`${BASE}/api/payments/initialize`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(good) });
  assert.equal(r.status, 400); assert.equal((await r.json()).error.code, 'VALIDATION_ERROR');

  r = await post(JSON.stringify({ ...good, padding: 'x'.repeat(20000) }));
  assert.equal(r.status, 413); assert.equal((await r.json()).error.code, 'PAYLOAD_TOO_LARGE');

  r = await fetch(`${BASE}/api/payments/initialize`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-7' }, body: '{}' });
  assert.ok(r.status >= 400 && r.status < 500, `a bad charset is the client's fault (got ${r.status}), not a 500`);

  r = await post({ ...good }, { 'Idempotency-Key': 'short' });
  assert.equal(r.status, 400);
  assert.equal(initializeCalls.length, 0);
});

test('invalid input: bad references on the verify route are refused before any lookup', async () => {
  for (const ref of ['%00', 'a%20b', '..%2f..%2fetc%2fpasswd', "'%20OR%201=1--", 'x'.repeat(101), '%3Cscript%3E']) {
    const r = await fetch(`${BASE}/api/payments/verify/${ref}`);
    assert.ok([400, 404].includes(r.status), `${ref} -> ${r.status}`);
    assert.notEqual(r.status, 200);
  }
  assert.equal(verifyCalls.length, 0);
});

test('invalid input: unknown routes answer 404 without echoing the address back', async () => {
  const r = await fetch(`${BASE}/api/%3Cscript%3Ealert(1)%3C/script%3E`);
  assert.equal(r.status, 404);
  const text = await r.text();
  assert.ok(!text.includes('script'), 'the requested address must not be reflected');
  assert.equal(JSON.parse(text).error.code, 'ROUTE_NOT_FOUND');
});

test('invalid input: dotfiles and parent-directory paths are never served', async () => {
  for (const p of ['/.env', '/.git/config', '/%2e%2e/package.json', '/..%2fpackage.json', '/backend/server.js']) {
    const r = await fetch(`${BASE}${p}`);
    assert.notEqual(r.status, 200, `${p} must not be served`);
    const t = await r.text();
    assert.ok(!t.includes('PAYSTACK') && !t.includes('"dependencies"'));
  }
});

// =====================================================================
// 2. Payment status and amounts cannot be manipulated from the frontend
// =====================================================================

test('manipulation: a client cannot choose the reference, status, kobo amount, callback or metadata', async () => {
  const r = await post({
    ...good, status: 'paid', reference: 'PB-ATTACKER-CHOSEN', amountKobo: 1, amount_kobo: 1, paid: true,
    paidAt: '2020-01-01', currency: 'USD', callback_url: 'https://evil.example', callbackUrl: 'https://evil.example',
    metadata: { cancel_action: 'https://evil.example' }, flag: 'x',
  }, { 'Idempotency-Key': keyOf() });
  assert.equal(r.status, 201);
  const { reference } = (await r.json()).data;
  assert.notEqual(reference, 'PB-ATTACKER-CHOSEN');
  assert.match(reference, /^PB-[A-Z0-9]+-[A-F0-9]{12}$/);

  const rec = await store.get(reference);
  assert.equal(rec.status, 'initialized');
  assert.equal(rec.amountKobo, 150050, 'amount comes only from the validated naira value');
  assert.equal(rec.currency, 'NGN');
  assert.equal(rec.paidAt, null);
  assert.equal(rec.flag, null);
  assert.equal(await store.get('PB-ATTACKER-CHOSEN'), null);

  const sent = initializeCalls[0];
  assert.equal(sent.amount, '150050');
  assert.equal(sent.currency, 'NGN');
  assert.ok(sent.callback_url.startsWith('http://localhost'), 'callback URL is built by the server, never taken from the client');
  assert.ok(!JSON.stringify(sent).includes('evil.example'));
});

test('manipulation: query strings, headers and bodies cannot make the verify route report "paid"', async () => {
  await store.recordInitialized({ reference: 'PB-NOTPAID-000000000001', amountKobo: 150050, currency: 'NGN' });
  verifyReply = { status: 'abandoned', reference: 'PB-NOTPAID-000000000001', amount: 150050, currency: 'NGN' };
  const url = `${BASE}/api/payments/verify/PB-NOTPAID-000000000001?status=success&verified=true&amount=150050&paid=true`;
  const r = await fetch(url, { headers: { 'X-Status': 'paid', Cookie: 'paid=true' } });
  const body = await r.json();
  assert.equal(body.data.verified, false);
  assert.equal(body.data.outcome, 'abandoned');
  assert.equal((await store.get('PB-NOTPAID-000000000001')).status, 'abandoned');

  const r2 = await fetch(url, { method: 'POST', body: JSON.stringify({ status: 'success' }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(r2.status, 404, 'the verify route only answers GET');
  assert.notEqual((await store.get('PB-NOTPAID-000000000001')).status, 'paid');
});

test('manipulation: a reference PayBridge never created is never sent to Paystack', async () => {
  const r = await fetch(`${BASE}/api/payments/verify/PB-MADEUP-000000000000`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error.code, 'UNKNOWN_REFERENCE');
  assert.equal(verifyCalls.length, 0);
});

test('manipulation: Paystack saying "success" for a DIFFERENT amount is not accepted', async () => {
  await store.recordInitialized({ reference: 'PB-CHEAP-000000000001', amountKobo: 150050, currency: 'NGN' });
  verifyReply = { status: 'success', reference: 'PB-CHEAP-000000000001', amount: 100, currency: 'NGN', paid_at: '2026-12-12T00:00:00Z' };
  const r = await fetch(`${BASE}/api/payments/verify/PB-CHEAP-000000000001`);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error.code, 'TRANSACTION_MISMATCH');
  assert.notEqual((await store.get('PB-CHEAP-000000000001')).status, 'paid');
  assert.equal((await store.get('PB-CHEAP-000000000001')).flag, 'mismatch');
});

// =====================================================================
// 3. Duplicate protection
// =====================================================================

test('duplicates: five SIMULTANEOUS initialize calls with one Idempotency-Key create ONE Paystack transaction', async () => {
  const key = keyOf();
  const replies = await Promise.all(Array.from({ length: 5 }, () => post(good, { 'Idempotency-Key': key }).then((r) => r.json())));
  assert.equal(initializeCalls.length, 1);
  assert.equal(new Set(replies.map((x) => x.data.reference)).size, 1);
  assert.equal(new Set(replies.map((x) => x.data.authorizationUrl)).size, 1);
});

test('duplicates: the Idempotency-Key header is MANDATORY: without it (or malformed) nothing is created', async () => {
  const bad = [null, '', 'short', 'has spaces in it', 'semi;colon-key-12345', 'x'.repeat(65), 'a-key-with-\u00e9-accent']
  for (const value of bad) {
    const r = await post(good, { 'Idempotency-Key': value });
    assert.equal(r.status, 400, `key ${JSON.stringify(value)}`);
    const body = await r.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.equal(body.error.details[0].field, 'Idempotency-Key');
  }
  assert.equal(initializeCalls.length, 0, 'no Paystack call without a valid key');
  assert.equal((await post(good, { 'Idempotency-Key': 'exactly-8' })).status, 201);   // the minimum length is accepted
});

test('duplicates: the same key with DIFFERENT details is refused (422) and creates nothing', async () => {
  const key = keyOf();
  assert.equal((await post(good, { 'Idempotency-Key': key })).status, 201);
  const r = await post({ ...good, amount: 9999 }, { 'Idempotency-Key': key });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(initializeCalls.length, 1);
});

const webhookBody = (ref, over = {}) => JSON.stringify({
  event: 'charge.success',
  data: { id: 90001, status: 'success', reference: ref, amount: 150050, currency: 'NGN', paid_at: '2026-12-12T09:00:00.000Z', ...over },
});
const sendWebhook = (body, header, base = BASE) => fetch(`${base}/api/webhooks/paystack`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(header ? { 'Paystack-Signature': header } : {}) }, body,
});

test('duplicates: the same signed webhook sent 6 times at once pays the order exactly ONCE', async () => {
  const REF = 'PB-DUPLICATE-00000000001';
  await store.recordInitialized({ reference: REF, amountKobo: 150050, currency: 'NGN' });
  const body = webhookBody(REF);
  const replies = await Promise.all(Array.from({ length: 6 }, () => sendWebhook(body, signHeader(body)).then((r) => r.json())));
  const results = replies.map((r) => r.data.result);
  assert.equal(results.filter((x) => x === 'processed').length, 1, `got ${results}`);
  assert.equal(results.filter((x) => x === 'duplicate').length, 5, `got ${results}`);
  assert.ok(replies.every((r) => r.success === true), 'duplicates are acknowledged with 2xx so Paystack stops retrying');
  assert.equal((await store.get(REF)).status, 'paid');
  assert.equal((await store.get(REF)).paidVia, 'webhook');
});

test('duplicates: even if webhook memory is lost (restart), the database refuses to pay twice', async () => {
  const REF = 'PB-DUPLICATE-00000000002';
  await store.recordInitialized({ reference: REF, amountKobo: 150050, currency: 'NGN' });
  const body = webhookBody(REF);
  assert.equal((await (await sendWebhook(body, signHeader(body))).json()).data.result, 'processed');
  const firstPaidAt = (await store.get(REF)).paidAt;
  eventStore.clearForTests();   // simulates a server restart
  const again = await (await sendWebhook(body, signHeader(body))).json();
  assert.equal(again.data.result, 'already_paid');
  assert.equal((await store.get(REF)).paidAt, firstPaidAt, 'a paid record is never rewritten');
});

test('duplicates: a webhook and a verify call racing each other confirm the payment exactly once', async () => {
  const REF = 'PB-RACE-0000000000000001';
  await store.recordInitialized({ reference: REF, amountKobo: 150050, currency: 'NGN' });
  verifyReply = { status: 'success', reference: REF, amount: 150050, currency: 'NGN', paid_at: '2026-12-12T09:00:00.000Z' };
  const body = webhookBody(REF);
  const [w, v] = await Promise.all([
    sendWebhook(body, signHeader(body)).then((r) => r.json()),
    fetch(`${BASE}/api/payments/verify/${REF}`).then((r) => r.json()),
  ]);
  assert.equal(v.data.verified, true);
  assert.ok(['processed', 'already_paid'].includes(w.data.result));
  assert.equal((await store.get(REF)).status, 'paid');
  assert.ok(['webhook', 'verify'].includes((await store.get(REF)).paidVia));
});

// =====================================================================
// 4. Invalid webhook signatures
// =====================================================================

test('webhook signatures: forged, tampered, unsigned, wrong-secret and stale requests are ALL refused with 401 and change nothing', async () => {
  const REF = 'PB-FORGED-0000000000001';
  await store.recordInitialized({ reference: REF, amountKobo: 150050, currency: 'NGN' });
  const body = webhookBody(REF);
  const cases = {
    'no signature header': undefined,
    'garbage header': 'hello',
    'wrong secret': signHeader(body, { secret: 'whsec_ATTACKERSECRET' }),
    'stale timestamp (1000 s old)': signHeader(body, { t: nowSec() - 1000 }),
    'future timestamp': signHeader(body, { t: nowSec() + 1000 }),
    'signature for a different body': signHeader(webhookBody(REF, { amount: 1 })),
    'empty signature value': `t=${nowSec()},v1=whk_test:`,
    'non-hex signature': `t=${nowSec()},v1=whk_test:${'z'.repeat(128)}`,
    'legacy header only (downgrade attempt)': undefined,
  };
  for (const [label, header] of Object.entries(cases)) {
    const extra = label.startsWith('legacy') ? { 'X-Paystack-Signature': hmac(SECRET_KEY, body) } : {};
    const r = await fetch(`${BASE}/api/webhooks/paystack`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...extra, ...(header ? { 'Paystack-Signature': header } : {}) }, body,
    });
    assert.equal(r.status, 401, label);
    assert.equal((await r.json()).error.code, 'INVALID_SIGNATURE', label);
  }
  // a body changed AFTER signing
  const tampered = body.replace('150050', '1');
  assert.equal((await sendWebhook(tampered, signHeader(body))).status, 401);
  assert.equal((await store.get(REF)).status, 'initialized', 'no forged webhook may mark anything paid');
});

test('webhook signatures: the response never reveals WHY a signature failed', async () => {
  const body = webhookBody('PB-X-1');
  const a = await (await sendWebhook(body, 'junk')).text();
  const b = await (await sendWebhook(body, signHeader(body, { t: nowSec() - 5000 }))).text();
  assert.equal(a, b);
});

test('webhook signatures: a flood of forged webhooks is rate limited, but genuine webhooks are never throttled', async () => {
  const limiters = createRateLimiters();
  const { s, base } = await startApp({ limiters });
  try {
    const body = webhookBody('PB-UNKNOWN-REF-00001');
    // 80 GENUINE (correctly signed) deliveries: all succeed, none count towards the failure limit
    for (let i = 0; i < 80; i++) assert.equal((await sendWebhook(body, signHeader(body), base)).status, 200);
    // forged ones: 50 are answered 401, then the limiter steps in
    const codes = [];
    for (let i = 0; i < 55; i++) codes.push((await sendWebhook(body, 'forged', base)).status);
    assert.equal(codes.filter((c) => c === 401).length, 50);
    assert.equal(codes.filter((c) => c === 429).length, 5);
  } finally { s.close(); }
});

// =====================================================================
// 5. Missing credentials (run in separate processes: config is read once at startup)
// =====================================================================

function runWithEnv(script, env) {
  const clean = { PATH: process.env.PATH, DATABASE_PATH: ':memory:', PAYSTACK_SECRET_KEY: '', PAYSTACK_WEBHOOK_SECRET: '', ...env };
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: PROJECT_ROOT, env: clean, encoding: 'utf8', timeout: 15000 });
}

test('missing credentials: with no keys at all, payments answer 503 and webhooks are refused (never accepted unverified)', async () => {
  const script = `
    const { createApp } = await import('./backend/app.js');
    const s = createApp().listen(0); await new Promise(r => s.on('listening', r));
    const base = 'http://127.0.0.1:' + s.address().port;
    const i = await fetch(base + '/api/payments/initialize', { method: 'POST', headers: {'Content-Type':'application/json','Idempotency-Key':'missing-creds-0001'}, body: JSON.stringify({name:'Ada Obi',email:'ada@example.com',amount:500}) });
    const w = await fetch(base + '/api/webhooks/paystack', { method: 'POST', body: '{"event":"charge.success"}' });
    console.log(JSON.stringify({ init: i.status, initBody: await i.json(), webhook: w.status, webhookBody: await w.json() }));
    s.close();`;
  const r = runWithEnv(script, {});
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.init, 503);
  assert.equal(out.initBody.error.message, 'The payment service is not available right now.');
  assert.equal(out.webhook, 503);
  assert.equal(out.webhookBody.error.code, 'WEBHOOK_NOT_CONFIGURED');
});

test('missing credentials: a LIVE key, a public key or a malformed webhook secret are all refused', async () => {
  const script = `
    const c = await import('./backend/config/env.js');
    console.log(JSON.stringify({ paystack: c.getPaystackConfigProblem(), webhook: c.getWebhookConfig().mode }));`;
  for (const env of [{ PAYSTACK_SECRET_KEY: 'sk_live_ABCDEFGHIJKLMNOP' }, { PAYSTACK_SECRET_KEY: 'pk_test_ABCDEFGHIJKLMNOP' }, { PAYSTACK_SECRET_KEY: 'sk_test_ok', PAYSTACK_WEBHOOK_SECRET: 'not_a_whsec' }]) {
    const out = JSON.parse(runWithEnv(script, env).stdout.trim());
    assert.ok(out.paystack || out.webhook === 'none', JSON.stringify(env));
  }
});

test('missing credentials: production refuses to start unsafe (no https, no keys), with a plain-English reason and no secrets', async () => {
  const r = spawnSync(process.execPath, ['backend/server.js'], {
    cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 15000,
    env: { PATH: process.env.PATH, NODE_ENV: 'production', DATABASE_PATH: ':memory:', PAYSTACK_SECRET_KEY: '', PAYSTACK_WEBHOOK_SECRET: '', PORT: '0' },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Refusing to start in production/);
  assert.match(r.stderr, /APP_BASE_URL must be an https/);
});

test('misconfiguration: CORS_ORIGIN="*" and a bad TRUST_PROXY stop the app at startup', async () => {
  for (const env of [{ CORS_ORIGIN: '*' }, { CORS_ORIGIN: 'ftp://x.example' }, { TRUST_PROXY: 'true' }, { TRUST_PROXY: '99' }]) {
    const r = runWithEnv("await import('./backend/config/env.js');", env);
    assert.notEqual(r.status, 0, JSON.stringify(env));
  }
});

// =====================================================================
// 6. CORS, headers, rate limits
// =====================================================================

test('CORS: by default NO other website is allowed (no Access-Control-* headers at all)', async () => {
  for (const origin of ['https://evil.example', 'null']) {
    const r = await fetch(`${BASE}/api/health`, { headers: { Origin: origin } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  }
  const pre = await fetch(`${BASE}/api/payments/initialize`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
});

test('CORS: when an allow list is configured, only those exact origins are allowed', async () => {
  const { s, base } = await startApp({ limiters: createRateLimiters(), corsOrigins: ['https://shop.example.com'] });
  try {
    const ok = await fetch(`${base}/api/health`, { headers: { Origin: 'https://shop.example.com' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://shop.example.com');
    for (const origin of ['https://evil.example', 'https://shop.example.com.evil.example', 'http://shop.example.com']) {
      const r = await fetch(`${base}/api/health`, { headers: { Origin: origin } });
      assert.equal(r.headers.get('access-control-allow-origin'), null, origin);
    }
    const w = await sendWebhook('{}', 'x', base);
    assert.equal(w.headers.get('access-control-allow-origin'), null, 'webhooks never get CORS');
  } finally { s.close(); }
});

test('headers: security headers are on pages, API answers and error answers; payment data is never cached', async () => {
  for (const p of ['/', '/api/health', '/api/nope', '/payment-complete.html']) {
    const r = await fetch(`${BASE}${p}`);
    const h = r.headers;
    assert.equal(h.get('x-powered-by'), null, p);
    assert.equal(h.get('x-content-type-options'), 'nosniff', p);
    assert.equal(h.get('referrer-policy'), 'no-referrer', p);
    const csp = h.get('content-security-policy');
    assert.ok(csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'"), p);
    assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'), p);
    if (p.startsWith('/api')) assert.equal(h.get('cache-control'), 'no-store', p);
  }
});

test('rate limits: initialize allows 10 a minute, then answers 429 in the normal error format', async () => {
  const { s, base } = await startApp({ limiters: createRateLimiters() });
  try {
    const codes = [];
    for (let i = 0; i < 13; i++) codes.push((await post({}, {}, base)).status);
    assert.deepEqual(codes, [...Array(10).fill(400), 429, 429, 429]);
    const r = await post({}, {}, base);
    const body = await r.json();
    assert.equal(r.status, 429);
    assert.equal(body.error.code, 'RATE_LIMITED');
    assert.ok(r.headers.get('retry-after'));
    assert.equal(initializeCalls.length, 0);
  } finally { s.close(); }
});

test('rate limits: verify allows 30 a minute and one client cannot use up the limit for the health check', async () => {
  const { s, base } = await startApp({ limiters: createRateLimiters() });
  try {
    const codes = [];
    for (let i = 0; i < 32; i++) codes.push((await fetch(`${base}/api/payments/verify/PB-NOPE-000000000000`)).status);
    assert.equal(codes.filter((c) => c === 404).length, 30);
    assert.equal(codes.filter((c) => c === 429).length, 2);
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
  } finally { s.close(); }
});

// =====================================================================
// 7. Logs never contain secrets or personal data
// =====================================================================

test('logs: redact() removes keys, bearer tokens, authorization codes and email addresses', async () => {
  const dirty = `key ${SECRET_KEY} whsec ${SIGNING_SECRET} Authorization: Bearer abc.DEF-123 AUTH_k3jh45 mail ada.obi+x@example.co.uk sk_live_ZZZZ1234`;
  const clean = redact(dirty);
  for (const s of [SECRET_KEY, SIGNING_SECRET, 'abc.DEF-123', 'AUTH_k3jh45', 'ada.obi', 'example.co.uk', 'sk_live_ZZZZ1234']) assert.ok(!clean.includes(s), s);
});

test('logs: safeForLog() cannot be used to forge extra log lines', async () => {
  const out = safeForLog('GET /x\n[fatal] fake line\r\n\u001b[31mred');
  assert.ok(!/[\r\n\u001b]/.test(out));
  assert.ok(safeForLog('a'.repeat(5000)).length <= 120);
});

test('logs: failing requests with secrets and personal data in them produce clean logs and clean responses', async () => {
  // Paystack misbehaves and echoes a secret and an email in its error message
  fakePaystack.removeAllListeners('request');
  fakePaystack.on('request', (req, res) => {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: false, message: `Bad request for victim@example.com using ${SECRET_KEY} AUTH_topsecretcode` }));
  });
  const r = await post({ name: 'Private Person', email: 'victim@example.com', amount: 500 }, { 'Idempotency-Key': keyOf() });
  const text = await r.text();
  assert.equal(r.status, 502);
  const everything = logs.join('\n') + text;
  for (const s of [SECRET_KEY, SIGNING_SECRET, 'victim@example.com', 'AUTH_topsecretcode', 'Private Person']) assert.ok(!everything.includes(s), `leaked: ${s}`);
  assert.ok(logs.some((l) => l.includes('[paystack:')), 'the failure itself was still logged for debugging');
});
