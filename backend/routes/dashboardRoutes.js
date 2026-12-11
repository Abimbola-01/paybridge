// backend/routes/dashboardRoutes.js
// Mounted at /api/dashboard in server.js. Order: password, then validation, then controller.

import { Router } from 'express';
import { requireDashboardPassword } from '../middleware/requireDashboardPassword.js';
import { validateDashboardQuery } from '../middleware/validate.js';
import { getDashboard } from '../controllers/dashboardController.js';

const router = Router();

router.get('/', requireDashboardPassword, validateDashboardQuery, getDashboard);

export default router;
