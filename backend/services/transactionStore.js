// backend/services/transactionStore.js
// PayBridge's own record of every payment it has STARTED: what we asked Paystack to charge.
// Verification compares what Paystack says against THIS record, never against anything the browser sends.
//
// Records are stored in SQLite, so they survive a server restart. This is the ONLY file with SQL for
// transactions. Every value goes in through a ? placeholder, never by joining strings.
// Database errors are NOT caught here: they reach the error handler, which answers 500.

import { openDatabase } from '../database/db.js';
import { config } from '../config/env.js';

const db = openDatabase();
const now = () => new Date().toISOString();

const sql = {
  insert: db.prepare(`
    INSERT INTO transactions
      (reference, idempotency_key, customer_name, customer_email, amount_kobo, currency, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
  byReference: db.prepare('SELECT * FROM transactions WHERE reference = ?'),
  byKey: db.prepare('SELECT * FROM transactions WHERE idempotency_key = ?'),
  releaseKey: db.prepare('UPDATE transactions SET idempotency_key = NULL, updated_at = ? WHERE idempotency_key = ?'),
  saveUrl: db.prepare('UPDATE transactions SET authorization_url = ?, updated_at = ? WHERE reference = ?'),
  // "status <> 'paid'" in each statement means a confirmed payment is never changed again.
  markPaid: db.prepare(`
    UPDATE transactions
    SET status = 'paid', paid_at = ?, paid_via = ?, flag = NULL, last_checked_at = ?, updated_at = ?
    WHERE reference = ? AND status <> 'paid'`),
  markChecked: db.prepare(`
    UPDATE transactions SET status = ?, last_checked_at = ?, updated_at = ?
    WHERE reference = ? AND status <> 'paid'`),
  flag: db.prepare(`
    UPDATE transactions SET flag = ?, last_checked_at = ?, updated_at = ?
    WHERE reference = ? AND status <> 'paid'`),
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
export function recordInitialized({ reference, amountKobo, currency, name, email, idempotencyKey }) {
  const time = now();
  sql.insert.run(reference, idempotencyKey ?? null, name ?? null, email ?? null, amountKobo, currency, time, time);
}

export function get(reference) {
  return toRecord(sql.byReference.get(reference));
}

export function findByIdempotencyKey(key) {
  return toRecord(sql.byKey.get(key));
}

export function releaseIdempotencyKey(key) {
  sql.releaseKey.run(now(), key);
}

export function saveCheckoutUrl(reference, authorizationUrl) {
  sql.saveUrl.run(authorizationUrl, now(), reference);
}

// IDEMPOTENT: returns true only the FIRST time, false if it was already paid or unknown.
export function markPaid(reference, paidAt, via = 'verify') {
  const time = now();
  return sql.markPaid.run(paidAt || time, via, time, time, reference).changes === 1;
}

export function markChecked(reference, status) {
  const time = now();
  sql.markChecked.run(status, time, time, reference);
}

export function flag(reference, reason) {
  const time = now();
  sql.flag.run(reason, time, time, reference);
}

// TEST-ONLY helpers. They refuse to run against a real database file.
function assertTestDatabase() {
  if (config.databasePath !== ':memory:') {
    throw new Error('Refusing to run a test helper on a real database. Run the tests with: npm test');
  }
}

export function clearForTests() {
  assertTestDatabase();
  db.exec('DELETE FROM transactions');
}

// Simulates a database that cannot be written to.
export function setReadOnlyForTests(readOnly) {
  assertTestDatabase();
  db.exec(`PRAGMA query_only = ${readOnly ? 'ON' : 'OFF'}`);
}
