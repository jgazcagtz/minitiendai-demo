import {
  checkCsrf,
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sendError,
  sendOk
} from '../lib/auth-middleware.js';
import { resolveStoreRequestTenant } from '../lib/custom-domain.js';

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Origin, Host');
  if (req.method !== 'POST')
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  if (!(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60_000, failClosed: true }))) return;
  const requestedStoreId = typeof req.body?.storeId === 'string' ? req.body.storeId.trim() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase().slice(0, 30) : '';
  const subtotal = Number(req.body?.subtotal);
  if (!code || !Number.isFinite(subtotal) || subtotal < 0) {
    return sendError(res, {
      status: 400,
      code: 'invalid_coupon_request',
      message: 'Datos de cupón inválidos',
      requestId
    });
  }
  const db = getFirestoreDb();
  const tenant = await resolveStoreRequestTenant(db, req, requestedStoreId);
  if (!tenant) {
    return sendError(res, { status: 404, code: 'store_not_found', message: 'Tienda no encontrada', requestId });
  }
  const storeId = tenant.storeId;
  if (!storeId) {
    return sendError(res, {
      status: 400,
      code: 'invalid_coupon_request',
      message: 'Datos de cupón inválidos',
      requestId
    });
  }
  const snapshot = await db
    .collection('stores')
    .doc(storeId)
    .collection('coupons')
    .where('code', '==', code)
    .limit(1)
    .get();
  if (snapshot.empty)
    return sendError(res, { status: 404, code: 'coupon_not_found', message: 'Cupón no encontrado', requestId });
  const coupon = snapshot.docs[0].data() || {};
  if (!coupon.active)
    return sendError(res, { status: 400, code: 'coupon_inactive', message: 'Este cupón no está activo', requestId });
  if (coupon.expiresAt) {
    const expiry = coupon.expiresAt.toDate ? coupon.expiresAt.toDate() : new Date(coupon.expiresAt);
    if (expiry < new Date())
      return sendError(res, { status: 400, code: 'coupon_expired', message: 'Este cupón ha expirado', requestId });
  }
  if (coupon.maxUses && (coupon.usedCount || 0) >= coupon.maxUses) {
    return sendError(res, {
      status: 400,
      code: 'coupon_max_uses',
      message: 'Este cupón alcanzó su límite de usos',
      requestId
    });
  }
  if (coupon.minOrderAmount && subtotal < coupon.minOrderAmount) {
    return sendError(res, {
      status: 400,
      code: 'coupon_min_order',
      message: `Pedido mínimo de $${Number(coupon.minOrderAmount).toFixed(2)}`,
      requestId
    });
  }
  const discountType = coupon.discountType === 'percentage' ? 'percentage' : 'fixed';
  const rawValue = Math.max(0, Number(coupon.discountValue) || 0);
  const discountAmount =
    discountType === 'percentage'
      ? Math.round(((subtotal * Math.min(rawValue, 100)) / 100) * 100) / 100
      : Math.round(Math.min(rawValue, subtotal) * 100) / 100;
  // Audit B7: never echo the raw stored discountValue — expose only the
  // clamped value actually usable against this subtotal, so a malformed
  // coupon document cannot leak an out-of-range discount figure.
  const displayValue = discountType === 'percentage' ? Math.min(rawValue, 100) : Math.min(rawValue, subtotal);
  return sendOk(res, {
    coupon: { code, discountType, discountValue: Math.round(displayValue * 100) / 100 },
    discountAmount,
    total: Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100)
  });
}
