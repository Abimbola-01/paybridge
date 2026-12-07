// backend/server.js
// Entry point of the PayBridge backend. Running `npm start` executes this file.

import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { config, getPaystackConfigProblem } from './config/env.js'; // loads .env; keep it ahead of our other imports
import paymentRoutes from './routes/paymentRoutes.js';
import transactionRoutes from './routes/transactionRoutes.js';
import { sendSuccess } from './utils/apiResponse.js';
import { getCallbackUrl } from './utils/checkoutUrls.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';

const app = express();

// 1. Configuration comes from backend/config/env.js (the only file that reads .env).
const PORT = config.port;
const FRONTEND_DIR = path.join(import.meta.dirname, '..', 'frontend'); // the folder holding index.html

// 2. Middleware. Order matters: requests pass through these top to bottom.
app.disable('x-powered-by');                      // don't advertise "Express" in response headers
app.use(cors({ origin: config.corsOrigin }));     // let a browser on another origin call this API
app.use(express.json({ limit: '10kb' }));         // parse JSON request bodies into req.body

// 3. Routes.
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

// 4. Serve the frontend (index.html, css/, js/) from the same server, so the page and the API
//    share one origin. API routes above take priority; this only answers file requests.
app.use(express.static(FRONTEND_DIR));

// 5. Fallback for any URL that nothing matched, then the central error handler.
//    (Both live in backend/middleware/errorHandler.js. Order matters: they must come last.)
app.use(notFoundHandler);
app.use(errorHandler);

// 6. Start listening.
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
  const problem = getPaystackConfigProblem();     // never prints the key itself
  console.log(problem ? `Paystack:               NOT READY - ${problem}` : 'Paystack:               test secret key configured');
  console.log(`Checkout returns to:    ${getCallbackUrl()}  (cancel page: ${config.appBaseUrl}/payment-cancelled.html)`);
});