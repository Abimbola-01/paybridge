// backend/middleware/corsPolicy.js
// CORS = "Cross-Origin Resource Sharing". A browser normally stops a web page from reading responses from
// a DIFFERENT website's server. CORS headers are how a server says "this other origin may".
//
// PayBridge's pages and API come from the same server (same origin), so they need NO CORS at all.
// Therefore: with no CORS_ORIGIN set, we add no CORS headers and every other website is blocked by the browser.
// With CORS_ORIGIN set, only those exact origins are allowed, and only for the methods we use.

import cors from 'cors';

// Returns a middleware, or null when no cross-origin access should be allowed.
export function buildCorsMiddleware(origins) {
  if (!origins || origins.length === 0) return null;
  return cors({
    origin: origins,                              // exact-match allow list (never a wildcard)
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Idempotency-Key'],
    credentials: false,                           // PayBridge uses no cookies
    maxAge: 600,
  });
}
