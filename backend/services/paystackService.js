// backend/services/paystackService.js
// The ONLY file that talks to Paystack. Controllers call this service; they never use Axios
// or the secret key directly. That keeps the key in one place and error handling consistent.

import axios from 'axios';
import { config, getPaystackConfigProblem } from '../config/env.js';
import { redact } from '../utils/redact.js';

// What a CUSTOMER may be told for each kind of failure, and the HTTP status we answer with.
// Customers never learn details such as "our API key is wrong".
const KIND_INFO = {
  config: { clientStatus: 503, publicMessage: 'The payment service is not available right now.' },
  auth: { clientStatus: 502, publicMessage: 'The payment service is temporarily unavailable. Please try again later.' },
  validation: { clientStatus: 502, publicMessage: 'The payment provider could not process this request.' },
  not_found: { clientStatus: 404, publicMessage: 'The requested payment record was not found.' },
  rate_limit: { clientStatus: 503, publicMessage: 'The payment service is busy. Please try again shortly.' },
  upstream: { clientStatus: 502, publicMessage: 'The payment provider had a problem. Please try again later.' },
  network: { clientStatus: 502, publicMessage: 'Could not reach the payment provider. Please try again later.' },
  timeout: { clientStatus: 504, publicMessage: 'The payment provider took too long to respond.' },
  unexpected: { clientStatus: 502, publicMessage: 'Unexpected response from the payment provider.' },
};

// Our own error type. It carries only SAFE information: no headers, no request config, no key.
// (A raw Axios error contains the request headers, including Authorization. We never pass it on.)
export class PaystackError extends Error {
  constructor(kind, message, details = {}) {
    super(message);
    this.name = 'PaystackError';
    this.kind = kind;
    this.clientStatus = KIND_INFO[kind].clientStatus;
    this.publicMessage = KIND_INFO[kind].publicMessage;
    this.statusCode = details.statusCode ?? null;
    this.paystackCode = details.paystackCode ?? null;
    this.paystackMessage = details.paystackMessage
      ? redact(String(details.paystackMessage)).slice(0, 200)
      : null;
    this.nextStep = details.nextStep ? redact(String(details.nextStep)).slice(0, 200) : null;
    this.networkCode = details.networkCode ?? null;
  }
}

// A checkout link must be a real https Paystack address. We refuse anything else, so a tampered
// or unexpected response can never send a customer to some other website.
export function isPaystackCheckoutUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'paystack.com' || url.hostname.endsWith('.paystack.com'));
  } catch {
    return false;
  }
}

function errorFromResponse(status, body) {
  const isObject = body !== null && typeof body === 'object';
  const details = {
    statusCode: status,
    paystackMessage: isObject ? body.message : null,
    paystackCode: isObject ? body.code : null,
    nextStep: isObject && body.meta ? (body.meta.nextStep || body.meta.next_step) : null,
  };
  if (status === 401) return new PaystackError('auth', 'Paystack rejected the secret key (HTTP 401). Check PAYSTACK_SECRET_KEY in .env.', details);
  if (status === 400) return new PaystackError('validation', 'Paystack rejected the request as invalid (HTTP 400).', details);
  if (status === 404) return new PaystackError('not_found', 'Paystack could not find the requested resource (HTTP 404).', details);
  if (status === 429) return new PaystackError('rate_limit', 'Paystack rate limit reached (HTTP 429).', details);
  if (status >= 500) return new PaystackError('upstream', `Paystack had a server error (HTTP ${status}).`, details);
  return new PaystackError('unexpected', `Unexpected HTTP ${status} from Paystack.`, details);
}

function errorFromTransport(err) {
  const code = err && err.code ? err.code : null;
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') {
    return new PaystackError('timeout', 'The request to Paystack timed out.');
  }
  return new PaystackError('network', `Could not reach Paystack (${code || 'unknown network error'}).`, { networkCode: code });
}

