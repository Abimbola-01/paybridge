// backend/middleware/requireDashboardPassword.js
// AUTHENTICATION for the dashboard: "prove who you are before you see customer data".
// The browser sends the header   Authorization: Bearer <password>
//
// This is a simple single-password check, suitable for a demo. A real product would have
// individual user accounts and sessions that expire. (Wrong guesses are limited in rateLimiters.js.)

import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { sendError } from '../utils/apiResponse.js';

const MIN_LENGTH = 12;
const hash = (text) => crypto.createHash('sha256').update(text).digest();

export function requireDashboardPassword(req, res, next) {
  res.set('Cache-Control', 'no-store');          // don't keep customer data in any cache

  const expected = config.dashboard.password;
  // Fail CLOSED: with no proper password configured, nobody gets in.
  if (expected.length < MIN_LENGTH) {
    return sendError(res, {
      status: 503,
      code: 'DASHBOARD_NOT_CONFIGURED',
      message: 'The dashboard is not available.',   // setup advice is in the server's start-up message, not shown to strangers
    });
  }

  const header = req.get('Authorization') || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';

  // timingSafeEqual takes the same time whether the guess is nearly right or completely wrong.
  // Hashing first gives both sides the same length, which that function requires.
  if (!crypto.timingSafeEqual(hash(supplied), hash(expected))) {
    console.warn('[dashboard] rejected a request: wrong or missing password');   // the attempt is NOT logged, only the fact
    return sendError(res, { status: 401, code: 'UNAUTHORIZED', message: 'Wrong or missing dashboard password.' });
  }
  return next();
}
