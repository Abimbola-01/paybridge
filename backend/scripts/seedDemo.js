// backend/scripts/seedDemo.js
// Fills a SEPARATE, throwaway database with made-up rows so you can look at every status on
// the dashboard. These are NOT payments. It refuses to touch any file without "demo" in its name.
//
//   DATABASE_PATH=backend/data/dashboard-demo.db node backend/scripts/seedDemo.js

import path from 'node:path';
import { config } from '../config/env.js';
import { openDatabase } from '../database/db.js';

if (!path.basename(config.databasePath).includes('demo')) {
  console.error('Refusing to seed: set DATABASE_PATH to a file with "demo" in its name.');
  process.exit(1);
}

const db = openDatabase();
const insert = db.prepare(`
  INSERT OR IGNORE INTO transactions
    (reference, customer_name, customer_email, amount_kobo, currency, status, flag, created_at, updated_at)
  VALUES (?, ?, ?, ?, 'NGN', ?, ?, ?, ?)`);

const rows = [
  ['paid', 500000], ['paid', 150050], ['initialized', 20000], ['pending', 30000], ['unknown', 40000],
  ['failed', 99900], ['abandoned', 100000], ['reversed', 250000], ['initialized', 70000, 'mismatch'],
];

rows.forEach(([status, kobo, flag], i) => {
  const time = new Date(Date.now() - i * 3_600_000).toISOString();
  insert.run(`DEMO-${i + 1}`, `Demo Customer ${i + 1}`, `demo${i + 1}@example.com`, kobo, status, flag ?? null, time, time);
});
db.close();
console.log(`Demo rows are in ${config.databasePath}`);
console.log('Expected dashboard: total 9, successful 2, pending 4, failed 1, not completed 2, value NGN 6,500.50');
