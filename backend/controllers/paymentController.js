// backend/controllers/paymentController.js
// Controllers hold the LOGIC for a route.
//   initializePayment: real (Phase 6): asks Paystack for a hosted checkout link.
//   verifyPayment:     real (Phase 8): asks Paystack from the server and checks status, amount, currency, reference.

import { getPaystackService } from '../services/paystackService.js';
import { generateReference } from '../utils/reference.js';
import { getCallbackUrl, getCancelUrl } from '../utils/checkoutUrls.js';
import { runOnce, IdempotencyConflictError } from '../utils/idempotencyStore.js';
import { sendSuccess } from '../utils/apiResponse.js';
import {
  recordInitialized,
  saveCheckoutUrl,
  findByIdempotencyKey,
  releaseIdempotencyKey,
} from '../services/transactionStore.js';
import { verifyByReference } from '../services/verificationService.js';

// POST /api/payments/initialize
// By the time this runs, validateInitializePayment has already cleaned the input into req.validated.
export async function initializePayment(req, res) {
  const { name, email, amountKobo, currency } = req.validated;
  const paystack = getPaystackService();   // throws a safe "config" error if the key is missing

  // The real work: make a new unique reference and ask Paystack for a checkout link.
  const createCheckout = async () => {
    const { idempotencyKey } = req;

    // The in-memory idempotency store forgets on restart, so also check the database.
    if (idempotencyKey) {
      const saved = await findByIdempotencyKey(idempotencyKey);
      if (saved) {
        const samePayment = saved.name === name && saved.email === email
          && saved.amountKobo === amountKobo && saved.currency === currency;
        if (!samePayment) throw new IdempotencyConflictError();
        if (saved.authorizationUrl) {
          return { reference: saved.reference, authorizationUrl: saved.authorizationUrl };
        }
        await releaseIdempotencyKey(idempotencyKey);   // the earlier attempt never got a checkout link: try again
      }
    }

    const reference = generateReference();
    // Save BEFORE calling Paystack. If the database is broken we stop here, so there is never
    // a checkout that PayBridge has no record of.
    // This is also what verification later compares Paystack's answer with.
    await recordInitialized({ reference, amountKobo, currency, name, email, idempotencyKey });

    const checkout = await paystack.initializeTransaction({
      email,
      amountKobo,
      currency,
      reference,
      callbackUrl: getCallbackUrl(),   // where Paystack sends the customer when they FINISH checkout
      metadata: {
        custom_fields: [{ display_name: 'Customer name', variable_name: 'customer_name', value: name }],
        source: 'paybridge-demo',
        cancel_action: getCancelUrl(reference),   // where Paystack sends them if they CANCEL (per Paystack's redirect guide)
      },
    });
    await saveCheckoutUrl(checkout.reference, checkout.authorizationUrl);
    return checkout;
  };

  // With an Idempotency-Key, a double-click or retry returns the SAME checkout instead of making a second one.
  const fingerprint = JSON.stringify({ name, email, amountKobo, currency });
  const checkout = req.idempotencyKey
    ? await runOnce(req.idempotencyKey, fingerprint, createCheckout)
    : await createCheckout();

  // Send the browser only what it needs. (Paystack's access_code is not needed for redirect checkout.)
  return sendSuccess(res, {
    status: 201,
    message: 'Payment initialised. Redirect the customer to authorizationUrl.',
    data: { reference: checkout.reference, authorizationUrl: checkout.authorizationUrl },
  });
}

// What the customer-facing message says for each verification outcome.
const OUTCOME_MESSAGES = {
  verified: 'Payment verified with Paystack.',
  failed: 'Paystack reports that this payment failed.',
  abandoned: 'The payment was not completed.',
  pending: 'The payment is still being processed. Check again shortly.',
  reversed: 'This payment was reversed.',
  unknown: 'Paystack returned a status PayBridge does not recognise, so the payment is not confirmed.',
};

// GET /api/payments/verify/:reference
// The ONLY thing taken from the request is the reference. Query strings, bodies and headers cannot
// influence the result: the answer comes from Paystack, checked against our own record.
export async function verifyPayment(req, res) {
  const { reference } = req.validated;
  const result = await verifyByReference(reference);   // throws for unknown references, mismatches, API problems

  return sendSuccess(res, {
    status: 200,
    message: OUTCOME_MESSAGES[result.outcome],
    data: {
      reference: result.reference,
      verified: result.verified,          // true ONLY when Paystack says "success" AND everything matched
      outcome: result.outcome,            // verified | failed | abandoned | pending | reversed | unknown
      amount: result.amountKobo / 100,    // naira
      currency: result.currency,
      paidAt: result.paidAt,
    },
  });
}
