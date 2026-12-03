// backend/utils/apiResponse.js
// One place that defines the JSON shape of EVERY response from PayBridge.
//
// Success: { "success": true,  "message": "...", "data": { ... } }
// Failure: { "success": false, "error": { "code": "...", "message": "...", "details": ... } }

export function sendSuccess(res, { status = 200, message = 'OK', data = null } = {}) {
  return res.status(status).json({ success: true, message, data });
}

export function sendError(
  res,
  { status = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong', details } = {}
) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  return res.status(status).json({ success: false, error });
}