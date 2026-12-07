// backend/config/env.js
// The ONE place that reads environment variables. Every other file imports `config` from here.
//
// Why a separate file? In ES modules, `import` lines run BEFORE the rest of a file's code.
// If server.js called dotenv.config() in its body, files it imports could read process.env too
// early and see nothing. Loading .env here, at the top of a module that others import, fixes that.

import dotenv from 'dotenv';
import path from 'node:path';

// Load <project root>/.env no matter which folder `node` was started from.
// dotenv never overrides a variable that already exists in the shell, so
// `PAYSTACK_SECRET_KEY=... npm run check:paystack` takes priority over the .env file.
dotenv.config({ path: path.join(import.meta.dirname, '..', '..', '.env'), quiet: true });

const port = Number(process.env.PORT) || 3000;

// Where customers' browsers can reach THIS app. Paystack redirects them back here after checkout.
// Locally that is http://localhost:<port>. When deployed, set APP_BASE_URL to your real https address.
function readAppBaseUrl() {
  const raw = (process.env.APP_BASE_URL || '').trim();
  if (!raw) return `http://localhost:${port}`;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('APP_BASE_URL must be a full URL such as http://localhost:3000');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('APP_BASE_URL must start with http:// or https://');
  }
  return url.origin;   // keep only scheme + host + port
}

const paystack = {
  baseUrl: 'https://api.paystack.co',   // same URL for test and live; the KEY decides the mode
  timeoutMs: 15000,
};

// The secret key is stored as NON-enumerable: console.log(config) and JSON.stringify(config)
// will not show it, so an accidental log line cannot leak it.
Object.defineProperty(paystack, 'secretKey', {
  value: (process.env.PAYSTACK_SECRET_KEY || '').trim(),
  enumerable: false,
});

export const config = Object.freeze({
  port,
  appBaseUrl: readAppBaseUrl(),
  corsOrigin: process.env.CORS_ORIGIN || '*', // tightened in Phase 11
  paystack: Object.freeze(paystack),
});

// Returns null when the Paystack setup is fine, otherwise a human-readable problem.
// The messages never include the key itself.
export function getPaystackConfigProblem() {
  const key = config.paystack.secretKey;
  if (!key) return 'PAYSTACK_SECRET_KEY is not set. Add it to your .env file.';
  if (key.startsWith('sk_live_')) return 'A LIVE secret key was detected. PayBridge only allows test keys (sk_test_...).';
  if (key.startsWith('pk_')) return 'That looks like a PUBLIC key (pk_...). The backend needs the SECRET test key (sk_test_...).';
  if (!key.startsWith('sk_test_')) return 'PAYSTACK_SECRET_KEY must be a Paystack test secret key starting with sk_test_.';
  return null;
}