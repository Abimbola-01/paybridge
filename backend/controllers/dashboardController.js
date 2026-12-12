// backend/controllers/dashboardController.js
// Reads PayBridge's own records. It does not call Paystack and it changes nothing.

import * as store from '../services/transactionStore.js';
import { sendSuccess } from '../utils/apiResponse.js';

const LIMIT = 100;

// GET /api/dashboard?status=all&search=
export async function getDashboard(req, res) {
  const { category, search } = req.validated;
  const summary = await store.getSummary();
  const { matching, transactions } = await store.findTransactions({ category, search, limit: LIMIT });

  sendSuccess(res, {
    message: 'Dashboard data',
    data: { summary, matching, limit: LIMIT, transactions, generatedAt: new Date().toISOString() },
  });
}
