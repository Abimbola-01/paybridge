// frontend/js/app.js
// Runs in the customer's BROWSER. It must never contain secrets: anyone can read this file.
// Job: validate the form for convenience, send it to our backend, and show the result.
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

  // ---------- helpers ----------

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

  function handleResponse(httpStatus, payload, sentValue) {
    // 1. The server itself says it worked. (Phase 5 and 6 will turn this into a Paystack redirect.)
    if (payload && payload.success === true) {
      showStatus('success', payload.message || 'Payment request accepted.');
      return;
    }

    const error = payload && payload.error;

    // 2. The server's own validation disagreed with ours: show its messages next to the fields.
    if (httpStatus === 400 && error && error.code === 'VALIDATION_ERROR' && Array.isArray(error.details)) {
      error.details.forEach((d) => {
        if (inputs[d.field]) setFieldError(d.field, d.message);
      });
      showStatus('error', 'Please fix the highlighted fields and try again.');
      return;
    }

    // 3. Honest placeholder: backend reachable, input valid, payments not built yet.
    if (httpStatus === 501 && error && error.code === 'NOT_IMPLEMENTED') {
      showStatus(
        'info',
        `Connected to the PayBridge backend and your details passed validation (${formatNaira(sentValue.amount)}). ` +
        'Payment processing is not built yet, so no payment was made.'
      );
      return;
    }

    // 4. Anything else.
    const detail = error && error.message ? error.message : `Unexpected response (HTTP ${httpStatus}).`;
    showStatus('error', `Something went wrong. ${detail}`);
  }

  async function submitPayment(value) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value),         // amount goes as a NUMBER in naira; the backend converts to kobo
        signal: controller.signal,
      });
      let payload = null;
      try { payload = await response.json(); } catch (e) { /* body was not JSON */ }
      handleResponse(response.status, payload, value);
    } catch (err) {
      if (err.name === 'AbortError') {
        showStatus('error', 'The request took too long. Please try again.');
      } else {
        showStatus('error', 'Could not reach the PayBridge server. Check that it is running and try again.');
      }
    } finally {
      clearTimeout(timer);
    }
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
    try {
      await submitPayment(value);
    } finally {
      setLoading(false);
    }
  });

  // Clear a field's error as soon as the user starts correcting it.
  Object.keys(inputs).forEach((field) => {
    inputs[field].addEventListener('input', () => setFieldError(field, ''));
  });
})();