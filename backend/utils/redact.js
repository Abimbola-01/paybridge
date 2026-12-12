// backend/utils/redact.js
// Safety net: before any text is written to a log, scrub anything sensitive that may have slipped in.
// We should never log these things in the first place; this protects us if a mistake slips through.
//
// Scrubbed: Paystack keys and our own configured secrets, "Bearer ..." tokens, Paystack authorization codes
// (AUTH_...), and email addresses (customer personal data).

import { config } from '../config/env.js';

const KEY_PATTERN = /\b(?:(?:sk|pk|rk)_(?:test|live)_|whsec_)[A-Za-z0-9]+/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const AUTH_CODE_PATTERN = /\bAUTH_[A-Za-z0-9]+/g;
const EMAIL_PATTERN = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function redact(text) {
  let out = String(text ?? '');
  for (const secret of [config.paystack.secretKey, config.paystack.webhookSecret, config.turso.authToken]) {
    if (secret) out = out.split(secret).join('[REDACTED]');
  }
  return out
    .replace(KEY_PATTERN, '[REDACTED]')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(AUTH_CODE_PATTERN, '[REDACTED]')
    .replace(EMAIL_PATTERN, '[email]');
}

// Makes text that came from the OUTSIDE (a URL, a header) safe to print on one log line:
// control characters (including newlines, which could forge extra log lines) become "?", and it is shortened.
export function safeForLog(value, max = 120) {
  return redact(String(value ?? '')).replace(/[^\x20-\x7E]/g, '?').slice(0, max);
}
