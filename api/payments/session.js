import createOrder from '../create-order.js';
import { checkRateLimit, getFirestoreDb, getRequestId, handleCors, sendError, sendOk } from '../lib/auth-middleware.js';
import { resolveStoreRequestTenant } from '../lib/custom-domain.js';
import { isStorePublished } from '../lib/store-publication.js';
import { loadReadyConnection } from '../lib/payment-providers.js';
import { getStoreLifecycleStatus, STORE_LIFECYCLE_STATUS } from '../lib/store-lifecycle.js';

// Checkout integrity does not rest on this endpoint: create-order re-verifies
// the connection transactionally. This per-instance cache only bounds the
// provider API calls an unauthenticated poller can induce.
const CONNECTION_READY_CACHE_MS = 45_000;
const connectionReadyCache = new Map();

async function loadReadyConnectionCached(db, storeId, provider, ownerId) {
  const key = `${storeId}:${provider}`;
  const cached = connectionReadyCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return;
  if (connectionReadyCache.size > 5000) connectionReadyCache.clear();
  try {
    await loadReadyConnection(db, storeId, provider, ownerId);
    connectionReadyCache.set(key, { expiresAt: Date.now() + CONNECTION_READY_CACHE_MS });
  } catch (error) {
    connectionReadyCache.delete(key);
    throw error;
  }
}

export default async function handler(req, res) {
  if (req.method === 'POST') return createOrder(req, res);
  if (handleCors(req, res, { methods: 'GET, POST, OPTIONS', headers: 'Content-Type, X-Requested-With' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return sendError(res, { status: 405, code: 'method_not_allowed', requestId });
  if (!(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60000, failClosed: true }))) return;
  try {
    const db = getFirestoreDb();
    const query = new URL(req.url || '/', 'https://minitiendai.com').searchParams;
    const tenant = await resolveStoreRequestTenant(db, req, query.get('storeId'));
    if (!tenant) return sendError(res, { status: 404, code: 'store_not_found', requestId });
    const store = await db.collection('stores').doc(tenant.storeId).get();
    if (!store.exists || !isStorePublished(store.data()) || getStoreLifecycleStatus(store.data()) !== STORE_LIFECYCLE_STATUS.ACTIVE) {
      return sendError(res, { status: 404, code: 'store_not_found', requestId });
    }
    const providers = [];
    if (String(store.data().currency || 'MXN').toUpperCase() === 'MXN') {
      const candidates = [['stripe', 'Stripe'], ['mercadopago', 'Mercado Pago'], ['paypal', 'PayPal']];
      const readiness = await Promise.allSettled(candidates.map(async ([provider, label]) => {
          await loadReadyConnectionCached(db, tenant.storeId, provider, store.data().userId);
          return { provider, label };
      }));
      for (const result of readiness) if (result.status === 'fulfilled') providers.push(result.value);
    }
    return sendOk(res, { providers, feeBps: 100 });
  } catch (error) {
    // Silent catches made checkout-provider outages invisible: log the cause
    // with the request id before the generic 503.
    console.error('[payments-session]', {
      requestId,
      code: String(error?.code || error?.message || 'payment_availability_failed').slice(0, 120)
    });
    return sendError(res, { status: 503, code: 'payment_availability_failed', requestId });
  }
}
