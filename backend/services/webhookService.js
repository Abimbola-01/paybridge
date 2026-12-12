// backend/services/webhookService.js
// Turns a VERIFIED Paystack webhook event into a safe change to PayBridge's records.
// (The caller has already checked the signature. Nothing here trusts the network.)
//
// Handled:  charge.success  -> mark the payment paid, after the SAME checks used by the verify endpoint.
// Ignored:  every other event type. We still answer 200 so Paystack does not keep retrying.
//
// Duplicate protection comes in TWO layers:
//   1. webhookEventStore remembers events already handled.
//   2. transactionStore.markPaid is itself idempotent, so even a repeat that slipped past layer 1
//      (for example after a restart) cannot change anything.

import * as store from './transactionStore.js';
import * as eventStore from './webhookEventStore.js';
import { evaluateTransaction } from './verificationService.js';

const REFERENCE_PATTERN = /^[A-Za-z0-9.=-]{1,100}$/;

// Keep only characters that are safe to print in a log line.
export function safeLabel(value, max = 60) {
  return String(value ?? '').replace(/[^A-Za-z0-9._=-]/g, '?').slice(0, max);
}

// Returns { result, reference?, fields? } where result is one of:
//   processed     the payment was newly marked paid by this event
//   already_paid  the payment was already paid (for example the customer returned first)
//   duplicate     this exact event was handled before
//   mismatch      Paystack said "success" but reference, currency or amount differ from our record: NOT accepted
//   ignored       not an event we act on, or not one of our payments
export async function handlePaystackEvent(event) {
  const eventName = event && typeof event.event === 'string' ? event.event : '';
  if (eventName !== 'charge.success') return { result: 'ignored', reason: 'event_type', event: safeLabel(eventName) };

  const data = event.data;
  if (!data || typeof data !== 'object' || typeof data.reference !== 'string' || !REFERENCE_PATTERN.test(data.reference)) {
    return { result: 'ignored', reason: 'unexpected_shape', event: eventName };
  }

  // Only payments PayBridge started matter. (The same Paystack account may be used by other apps;
  // their events arrive here too, and are acknowledged and ignored.)
  const record = await store.get(data.reference);
  if (!record) return { result: 'ignored', reason: 'unknown_reference', event: eventName };

  // Layer 1: have we handled this exact event? The key is the event type plus Paystack's transaction id.
  const eventKey = `${eventName}:${data.id ?? data.reference}`;
  if (!eventStore.claim(eventKey)) return { result: 'duplicate', reference: data.reference, event: eventName };

  try {
    const tx = { status: data.status, reference: data.reference, amount: data.amount, currency: data.currency };
    const { outcome, mismatches } = evaluateTransaction(record, tx);

    if (mismatches.length > 0) {
      await store.flag(data.reference, 'mismatch');
      return { result: 'mismatch', reference: data.reference, fields: mismatches, event: eventName };
    }
    if (outcome !== 'verified') {
      return { result: 'ignored', reason: 'not_success', reference: data.reference, event: eventName };
    }

    // Layer 2: markPaid only changes anything the first time.
    const changed = await store.markPaid(data.reference, data.paid_at, 'webhook');
    return { result: changed ? 'processed' : 'already_paid', reference: data.reference, event: eventName };
  } catch (err) {
    eventStore.release(eventKey);   // let Paystack's retry try again
    throw err;
  }
}
