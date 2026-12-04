// backend/utils/redact.js
// Safety net: before any text is written to a log, scrub anything that looks like a Paystack key.
// We should never log keys in the first place; this protects us if a mistake slips through.

import { config } from '../config/env.js';

const KEY_PATTERN = /\b(?:sk|pk|rk)_(?:test|live)_[A-Za-z0-9]+/g;

export function redact(text) {
  let out = String(text ?? '');
  const key = config.paystack.secretKey;
  if (key) out = out.split(key).join('[REDACTED]');
  return out.replace(KEY_PATTERN, '[REDACTED]');
}
