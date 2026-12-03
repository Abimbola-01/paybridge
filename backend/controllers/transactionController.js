// backend/controllers/transactionController.js
// Transactions are PayBridge's OWN records (stored in SQLite in Phase 9). This differs from
// "verify", which asks Paystack. Placeholder until the database exists.

import { sendError } from '../utils/apiResponse.js';

// GET /api/transactions/:reference
export function getTransaction(req, res) {
  return sendError(res, {
    status: 501,
    code: 'NOT_IMPLEMENTED',
    message: 'Transaction lookup is not implemented yet. It will read from the database in Phase 9.',
    details: { validatedInput: req.validated },
  });
}