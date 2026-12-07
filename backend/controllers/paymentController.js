// backend/controllers/paymentController.js
// Controllers hold the LOGIC for a route.
//   initializePayment: real (Phase 6): asks Paystack for a hosted checkout link.
//   verifyPayment:     still a placeholder until payment verification is built.

import { getPaystackService } from '../services/paystackService.js';
import { generateReference } from '../utils/reference.js';
import { getCallbackUrl, getCancelUrl } from '../utils/checkoutUrls.js';
import { runOnce } from '../utils/idempotencyStore.js';
import { sendSuccess, sendError } from '../utils/apiResponse.js';

// POST /api/payments/initialize
// By the time this runs, validateInitializePayment has already cleaned the input into req.validated.
export async function initializePayment(req, res) {
  const { name, email, amountKobo, currency } = req.validated;
  const paystack = getPaystackService();   // throws a safe "config" error if the key is missing

  // The real work: make a new unique reference and ask Paystack for a checkout link.
  const createCheckout = () => {
    const reference = generateReference();
    return paystack.initializeTransaction({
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

// GET /api/payments/verify/:reference
export function verifyPayment(req, res) {
  return sendError(res, {
    status: 501,
    code: 'NOT_IMPLEMENTED',
    message: 'Payment verification is not implemented yet. It will ask Paystack directly in a later phase.',
    details: { validatedInput: req.validated },
  });
}