// backend/routes/paymentRoutes.js
// Routes map "METHOD + URL" to a chain of functions: validation first, then the controller.
// This router is mounted at /api/payments in server.js.

import { Router } from 'express';
import { validateInitializePayment, validateReferenceParam } from '../middleware/validate.js';
import { initializePayment, verifyPayment } from '../controllers/paymentController.js';

const router = Router();

router.post('/initialize', validateInitializePayment, initializePayment);
router.get('/verify/:reference', validateReferenceParam, verifyPayment);

export default router;