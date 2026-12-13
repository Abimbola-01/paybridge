// backend/routes/transactionRoutes.js
// Mounted at /api/transactions in app.js.

import { Router } from 'express';
import { validateReferenceParam } from '../middleware/validate.js';
import { getTransaction } from '../controllers/transactionController.js';

const router = Router();

router.get('/:reference', validateReferenceParam, getTransaction);

export default router;