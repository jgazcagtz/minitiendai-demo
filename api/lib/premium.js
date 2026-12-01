// Premium tier foundation (2026-11 omnichannel sprint W0).
//
// Owner-facing gate helper + re-export of the pure plan math from
// api/lib/premium-plan.js (which stays dependency-free so the storefront DTO
// and other low-level modules can import it without the Firebase Admin chain).
//
// The plan lives on the store document (plan / premiumUntil / premiumSource /
// premiumOrderId). Those fields are server-owned: the stores update rules are
// an allow-list, so no client write can touch them.
import { sendError } from './auth-middleware.js';
import { isPremiumStore } from './premium-plan.js';

export {
  PREMIUM_PLAN,
  PREMIUM_PRODUCT_NAME,
  PREMIUM_PRICE_MXN,
  PREMIUM_PRICE_MXN_MINOR,
  PREMIUM_YEAR_DAYS,
  PREMIUM_DISPLAY_EQUIVALENTS,
  isPremiumStore,
  nextPremiumUntil
} from './premium-plan.js';

/**
 * Premium gate for owner-facing endpoints. Loads the store, binds ownership
 * to the verified caller, and answers 403 premium_required with honest copy
 * when the plan is not active. Returns { store, premium: true } on success
 * or null after the error response was sent.
 */
export async function requirePremiumStore(res, { storeId, ownerId, requestId, db, now = Date.now() }) {
  if (!db) throw new Error('requirePremiumStore needs a Firestore db');
  if (!storeId || typeof storeId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId)) {
    sendError(res, { status: 400, code: 'invalid_store', message: 'Selecciona un negocio válido.', requestId });
    return null;
  }
  const snap = await db.collection('stores').doc(storeId).get();
  if (!snap.exists) {
    sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    return null;
  }
  const store = snap.data();
  if (store.userId !== ownerId) {
    sendError(res, { status: 403, code: 'store_forbidden', message: 'You do not own this store', requestId });
    return null;
  }
  if (!isPremiumStore(store, now)) {
    sendError(res, {
      status: 403,
      code: 'premium_required',
      message: 'Esta función requiere MiniTiendAI Premium (999 MXN/año). Actívalo desde la sección Premium del panel.',
      requestId
    });
    return null;
  }
  return { store, premium: true };
}
