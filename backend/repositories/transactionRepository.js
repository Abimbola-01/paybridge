// The only file that contains SQL for transactions.
// Every value goes in through a ? placeholder, never by joining strings.

export class DuplicateTransactionError extends Error {
  constructor(options) {
    super('A transaction with this reference or idempotency key already exists', options);
    this.name = 'DuplicateTransactionError';
  }
}

const SQLITE_CONSTRAINT_UNIQUE = 2067;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export function createTransactionRepository(db) {
  const insert = db.prepare(`
    INSERT INTO transactions
      (reference, idempotency_key, customer_email, customer_name, amount_kobo, currency)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const byReference = db.prepare('SELECT * FROM transactions WHERE reference = ?');
  const byKey = db.prepare('SELECT * FROM transactions WHERE idempotency_key = ?');
  const setCheckout = db.prepare(`
    UPDATE transactions
    SET authorization_url = ?, status = 'pending', updated_at = ${NOW}
    WHERE reference = ? AND status = 'initializing'
  `);
  const setStatus = db.prepare(`
    UPDATE transactions SET status = ?, updated_at = ${NOW}
    WHERE reference = ?
      AND status <> 'reversed'
      AND (status <> 'success' OR ? = 'reversed')
  `);
  const setSuccess = db.prepare(`
    UPDATE transactions SET status = 'success', paid_at = ?, updated_at = ${NOW}
    WHERE reference = ? AND amount_kobo = ? AND currency = ?
      AND status NOT IN ('success', 'reversed')
  `);

  const findByReference = (reference) => byReference.get(reference) ?? null;

  return {
    findByReference,

    findByIdempotencyKey: (key) => byKey.get(key) ?? null,

    create({ reference, idempotencyKey, email, name, amountKobo, currency = 'NGN' }) {
      try {
        insert.run(reference, idempotencyKey ?? null, email, name ?? null, amountKobo, currency);
      } catch (error) {
        if (error.errcode === SQLITE_CONSTRAINT_UNIQUE) {
          throw new DuplicateTransactionError({ cause: error });
        }
        throw error;
      }
      return findByReference(reference);
    },

    attachCheckout(reference, authorizationUrl) {
      return setCheckout.run(authorizationUrl, reference).changes === 1;
    },

    // For every status except success, which must go through markSuccessful.
    updateStatus(reference, status) {
      if (status === 'success') {
        throw new Error('Use markSuccessful so amount and currency are checked');
      }
      return setStatus.run(status, reference, status).changes === 1;
    },

    // Safe to call many times: only the first matching call returns 'updated'.
    markSuccessful({ reference, amountKobo, currency, paidAt }) {
      const result = setSuccess.run(paidAt ?? null, reference, amountKobo, currency);
      if (result.changes === 1) return 'updated';

      const row = findByReference(reference);
      if (!row) return 'not_found';
      if (row.amount_kobo !== amountKobo || row.currency !== currency) return 'mismatch';
      return row.status === 'reversed' ? 'reversed' : 'already_successful';
    },
  };
}
