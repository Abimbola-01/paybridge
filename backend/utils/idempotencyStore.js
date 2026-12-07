// backend/utils/idempotencyStore.js
// Protects against DUPLICATE payment requests (double-clicks, retries after a network error).
//
// The client sends an "Idempotency-Key" header. The first request with a key does the real work.
// Any later request with the SAME key (and the same data) gets the SAME result, without calling
// Paystack again. Same key with DIFFERENT data is rejected, because that is a mistake or an attack.
//
// This store lives in memory, so it resets when the server restarts. Phase 9 (database) is where
// payment records become permanent. Entries expire after 30 minutes and the store is size-limited.

const TTL_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 1000;

const entries = new Map();   // key -> { fingerprint, promise, expiresAt }

export class IdempotencyConflictError extends Error {
  constructor() {
    super('This Idempotency-Key was already used with different payment details.');
    this.name = 'IdempotencyConflictError';
  }
}

function purgeExpired() {
  const now = Date.now();
  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) entries.delete(key);
  }
}

// Runs `task` at most once per key. Concurrent callers share the same in-flight promise.
export function runOnce(key, fingerprint, task) {
  purgeExpired();

  const existing = entries.get(key);
  if (existing) {
    if (existing.fingerprint !== fingerprint) throw new IdempotencyConflictError();
    return existing.promise;
  }

  if (entries.size >= MAX_ENTRIES) {
    entries.delete(entries.keys().next().value);   // drop the oldest entry
  }

  const promise = Promise.resolve().then(task);
  entries.set(key, { fingerprint, promise, expiresAt: Date.now() + TTL_MS });

  // A FAILED attempt is not remembered, so the customer can retry with the same key.
  promise.catch(() => {
    if (entries.get(key) && entries.get(key).promise === promise) entries.delete(key);
  });
  return promise;
}

// TEST-ONLY helper.
export function clearForTests() {
  entries.clear();
}