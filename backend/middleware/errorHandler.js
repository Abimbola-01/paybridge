// backend/middleware/errorHandler.js
// The last two middleware in the chain: "no route matched" and "something went wrong".

import { sendError } from '../utils/apiResponse.js';
import { PaystackError } from '../services/paystackService.js';
import { redact, safeForLog } from '../utils/redact.js';
import { IdempotencyConflictError } from '../utils/idempotencyStore.js';
import { UnknownReferenceError, TransactionMismatchError } from '../services/verificationService.js';

export function notFoundHandler(req, res) {
  sendError(res, {
    status: 404,
    code: 'ROUTE_NOT_FOUND',
    message: 'No such route.',   // deliberately does not echo the requested address back
  });
}

// Express recognises an error handler by its FOUR parameters.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  // Errors thrown by express.json() when the body is not valid JSON or is too big.
  if (err.type === 'entity.parse.failed') {
    return sendError(res, { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' });
  }
  if (err.type === 'entity.too.large') {
    return sendError(res, { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' });
  }

  // The same Idempotency-Key was reused for a different payment.
  if (err instanceof IdempotencyConflictError) {
    return sendError(res, { status: 422, code: 'IDEMPOTENCY_CONFLICT', message: err.message });
  }

  // Verification: we have never heard of this reference.
  if (err instanceof UnknownReferenceError) {
    return sendError(res, { status: 404, code: 'UNKNOWN_REFERENCE', message: 'No payment with this reference was found.' });
  }

  // Verification: Paystack's details disagree with what we expected. Log the facts, tell the client only which FIELDS differ.
  if (err instanceof TransactionMismatchError) {
    console.error(redact(`[verify:mismatch] ${err.message}`));
    return sendError(res, {
      status: 409,
      code: 'TRANSACTION_MISMATCH',
      message: 'The payment details did not match what was expected, so the payment was not accepted.',
      details: { fields: err.fields },
    });
  }

  // Problems talking to Paystack: log the detail privately, tell the customer very little.
  if (err instanceof PaystackError) {
    const parts = [`[paystack:${err.kind}] ${safeForLog(req.method, 10)} ${safeForLog(req.path)} -> ${err.message}`];
    if (err.paystackMessage) parts.push(`Paystack said: ${err.paystackMessage}`);
    if (err.nextStep) parts.push(`Next step: ${err.nextStep}`);
    console.error(redact(parts.join(' | ')));
    return sendError(res, { status: err.clientStatus, code: 'PAYMENT_PROVIDER_ERROR', message: err.publicMessage });
  }

  // Other client mistakes that the body parser detects (unsupported charset or encoding, aborted upload...).
  // They are the CLIENT's fault, so answer 4xx with a fixed message rather than a 500.
  const status = err.status;   // body-parser errors use .status (PaystackError's .statusCode is handled above)
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return sendError(res, { status, code: 'BAD_REQUEST', message: 'The request could not be processed.' });
  }

  // Anything else is unexpected. redact() is a safety net so a key can never reach the log.
  console.error(redact(`[error] ${safeForLog(req.method, 10)} ${safeForLog(req.path)}: ${err.stack || err.message}`));
  return sendError(res, { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' });
}
