// backend/database/db.js
// Opens the SQLite database and makes sure the transactions table exists.

import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/env.js';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS transactions (
    reference         TEXT    NOT NULL PRIMARY KEY,
    idempotency_key   TEXT    UNIQUE,
    customer_name     TEXT,
    customer_email    TEXT,
    amount_kobo       INTEGER NOT NULL
                      CHECK (typeof(amount_kobo) = 'integer' AND amount_kobo > 0),
    currency          TEXT    NOT NULL,
    status            TEXT    NOT NULL DEFAULT 'initialized'
                      CHECK (status IN ('initialized','paid','failed','abandoned',
                                        'pending','reversed','unknown')),
    authorization_url TEXT,
    created_at        TEXT    NOT NULL,
    updated_at        TEXT    NOT NULL,
    last_checked_at   TEXT,
    paid_at           TEXT,
    paid_via          TEXT    CHECK (paid_via IN ('verify','webhook')),
    flag              TEXT
  );
`;

export function openDatabase(databasePath = config.databasePath) {
  if (databasePath !== ':memory:') mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  // timeout: wait up to 5 seconds if another program has the file locked, then throw
  const db = new DatabaseSync(databasePath, { timeout: 5000 });
  db.exec(SCHEMA);
  // The file holds customer names and emails: make it readable by the owner only (no effect on Windows).
  if (databasePath !== ':memory:') {
    try { chmodSync(databasePath, 0o600); } catch { /* best effort */ }
  }
  return db;
}

