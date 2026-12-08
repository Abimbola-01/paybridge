// frontend/js/complete.js
// Used by BOTH return pages (payment-complete.html and payment-cancelled.html).
// It only DISPLAYS the reference from the address bar. It never decides that a payment succeeded:
// anyone can type any address into a browser, so only the server (after asking Paystack) can confirm that.

(() => {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const raw = params.get('reference') || params.get('trxref') || '';

  // Same character rules as Paystack references. Anything else is ignored, never displayed.
  const isValid = /^[A-Za-z0-9.=-]{1,100}$/.test(raw);

  const referenceBox = document.getElementById('reference');
  referenceBox.textContent = isValid ? raw : 'not available';   // textContent = no HTML injection
  referenceBox.dataset.valid = isValid ? 'true' : 'false';       // lets verify.js know whether there is a usable reference
})();