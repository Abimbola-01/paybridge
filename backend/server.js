// backend/server.js
// Entry point of the PayBridge backend. Running `npm start` executes this file.

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'node:path';                                  // NEW in Phase 4
import paymentRoutes from './routes/paymentRoutes.js';
import transactionRoutes from './routes/transactionRoutes.js';
import { sendSuccess, sendError } from './utils/apiResponse.js';

// 1. Load variables from the .env file into process.env.
//    This must happen before we read any process.env value below.
dotenv.config({ quiet: true });

const app = express();

// 2. Configuration. Environment variables always arrive as strings.
const PORT = Number(process.env.PORT) || 3000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*'; // tightened in Phase 11
const FRONTEND_DIR = path.join(import.meta.dirname, '..', 'frontend'); // NEW: the folder holding index.html

// 3. Middleware. Order matters: requests pass through these top to bottom.
app.disable('x-powered-by');               // don't advertise "Express" in response headers
app.use(cors({ origin: CORS_ORIGIN }));    // let a browser on another origin call this API
app.use(express.json({ limit: '10kb' }));  // parse JSON request bodies into req.body

// 4. Routes.
app.get('/api/health', (req, res) => {
  sendSuccess(res, {
    message: 'PayBridge API is running',
    data: {
      status: 'ok',
      service: 'PayBridge API',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    },
  });
});

app.use('/api/payments', paymentRoutes);          // POST /initialize, GET /verify/:reference
app.use('/api/transactions', transactionRoutes);  // GET /:reference

// 5. NEW: Serve the frontend (index.html, css/, js/) from the same server, so the page and the API
//    share one origin. API routes above take priority; this only answers file requests.
app.use(express.static(FRONTEND_DIR));

// 6. Fallback for any URL that nothing matched.
app.use((req, res) => {
  sendError(res, {
    status: 404,
    code: 'ROUTE_NOT_FOUND',
    message: `No route for ${req.method} ${req.originalUrl}`,
  });
});

// 7. Central error handler. Express recognises it by its FOUR parameters.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  // Errors thrown by express.json() when the body is not valid JSON or is too big.
  if (err.type === 'entity.parse.failed') {
    return sendError(res, { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' });
  }
  if (err.type === 'entity.too.large') {
    return sendError(res, { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' });
  }

  // Anything else is unexpected: log the details privately, tell the client very little.
  console.error(`[error] ${req.method} ${req.originalUrl}: ${err.stack || err.message}`);
  return sendError(res, { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' });
});

// 8. Start listening.
//    In Express 5 the callback also receives an error if the server could not start
//    (for example when the port is already in use), so we check for it first.
app.listen(PORT, (err) => {
  if (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Stop the other process or set PORT in .env.`);
    } else {
      console.error('Server failed to start:', err.message);
    }
    process.exit(1);
  }
  console.log(`PayBridge API running at http://localhost:${PORT}`);
  console.log(`Health check:           http://localhost:${PORT}/api/health`);
});