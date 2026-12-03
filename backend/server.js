// backend/server.js
// Entry point of the PayBridge backend. Running `npm start` executes this file.

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

// 1. Load variables from the .env file into process.env.
//    This must happen before we read any process.env value below.
dotenv.config({ quiet: true });

const app = express();

// 2. Configuration. Environment variables always arrive as strings.
const PORT = Number(process.env.PORT) || 3000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*'; // tightened in Phase 11

// 3. Middleware. Order matters: requests pass through these top to bottom.
app.disable('x-powered-by');               // don't advertise "Express" in response headers
app.use(cors({ origin: CORS_ORIGIN }));    // let a browser on another origin call this API
app.use(express.json({ limit: '10kb' }));  // parse JSON request bodies into req.body

// 4. Routes.
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'PayBridge API',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// 5. Fallback for any URL that no route matched.
app.use((req, res) => {
  res.status(404).json({ error: 'Not found', path: req.originalUrl });
});

// 6. Central error handler. Express recognises it by its FOUR parameters.
app.use((err, req, res, next) => {
  const status = err.status || 500;
  console.error(`[error] ${req.method} ${req.originalUrl} -> ${status}: ${err.message}`);
  res.status(status).json({
    error: status === 500 ? 'Internal server error' : err.message,
  });
});

// 7. Start listening.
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