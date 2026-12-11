import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../database/db.js';
import {
  createTransactionRepository,
  DuplicateTransactionError,
} from '../repositories/transactionRepository.js';

// Each test gets its own temporary database, so your real data is never touched.
let dir, path, db, repo;
const sample = {
  reference: 'PB-TEST-001',
  idempotencyKey: 'key-001',
  email: 'customer@example.com',
  amountKobo: 500000,
};
const paid = { reference: 'PB-TEST-001', amountKobo: 500000, currency: 'NGN' };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paybridge-'));
  path = join(dir, 'test.db');
  db = openDatabase(path);
  repo = createTransactionRepository(db);
});

afterEach(() => {
  if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('saves a transaction', () => {
  const row = repo.create(sample);
  assert.equal(row.status, 'initializing');
  assert.equal(row.amount_kobo, 500000);
  assert.ok(row.created_at);
});

test('record survives closing and reopening the database', () => {
  repo.create(sample);
  db.close();
  db = openDatabase(path);
  const row = createTransactionRepository(db).findByReference('PB-TEST-001');
  assert.equal(row.customer_email, 'customer@example.com');
});

test('rejects a duplicate reference', () => {
  repo.create(sample);
  assert.throws(
    () => repo.create({ ...sample, idempotencyKey: 'key-002' }),
    DuplicateTransactionError,
  );
});

test('rejects a duplicate idempotency key', () => {
  repo.create(sample);
  assert.throws(
    () => repo.create({ ...sample, reference: 'PB-TEST-002' }),
    DuplicateTransactionError,
  );
});

test('database rejects invalid data', () => {
  assert.throws(() => repo.create({ ...sample, amountKobo: -1 }), /CHECK constraint/);
  assert.throws(() => repo.create({ ...sample, amountKobo: 10.5 }), /CHECK constraint/);
  assert.throws(() => repo.create({ ...sample, email: null }), /NOT NULL/);
});

test('a failed operation is reported, not silently ignored', () => {
  db.close();
  assert.throws(() => repo.create(sample));
});

test('marks success only once and only for the right amount', () => {
  repo.create(sample);
  assert.equal(repo.markSuccessful({ ...paid, amountKobo: 100 }), 'mismatch');
  assert.equal(repo.markSuccessful(paid), 'updated');
  assert.equal(repo.markSuccessful(paid), 'already_successful');
  assert.equal(repo.markSuccessful({ ...paid, reference: 'nope' }), 'not_found');
});

test('a late failure cannot overwrite success', () => {
  repo.create(sample);
  repo.markSuccessful(paid);
  assert.equal(repo.updateStatus('PB-TEST-001', 'failed'), false);
  assert.equal(repo.findByReference('PB-TEST-001').status, 'success');
});

test('SQL injection text is treated as plain data', () => {
  repo.create(sample);
  assert.equal(repo.findByReference("' OR '1'='1"), null);
});
