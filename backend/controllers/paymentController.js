// backend/controllers/paymentController.js
// Controllers hold the LOGIC for a route. In this phase they are honest placeholders:
// they never pretend a payment happened. They answer 501 Not Implemented until the real
// Paystack calls are added (initialise: Phase 5-6, verify: Phase 7).

import { sendError } from '../utils/apiResponse.js';

// POST /api/payments/initialize
export function initializePayment(req, res) {
  return sendError(res, {
    status: 501,
    code: 'NOT_IMPLEMENTED',
    message: 'Payment initialisation is not implemented yet. It will call Paystack in Phase 5.',
    details: { validatedInput: req.validated },
  });
}

// GET /api/payments/verify/:reference
export function verifyPayment(req, res) {
  return sendError(res, {
    status: 501,
    code: 'NOT_IMPLEMENTED',
    message: 'Payment verification is not implemented yet. It will ask Paystack directly in Phase 7.',
    details: { validatedInput: req.validated },
  });
}