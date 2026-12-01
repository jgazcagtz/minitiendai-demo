import { checkCsrf, checkRateLimit, getFirestoreDb, getRequestId, handleCors,
  sendError, sendOk, verifyAuth } from '../lib/auth-middleware.js';
import { requestPaymentRefund } from '../lib/payment-state.js';

export default async function handler(req, res) {
  if (handleCors(req, res) || !checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return sendError(res, { status: 405, code: 'method_not_allowed', requestId });
  const user = await verifyAuth(req, res, { required: true });
  if (!user || !(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60000, user }))) return;
  try {
    return sendOk(res, await requestPaymentRefund(getFirestoreDb(), user, req.body || {}));
  } catch (error) {
    const status = error.status || 500;
    console.error('[payment-refund]', { requestId, code: error.code || 'unknown' });
    return sendError(res, { status, code: error.code || 'refund_failed', requestId,
      message: status < 500 ? error.message : 'El reembolso sigue pendiente de verificación. Reintenta la misma solicitud.' });
  }
}
