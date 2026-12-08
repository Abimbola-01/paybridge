// backend/services/transactionStore.js
// PayBridge's own record of every payment it has STARTED: what we asked Paystack to charge.
// Verification compares what Paystack says against THIS record, never against anything the browser sends.
//
// This ledger lives in memory, so it is lost when the server restarts. The database phase replaces it
// with SQLite; the functions below are the interface that will stay the same.

const MAX_RECORDS = 5000;
const records = new Map();   // reference -> record

export function recordInitialized({ reference, amountKobo, currency }) {
  if (records.size >= MAX_RECORDS) {
    // Make room: drop the oldest record that was never paid (paid records are kept).
    for (const [key, value] of records) {
      if (value.status !== 'paid') { records.delete(key); break; }
    }
  }
  records.set(reference, {
    reference,
    amountKobo,                      // what we asked Paystack to charge, in kobo
    currency,
    status: 'initialized',           // initialized | paid | failed | abandoned | pending | reversed | unknown
    createdAt: new Date().toISOString(),
    lastCheckedAt: null,
    paidAt: null,
    flag: null,                      // set to "mismatch" when Paystack's details disagreed with ours
  });
}

// Returns a COPY, so other code cannot change the ledger by accident.
export function get(reference) {
  const record = records.get(reference);
  return record ? { ...record } : null;
}

export function markPaid(reference, paidAt) {
  const record = records.get(reference);
  if (!record) return;
  record.status = 'paid';
  record.paidAt = paidAt || new Date().toISOString();
  record.lastCheckedAt = new Date().toISOString();
  record.flag = null;
}

export function markChecked(reference, status) {
  const record = records.get(reference);
  if (!record || record.status === 'paid') return;   // a confirmed payment is never downgraded
  record.status = status;
  record.lastCheckedAt = new Date().toISOString();
}

export function flag(reference, reason) {
  const record = records.get(reference);
  if (record && record.status !== 'paid') {
    record.flag = reason;
    record.lastCheckedAt = new Date().toISOString();
  }
}

// TEST-ONLY helper.
export function clearForTests() {
  records.clear();
}