// backend/tests/dashboard-security.test.js
// Run with:  npm test
// Phase 12 tests for the merchant dashboard: the one place that shows customer names and emails.
// Covers: password guessing (brute force), no cross-origin access, odd credentials, logs, hostile stored data,
// and a guard that fails if front-end code ever starts writing untrusted text as HTML.

import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PASSWORD = 'correct-horse-battery-staple';
process.env.DASHBOARD_PASSWORD = PASSWORD;
process.env.PAYSTACK_SECRET_KEY = 'sk_test_DASHSECURITYKEY1234567890';
process.env.PAYSTACK_WEBHOOK_SECRET = '';
process.env.CORS_ORIGIN = '';

const { createApp } = await import('../app.js');
const { createRateLimiters } = await import('../middleware/rateLimiters.js');
const store = await import('../services/transactionStore.js');

const PROJECT_ROOT = path.join(import.meta.dirname, '..', '..');
const FRONTEND = path.join(PROJECT_ROOT, 'frontend');
const passThrough = (req, res, next) => next();
const noLimits = { api: passThrough, initialize: passThrough, verify: passThrough, webhookFailures: passThrough, dashboardFailures: passThrough };

const logs = [];
const servers = [];
async function startApp(options) {
  const s = createApp(options).listen(0);
  await new Promise((r) => s.on('listening', r));
  servers.push(s);
  return `http://127.0.0.1:${s.address().port}`;
}
const get = (base, query = '', password = PASSWORD, extra = {}) =>
  fetch(`${base}/api/dashboard${query}`, { headers: { ...(password === null ? {} : { Authorization: `Bearer ${password}` }), ...extra } });

let BASE;
before(async () => {
  for (const level of ['log', 'warn', 'error']) mock.method(console, level, (...a) => { logs.push(a.map(String).join(' ')); });
  BASE = await startApp({ limiters: noLimits });
});
after(async () => { servers.forEach((s) => s.close()); mock.restoreAll(); });
beforeEach(async () => { await store.clearForTests(); logs.length = 0; });

// ---------- password guessing ----------

test('brute force: after 10 wrong guesses the address is locked out, even for the CORRECT password', async () => {
  const base = await startApp({ limiters: createRateLimiters() });
  for (let i = 0; i < 10; i++) assert.equal((await get(base, '', `wrong-guess-${i}`)).status, 401, `guess ${i + 1}`);
  const blocked = await get(base, '', 'wrong-guess-11');
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).error.code, 'RATE_LIMITED');
  assert.ok(blocked.headers.get('retry-after'));
  // the lock applies to the whole address, so the real owner waits too (the price of stopping guessing)
  assert.equal((await get(base)).status, 429);
});

test('brute force: successful logins never use up the allowance', async () => {
  const base = await startApp({ limiters: createRateLimiters() });
  for (let i = 0; i < 30; i++) assert.equal((await get(base)).status, 200);
  for (let i = 0; i < 10; i++) assert.equal((await get(base, '', 'nope-nope-nope')).status, 401);
  assert.equal((await get(base, '', 'nope-nope-nope')).status, 429);
});

test('credentials: missing, empty, wrong-scheme, truncated, huge and odd credentials all give a clean 401', async () => {
  const cases = [
    [null, {}], ['', {}], [PASSWORD.slice(0, -1), {}], [`${PASSWORD}x`, {}], [PASSWORD.toUpperCase(), {}], ['x'.repeat(10000), {}],
    [null, { Authorization: `Basic ${Buffer.from(`admin:${PASSWORD}`).toString('base64')}` }],
    [null, { Authorization: PASSWORD }], [null, { Authorization: 'Bearer' }], [null, { Authorization: 'Bearer  ' }],
    [null, { Authorization: `Bearer ${PASSWORD}, Bearer ${PASSWORD}` }],
    [null, { 'X-Dashboard-Password': PASSWORD }], [null, { Cookie: `password=${PASSWORD}` }],
  ];
  for (const [password, extra] of cases) {
    const r = await get(BASE, `?password=${PASSWORD}`, password, extra);   // a password in the URL must not work either
    assert.equal(r.status, 401, JSON.stringify([password && password.slice(0, 20), extra]));
    const body = await r.json();
    assert.equal(body.error.code, 'UNAUTHORIZED');
    assert.equal(body.data, undefined);
  }
});

