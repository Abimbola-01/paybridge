// backend/controllers/transactionController.js
// Transactions are PayBridge's OWN records. This differs from "verify", which asks Paystack.
// Still a placeholder (501): a single-record lookup would need access control first.

import { sendError } from '../utils/apiResponse.js';

// GET /api/transactions/:reference
export function getTransaction(req, res) {
  return sendError(res, {
    status: 501,
    code: 'NOT_IMPLEMENTED',
    message: 'Transaction lookup is not available.',   // no input is echoed back
  });
}
