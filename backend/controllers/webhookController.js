// backend/controllers/webhookController.js
// POST /api/webhooks/paystack: where Paystack tells PayBridge about payments.
//
// Order of work (do not reorder):
//   1. Verify the signature on the RAW body.  Invalid -> 401, nothing else happens.
//   2. Parse the JSON.
//   3. Apply the event (duplicate-safe, idempotent).
//   4. Answer 200 quickly. Anything other than 2xx makes Paystack retry.
//
// LOGGING RULE: log only the event name, our own reference and the outcome. Never the body, headers,
// signature, customer email or card details.

import { config, getWebhookConfig } from '../config/env.js';
import { verifySigningSecretSignature, verifyLegacySignature } from '../utils/webhookSignature.js';
import { handlePaystackEvent, safeLabel } from '../services/webhookService.js';
import { sendSuccess, sendError } from '../utils/apiResponse.js';

export async function receivePaystackWebhook(req, res) {
  const webhookConfig = getWebhookConfig();
  if (webhookConfig.mode === 'none') {
    console.error('[webhook] rejected: webhook verification is not configured');
    return sendError(res, { status: 503, code: 'WEBHOOK_NOT_CONFIGURED', message: 'Webhook verification is not configured.' });
  }

  // 1. Is this really from Paystack?
  //    With a signing secret we accept ONLY the newer Paystack-Signature header. We deliberately ignore
  //    X-Paystack-Signature then: it has no timestamp, so allowing either would let an attacker strip the
  //    newer header and replay an old captured request (a "downgrade" attack).
  const verdict = webhookConfig.mode === 'signing_secret'
    ? verifySigningSecretSignature(req.body, req.get('paystack-signature'), [config.paystack.webhookSecret])
    : verifyLegacySignature(req.body, req.get('x-paystack-signature'), config.paystack.secretKey);

  if (!verdict.ok) {
    console.warn(`[webhook] rejected: invalid signature (${verdict.reason})`);   // the reason stays in OUR log
    return sendError(res, { status: 401, code: 'INVALID_SIGNATURE', message: 'Invalid signature.' });
  }

  // 2. Parse. The body is trustworthy now, but could still be malformed.
  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch {
    console.warn('[webhook] rejected: signed body is not valid JSON');
    return sendError(res, { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON.' });
  }

  // 3. Apply the event. If this throws, the error handler answers 500 and Paystack retries.
  const outcome = await handlePaystackEvent(event);

  const where = outcome.reference ? ` ref=${safeLabel(outcome.reference, 100)}` : '';
  const why = outcome.reason ? ` (${outcome.reason})` : outcome.fields ? ` (${outcome.fields.join(', ')})` : '';
  const scheme = webhookConfig.mode === 'signing_secret' ? 'signing-secret' : 'legacy-header';
  const line = `[webhook] ${safeLabel(outcome.event || 'event')}${where} -> ${outcome.result}${why} [${scheme}]`;
  if (outcome.result === 'mismatch') console.error(line); else console.log(line);

  // 4. Acknowledge. Even for ignored events: a non-2xx answer would only make Paystack retry them.
  return sendSuccess(res, { status: 200, message: 'Webhook received.', data: { result: outcome.result } });
}