test('credentials: a wrong answer never reveals any customer data or hints', async () => {
  await store.recordInitialized({ reference: 'PB-SECRET-1', amountKobo: 100000, currency: 'NGN', name: 'Private Person', email: 'private@example.com', idempotencyKey: 'key-secret-0001' });
  const text = await (await get(BASE, '', 'wrong-password-123')).text();
  for (const s of ['Private Person', 'private@example.com', 'PB-SECRET-1', 'summary', 'transactions']) assert.ok(!text.includes(s), s);
});

test('configuration: with no usable password configured the dashboard refuses everyone and gives no setup hints', async () => {
  const script = `
    const { createApp } = await import('./backend/app.js');
    const s = createApp().listen(0); await new Promise(r => s.on('listening', r));
    const base = 'http://127.0.0.1:' + s.address().port;
    const out = [];
    for (const pw of ['', 'short', 'anything-at-all-123']) {
      const r = await fetch(base + '/api/dashboard', { headers: { Authorization: 'Bearer ' + pw } });
      out.push({ status: r.status, body: await r.text() });
    }
    console.log(JSON.stringify(out)); s.close();`;
  for (const pw of ['', 'short']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 15000,
      env: { PATH: process.env.PATH, DATABASE_PATH: ':memory:', DASHBOARD_PASSWORD: pw, PAYSTACK_SECRET_KEY: '', PAYSTACK_WEBHOOK_SECRET: '' },
    });
    assert.equal(r.status, 0, r.stderr);
    for (const o of JSON.parse(r.stdout.trim().split('\n').pop())) {
      assert.equal(o.status, 503, `password config ${JSON.stringify(pw)}`);
      assert.ok(!o.body.includes('DASHBOARD_PASSWORD') && !o.body.includes('.env'), 'no configuration advice for strangers');
    }
  }
});

test('configuration: production refuses to start without a dashboard password', async () => {
  const r = spawnSync(process.execPath, ['backend/server.js'], {
    cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 15000,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: '0', DATABASE_PATH: path.join(PROJECT_ROOT, 'backend', 'data', 'never-created-prod-check.db'),
      APP_BASE_URL: 'https://pay.example.com', PAYSTACK_SECRET_KEY: 'sk_test_ABCDEFGHIJKLMNOPQRSTUV', PAYSTACK_WEBHOOK_SECRET: 'whsec_ABCDEFGHIJKLMNOPQRSTUV', DASHBOARD_PASSWORD: '',
    },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DASHBOARD_PASSWORD/);
  assert.ok(!fs.existsSync(path.join(PROJECT_ROOT, 'backend', 'data', 'never-created-prod-check.db')), 'it stopped before opening any database');
});

// ---------- other websites ----------

test('cross-origin: no other website can read the dashboard, even one that IS on the CORS allow list', async () => {
  const base = await startApp({ limiters: noLimits, corsOrigins: ['https://shop.example.com'] });
  for (const origin of ['https://shop.example.com', 'https://evil.example', 'null']) {
    const r = await get(base, '', PASSWORD, { Origin: origin });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), null, `origin ${origin}`);
  }
  const pre = await fetch(`${base}/api/dashboard`, { method: 'OPTIONS', headers: { Origin: 'https://shop.example.com', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null, 'the browser pre-flight check must fail, so the real request is never sent');
});

