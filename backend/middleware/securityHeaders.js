// backend/middleware/securityHeaders.js
// Response headers that tell the BROWSER to switch on its built-in protections.

import helmet from 'helmet';
import { config } from '../config/env.js';

// helmet() sets a safe bundle of headers. We tune the Content-Security-Policy (CSP) to PayBridge's needs.
// CSP is an allow-list of where scripts, styles and images may come from. Even if an attacker managed to inject
// HTML into a page, the browser would refuse to run their script, because it is not from our own server.
export function securityHeaders() {
  const isHttps = config.appBaseUrl.startsWith('https://');
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'none'"],          // anything not listed below is blocked
        'script-src': ["'self'"],           // only our own /js files; no inline scripts
        'style-src': ["'self'"],            // only our own /css file; no inline styles
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],          // fetch() may only call our own API
        'form-action': ["'self'"],
        'base-uri': ["'none'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],      // nobody may put PayBridge in an iframe (clickjacking)
      },
    },
    referrerPolicy: { policy: 'no-referrer' },   // the return URL contains a payment reference: do not leak it
    strictTransportSecurity: isHttps ? { maxAge: 15552000 } : false,   // HSTS only makes sense over https
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
}

// Payment data must never be stored by a browser cache or a shared proxy.
export function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}
