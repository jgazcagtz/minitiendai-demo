import { checkRateLimit, getFirestoreDb, getRequestId, handleCors, sendError, sendOk, verifyAuth } from '../lib/auth-middleware.js';

export function paymentReportRow(id, value) {
  return { orderId: id, orderNumber: value.orderNumber || '', provider: value.provider,
    currency: value.currency, amountMinor: value.amountMinor, feeMinor: value.feeMinor,
    refundedMinor: value.refundedMinor || 0, feeRefundedMinor: value.feeRefundedMinor || 0,
    feeReconciliationRequired: value.feeReconciliationRequired === true,
    inventoryReviewRequired: value.inventoryReviewRequired === true,
    couponReviewRequired: value.couponReviewRequired === true,
    reconciliationRequired: Boolean(value.lastReconcileError) || value.captureReviewRequired === true || value.status === 'disputed',
    providerFeeMinor: Number.isSafeInteger(value.providerFeeMinor) ? value.providerFeeMinor : null,
    settlementStatus: value.settlementStatus || 'unverified', status: value.status,
    createdAt: value.createdAt?.toDate?.().toISOString() || null };
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS', headers: 'Content-Type, Authorization' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return sendError(res, { status: 405, code: 'method_not_allowed', requestId });
  const user = await verifyAuth(req, res, { required: true });
  if (!user || !(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60000, user }))) return;
  try {
    const storeId = new URL(req.url || '/', 'https://minitiendai.com').searchParams.get('storeId');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId || '')) return sendError(res, { status: 400, code: 'invalid_store', requestId });
    const db = getFirestoreDb();
    const store = await db.collection('stores').doc(storeId).get();
    if (!store.exists || store.data().userId !== user.uid) return sendError(res, { status: 403, code: 'payment_forbidden', requestId });
    const result = await db.collection('paymentLedger').where('storeId', '==', storeId).orderBy('createdAt', 'desc').limit(100).get();
    return sendOk(res, { payments: result.docs.map(doc => paymentReportRow(doc.id, doc.data())), feeBps: 100, limit: 100 });
  } catch (error) {
    // Silent catches made payment-report outages invisible: log the cause
    // with the request id before the generic 503.
    console.error('[payments-status]', {
      requestId,
      code: String(error?.code || error?.message || 'payment_report_failed').slice(0, 120)
    });
    return sendError(res, { status: 503, code: 'payment_report_failed', requestId });
  }
}
