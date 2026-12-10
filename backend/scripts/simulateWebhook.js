// backend/scripts/simulateWebhook.js
// Sends a SIGNED, fake Paystack "charge.success" webhook to your local server, so you can test the
// webhook endpoint without a tunnel and without paying.
//
//   npm run webhook:simulate -- --reference PB-XXXX --amount 1500.50
//
// How it can sign: it holds the same secret Paystack would use (from your .env). That is also why the
// secret must never leak: whoever has it can forge "payments". The script prints no secrets or signatures.
//
// Options
//   --reference <ref>     required. Must be a payment you started (the server remembers it).
//   --amount <naira>      default 100. Use the same amount you paid for a normal result.
//   --currency <code>     default NGN
//   --status <status>     default success
//   --repeat <n>          send the exact same event n times (duplicate test), default 1
//   --scheme <name>       auto | signing | legacy | both. auto = both if a signing secret is set, else legacy
//   --tamper              change the amount AFTER signing (signature no longer matches)
//   --bad-signature       send a signature made with the wrong secret
//   --no-signature        send no signature at all
//   --stale               sign with a timestamp 1000 seconds in the past (signing scheme only)
//   --event <name>        default charge.success
//   --url <url>           default http://localhost:<PORT>/api/webhooks/paystack

import crypto from 'node:crypto';
import { config, getPaystackConfigProblem } from '../config/env.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const name = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[name] = true;
    else { args[name] = next; i++; }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const reference = typeof args.reference === 'string' ? args.reference : '';
if (!/^[A-Za-z0-9.=-]{1,100}$/.test(reference)) {
  console.error('Usage: npm run webhook:simulate -- --reference PB-XXXX --amount 1500.50 [--repeat 2] [--tamper] ...');
  process.exit(1);
}

const naira = Number(args.amount ?? 100);
if (!Number.isFinite(naira) || naira <= 0) { console.error('--amount must be a positive number of naira.'); process.exit(1); }
const amountKobo = Math.round(naira * 100);
const url = typeof args.url === 'string' ? args.url : `http://localhost:${config.port}/api/webhooks/paystack`;
if (!/^https?:\/\//.test(url)) { console.error('--url must start with http:// or https://'); process.exit(1); }

const signingSecret = config.paystack.webhookSecret;
const secretKey = config.paystack.secretKey;
let scheme = typeof args.scheme === 'string' ? args.scheme : 'auto';
if (scheme === 'auto') scheme = signingSecret ? 'both' : 'legacy';
const wantsSigning = scheme === 'signing' || scheme === 'both';
const wantsLegacy = scheme === 'legacy' || scheme === 'both';

if (!args['no-signature'] && !args['bad-signature']) {
  if (wantsSigning && !signingSecret) { console.error('No PAYSTACK_WEBHOOK_SECRET in .env, so the signing scheme cannot be used. Try --scheme legacy.'); process.exit(1); }
  if (wantsLegacy && getPaystackConfigProblem()) { console.error(`Cannot sign with the secret key: ${getPaystackConfigProblem()}`); process.exit(1); }
}

// A realistic-looking charge.success event. The numeric id is derived from the reference, so running the
// script again for the same reference produces the SAME event id, like a Paystack retry would.
const eventId = parseInt(crypto.createHash('sha256').update(reference).digest('hex').slice(0, 8), 16);
const now = new Date().toISOString();
const payload = {
  event: typeof args.event === 'string' ? args.event : 'charge.success',
  data: {
    id: eventId,
    domain: 'test',
    status: typeof args.status === 'string' ? args.status : 'success',
    reference,
    amount: amountKobo,
    message: null,
    gateway_response: 'Successful',
    paid_at: now,
    created_at: now,
    channel: 'card',
    currency: typeof args.currency === 'string' ? args.currency : 'NGN',
    customer: { email: 'simulated@example.com' },
  },
};

let body = JSON.stringify(payload);   // exactly the bytes we sign and send
const headers = { 'Content-Type': 'application/json' };

function signingHeader(rawBody, secret, t) {
  const hex = crypto.createHmac('sha512', secret).update(`${t}.`).update(rawBody).digest('hex');
  return `t=${t},v1=whk_simulated:${hex}`;
}
const legacyHeader = (rawBody, key) => crypto.createHmac('sha512', key).update(rawBody).digest('hex');

if (args['bad-signature']) {
  const wrong = crypto.randomBytes(32).toString('hex');
  const t = Math.floor(Date.now() / 1000);
  headers['Paystack-Signature'] = signingHeader(body, wrong, t);
  headers['X-Paystack-Signature'] = legacyHeader(body, wrong);
} else if (!args['no-signature']) {
  const t = Math.floor(Date.now() / 1000) - (args.stale ? 1000 : 0);
  if (wantsSigning) headers['Paystack-Signature'] = signingHeader(body, signingSecret, t);
  if (wantsLegacy) headers['X-Paystack-Signature'] = legacyHeader(body, secretKey);
}

if (args.tamper) {
  // Change the amount AFTER the signature was made: a man-in-the-middle edit.
  body = body.replace(`"amount":${amountKobo}`, `"amount":${amountKobo + 100}`);
}

const repeat = Math.max(1, Math.min(10, Number(args.repeat) || 1));
console.log(`Sending ${payload.event} for ${reference} (${naira} ${payload.data.currency}) to ${url}`);
console.log(`Signature: ${args['no-signature'] ? 'none' : args['bad-signature'] ? 'WRONG secret' : args.tamper ? `valid, then body tampered (${scheme})` : args.stale ? `old timestamp (${scheme})` : `valid (${scheme})`}   Repeats: ${repeat}`);

for (let i = 1; i <= repeat; i++) {
  try {
    const response = await fetch(url, { method: 'POST', headers, body });
    const text = await response.text();
    console.log(`  #${i}: HTTP ${response.status} ${text}`);
  } catch (err) {
    console.error(`  #${i}: could not reach the server (${err.code || err.message}). Is it running?`);
    process.exit(1);
  }
}