// backend/server.js
// Entry point of the PayBridge backend. Running `npm start` executes this file.
// The application itself (middleware + routes) is built in app.js.

import { config, getPaystackConfigProblem, getWebhookConfig, getProductionProblems } from './config/env.js'; // loads .env; keep it first
import { getCallbackUrl } from './utils/checkoutUrls.js';
import { redact } from './utils/redact.js';

// In production, refuse to start with an unsafe configuration. In development, only warn.
const productionProblems = getProductionProblems();
if (config.isProduction && productionProblems.length > 0) {
  console.error('Refusing to start in production:');
  productionProblems.forEach((p) => console.error(` - ${p}`));
  process.exit(1);
}

// Last-resort handlers. Reaching these means a bug. Log a REDACTED message and stop, so a supervisor restarts a
// clean process instead of leaving the app in an unknown state. (Raw crash dumps could contain sensitive text.)
process.on('unhandledRejection', (reason) => {
  console.error(redact(`[fatal] unhandled rejection: ${reason instanceof Error ? reason.stack || reason.message : reason}`));
  process.exit(1);
});
process.on('uncaughtException', (err) => {
  console.error(redact(`[fatal] uncaught exception: ${err.stack || err.message}`));
  process.exit(1);
});

const PORT = config.port;
// Loaded only now, AFTER the production check above: importing the app opens the database file, and a server
// that refuses to start should not leave files behind.
const { createApp } = await import('./app.js');
const app = createApp();

const server = app.listen(PORT, (err) => {
  if (err) {
    if (err.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use. Stop the other process or set PORT in .env.`);
    else console.error('Server failed to start:', err.message);
    process.exit(1);
  }
  console.log(`PayBridge API running at http://localhost:${PORT}`);
  console.log(`Health check:           http://localhost:${PORT}/api/health`);
  const problem = getPaystackConfigProblem();     // never prints the key itself
  console.log(problem ? `Paystack:               NOT READY - ${problem}` : 'Paystack:               test secret key configured');
  const webhook = getWebhookConfig();
  console.log(webhook.mode === 'signing_secret' ? 'Webhooks:               verifying Paystack-Signature (signing secret)'
    : webhook.mode === 'legacy' ? 'Webhooks:               verifying X-Paystack-Signature (deprecated: add PAYSTACK_WEBHOOK_SECRET)'
      : `Webhooks:               NOT READY - ${webhook.problem}`);
  console.log(`Database:               ${config.useTurso ? 'Turso (hosted)' : 'local SQLite file'}`);
  console.log(`Checkout returns to:    ${getCallbackUrl()}  (cancel page: ${config.appBaseUrl}/payment-cancelled.html)`);
  console.log(`Dashboard:              http://localhost:${PORT}/dashboard.html`
    + (config.dashboard.password.length >= 12 ? '' : '  (NOT READY - set DASHBOARD_PASSWORD, 12+ characters)'));
  console.log(`CORS:                   ${config.corsOrigins.length ? `allowed origins: ${config.corsOrigins.join(', ')}` : 'same-origin only (no other website allowed)'}`);
  console.log(`Proxies trusted:        ${config.trustProxy}`);
  if (!config.isProduction && productionProblems.length > 0) {
    console.log('Not production-ready yet (fine while developing):');
    productionProblems.forEach((p) => console.log(` - ${p}`));
  }
});

// Slow or stalled connections are closed instead of held open forever.
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;

// Finish in-flight requests, then exit, when asked to stop (Ctrl+C, or a host redeploying).
function shutdown(signal) {
  console.log(`${signal} received: shutting down.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();   // do not hang forever
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
