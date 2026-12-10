// backend/routes/webhookRoutes.js
// Mounted at /api/webhooks in server.js, BEFORE express.json().
//
// express.raw() keeps req.body as the exact bytes Paystack sent (a Buffer). That is required to check
// the signature. If express.json() ran first it would consume and re-shape the body, and every signature
// check would fail.

import express from 'express';
import { receivePaystackWebhook } from '../controllers/webhookController.js';

const router = express.Router();

router.post('/paystack', express.raw({ type: () => true, limit: '256kb' }), receivePaystackWebhook);

export default router;