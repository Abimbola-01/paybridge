// backend/middleware/validate.js
// Validation middleware. Each function runs BEFORE the controller. If the input is bad it
// answers 400 immediately and the controller never runs. If it is good, it stores a cleaned
// copy in req.validated and calls next().
//
// Nothing from the browser is trusted: we re-check everything here on the backend.

import { sendError } from '../utils/apiResponse.js';

// PayBridge's own demo limits (these are OUR choices, not Paystack rules).
export const MIN_AMOUNT_NGN = 100;
export const MAX_AMOUNT_NGN = 1_000_000;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
// Paystack references: letters, numbers, "-", "." and "=" only. Length limit is ours.
const REFERENCE_PATTERN = /^[A-Za-z0-9.=-]{1,100}$/;

function rejectWith(res, details) {
  return sendError(res, {
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Request validation failed',
    details,
  });
}

export function validateInitializePayment(req, res, next) {
  const body = req.body;

  // In Express 5, req.body is undefined when no JSON body was parsed.
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return rejectWith(res, [
      { field: 'body', message: 'Send a JSON object with the header Content-Type: application/json' },
    ]);
  }

  const errors = [];

  // name
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 100) {
    errors.push({ field: 'name', message: 'name is required and must be 2 to 100 characters' });
  }

  // email
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    errors.push({ field: 'email', message: 'email is required and must be a valid email address' });
  }

  // amount: the client sends NAIRA as a number; we convert to KOBO (what Paystack expects).
  const { amount } = body;
  let amountKobo;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    errors.push({ field: 'amount', message: 'amount is required and must be a number in naira, e.g. 5000 or 1500.50' });
  } else {
    amountKobo = Math.round(amount * 100);
    if (Math.abs(amountKobo - amount * 100) > 1e-6) {
      errors.push({ field: 'amount', message: 'amount can have at most 2 decimal places' });
    } else if (amount < MIN_AMOUNT_NGN || amount > MAX_AMOUNT_NGN) {
      errors.push({
        field: 'amount',
        message: `amount must be between ${MIN_AMOUNT_NGN} and ${MAX_AMOUNT_NGN} naira`,
      });
    }
  }

  if (errors.length > 0) return rejectWith(res, errors);

  // Whitelist: only these cleaned fields move forward; any extra fields the client sent are dropped.
  req.validated = { name, email, amountKobo, currency: 'NGN' };
  return next();
}

export function validateReferenceParam(req, res, next) {
  const { reference } = req.params;
  if (!REFERENCE_PATTERN.test(reference)) {
    return rejectWith(res, [
      {
        field: 'reference',
        message: 'reference must be 1 to 100 characters: letters, numbers, hyphen, period or equals sign',
      },
    ]);
  }
  req.validated = { reference };
  return next();
}

// Reads the optional "Idempotency-Key" header (used to make retries and double-clicks safe).
export function readIdempotencyKey(req, res, next) {
  const raw = req.get('Idempotency-Key');
  if (raw === undefined) {
    req.idempotencyKey = null;
    return next();
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(raw)) {
    return rejectWith(res, [
      { field: 'Idempotency-Key', message: 'Idempotency-Key must be 8 to 64 characters: letters, numbers, hyphen or underscore' },
    ]);
  }
  req.idempotencyKey = raw;
  return next();
}

export const DASHBOARD_FILTERS = ['all', 'successful', 'pending', 'failed', 'not_completed'];

// Query string for GET /api/dashboard, for example ?status=failed&search=ada
// A repeated parameter (?search=a&search=b) arrives as an array, so we check the TYPE too.
export function validateDashboardQuery(req, res, next) {
  const { status = 'all', search = '' } = req.query;
  const errors = [];
  if (typeof status !== 'string' || !DASHBOARD_FILTERS.includes(status)) {
    errors.push({ field: 'status', message: `status must be one of: ${DASHBOARD_FILTERS.join(', ')}` });
  }
  if (typeof search !== 'string' || search.length > 100) {
    errors.push({ field: 'search', message: 'search must be text of at most 100 characters' });
  }
  if (errors.length > 0) return rejectWith(res, errors);
  req.validated = { category: status, search: search.trim() };
  return next();
}
