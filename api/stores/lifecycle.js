import { getStorage } from 'firebase-admin/storage';
import {
  checkCsrf,
  checkRateLimit,
  FieldValue,
  getFirebaseApp,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';
import {
  createPublicationUpdate,
  getStorePublicationStatus,
  PUBLICATION_STATUS
} from '../lib/store-publication.js';
import {
  filterActiveStores,
  getStoreLifecycleStatus,
  normalizeStoreLifecycleStatus,
  STORE_LIFECYCLE_STATUS
} from '../lib/store-lifecycle.js';
import { assertStoreCreationAllowed } from '../lib/store-limits.js';

const ACTIONS = new Set(['archive', 'restore', 'delete']);
const DELETE_BATCH_SIZE = 400;
const DEFAULT_STORAGE_BUCKET = 'minitiendai.firebasestorage.app';
const RETAINED_RECORDS = Object.freeze(['orders', 'payments', 'notification_failures', '_idempotency',
  'paymentLedger', 'paymentRefunds', 'paymentEvents', 'paymentConnections', 'paymentConnectionVersions']);
const DETACHED_DOMAIN_STATUSES = new Set(['disconnected', 'expired']);

function fail(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  throw error;
}

function cleanStoreId(value) {
  const storeId = sanitizePrompt(value, { maxLength: 128 });
  if (!storeId || storeId.includes('/')) fail(400, 'invalid_store_id', 'Selecciona un negocio válido.');
  return storeId;
}

function cleanConfirmation(value) {
  return sanitizePrompt(value, { maxLength: 120 });
}

function assertAuthorized(user, store) {
  if (user?.admin === true || (store?.userId && store.userId === user?.uid)) return;
  fail(403, 'store_forbidden', 'No tienes permiso para administrar este negocio.');
}

function storeRecord(snapshot) {
  return { id: snapshot.id, ...(snapshot.data() || {}) };
}

function requireOwnerId(store) {
  const ownerId = typeof store?.userId === 'string' ? store.userId.trim() : '';
  if (!ownerId) fail(409, 'store_owner_missing', 'El negocio no tiene un propietario válido.');
  return ownerId;
}

function assertKnownLifecycleStatus(store) {
  if (!Object.prototype.hasOwnProperty.call(store || {}, 'lifecycleStatus')) return;
  if (normalizeStoreLifecycleStatus(store.lifecycleStatus) === null) {
    fail(409, 'invalid_lifecycle_status', 'Estado del negocio inválido.');
  }
}

function expectedDeleteConfirmation(store, storeId) {
  return String(store?.name || '').trim() || storeId;
}

function assertDeleteConfirmation(store, storeId, confirmation) {
  if (confirmation !== expectedDeleteConfirmation(store, storeId)) {
    fail(400, 'delete_confirmation_mismatch', 'El nombre de confirmación no coincide con el negocio.');
  }
}

function activeStoreCount(snapshot, excludedStoreId = '') {
  const stores = snapshot.docs
    .map(storeRecord)
    .filter(store => store.id !== excludedStoreId);
  return filterActiveStores(stores).length;
}

async function archiveStore(db, storeRef, user) {
  return db.runTransaction(async transaction => {
    const storeSnap = await transaction.get(storeRef);
    if (!storeSnap.exists) fail(404, 'store_not_found', 'No encontramos ese negocio.');

    const store = storeRecord(storeSnap);
    assertAuthorized(user, store);
    const ownerId = requireOwnerId(store);
    assertKnownLifecycleStatus(store);
    const status = getStoreLifecycleStatus(store);
    if (status === STORE_LIFECYCLE_STATUS.DELETING) {
      fail(409, 'store_deletion_in_progress', 'La eliminación permanente ya está en curso.');
    }

    const ownerRef = db.collection('users').doc(ownerId);
    const storesSnap = await transaction.get(db.collection('stores').where('userId', '==', ownerId));
    const timestamp = FieldValue.serverTimestamp();
    const count = activeStoreCount(storesSnap, storeRef.id);

    transaction.update(storeRef, {
      ...createPublicationUpdate(PUBLICATION_STATUS.DRAFT, timestamp),
      lifecycleStatus: STORE_LIFECYCLE_STATUS.ARCHIVED,
      lifecycleStatusUpdatedAt: timestamp,
      archivedAt: timestamp,
      archivedBy: user.uid,
      updatedAt: timestamp
    });
    transaction.set(ownerRef, {
      storeCount: count,
      updatedAt: timestamp
    }, { merge: true });

    return {
      storeId: storeRef.id,
      storeName: store.name || '',
      lifecycleStatus: STORE_LIFECYCLE_STATUS.ARCHIVED,
      publicationStatus: PUBLICATION_STATUS.DRAFT,
      activeStoreCount: count,
      alreadyArchived: status === STORE_LIFECYCLE_STATUS.ARCHIVED
    };
  });
}

async function restoreStore(db, storeRef, user) {
  return db.runTransaction(async transaction => {
    const storeSnap = await transaction.get(storeRef);
    if (!storeSnap.exists) fail(404, 'store_not_found', 'No encontramos ese negocio.');

    const store = storeRecord(storeSnap);
    assertAuthorized(user, store);
    const ownerId = requireOwnerId(store);
    assertKnownLifecycleStatus(store);
    const status = getStoreLifecycleStatus(store);
    if (status === STORE_LIFECYCLE_STATUS.DELETING) {
      fail(409, 'store_deletion_in_progress', 'La eliminación permanente ya está en curso.');
    }

    const ownerRef = db.collection('users').doc(ownerId);
    const [ownerSnap, storesSnap] = await Promise.all([
      transaction.get(ownerRef),
      transaction.get(db.collection('stores').where('userId', '==', ownerId))
    ]);
    const userData = ownerSnap.exists ? ownerSnap.data() : {};
    const peerStores = storesSnap.docs
      .map(storeRecord)
      .filter(candidate => candidate.id !== storeRef.id);

    if (status === STORE_LIFECYCLE_STATUS.ACTIVE) {
      return {
        storeId: storeRef.id,
        storeName: store.name || '',
        lifecycleStatus: STORE_LIFECYCLE_STATUS.ACTIVE,
        publicationStatus: getStorePublicationStatus(store),
        activeStoreCount: filterActiveStores([...peerStores, store]).length,
        alreadyActive: true
      };
    }

    const limit = assertStoreCreationAllowed(user, userData, peerStores, store.storeType || 'store');
    const count = limit.activeStoreCount + 1;

    const timestamp = FieldValue.serverTimestamp();
    transaction.update(storeRef, {
      ...createPublicationUpdate(PUBLICATION_STATUS.DRAFT, timestamp),
      lifecycleStatus: STORE_LIFECYCLE_STATUS.ACTIVE,
      lifecycleStatusUpdatedAt: timestamp,
      archivedAt: null,
      archivedBy: null,
      // Audit fields from admin-cleanup archiving must not outlive the
      // restore: a live store is not "admin-archived" anymore.
      archivedReason: null,
      cleanupBatch: null,
      restoredAt: timestamp,
      restoredBy: user.uid,
      updatedAt: timestamp
    });
    transaction.set(ownerRef, {
      storeCount: count,
      updatedAt: timestamp
    }, { merge: true });

    return {
      storeId: storeRef.id,
      storeName: store.name || '',
      lifecycleStatus: STORE_LIFECYCLE_STATUS.ACTIVE,
      publicationStatus: PUBLICATION_STATUS.DRAFT,
      activeStoreCount: count,
      alreadyActive: false
    };
  });
}

export async function deleteQueryInBatches(db, query, batchSize = DELETE_BATCH_SIZE) {
  let deleted = 0;
  while (true) {
    const snapshot = await query.limit(batchSize).get();
    if (snapshot.empty || snapshot.docs.length === 0) break;

    const batch = db.batch();
    snapshot.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    deleted += snapshot.docs.length;
    if (snapshot.docs.length < batchSize) break;
  }
  return deleted;
}

export function resolveStorageBucketName(app, env = process.env) {
  return env.FIREBASE_STORAGE_BUCKET || app?.options?.storageBucket || DEFAULT_STORAGE_BUCKET;
}

async function deleteStoragePrefix(bucket, storeId) {
  await bucket.deleteFiles({ prefix: `stores/${storeId}/`, force: true });
}

async function cleanupOwnedStoreData(db, bucket, storeId) {
  // Orders, payments, delivery failures and idempotency records are accounting
  // or transaction history and are intentionally never queried or deleted here.
  await deleteStoragePrefix(bucket, storeId);
  const [products, categories, reviews, coupons] = await Promise.all([
    deleteQueryInBatches(db, db.collection('products').where('storeId', '==', storeId)),
    deleteQueryInBatches(db, db.collection('categories').where('storeId', '==', storeId)),
    deleteQueryInBatches(db, db.collection('stores').doc(storeId).collection('reviews')),
    deleteQueryInBatches(db, db.collection('stores').doc(storeId).collection('coupons'))
  ]);
  await db.collection('_notifications').doc(`new-store-${storeId}`).delete();
  return { products, categories, reviews, coupons };
}

function mergeDeletedCounts(first, second) {
  return Object.fromEntries(
    ['products', 'categories', 'reviews', 'coupons']
      .map(key => [key, Number(first?.[key] || 0) + Number(second?.[key] || 0)])
  );
}

function domainRequiresDisconnect(domain) {
  return !(
    DETACHED_DOMAIN_STATUSES.has(String(domain?.status || '').trim().toLowerCase())
    && domain?.providerDetached === true
  );
}

async function assertCustomDomainsDisconnected(transaction, db, storeId, store = {}) {
  const domainSnapshot = await transaction.get(
    db.collection('custom_domains').where('storeId', '==', storeId)
  );
  const storedDomainStatus = String(store.customDomainStatus || '').trim().toLowerCase();
  const storePointsToDomain = Boolean(
    String(store.customDomain || '').trim()
    || String(store.customDomainPending || '').trim()
    || (storedDomainStatus && !DETACHED_DOMAIN_STATUSES.has(storedDomainStatus))
  );
  if (storePointsToDomain || domainSnapshot.docs.some(snapshot => domainRequiresDisconnect(snapshot.data() || {}))) {
    fail(
      409,
      'custom_domain_disconnect_required',
      'Desconecta por completo el dominio personalizado antes de eliminar el negocio.'
    );
  }
}

async function assertIntegratedPaymentsResolved(transaction, db, storeId) {
  const payments = await transaction.get(db.collection('paymentLedger').where('storeId', '==', storeId));
  const unresolved = payments.docs.some(snapshot => {
    const payment = snapshot.data() || {};
    return !['refunded', 'failed', 'expired'].includes(payment.status) || payment.pendingRefund ||
      payment.inventoryReviewRequired === true || payment.couponReviewRequired === true || payment.feeReconciliationRequired === true || payment.captureReviewRequired === true ||
      !['released', 'consumed'].includes(payment.inventoryState);
  });
  if (unresolved) fail(409, 'store_payments_unresolved',
    'Resuelve los pagos, reembolsos y revisiones de inventario pendientes antes de eliminar el negocio. Puedes conservarlo archivado.');
}

async function beginPermanentDeletion(db, storeRef, tombstoneRef, user, confirmation) {
  return db.runTransaction(async transaction => {
    const storeSnap = await transaction.get(storeRef);
    if (!storeSnap.exists) {
      const tombstoneSnap = await transaction.get(tombstoneRef);
      if (!tombstoneSnap.exists) fail(404, 'store_not_found', 'No encontramos ese negocio.');
      const tombstone = tombstoneSnap.data() || {};
      assertAuthorized(user, { userId: tombstone.ownerId });
      assertDeleteConfirmation({ name: tombstone.storeName }, storeRef.id, confirmation);
      await assertCustomDomainsDisconnected(transaction, db, storeRef.id);
      await assertIntegratedPaymentsResolved(transaction, db, storeRef.id);
      return { ...tombstone, resumedFromTombstone: true };
    }

    const store = storeRecord(storeSnap);
    assertAuthorized(user, store);
    assertKnownLifecycleStatus(store);
    const ownerId = requireOwnerId(store);
    const status = getStoreLifecycleStatus(store);
    if (status === STORE_LIFECYCLE_STATUS.ACTIVE) {
      fail(409, 'store_must_be_archived', 'Archiva el negocio antes de eliminarlo permanentemente.');
    }
    assertDeleteConfirmation(store, storeRef.id, confirmation);
    await assertCustomDomainsDisconnected(transaction, db, storeRef.id, store);
    await assertIntegratedPaymentsResolved(transaction, db, storeRef.id);

    const timestamp = FieldValue.serverTimestamp();
    transaction.update(storeRef, {
      ...createPublicationUpdate(PUBLICATION_STATUS.DRAFT, timestamp),
      lifecycleStatus: STORE_LIFECYCLE_STATUS.DELETING,
      lifecycleStatusUpdatedAt: timestamp,
      deletionStartedAt: timestamp,
      deletionStartedBy: user.uid,
      updatedAt: timestamp
    });
    return {
      ownerId,
      storeId: storeRef.id,
      storeName: expectedDeleteConfirmation(store, storeRef.id),
      resumedFromTombstone: false
    };
  });
}

async function removeStoreDocument(db, storeRef, tombstoneRef, user, deletion) {
  return db.runTransaction(async transaction => {
    const storeSnap = await transaction.get(storeRef);
    if (!storeSnap.exists) {
      const tombstoneSnap = await transaction.get(tombstoneRef);
      if (!tombstoneSnap.exists) fail(404, 'store_not_found', 'No encontramos ese negocio.');
      return tombstoneSnap.data() || deletion;
    }

    const store = storeRecord(storeSnap);
    assertAuthorized(user, store);
    assertKnownLifecycleStatus(store);
    if (getStoreLifecycleStatus(store) !== STORE_LIFECYCLE_STATUS.DELETING) {
      fail(409, 'store_deletion_not_started', 'La eliminación permanente no está preparada.');
    }
    const ownerId = requireOwnerId(store);
    await assertIntegratedPaymentsResolved(transaction, db, storeRef.id);
    const ownerRef = db.collection('users').doc(ownerId);
    const storesSnap = await transaction.get(db.collection('stores').where('userId', '==', ownerId));
    const timestamp = FieldValue.serverTimestamp();
    const count = activeStoreCount(storesSnap, storeRef.id);
    const tombstone = {
      ownerId,
      storeId: storeRef.id,
      storeName: expectedDeleteConfirmation(store, storeRef.id),
      deletedBy: user.uid,
      deletionStartedAt: store.deletionStartedAt || timestamp,
      storeDocumentDeletedAt: timestamp
    };

    transaction.set(tombstoneRef, tombstone);
    transaction.delete(storeRef);
    transaction.set(ownerRef, { storeCount: count, updatedAt: timestamp }, { merge: true });
    return { ...tombstone, activeStoreCount: count };
  });
}

async function permanentlyDeleteStore(db, bucket, storeRef, user, confirmation) {
  const tombstoneRef = db.collection('_store_deletions').doc(storeRef.id);
  const deletion = await beginPermanentDeletion(db, storeRef, tombstoneRef, user, confirmation);
  const firstCleanup = deletion.resumedFromTombstone
    ? { products: 0, categories: 0, reviews: 0, coupons: 0 }
    : await cleanupOwnedStoreData(db, bucket, storeRef.id);
  const finalized = deletion.resumedFromTombstone
    ? deletion
    : await removeStoreDocument(db, storeRef, tombstoneRef, user, deletion);

  // A second pass closes the narrow race with an already-open owner dashboard.
  // With the parent store gone, rules reject new child writes; the tombstone
  // keeps this phase resumable if infrastructure cleanup is interrupted.
  const secondCleanup = await cleanupOwnedStoreData(db, bucket, storeRef.id);
  await tombstoneRef.delete();

  return {
    storeId: storeRef.id,
    storeName: finalized.storeName || deletion.storeName,
    lifecycleStatus: 'deleted',
    activeStoreCount: Number.isFinite(finalized.activeStoreCount) ? finalized.activeStoreCount : null,
    deleted: mergeDeletedCounts(firstCleanup, secondCleanup),
    storagePrefixDeleted: true,
    retainedRecords: RETAINED_RECORDS
  };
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
  if (!(await checkRateLimit(req, res, { maxRequests: 8, windowMs: 60_000, user }))) return;

  try {
    const body = req.body || {};
    const action = ACTIONS.has(body.action) ? body.action : '';
    if (!action) fail(400, 'invalid_lifecycle_action', 'Selecciona una acción válida.');
    if (body.confirmed !== true) fail(400, 'confirmation_required', 'Confirma esta acción para continuar.');

    const storeId = cleanStoreId(body.storeId);
    const db = getFirestoreDb();
    const storeRef = db.collection('stores').doc(storeId);
    let result;

    if (action === 'archive') {
      result = await archiveStore(db, storeRef, user);
    } else if (action === 'restore') {
      result = await restoreStore(db, storeRef, user);
    } else {
      const app = getFirebaseApp();
      const bucket = getStorage(app).bucket(resolveStorageBucketName(app));
      result = await permanentlyDeleteStore(db, bucket, storeRef, user, cleanConfirmation(body.confirmation));
    }

    return sendOk(res, { action, ...result });
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error('[store-lifecycle] Operation failed:', error);
    return sendError(res, {
      status,
      code: error?.code || 'store_lifecycle_failed',
      message: status < 500
        ? error.message
        : 'No se pudo completar la acción. Tus datos permanecen protegidos; intenta de nuevo.',
      requestId
    });
  }
}
