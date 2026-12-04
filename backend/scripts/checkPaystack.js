// backend/scripts/checkPaystack.js
// Run with:  npm run check:paystack
// A command-line check that PayBridge can reach Paystack AND that Paystack accepts the key.
// It is a script, not a web route, on purpose: nobody on the internet can trigger it.
// It prints no secrets and no account data.

import { config, getPaystackConfigProblem } from '../config/env.js';
import { getPaystackService, PaystackError } from '../services/paystackService.js';

const HINTS = {
  auth: 'Open .env and check PAYSTACK_SECRET_KEY: copy the TEST secret key again, with no quotes or spaces. If you rotated keys on the dashboard, use the new one.',
  network: 'Check your internet connection, VPN or firewall, then try again.',
  timeout: 'Paystack did not answer in time. Check your connection and try again.',
  rate_limit: 'Too many requests. Wait a minute and try again.',
  upstream: 'Paystack had a problem on its side. Try again later.',
};

console.log('PayBridge: Paystack connection check');
console.log('------------------------------------');
console.log(`Base URL : ${config.paystack.baseUrl}`);

const problem = getPaystackConfigProblem();
if (problem) {
  console.error(`Config   : PROBLEM - ${problem}`);
  process.exit(1);
}
console.log('Config   : secret key present, test mode (sk_test_)');

try {
  await getPaystackService().checkConnection();
  console.log('Result   : OK - Paystack is reachable and accepted the key.');
} catch (err) {
  if (err instanceof PaystackError) {
    console.error(`Result   : FAILED (${err.kind}) - ${err.message}`);
    if (err.paystackMessage) console.error(`Paystack : "${err.paystackMessage}"`);
    if (err.nextStep) console.error(`Next step: ${err.nextStep}`);
    if (HINTS[err.kind]) console.error(`Hint     : ${HINTS[err.kind]}`);
  } else {
    console.error('Result   : FAILED - unexpected error. Details were not printed to avoid leaking secrets.');
  }
  process.exit(1);
}