// backend/utils/webhookSignature.js
// Checks that a webhook REALLY came from Paystack. Both functions work on the RAW request body
// (the exact bytes received). Parsing the JSON and re-serialising it changes spacing and number
// formats, and the signature would never match.
//
// Each returns { ok: true } or { ok: false, reason }. The reason is for OUR logs only; it is never
// sent back to the caller (an attacker should not learn which part of a forged request was wrong).

import crypto from 'node:crypto';

export const TOLERANCE_SECONDS = 300;           // Paystack's documented clock tolerance
const HEX_SHA512 = /^[0-9a-f]{128}$/;           // a lower-case hex HMAC-SHA512 is exactly 128 characters

// ---- Newer scheme: Paystack-Signature: t=<unix seconds>,v1=<key id>:<signature>[,v1=...] ----
// Signature = HMAC-SHA512( "<t>." + rawBody ) keyed with the whole signing secret (whsec_ included).
// There can be two v1 entries while Paystack rotates secrets; the webhook is genuine if ANY one matches.
export function verifySigningSecretSignature(rawBody, header, secrets, now = Math.floor(Date.now() / 1000)) {
  if (!Buffer.isBuffer(rawBody)) return { ok: false, reason: 'body_not_raw' };
  if (typeof header !== 'string' || header === '') return { ok: false, reason: 'missing_header' };

  let t = null;
  const entries = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === 't') {
      if (t !== null || !/^[0-9]+$/.test(value)) return { ok: false, reason: 'malformed_header' };
      t = Number(value);
    } else if (key === 'v1') {
      const j = value.indexOf(':');
      if (j !== -1) entries.push({ kid: value.slice(0, j), hex: value.slice(j + 1) });
    }
    // Unknown fields are ignored, as Paystack's docs instruct.
  }
  if (t === null || entries.length === 0) return { ok: false, reason: 'malformed_header' };

  // Reject old or far-future timestamps: this stops a captured webhook being replayed later.
  if (Math.abs(now - t) > TOLERANCE_SECONDS) return { ok: false, reason: 'timestamp_out_of_window' };

  for (const secret of secrets) {
    const expected = crypto.createHmac('sha512', secret).update(`${t}.`).update(rawBody).digest();
    for (const { hex } of entries) {
      if (!HEX_SHA512.test(hex)) continue;
      // Constant-time comparison: it takes the same time however many characters match,
      // so an attacker cannot discover a valid signature one character at a time.
      if (crypto.timingSafeEqual(expected, Buffer.from(hex, 'hex'))) return { ok: true };
    }
  }
  return { ok: false, reason: 'no_matching_signature' };
}

// ---- Older scheme (deprecated by Paystack): X-Paystack-Signature ----
// Signature = HMAC-SHA512( rawBody ) keyed with your SECRET KEY, as lower-case hex. It has NO timestamp,
// so a captured request could be replayed forever; our duplicate protection is what contains that risk.
export function verifyLegacySignature(rawBody, header, secretKey) {
  if (!Buffer.isBuffer(rawBody)) return { ok: false, reason: 'body_not_raw' };
  if (typeof header !== 'string' || header === '') return { ok: false, reason: 'missing_header' };
  if (!HEX_SHA512.test(header)) return { ok: false, reason: 'malformed_header' };

  const expected = crypto.createHmac('sha512', secretKey).update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(header, 'hex'))
    ? { ok: true }
    : { ok: false, reason: 'no_matching_signature' };
}