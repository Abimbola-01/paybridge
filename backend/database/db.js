// backend/database/db.js
// Opens the database and makes sure the transactions table exists.
//
// Two places the data can live, one set of SQL:
//   local  : a SQLite file (or :memory: in tests) through Node's built-in node:sqlite
//   turso  : a hosted Turso database, reached over HTTPS (used when deployed, where local files are lost)
// connectDatabase() returns the same small ASYNC interface for both: run, get, all, exec.

import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connect } from '@tursodatabase/serverless';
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

// node:sqlite takes positional values one by one, and named values as a single object.
const spread = (params) => (Array.isArray(params) ? params : [params]);

function localAdapter(db) {
  return {
    run: async (sql, params = []) => db.prepare(sql).run(...spread(params)),
    get: async (sql, params = []) => db.prepare(sql).get(...spread(params)),
    all: async (sql, params = []) => db.prepare(sql).all(...spread(params)),
    exec: async (sql) => db.exec(sql),
  };
}

// A new connection object per query. It is cheap (no socket is opened until the query runs), requests do not
// queue behind each other, and there is no long-lived server stream that could expire while the app is idle.
function tursoAdapter({ url, authToken }) {
  const open = () => connect({ url, authToken, defaultQueryTimeout: 10_000 });
  async function using(work) {
    const connection = open();
    try {
      return await work(connection);
    } finally {
      await connection.close().catch(() => { });
    }
  }
  return {
    run: (sql, params = []) => using((c) => c.run(sql, params)),
    get: (sql, params = []) => using((c) => c.get(sql, params)),
    all: (sql, params = []) => using((c) => c.all(sql, params)),
    exec: (sql) => using((c) => c.exec(sql)),
  };
}

export async function connectDatabase() {
  if (!config.useTurso) return localAdapter(openDatabase());
  const db = tursoAdapter(config.turso);
  await db.exec(SCHEMA);   // fails here, at startup, if the address or token is wrong
  return db;
}
