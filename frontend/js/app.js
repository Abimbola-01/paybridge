// frontend/js/app.js
// Runs in the customer's BROWSER. It must never contain secrets: anyone can read this file.
// Job: validate the form for convenience, ask our backend to start a payment, and send the
// customer to Paystack's hosted checkout page.
// The backend re-validates everything, because browser code can always be bypassed.

(() => {
  'use strict';

  const API_URL = '/api/payments/initialize';   // relative URL = same server that served this page
  const REQUEST_TIMEOUT_MS = 15000;
  const MIN_AMOUNT = 100;
  const MAX_AMOUNT = 1000000;
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const form = document.getElementById('payment-form');
  const fieldset = document.getElementById('fields');
  const payButton = document.getElementById('pay-btn');
  const buttonLabel = payButton.querySelector('.btn-label');
  const statusBox = document.getElementById('status');
  const inputs = {
    name: document.getElementById('name'),
    email: document.getElementById('email'),
    amount: document.getElementById('amount'),
  };
  const errorBoxes = {
    name: document.getElementById('name-error'),
    email: document.getElementById('email-error'),
    amount: document.getElementById('amount-error'),
  };

  let isSubmitting = false;

  // One key per "payment attempt". Retrying the SAME details re-uses it, so the backend can recognise
  // a duplicate and return the same checkout. Changing any field starts a new attempt (new key).
  function newIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
  let idempotencyKey = newIdempotencyKey();

  // ---------- helpers ----------

  // Only ever navigate to a real https Paystack address (defence in depth: the backend checks too).
  function isSafeCheckoutUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && (url.hostname === 'paystack.com' || url.hostname.endsWith('.paystack.com'));
    } catch (e) {
      return false;
    }
  }

  function formatNaira(value) {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(value);
  }

  // Returns { errors, value }. errors is an object like { email: "..." }; empty when all is fine.
  function validate(raw) {
    const errors = {};

    const name = raw.name.trim();
    if (name.length < 2 || name.length > 100) {
      errors.name = 'Enter your full name (2 to 100 characters).';
    }

    const email = raw.email.trim();
    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
      errors.email = 'Enter a valid email address, like you@example.com.';
    }

    const cleaned = raw.amount.replace(/[,\s]/g, '');   // allow "5,000"
    let amount;
    if (cleaned === '') {
      errors.amount = 'Enter the amount you want to pay.';
    } else if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
      errors.amount = 'Enter a valid amount in naira, like 5000 or 1500.50.';
    } else {
      amount = Number(cleaned);
      if (amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
        errors.amount = `Amount must be between ${formatNaira(MIN_AMOUNT)} and ${formatNaira(MAX_AMOUNT)}.`;
      }
    }

    return { errors, value: { name, email, amount } };
  }

  function setFieldError(field, message) {
    const box = errorBoxes[field];
    const input = inputs[field];
    if (message) {
      box.textContent = message;           // textContent, never innerHTML: no HTML injection
      box.hidden = false;
      input.setAttribute('aria-invalid', 'true');
    } else {
      box.textContent = '';
      box.hidden = true;
      input.removeAttribute('aria-invalid');
    }
  }

  function clearFieldErrors() {
    Object.keys(inputs).forEach((field) => setFieldError(field, ''));
  }

  function showStatus(kind, message) {     // kind: 'error' | 'info' | 'success'
    statusBox.className = `alert alert--${kind}`;
    statusBox.textContent = message;
    statusBox.hidden = false;
  }

  function clearStatus() {
    statusBox.hidden = true;
    statusBox.textContent = '';
    statusBox.className = 'alert';
  }

  function setLoading(loading) {
    isSubmitting = loading;
    fieldset.disabled = loading;
    payButton.disabled = loading;
    payButton.setAttribute('aria-busy', String(loading));
    buttonLabel.textContent = loading ? 'Processing…' : 'Pay Now';
  }

  // ---------- talking to the backend ----------

  // Returns true only when the browser is being sent to Paystack's checkout page.
  function handleResponse(httpStatus, payload) {
    // 1. The server created a checkout link: send the customer to Paystack's hosted page.
    if (payload && payload.success === true) {
      const checkoutUrl = payload.data && payload.data.authorizationUrl;
      if (isSafeCheckoutUrl(checkoutUrl)) {
        showStatus('success', 'Taking you to Paystack\u2019s secure checkout\u2026');
        window.location.assign(checkoutUrl);
        return true;
      }
      showStatus('error', 'We could not start the checkout. Please try again.');
      return false;
    }

    const error = payload && payload.error;

    // 2. The server's own validation disagreed with ours: show its messages next to the fields.
    if (httpStatus === 400 && error && error.code === 'VALIDATION_ERROR' && Array.isArray(error.details)) {
      error.details.forEach((d) => {
        if (inputs[d.field]) setFieldError(d.field, d.message);
      });
      showStatus('error', 'Please fix the highlighted fields and try again.');
      return false;
    }

    // 3. Same details sent under a key that was used for different details (should not happen from this form).
    if (httpStatus === 422 && error && error.code === 'IDEMPOTENCY_CONFLICT') {
      idempotencyKey = newIdempotencyKey();
      showStatus('error', 'Something went out of sync. Please press Pay Now again.');
      return false;
    }

    // 4. Payment provider or server problems (the server already wrote a customer-safe message).
    const detail = error && error.message ? error.message : `Unexpected response (HTTP ${httpStatus}).`;
    showStatus('error', `We could not start your payment. ${detail}`);
    return false;
  }

  async function submitPayment(value) {
    let redirecting = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(value),         // amount goes as a NUMBER in naira; the backend converts to kobo
        signal: controller.signal,
      });
      let payload = null;
      try { payload = await response.json(); } catch (e) { /* body was not JSON */ }
      redirecting = handleResponse(response.status, payload);
    } catch (err) {
      if (err.name === 'AbortError') {
        showStatus('error', 'The request took too long. Please try again.');
      } else {
        showStatus('error', 'Could not reach the PayBridge server. Check that it is running and try again.');
      }
    } finally {
      clearTimeout(timer);
    }
    return redirecting;
  }

  // ---------- events ----------

  form.addEventListener('submit', async (event) => {
    event.preventDefault();                  // stop the browser's default full-page form submit
    if (isSubmitting) return;                // ignore double clicks

    clearStatus();
    clearFieldErrors();

    const { errors, value } = validate({
      name: inputs.name.value,
      email: inputs.email.value,
      amount: inputs.amount.value,
    });

    const failedFields = Object.keys(errors);
    if (failedFields.length > 0) {
      failedFields.forEach((field) => setFieldError(field, errors[field]));
      showStatus('error', 'Please fix the highlighted fields and try again.');
      inputs[failedFields[0]].focus();
      return;
    }

    setLoading(true);
    let redirecting = false;
    try {
      redirecting = await submitPayment(value);
    } finally {
      if (!redirecting) setLoading(false);   // while redirecting, stay disabled so nobody double-submits
    }
  });

  // Clear a field's error as soon as the user starts correcting it.
  Object.keys(inputs).forEach((field) => {
    inputs[field].addEventListener('input', () => {
      setFieldError(field, '');
      idempotencyKey = newIdempotencyKey();   // changed details = a new payment attempt
    });
  });

  // If the customer presses Back from Paystack, the browser may restore this page frozen mid-redirect.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      setLoading(false);
      clearStatus();
      idempotencyKey = newIdempotencyKey();
    }
  });
})();