// Builds a client. Parameters are explicit so tests can point it at a fake server.
export function createPaystackClient({ baseUrl, secretKey, timeoutMs = 15000, allowInsecureHttp = false }) {
  if (!secretKey) throw new PaystackError('config', 'Cannot create a Paystack client without a secret key.');
  if (!allowInsecureHttp && !String(baseUrl).startsWith('https://')) {
    throw new PaystackError('config', 'Paystack requires HTTPS.');
  }

  const http = axios.create({
    baseURL: baseUrl,
    timeout: timeoutMs,
    maxRedirects: 0,                  // never follow a redirect (could carry our key elsewhere)
    validateStatus: () => true,       // we inspect every status code ourselves
    headers: {
      Authorization: `Bearer ${secretKey}`,   // how Paystack authenticates us
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  });

  // Sends one request. Returns Paystack's JSON body on success, throws PaystackError otherwise.
  async function request({ method, url, data, params }) {
    let response;
    try {
      response = await http.request({ method, url, data, params });
    } catch (err) {
      throw errorFromTransport(err);   // only the SAFE summary escapes; the raw error is dropped
    }
    const body = response.data;
    const success = response.status >= 200 && response.status < 300 && body && body.status === true;
    if (success) return body;
    if (response.status >= 200 && response.status < 300) {
      throw new PaystackError('unexpected', 'Paystack answered 2xx but did not report success.', {
        statusCode: response.status,
        paystackMessage: body && body.message,
      });
    }
    throw errorFromResponse(response.status, body);
  }

  // Confirms: (1) we can reach Paystack, (2) it accepts our key.
  // Uses "Check Balance" (GET /balance), the call Paystack's own docs suggest for this.
  // We deliberately return NO balance data.
  async function checkConnection() {
    await request({ method: 'GET', url: '/balance' });
    return { reachable: true, authenticated: true };
  }

  // Official endpoint: POST /transaction/initialize
  // Required: email, amount (in kobo, whole number). Optional used here: currency, reference,
  // callback_url, metadata (a JSON object sent as a STRING, as Paystack's docs specify).
  async function initializeTransaction({ email, amountKobo, currency = 'NGN', reference, callbackUrl, metadata }) {
    if (!Number.isInteger(amountKobo) || amountKobo <= 0) {
      throw new TypeError('amountKobo must be a positive whole number');   // a bug in OUR code, not a Paystack problem
    }
    const body = { email, amount: String(amountKobo), currency, reference };
    if (callbackUrl) body.callback_url = callbackUrl;
    if (metadata) body.metadata = JSON.stringify(metadata);

    const result = await request({ method: 'POST', url: '/transaction/initialize', data: body });

    // Never trust a "success" blindly: check the fields we are about to act on.
    const data = result.data || {};
    if (
      typeof data.authorization_url !== 'string' ||
      !isPaystackCheckoutUrl(data.authorization_url) ||
      data.reference !== reference
    ) {
      throw new PaystackError('unexpected', 'Paystack returned an unexpected initialisation response.', { statusCode: 200 });
    }
    return { authorizationUrl: data.authorization_url, accessCode: data.access_code, reference: data.reference };
  }

  // Official endpoint: GET /transaction/verify/:reference
  // IMPORTANT (from Paystack's docs): the top-level "status" only says whether the API CALL worked.
  // The payment outcome is in data.status. We return only the fields verification needs.
  async function verifyTransaction(reference) {
    const result = await request({ method: 'GET', url: `/transaction/verify/${encodeURIComponent(reference)}` });
    const data = result.data;
    if (!data || typeof data !== 'object' || typeof data.status !== 'string') {
      throw new PaystackError('unexpected', 'Paystack returned an unexpected verification response.', { statusCode: 200 });
    }
    return {
      status: data.status,                       // success, failed, abandoned, ongoing, pending, processing, queued, reversed
      reference: data.reference,
      amount: data.amount,                       // smallest currency unit (kobo)
      currency: data.currency,
      paidAt: data.paid_at || null,
      gatewayResponse: data.gateway_response || null,
    };
  }

  return { request, checkConnection, initializeTransaction, verifyTransaction };
}

// The ready-to-use client for the app, built lazily from .env.
let defaultClient;
export function getPaystackService() {
  if (defaultClient) return defaultClient;
  const problem = getPaystackConfigProblem();
  if (problem) throw new PaystackError('config', problem);
  defaultClient ??= createPaystackClient(config.paystack);
  return defaultClient;
}

// TEST-ONLY: lets automated tests swap in a client that talks to a fake Paystack server.
export function useClientForTesting(client) {
  defaultClient = client;
}