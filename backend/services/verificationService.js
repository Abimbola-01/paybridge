// backend/services/verificationService.js
// Decides whether a payment REALLY happened. The browser is never asked and never trusted.
//
// Steps (following Paystack's "Verify a payment" guide):
//   1. Do we know this reference? (our own ledger of payments we started)
//   2. Ask Paystack from the server: GET /transaction/verify/:reference
//   3. Check data.status. Only "success" can mean paid.
//   4. For "success", check that the reference, currency and amount match what WE expected.
//   5. Only then record the payment as paid.
//
// The webhook handler uses the SAME comparison (evaluateTransaction), so the two paths cannot disagree.

import { getPaystackService } from './paystackService.js';
import * as store from './transactionStore.js';
import { redact } from '../utils/redact.js';

// We have no record of this reference (made up, or from before a server restart).
export class UnknownReferenceError extends Error {
  constructor(reference) {
    super(`No payment with reference ${reference} is known to PayBridge.`);
    this.name = 'UnknownReferenceError';
    this.reference = reference;
  }
}

// Paystack says "success", but its details disagree with what we expected. NOT accepted.
export class TransactionMismatchError extends Error {
  constructor(reference, fields) {
    super(`Transaction ${reference} did not match what was expected: ${fields.join(', ')}.`);
    this.name = 'TransactionMismatchError';
    this.reference = reference;
    this.fields = fields;   // field NAMES only (reference, currency, amount). Never the values.
  }
}

// Paystack's documented statuses, grouped into the few outcomes PayBridge cares about.
const STATUS_TO_OUTCOME = {
  success: 'verified',
  failed: 'failed',
  abandoned: 'abandoned',
  ongoing: 'pending',
  pending: 'pending',
  processing: 'pending',
  queued: 'pending',
  reversed: 'reversed',
};

async function toResult(reference, outcome) {
  const record = await store.get(reference);
  return {
    reference,
    verified: outcome === 'verified',
    outcome,
    amountKobo: record.amountKobo,
    currency: record.currency,
    paidAt: record.paidAt,
  };
}

// The comparison used by BOTH the verify endpoint and the webhook handler.
// `tx` is { status, reference, amount, currency } as reported by Paystack.
// Returns the outcome plus the NAMES of any fields that disagree with our record.
export function evaluateTransaction(record, tx) {
  const outcome = STATUS_TO_OUTCOME[tx.status] || 'unknown';
  const mismatches = [];
  if (tx.reference !== record.reference) mismatches.push('reference');
  if (outcome === 'verified') {
    if (tx.currency !== record.currency) mismatches.push('currency');
    const paidKobo = Number(tx.amount);
    if (!Number.isInteger(paidKobo) || paidKobo !== record.amountKobo) mismatches.push('amount');
  }
  return { outcome, mismatches };
}

export async function verifyByReference(reference) {
  // 1. Only references WE created can be verified. Nothing is sent to Paystack for anything else.
  const record = await store.get(reference);
  if (!record) throw new UnknownReferenceError(reference);

  // Already confirmed earlier (by this endpoint or by a webhook): answer from our record.
  if (record.status === 'paid') return toResult(reference, 'verified');

  // 2. Ask Paystack, from the server, using the secret key.
  const paystack = getPaystackService();
  const tx = await paystack.verifyTransaction(reference);   // throws a safe PaystackError on API problems

  // 3 and 4. Compare Paystack's answer with OUR record.
  const { outcome, mismatches } = evaluateTransaction(record, tx);
  if (mismatches.length > 0) {
    await store.flag(reference, 'mismatch');
    throw new TransactionMismatchError(reference, mismatches);
  }

  // 5. Record the result.
  if (outcome === 'verified') {
    await store.markPaid(reference, tx.paidAt, 'verify');
  } else {
    await store.markChecked(reference, outcome);
  }

  const gateway = tx.gatewayResponse ? ` (gateway: ${redact(String(tx.gatewayResponse)).slice(0, 80)})` : '';
  console.log(`[verify] ${reference} -> ${outcome} (Paystack status: ${redact(String(tx.status)).slice(0, 30)})${gateway}`);

  return toResult(reference, outcome);
}
