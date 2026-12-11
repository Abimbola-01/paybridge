// Opens the SQLite database and makes sure the transactions table exists.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PATH = resolve(here, '../data/paybridge.db');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS transactions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    reference         TEXT    NOT NULL UNIQUE,
    idempotency_key   TEXT    UNIQUE,
    customer_email    TEXT    NOT NULL,
    customer_name     TEXT,
    amount_kobo       INTEGER NOT NULL
                      CHECK (typeof(amount_kobo) = 'integer' AND amount_kobo > 0),
    currency          TEXT    NOT NULL DEFAULT 'NGN',
    status            TEXT    NOT NULL DEFAULT 'initializing'
                      CHECK (status IN ('initializing','pending','ongoing','processing',
                                        'queued','success','failed','abandoned','reversed')),
    authorization_url TEXT,
    created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    paid_at           TEXT
  );
`;

export function openDatabase(path = process.env.DATABASE_PATH || DEFAULT_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  // timeout: wait up to 5 seconds if another process has the file locked
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec(SCHEMA);
  return db;
}