test('headers: the dashboard data is never cached and its page carries the strict security policy', async () => {
  const api = await get(BASE);
  assert.equal(api.headers.get('cache-control'), 'no-store');
  assert.equal(api.headers.get('x-content-type-options'), 'nosniff');
  assert.match(api.headers.get('content-type'), /application\/json/);
  const err = await get(BASE, '', 'wrong-wrong-wrong');
  assert.equal(err.headers.get('cache-control'), 'no-store');
  const page = await fetch(`${BASE}/dashboard.html`);
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy');
  assert.ok(csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'") && !csp.includes('unsafe-inline'));
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
});

// ---------- requests and logs ----------

test('queries: repeated, odd or oversized parameters are 400, never 500, and injection text is only text', async () => {
  await store.recordInitialized({ reference: 'PB-Q-1', amountKobo: 5000, currency: 'NGN', name: 'Ada Obi', email: 'ada@example.com', idempotencyKey: 'key-query-0001' });
  for (const q of ['?status=paid', '?status=all&status=failed', '?search=a&search=b', `?search=${'x'.repeat(101)}`, '?status=%00']) {
    const r = await get(BASE, q);
    assert.equal(r.status, 400, q);
    assert.equal((await r.json()).error.code, 'VALIDATION_ERROR');
  }
  // Express 5 treats bracket names such as status[] or search[$ne] as unknown parameters and ignores them
  for (const q of ['?status[]=failed', '?search[$ne]=1', '?search[$regex]=.*']) {
    const r = await get(BASE, q);
    assert.equal(r.status, 200, q);
    assert.equal((await r.json()).data.matching, 1, `${q} must not filter or widen anything`);
  }
  for (const q of ["?search=' OR 1=1 --", '?search=%25', '?search=_', '?search=";DROP TABLE transactions;--']) {
    const r = await get(BASE, q);
    assert.equal(r.status, 200, q);
    assert.equal((await r.json()).data.matching, 0, `${q} must match nothing`);
  }
  assert.equal((await (await get(BASE)).json()).data.matching, 1, 'and the table is still intact');
});

test('logs: failed attempts are logged without the guessed password, and nothing logs customer data or the real password', async () => {
  await store.recordInitialized({ reference: 'PB-LOG-1', amountKobo: 5000, currency: 'NGN', name: 'Log Person', email: 'logme@example.com', idempotencyKey: 'key-log-000001' });
  await get(BASE, '', 'my-secret-guess-123');
  await get(BASE, '?search=logme@example.com');
  await get(BASE, '?status=bogus');
  const everything = logs.join('\n');
  assert.ok(logs.some((l) => l.includes('[dashboard] rejected')), 'the failed attempt was recorded');
  for (const s of ['my-secret-guess-123', PASSWORD, 'logme@example.com', 'Log Person', 'Bearer']) assert.ok(!everything.includes(s), `leaked: ${s}`);
});

// ---------- hostile data and the browser code ----------

test('hostile data: markup stored in a record is returned as inert JSON text, not as a page', async () => {
  // Phase 12 validation now blocks this at the form, but older rows (or a future bug) may hold it, so the
  // dashboard must stay safe anyway. We insert it directly, bypassing validation, to prove that.
  await store.recordInitialized({ reference: 'PB-XSS-1', amountKobo: 5000, currency: 'NGN', name: '<img src=x onerror=alert(1)>', email: '"><script>alert(1)</script>@x.co', idempotencyKey: 'key-xss-000001' });
  const r = await get(BASE);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const data = (await r.json()).data;
  assert.equal(data.transactions[0].name, '<img src=x onerror=alert(1)>', 'stored exactly as given; the browser code must display it as text');
});

test('front end guard: no browser script writes text as HTML or runs strings as code', async () => {
  const banned = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new Function|setTimeout\(\s*['"`]|setInterval\(\s*['"`]|localStorage|sessionStorage)\b|\.html\(/;
  const scripts = fs.readdirSync(path.join(FRONTEND, 'js')).filter((f) => f.endsWith('.js'));
  assert.ok(scripts.includes('dashboard.js') && scripts.length >= 4);
  for (const f of scripts) {
    // Comments may mention the dangerous words ("never use innerHTML"), so look at the code only.
    const code = fs.readFileSync(path.join(FRONTEND, 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    assert.ok(!banned.test(code), `${f} uses an unsafe pattern: ${code.match(banned)?.[0]}`);
  }
});

test('front end guard: every page works under the strict policy (no inline scripts, styles, handlers or outside resources)', async () => {
  const pages = fs.readdirSync(FRONTEND).filter((f) => f.endsWith('.html'));
  assert.ok(pages.includes('dashboard.html') && pages.includes('index.html'));
  for (const f of pages) {
    const html = fs.readFileSync(path.join(FRONTEND, f), 'utf8');
    assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), `${f}: inline <script>`);
    assert.ok(!/<style[\s>]/i.test(html), `${f}: inline <style>`);
    assert.ok(!/\sstyle\s*=/i.test(html), `${f}: style attribute`);
    assert.ok(!/\son[a-z]+\s*=/i.test(html), `${f}: inline event handler`);
    assert.ok(!/(src|href)\s*=\s*["']https?:\/\//i.test(html), `${f}: loads something from another website`);
  }
  for (const f of fs.readdirSync(path.join(FRONTEND, 'css'))) {
    const css = fs.readFileSync(path.join(FRONTEND, 'css', f), 'utf8');
    assert.ok(!/@import|url\(\s*['"]?https?:/i.test(css), `${f}: pulls CSS or fonts from another website`);
  }
});
