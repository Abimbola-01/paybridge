// backend/app.js
// Builds the Express application (all middleware and routes) WITHOUT starting a server.
// server.js starts it; tests import createApp() to exercise the REAL middleware chain.
//
// ORDER MATTERS: a request passes through these top to bottom. Comments say why each step is where it is.

import express from 'express';
import path from 'node:path';
import { config } from './config/env.js';
import paymentRoutes from './routes/paymentRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import transactionRoutes from './routes/transactionRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import { sendSuccess } from './utils/apiResponse.js';
import { securityHeaders, noStore } from './middleware/securityHeaders.js';
import { buildCorsMiddleware } from './middleware/corsPolicy.js';
import { createRateLimiters } from './middleware/rateLimiters.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';

const FRONTEND_DIR = path.join(import.meta.dirname, '..', 'frontend');

export function createApp({ limiters = createRateLimiters(), corsOrigins = config.corsOrigins } = {}) {
  const app = express();

  app.disable('x-powered-by');                 // don't advertise "Express"
  app.disable('etag');                         // no conditional-caching tricks on payment responses
  app.set('trust proxy', config.trustProxy);   // where the real client IP comes from (see TRUST_PROXY)

  app.use(securityHeaders());                  // 1. browser protections on EVERY response, including errors

  // 2. Webhooks: before express.json(), because the signature is checked on the RAW bytes.
  //    Server-to-server, so no CORS. Only REJECTED requests count towards the limit.
  app.use('/api/webhooks', limiters.webhookFailures, webhookRoutes);

  // 2b. The dashboard holds customer data. It is mounted BEFORE cors(), so no other website can ever be allowed
  //     to read it (even if CORS_ORIGIN is set). Failed password attempts are limited to 10 per 15 minutes per address.
  app.use('/api/dashboard', noStore, limiters.dashboardFailures, limiters.api, dashboardRoutes);

  // 3. Everything else under /api: never cached, rate limited.
  app.use('/api', noStore);
  const cors = buildCorsMiddleware(corsOrigins);
  if (cors) app.use('/api', cors);             // no CORS headers at all unless explicitly configured
  app.use('/api', limiters.api);
  app.use(express.json({ limit: '10kb' }));    // parse JSON bodies (small limit: payments need a few hundred bytes)

  app.get('/api/health', (req, res) => {
    sendSuccess(res, {
      message: 'PayBridge API is running',
      data: { status: 'ok', service: 'PayBridge API', timestamp: new Date().toISOString(), uptimeSeconds: Math.round(process.uptime()) },
    });
  });

  // Tighter limits on the two routes that can reach Paystack. (Order: these run before the route's own steps.)
  app.use('/api/payments/initialize', limiters.initialize);
  app.use('/api/payments/verify', limiters.verify);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/transactions', transactionRoutes);

  // 4. The frontend files. Dotfiles (like .env) are never served.
  app.use(express.static(FRONTEND_DIR, { dotfiles: 'deny' }));

  // 5. Nothing matched, then the central error handler. These MUST be last.
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
