// backend/services/webhookEventStore.js
// Remembers which webhook events PayBridge has already handled, so a repeat is recognised and ignored.
//
// Why repeats happen: Paystack re-sends a webhook if it doesn't get a 200 in time (live: every 3 minutes
// for 4 tries, then hourly for up to 72 hours; test: hourly for 10 hours), and events can be re-sent
// on request. Paystack's docs say plainly that resending is not idempotent: our handler must cope.
//
// In memory for now (lost on restart). That is safe because the payment state change is ALSO idempotent
// (see transactionStore.markPaid). After a restart, a repeat is answered "already_paid".

const TTL_MS = 7 * 24 * 60 * 60 * 1000;   // longer than Paystack's retry windows
const MAX_ENTRIES = 10000;
const seen = new Map();                   // key -> expiry time

// Returns true if this is the FIRST time we see the key (the caller should process it),
// false if it was already seen (a duplicate). Check-and-set happens in one synchronous step,
// so two identical requests can never both get "true".
export function claim(key) {
  const now = Date.now();
  for (const [k, expiresAt] of seen) {
    if (expiresAt <= now) seen.delete(k);
  }
  if (seen.has(key)) return false;
  if (seen.size >= MAX_ENTRIES) seen.delete(seen.keys().next().value);   // drop the oldest
  seen.set(key, now + TTL_MS);
  return true;
}

// Forget a key. Used when processing FAILED, so Paystack's retry can try again.
export function release(key) {
  seen.delete(key);
}

// TEST-ONLY helper.
export function clearForTests() {
  seen.clear();
}