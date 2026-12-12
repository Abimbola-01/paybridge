// backend/middleware/rateLimiters.js
// Rate limiting = "at most N requests per time window from one client address". It protects against
// floods, brute-force guessing, and someone using our server to hammer Paystack on our behalf.
//
// Counters live in memory (per server process), so they reset on restart. That is fine for one server.
// With several servers you would need a shared store such as Redis.

import { rateLimit } from 'express-rate-limit';
import { sendError } from '../utils/apiResponse.js';

function limiter({ windowMs, limit, message, skipSuccessfulRequests = false }) {
  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests,       // true: only FAILED requests count (used for webhooks, see below)
    standardHeaders: 'draft-7',   // adds RateLimit headers so well-behaved clients can slow down
    legacyHeaders: false,
    handler: (req, res) => sendError(res, { status: 429, code: 'RATE_LIMITED', message }),
  });
}

// A fresh set of limiters (a function, so tests can build a clean set each time).
export function createRateLimiters() {
  return {
    // Every /api request: a broad safety net.
    api: limiter({ windowMs: 60_000, limit: 120, message: 'Too many requests. Please slow down and try again shortly.' }),
    // Starting a payment writes to the database AND calls Paystack, so it gets the tightest limit.
    initialize: limiter({ windowMs: 60_000, limit: 10, message: 'Too many payment attempts. Please wait a minute and try again.' }),
    // Verification can call Paystack too.
    verify: limiter({ windowMs: 60_000, limit: 30, message: 'Too many status checks. Please wait a moment and try again.' }),
    // The dashboard password: only FAILED attempts (wrong password, bad query) count. 10 wrong guesses from one
    // address locks that address out for 15 minutes. Right passwords never use up the allowance.
    dashboardFailures: limiter({ windowMs: 15 * 60_000, limit: 10, skipSuccessfulRequests: true, message: 'Too many failed dashboard attempts. Try again in 15 minutes.' }),
    // Webhooks come from Paystack, and Paystack must never be throttled for genuine events. So only REJECTED
    // requests (bad signature, bad body, not configured) count. A flood of forged webhooks gets blocked;
    // real ones, which succeed, never use up the allowance.
    webhookFailures: limiter({ windowMs: 15 * 60_000, limit: 50, skipSuccessfulRequests: true, message: 'Too many rejected webhook requests.' }),
  };
}
