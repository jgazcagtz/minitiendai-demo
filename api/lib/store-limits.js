import { getFirestoreDb } from './auth-middleware.js';
import { filterActiveStores } from './store-lifecycle.js';

const MAX_STORES = 2;

export function evaluateStoreLimit(stores, storeType, { isAdmin = false, hasMultipleStores = false } = {}) {
  const activeStores = filterActiveStores(stores);

  if (isAdmin || hasMultipleStores) {
    return { allowed: true, activeStoreCount: activeStores.length };
  }

  if (activeStores.length >= MAX_STORES) {
    return {
      allowed: false,
      code: 'store_limit_reached',
      message: 'Ya tienes el máximo de 2 negocios permitidos.',
      activeStoreCount: activeStores.length
    };
  }

  // The two active slots can be any combination of stores and digital menus.
  return { allowed: true, activeStoreCount: activeStores.length };
}

export function assertStoreCreationAllowed(user, userData, existingStores, storeType) {
  const result = evaluateStoreLimit(existingStores, storeType, {
    isAdmin: user?.admin === true,
    hasMultipleStores: userData?.hasMultipleStores === true
  });
  if (result.allowed) return result;

  const error = new Error(result.message);
  error.code = result.code;
  error.status = 403;
  throw error;
}

/**
 * Duplicate-name key: trimmed, inner-whitespace-collapsed, case-folded. Two
 * names that differ only in casing or spacing (e.g. "Combos Villa Clara" vs
 * "combos   villa clara") must resolve to the same key.
 */
export function normalizeStoreNameKey(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * An owner cannot keep two non-archived businesses with the same name.
 * Archived/deleting stores do not conflict, so a name freed by archiving can
 * be reused by a new business. `excludeStoreId` lets rename flows skip the
 * store being renamed.
 */
export function findActiveStoreNameConflict(existingStores, name, { excludeStoreId = '' } = {}) {
  const targetKey = normalizeStoreNameKey(name);
  if (!targetKey) return null;
  return (
    filterActiveStores(existingStores).find((store) => (
      String(store?.id ?? '') !== String(excludeStoreId ?? '') &&
      normalizeStoreNameKey(store?.name ?? store?.storeName) === targetKey
    )) || null
  );
}

export function assertStoreNameAvailable(existingStores, name, { excludeStoreId = '' } = {}) {
  const conflict = findActiveStoreNameConflict(existingStores, name, { excludeStoreId });
  if (!conflict) return;
  const error = new Error(
    `Ya tienes otro negocio activo llamado "${String(name).trim()}". Usa un nombre diferente para no confundir tus pedidos.`
  );
  error.code = 'store_name_already_used';
  error.status = 409;
  throw error;
}

/**
 * Server-side store-limit check. Archived/deleting stores do not consume an
 * active slot, while lifetime creation history remains in storesCreated.
 */
export async function checkStoreLimit(uid, storeType, { isAdmin = false } = {}) {
  if (isAdmin) return { allowed: true };
  const db = getFirestoreDb();
  const [userSnap, storesSnap] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('stores').where('userId', '==', uid).get()
  ]);
  const userData = userSnap.exists ? userSnap.data() : {};
  const existing = storesSnap.docs.map(doc => ({ id: doc.id, ...(doc.data() || {}) }));

  return evaluateStoreLimit(existing, storeType, {
    isAdmin,
    hasMultipleStores: userData.hasMultipleStores === true
  });
}
