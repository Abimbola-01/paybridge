// frontend/js/verify.js
// Runs on payment-complete.html. It ASKS OUR SERVER whether the payment is confirmed and DISPLAYS the answer.
//
// IMPORTANT: this file never decides that a payment succeeded. It cannot: it has no secret key, and anyone
// can edit what appears on their own screen. The server asks Paystack and compares the result with its own
// record. This script only shows "confirmed" when the server's answer says so, for THIS reference.

(() => {
  'use strict';

  const REQUEST_TIMEOUT_MS = 15000;

  const referenceEl = document.getElementById('reference');
  const badge = document.getElementById('status-badge');
  const resultBox = document.getElementById('result');
  const retryButton = document.getElementById('retry-btn');

  const reference = referenceEl.dataset.valid === 'true' ? referenceEl.textContent : null;

  function formatNaira(value) {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(value);
  }

  // badgeKind: success | error | pending | neutral    boxKind: success | error | info | neutral
  function show({ badgeText, badgeKind, boxKind, message, canRetry = false }) {
    badge.textContent = badgeText;
    badge.className = `badge badge--${badgeKind}`;
    resultBox.className = `alert alert--${boxKind}`;
    resultBox.textContent = message;                // textContent, never innerHTML
    retryButton.hidden = !canRetry;
    retryButton.disabled = false;
  }

  const COULD_NOT_CHECK = {
    badgeText: 'Could not check', badgeKind: 'neutral', boxKind: 'neutral', canRetry: true,
    message: 'We could not check this payment right now. Nothing has been confirmed. Please try again.',
  };

  // Turns the server's answer into what the customer sees. "Confirmed" requires ALL of these:
  // HTTP 200, success:true, verified:true, outcome:"verified", and the same reference we asked about.
  function render(httpStatus, payload) {
    const data = payload && payload.data;
    const error = payload && payload.error;

    if (httpStatus === 200 && payload && payload.success === true && data && data.reference === reference) {
      if (data.verified === true && data.outcome === 'verified' && typeof data.amount === 'number') {
        show({
          badgeText: 'Payment confirmed', badgeKind: 'success', boxKind: 'success',
          message: `We confirmed your payment of ${formatNaira(data.amount)} with Paystack.`
        });
        return;
      }
      switch (data.outcome) {
        case 'failed':
          show({
            badgeText: 'Payment failed', badgeKind: 'error', boxKind: 'error',
            message: 'Paystack reports that this payment did not go through. No payment has been confirmed. You can try again.'
          });
          return;
        case 'abandoned':
          show({
            badgeText: 'Not completed', badgeKind: 'neutral', boxKind: 'neutral',
            message: 'The payment was not completed, so nothing has been confirmed. You can start again.'
          });
          return;
        case 'pending':
          show({
            badgeText: 'Pending', badgeKind: 'pending', boxKind: 'info', canRetry: true,
            message: 'Paystack is still processing this payment. Nothing is confirmed yet. Please check again in a moment.'
          });
          return;
        case 'reversed':
          show({
            badgeText: 'Payment reversed', badgeKind: 'error', boxKind: 'error',
            message: 'This payment was reversed (refunded or charged back), so it is not confirmed.'
          });
          return;
        default:
          show(COULD_NOT_CHECK);
          return;
      }
    }

    if (httpStatus === 404 && error && error.code === 'UNKNOWN_REFERENCE') {
      show({
        badgeText: 'Unknown reference', badgeKind: 'neutral', boxKind: 'neutral',
        message: 'PayBridge has no record of this reference, so nothing can be confirmed.'
      });
      return;
    }
    if (httpStatus === 409 && error && error.code === 'TRANSACTION_MISMATCH') {
      show({
        badgeText: 'Not accepted', badgeKind: 'error', boxKind: 'error',
        message: 'The details of this payment did not match what we expected, so we did not accept it. Please contact the merchant and quote the reference below.'
      });
      return;
    }
    show(COULD_NOT_CHECK);   // network problems, server errors, anything unexpected: never "confirmed"
  }

  async function check() {
    if (!reference) {
      show({
        badgeText: 'No reference', badgeKind: 'neutral', boxKind: 'neutral',
        message: 'This link does not contain a payment reference, so there is nothing to check.'
      });
      return;
    }

    retryButton.disabled = true;
    badge.textContent = 'Checking\u2026';
    badge.className = 'badge badge--pending';
    resultBox.className = 'alert alert--info';
    resultBox.textContent = 'Checking your payment with Paystack. Nothing is confirmed yet.';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/payments/verify/${encodeURIComponent(reference)}`, { signal: controller.signal });
      let payload = null;
      try { payload = await response.json(); } catch (e) { /* not JSON */ }
      render(response.status, payload);
    } catch (err) {
      show(COULD_NOT_CHECK);
    } finally {
      clearTimeout(timer);
    }
  }

  retryButton.addEventListener('click', check);
  check();
})();