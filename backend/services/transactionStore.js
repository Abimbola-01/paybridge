// backend/services/transactionStore.js
// PayBridge's own record of every payment it has STARTED: what we asked Paystack to charge.
// Verification compares what Paystack says against THIS record, never against anything the browser sends.
//
// Records are stored in SQLite (a local file, or Turso when deployed), so they survive a server restart. This is the ONLY file with SQL for
// transactions. Every value goes in through a ? placeholder, never by joining strings.
// Every function is ASYNC, because a hosted database answers over the network: callers must use await.
// Database errors are NOT caught here: they reach the error handler, which answers 500.

import { connectDatabase } from '../database/db.js';
import { config } from '../config/env.js';

const db = await connectDatabase();
const now = () => new Date().toISOString();

// How database statuses are grouped on the dashboard. Written once so that the totals and the
// table can never disagree. This is fixed text of ours: nothing from a user is ever joined into it.
const CATEGORY = `CASE status
  WHEN 'paid' THEN 'successful'
  WHEN 'failed' THEN 'failed'
  WHEN 'abandoned' THEN 'not_completed'
  WHEN 'reversed' THEN 'not_completed'
  ELSE 'pending' END`;     // initialized, pending, unknown

// :category is 'all' or one group. :search is '' or text to look for.
// instr() looks for plain text, so % and _ have no special meaning (unlike LIKE).
const FILTER = `
  WHERE (:category = 'all' OR ${CATEGORY} = :category)
    AND (:search = ''
      OR instr(lower(reference), lower(:search)) > 0
      OR instr(lower(coalesce(customer_name, '')), lower(:search)) > 0
      OR instr(lower(coalesce(customer_email, '')), lower(:search)) > 0)`;

const sql = {
  insert: `
    INSERT INTO transactions
      (reference, idempotency_key, customer_name, customer_email, amount_kobo, currency, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  byReference: 'SELECT * FROM transactions WHERE reference = ?',
  byKey: 'SELECT * FROM transactions WHERE idempotency_key = ?',
  releaseKey: 'UPDATE transactions SET idempotency_key = NULL, updated_at = ? WHERE idempotency_key = ?',
  saveUrl: 'UPDATE transactions SET authorization_url = ?, updated_at = ? WHERE reference = ?',
  // "status <> 'paid'" in each statement means a confirmed payment is never changed again.
  markPaid: `
    UPDATE transactions
    SET status = 'paid', paid_at = ?, paid_via = ?, flag = NULL, last_checked_at = ?, updated_at = ?
    WHERE reference = ? AND status <> 'paid'`,
  markChecked: `
    UPDATE transactions SET status = ?, last_checked_at = ?, updated_at = ?
    WHERE reference = ? AND status <> 'paid'`,
  flag: `
    UPDATE transactions SET flag = ?, last_checked_at = ?, updated_at = ?
    WHERE reference = ? AND status <> 'paid'`,
  summary: `
    SELECT ${CATEGORY} AS category, COUNT(*) AS count, SUM(amount_kobo) AS amount_kobo
    FROM transactions GROUP BY category`,
  countMatching: `SELECT COUNT(*) AS count FROM transactions ${FILTER}`,
  listMatching: `
    SELECT reference, customer_name, customer_email, amount_kobo, currency, status, flag,
           created_at, paid_at, ${CATEGORY} AS category
    FROM transactions ${FILTER}
    ORDER BY created_at DESC, rowid DESC
    LIMIT :limit`,
};

// Database columns use snake_case; the rest of the app uses camelCase.
function toRecord(row) {
  if (!row) return null;
  return {
    reference: row.reference,
    idempotencyKey: row.idempotency_key,
    name: row.customer_name,
    email: row.customer_email,
    amountKobo: row.amount_kobo,
    currency: row.currency,
    status: row.status,
    authorizationUrl: row.authorization_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastCheckedAt: row.last_checked_at,
    paidAt: row.paid_at,
    paidVia: row.paid_via,
    flag: row.flag,
  };
}

// Throws if the reference (or idempotency key) already exists.
export async function recordInitialized({ reference, amountKobo, currency, name, email, idempotencyKey }) {
  const time = now();
  await db.run(sql.insert, [reference, idempotencyKey ?? null, name ?? null, email ?? null, amountKobo, currency, time, time]);
}

export async function get(reference) {
  return toRecord(await db.get(sql.byReference, [reference]));
}

export async function findByIdempotencyKey(key) {
  return toRecord(await db.get(sql.byKey, [key]));
}

export async function releaseIdempotencyKey(key) {
  await db.run(sql.releaseKey, [now(), key]);
}

export async function saveCheckoutUrl(reference, authorizationUrl) {
  await db.run(sql.saveUrl, [authorizationUrl, now(), reference]);
}

// IDEMPOTENT: returns true only the FIRST time, false if it was already paid or unknown.
export async function markPaid(reference, paidAt, via = 'verify') {
  const time = now();
  const result = await db.run(sql.markPaid, [paidAt || time, via, time, time, reference]);
  return result.changes === 1;
}

export async function markChecked(reference, status) {
  const time = now();
  await db.run(sql.markChecked, [status, time, time, reference]);
}

export async function flag(reference, reason) {
  const time = now();
  await db.run(sql.flag, [reason, time, time, reference]);
}

// ---------- Read-only queries for the merchant dashboard ----------

// Totals across ALL transactions (search and filters do not change them). Money stays in kobo.
export async function getSummary() {
  const summary = { total: 0, successful: 0, pending: 0, failed: 0, notCompleted: 0, successfulValueKobo: 0 };
  for (const row of await db.all(sql.summary)) {
    const key = row.category === 'not_completed' ? 'notCompleted' : row.category;
    summary[key] = row.count;
    summary.total += row.count;
    if (row.category === 'successful') summary.successfulValueKobo = row.amount_kobo;
  }
  return summary;
}

// The newest matching transactions. Only the fields the dashboard shows are selected:
// the idempotency key and checkout link never leave the server.
export async function findTransactions({ category = 'all', search = '', limit = 100 } = {}) {
  const matching = (await db.get(sql.countMatching, { category, search })).count;
  const transactions = (await db.all(sql.listMatching, { category, search, limit })).map((row) => ({
    reference: row.reference,
    name: row.customer_name,
    email: row.customer_email,
    amountKobo: row.amount_kobo,
    currency: row.currency,
    status: row.status,
    category: row.category,
    flag: row.flag,
    createdAt: row.created_at,
    paidAt: row.paid_at,
  }));
  return { matching, transactions };
}

// TEST-ONLY helpers. They refuse to run against a real database file.
function assertTestDatabase() {
  if (config.databasePath !== ':memory:') {
    throw new Error('Refusing to run a test helper on a real database. Run the tests with: npm test');
  }
}

export async function clearForTests() {
  assertTestDatabase();
  await db.exec('DELETE FROM transactions');
}

// Simulates a database that cannot be written to.
export async function setReadOnlyForTests(readOnly) {
  assertTestDatabase();
  await db.exec(`PRAGMA query_only = ${readOnly ? 'ON' : 'OFF'}`);
}
