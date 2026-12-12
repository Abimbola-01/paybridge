// backend/tests/dashboard.test.js
// Run with:  npm test
// Dashboard: password protection, totals, statuses, empty list, search and filter.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const PASSWORD = 'dashboard-test-password';
process.env.DASHBOARD_PASSWORD = PASSWORD;

const { default: express } = await import('express');
const store = await import('../services/transactionStore.js');
const { default: dashboardRoutes } = await import('../routes/dashboardRoutes.js');
const { errorHandler } = await import('../middleware/errorHandler.js');

let server, base;
before(async () => {
  const app = express();
  app.use('/api/dashboard', dashboardRoutes);
  app.use(errorHandler);
  server = app.listen(0);
  await new Promise((r) => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/dashboard`;
});
after(async () => server.close());
beforeEach(async () => await store.clearForTests());

async function get(query = '', password = PASSWORD) {
  const r = await fetch(base + query, { headers: password ? { Authorization: `Bearer ${password}` } : {} });
  return { status: r.status, headers: r.headers, json: await r.json() };
}

async function add(reference, amountKobo, status, name = 'Ada Obi') {
  await store.recordInitialized({ reference, amountKobo, currency: 'NGN', name, email: `${reference.toLowerCase()}@example.com`, idempotencyKey: `key-${reference}` });
  if (status === 'paid') await store.markPaid(reference);
  else if (status !== 'initialized') await store.markChecked(reference, status);
}

async function addMix() {
  await add('PB-1', 500000, 'paid');
  await add('PB-2', 150050, 'paid', 'Bola Ade');
  await add('PB-3', 20000, 'initialized');
  await add('PB-4', 30000, 'pending');
  await add('PB-5', 40000, 'unknown');
  await add('PB-6', 99900, 'failed');
  await add('PB-7', 100000, 'abandoned');
  await add('PB-8', 250000, 'reversed');
}

test('no password or a wrong password gets 401 and no data', async () => {
  await addMix();
  for (const password of ['', 'wrong-password-123']) {
    const r = await get('', password);
    assert.equal(r.status, 401);
    assert.equal(r.json.data, undefined);
  }
});

test('an empty database gives zeros and an empty list', async () => {
  const { json } = await get();
  assert.deepEqual(json.data.summary, { total: 0, successful: 0, pending: 0, failed: 0, notCompleted: 0, successfulValueKobo: 0 });
  assert.deepEqual(json.data.transactions, []);
});

test('totals match the records and only paid money is added up', async () => {
  await addMix();
  const r = await get();
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.json.data.summary, { total: 8, successful: 2, pending: 3, failed: 1, notCompleted: 2, successfulValueKobo: 650050 });
  assert.equal(r.json.data.transactions.length, 8);
});

test('each filter returns only its group, and the summary stays the same', async () => {
  await addMix();
  for (const [status, expected] of [['successful', 2], ['pending', 3], ['failed', 1], ['not_completed', 2]]) {
    const { json } = await get(`?status=${status}`);
    assert.equal(json.data.matching, expected, status);
    assert.ok(json.data.transactions.every((t) => t.category === status));
    assert.equal(json.data.summary.total, 8);
  }
});

test('search ignores case and combines with the filter', async () => {
  await addMix();
  assert.equal((await get('?search=BOLA')).json.data.matching, 1);
  assert.equal((await get('?search=pb-6%40example')).json.data.matching, 1);
  assert.equal((await get('?search=ada&status=successful')).json.data.matching, 1);
});

test('search text is treated as text, not as SQL or a wildcard', async () => {
  await addMix();
  for (const text of ["' OR 1=1 --", '%', '_']) {
    assert.equal((await get(`?search=${encodeURIComponent(text)}`)).json.data.matching, 0, text);
  }
});

test('bad query values get 400', async () => {
  for (const query of ['?status=paid-ish', '?search=a&search=b', `?search=${'x'.repeat(101)}`]) {
    assert.equal((await get(query)).status, 400, query);
  }
});

test('private fields are never sent', async () => {
  await add('PB-9', 100, 'initialized');
  const [tx] = (await get()).json.data.transactions;
  assert.equal(tx.idempotencyKey, undefined);
  assert.equal(tx.authorizationUrl, undefined);
});

test('the list is capped at 100 but the totals count everything', async () => {
  for (let i = 0; i < 105; i++) await add(`PB-${i}`, 100, 'paid');
  const { json } = await get();
  assert.equal(json.data.transactions.length, 100);
  assert.equal(json.data.matching, 105);
  assert.equal(json.data.summary.successfulValueKobo, 10500);
});
