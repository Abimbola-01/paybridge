// backend/scripts/checkDatabase.js
// Confirms which database PayBridge is using and that it answers. Changes no records and prints no secrets
// or customer data. (Like the app itself, it creates the empty table if it does not exist yet.)
//
//   npm run check:database

import { config } from '../config/env.js';
import { redact } from '../utils/redact.js';

const where = config.useTurso ? `Turso (${new URL(config.turso.url).host})` : 'local SQLite file';

try {
  const { getSummary } = await import('../services/transactionStore.js');
  const summary = await getSummary();
  console.log(`Database:      ${where}`);
  console.log(`Connection:    OK`);
  console.log(`Transactions:  ${summary.total} (successful: ${summary.successful})`);
} catch (err) {
  console.error(`Database:      ${where}`);
  console.error(redact(`Connection:    FAILED - ${err.message}`));
  console.error('Check TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env, and your internet connection.');
  process.exitCode = 1;
}
