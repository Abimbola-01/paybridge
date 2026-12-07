// backend/utils/checkoutUrls.js
// The addresses Paystack sends a customer back to after hosted checkout.
// They are built from APP_BASE_URL (see config/env.js): http://localhost:3000 locally,
// your real https address when deployed.

import { config } from '../config/env.js';

// Where Paystack sends the customer when they FINISH checkout (callback_url).
// Paystack adds ?trxref=...&reference=... to this address.
export function getCallbackUrl() {
  return `${config.appBaseUrl}/payment-complete.html`;
}

// Where Paystack sends the customer if they CANCEL checkout (metadata.cancel_action).
// We add the reference ourselves, so the page can show which payment was cancelled.
export function getCancelUrl(reference) {
  return `${config.appBaseUrl}/payment-cancelled.html?reference=${encodeURIComponent(reference)}`;
}