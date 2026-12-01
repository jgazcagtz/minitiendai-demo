// POST /api/stores/rename — transactional store rename.
// The dashboard's save path renames via a direct owner Firestore write, so
// duplicate-active-name enforcement lived only in a client-side check against
// a possibly stale list (2026-11 audit: duplicate names reached production).
// This endpoint enforces the same trim + case-folded uniqueness the create
// path enforces (api/lib/store-limits.js), inside a transaction.
import { FieldValue, checkCsrf, checkRateLimit, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth } from '../lib/auth-middleware.js';
import { assertStoreNameAvailable } from '../lib/store-limits.js';

function cleanStoreId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.trim()) ? value.trim() : '';
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60_000, user }))) return;

  try {
    const body = req.body || {};
    const storeId = cleanStoreId(body.storeId);
    const name = String(body.name ?? '').trim().slice(0, 50);
    if (!storeId) return sendError(res, { status: 400, code: 'invalid_store_id', message: 'Tienda no válida.', requestId });
    if (name.length < 2) {
      return sendError(res, { status: 400, code: 'invalid_store_name', message: 'El nombre de la tienda debe tener al menos 2 caracteres.', requestId });
    }

    const db = getFirestoreDb();
    const storeRef = db.collection('stores').doc(storeId);
    const result = await db.runTransaction(async (transaction) => {
      const storeSnap = await transaction.get(storeRef);
      if (!storeSnap.exists) {
        const error = new Error('Tienda no encontrada.');
        error.status = 404; error.code = 'store_not_found';
        throw error;
      }
      const store = { id: storeSnap.id, ...(storeSnap.data() || {}) };
      if (user.admin !== true && store.userId !== user.uid) {
        const error = new Error('No tienes permiso para renombrar esta tienda.');
        error.status = 403; error.code = 'store_forbidden';
        throw error;
      }
      // Duplicate-name uniqueness is scoped to the TARGET owner's stores: an
      // admin renaming another owner's store must not create a duplicate
      // inside that owner's account (the admin's own list is irrelevant).
      const ownerUid = (typeof store.userId === 'string' && store.userId) || user.uid;
      const storesSnap = await transaction.get(db.collection('stores').where('userId', '==', ownerUid));
      const existingStores = storesSnap.docs.map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
      assertStoreNameAvailable(existingStores, name, { excludeStoreId: storeId });
      transaction.update(storeRef, { name, updatedAt: FieldValue.serverTimestamp() });
      return { storeId, name };
    });
    return sendOk(res, result);
  } catch (error) {
    const status = error.status || 500;
    console.error('[stores/rename]', { requestId, code: error.code || 'unknown' });
    return sendError(res, { status, code: error.code || 'rename_failed', requestId,
      message: status < 500 ? error.message : 'No se pudo renombrar la tienda. Inténtalo de nuevo.' });
  }
}
