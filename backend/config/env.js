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

// Where the SQLite database file lives. DATABASE_PATH is optional; the tests set it to ":memory:"
// (a temporary database in RAM) so they can never touch your real records.
function readDatabasePath() {
  const raw = (process.env.DATABASE_PATH || '').trim();
  if (raw === ':memory:') return raw;
  const projectRoot = path.join(import.meta.dirname, '..', '..');
  return path.resolve(projectRoot, raw || 'backend/data/paybridge.db');
}

// CORS: which OTHER websites may call this API from a browser. PayBridge's own pages are served by this
// same server (same origin), so by default NO other origin is allowed. Set CORS_ORIGIN to a comma-separated
// list of exact origins (for example https://shop.example.com). A wildcard "*" is refused on purpose.
function readCorsOrigins() {
  const raw = (process.env.CORS_ORIGIN || '').trim();
  if (!raw) return [];
  const origins = raw.split(',').map((o) => o.trim()).filter(Boolean).map((o) => {
    if (o === '*') throw new Error('CORS_ORIGIN must not be "*". List the exact origins you trust, or leave it empty.');
    let url;
    try { url = new URL(o); } catch { throw new Error(`CORS_ORIGIN contains an invalid origin: ${o.slice(0, 60)}`); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('CORS_ORIGIN entries must start with http:// or https://');
    return url.origin;
  });
  return [...new Set(origins)];
}

// TRUST_PROXY: how many reverse proxies sit in FRONT of this app (0 = none, the default).
// It decides where the client's IP address comes from, which rate limiting depends on.
// Too low  -> every visitor looks like the proxy and shares one limit.
// Too high -> an attacker can fake X-Forwarded-For to dodge the limit. Behind one tunnel/host proxy use 1.
function readTrustProxy() {
  const raw = (process.env.TRUST_PROXY || '').trim();
  if (!raw) return 0;
  const hops = Number(raw);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) throw new Error('TRUST_PROXY must be a whole number of proxies from 0 to 5.');
  return hops;
}

const nodeEnv = (process.env.NODE_ENV || 'development').trim();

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

// Optional Paystack WEBHOOK SIGNING secret (starts with whsec_). Generated on the Paystack dashboard.
// Also hidden from console.log and JSON.stringify.
Object.defineProperty(paystack, 'webhookSecret', {
  value: (process.env.PAYSTACK_WEBHOOK_SECRET || '').trim(),
  enumerable: false,
});

// Password for the merchant dashboard's data (GET /api/dashboard). Hidden from console.log like the keys.
const dashboard = {};
Object.defineProperty(dashboard, 'password', {
  value: (process.env.DASHBOARD_PASSWORD || '').trim(),
  enumerable: false,
});

// Hosted database (Turso). The token is hidden from console.log like the other secrets.
const turso = { url: (process.env.TURSO_DATABASE_URL || '').trim() };
Object.defineProperty(turso, 'authToken', {
  value: (process.env.TURSO_AUTH_TOKEN || '').trim(),
  enumerable: false,
});

// Turso is used only when its address is set AND DATABASE_PATH is empty. So an explicit DATABASE_PATH
// (the tests' ":memory:", or the demo file) can never reach the real hosted data.
const useTurso = Boolean(turso.url) && !(process.env.DATABASE_PATH || '').trim();

export const config = Object.freeze({
  port,
  appBaseUrl: readAppBaseUrl(),
  nodeEnv,
  isProduction: nodeEnv === 'production',
  corsOrigins: readCorsOrigins(),
  trustProxy: readTrustProxy(),
  databasePath: readDatabasePath(),
  turso: Object.freeze(turso),
  useTurso,
  paystack: Object.freeze(paystack),
  dashboard: Object.freeze(dashboard),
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

// Which webhook signature check can PayBridge perform with the current settings?
//   signing_secret : PAYSTACK_WEBHOOK_SECRET (whsec_...) is set -> verify the newer Paystack-Signature header ONLY.
//   legacy         : no signing secret, but a valid test secret key -> verify the deprecated X-Paystack-Signature header.
//   none           : nothing usable -> the webhook endpoint refuses everything (it never accepts unverified events).
export function getWebhookConfig() {
  const signingSecret = config.paystack.webhookSecret;
  if (signingSecret) {
    if (!signingSecret.startsWith('whsec_')) {
      return { mode: 'none', problem: 'PAYSTACK_WEBHOOK_SECRET must start with whsec_ (the Webhook signing secret from the Paystack dashboard).' };
    }
    return { mode: 'signing_secret', problem: null };
  }
  if (getPaystackConfigProblem()) {
    return { mode: 'none', problem: 'Set PAYSTACK_WEBHOOK_SECRET (recommended) or a valid PAYSTACK_SECRET_KEY so webhooks can be verified.' };
  }
  return { mode: 'legacy', problem: null };
}

// Problems that make a PRODUCTION start unsafe. Returns a list of plain-English strings (empty = fine).
// In development these are only warnings, so local work stays easy.
export function getProductionProblems() {
  const problems = [];
  if (!config.appBaseUrl.startsWith('https://')) problems.push('APP_BASE_URL must be an https:// address in production.');
  if (getPaystackConfigProblem()) problems.push(getPaystackConfigProblem());
  if (getWebhookConfig().mode !== 'signing_secret') problems.push('Set PAYSTACK_WEBHOOK_SECRET (whsec_...) so webhooks use the newer, replay-protected signature.');
  if (config.dashboard.password.length < 12) problems.push('Set DASHBOARD_PASSWORD (at least 12 characters, ideally random) in the private environment.');
  if (config.databasePath === ':memory:') problems.push('DATABASE_PATH must not be :memory: in production.');
  if (!config.useTurso || !config.turso.authToken) {
    problems.push('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN and leave DATABASE_PATH empty: a local database file is lost when the host restarts.');
  }
  return problems;
}
