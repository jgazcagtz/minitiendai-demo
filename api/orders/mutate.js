import { checkCsrf, checkRateLimit, getFirestoreDb, getRequestId, handleCors,
  sendError, sendOk, verifyAuth } from '../lib/auth-middleware.js';
import { mutateOwnerOrder } from '../lib/order-inventory.js';

export default async function handler(req, res) {
  if (handleCors(req, res) || !checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') return sendError(res, { status: 405, code: 'method_not_allowed', requestId });
  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  // Destructive deletes must not ride the looser 60/min edit budget: the
  // same delete action is served by /api/orders/lifecycle at 20/min, so a
  // dedicated delete-scoped bucket here aligns the two endpoints and closes
  // the bypass (money audit W2-10).
  const isDelete = req.body?.action === 'delete';
  if (!(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60000, user }))) return;
  if (isDelete && !(await checkRateLimit(req, res, {
    maxRequests: 20, windowMs: 60000, user, scope: 'orders-mutate:delete'
  }))) return;
  try {
    return sendOk(res, await mutateOwnerOrder(getFirestoreDb(), user, req.body || {}));
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('[order-mutation]', { requestId, code: error.code || 'unknown' });
    return sendError(res, { status, code: error.code || 'order_mutation_failed',
      message: status < 500 ? error.message : 'No pudimos guardar el pedido. Reintenta la misma operación.', requestId });
  }
}
