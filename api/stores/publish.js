import {
  checkCsrf, checkRateLimit, FieldValue, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth
} from '../lib/auth-middleware.js';
import { createPublicationUpdate, isStorePublished } from '../lib/store-publication.js';
import { getStoreLifecycleStatus, STORE_LIFECYCLE_STATUS } from '../lib/store-lifecycle.js';
import { PAYMENT_PROVIDERS, connectionId, getPaymentConfig, requirePaymentAvailability } from '../lib/payment-config.js';
import { loadReadyConnection } from '../lib/payment-providers.js';
import { aiReviewSatisfied } from '../lib/generated-store-review.js';
import '../../js/store-capabilities.js';

function fail(status, code) {
  const error = new Error(code);
  Object.assign(error, { status, code });
  throw error;
}

export function publicationReadiness(store, products, integratedPaymentsReady = false) {
  return Boolean(String(store.name || '').trim() && String(store.description || '').trim()
    && (globalThis.MiniTiendAIStoreCapabilities.resolve(store).hasOrderChannel || integratedPaymentsReady)
    && products.some(product => product.active !== false && product.available !== false
      && String(product.name || '').trim()
      && Number.isFinite(Number(product.price)) && Number(product.price) >= 0
      && (product.stock == null || product.stock === '' || Number(product.stock) > 0))
    && aiReviewSatisfied(store));
}

function requireOwnedStore(snap, user) {
  if (!snap.exists) fail(404, 'store_not_found');
  const store = snap.data();
  if (store.userId !== user.uid && user.admin !== true) fail(403, 'store_forbidden');
  return store;
}

function connectionProof(connection) {
  const instant = value => value?.toMillis?.() ?? (value ? new Date(value).getTime() : null);
  return JSON.stringify([
    connection.storeId, connection.ownerId, connection.provider, connection.mode,
    connection.accountId, connection.connectionVersionId, connection.credentialModel,
    connection.country, connection.currency, connection.agreementVersion,
    instant(connection.agreementAcceptedAt), instant(connection.authorizationGrantedAt),
    instant(connection.lastConnectionEventAt), connection.lastConnectionEventType
  ]);
}

async function loadPublicationPaymentProofs(db, storeId, store) {
  if (globalThis.MiniTiendAIStoreCapabilities.resolve(store).hasOrderChannel
      || String(store.currency || 'MXN').toUpperCase() !== 'MXN'
      || getStoreLifecycleStatus(store) !== STORE_LIFECYCLE_STATUS.ACTIVE) return [];
  // This checks checkout rollout, pilot membership, agreement and provider truth
  // without requiring the draft to be published or creating a payment session.
  const results = await Promise.allSettled(PAYMENT_PROVIDERS.map(async provider => {
    const connection = await loadReadyConnection(db, storeId, provider, store.userId);
    if (connection.disabledAt || connection.statusReason === 'payment_consent_revoked') return null;
    return { provider, proof: connectionProof(connection) };
  }));
  return results.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value);
}

export async function getPublicationReadiness(db, user, storeId) {
  const store = requireOwnedStore(await db.collection('stores').doc(storeId).get(), user);
  const [products, proofs] = await Promise.all([
    db.collection('products').where('storeId', '==', storeId).get(),
    loadPublicationPaymentProofs(db, storeId, store)
  ]);
  const integratedPaymentsReady = proofs.length > 0;
  return { storeId, integratedPaymentsReady,
    aiReview: {
      required: store.aiReview?.required === true,
      factsConfirmed: store.aiReview?.factsConfirmed === true,
      reasons: Array.isArray(store.aiReview?.reasons) ? store.aiReview.reasons : []
    },
    ready: getStoreLifecycleStatus(store) === STORE_LIFECYCLE_STATUS.ACTIVE
      && publicationReadiness(store, products.docs.map(doc => doc.data()), integratedPaymentsReady) };
}

export async function publishStore(db, user, storeId, published) {
  const ref = db.collection('stores').doc(storeId);
  let proofs = [];
  if (published) {
    const store = requireOwnedStore(await ref.get(), user);
    if (!isStorePublished(store)) proofs = await loadPublicationPaymentProofs(db, storeId, store);
  }
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const store = requireOwnedStore(snap, user);
    if (published && getStoreLifecycleStatus(store) !== STORE_LIFECYCLE_STATUS.ACTIVE) {
      fail(409, 'store_not_active');
    }
    const wasPublished = isStorePublished(store);
    if (wasPublished === published) return { storeId, publicationStatus: published ? 'published' : 'draft', changed: false, firstPublication: false };
    if (published) {
      const products = await tx.get(db.collection('products').where('storeId', '==', storeId));
      let integratedPaymentsReady = false;
      if (String(store.currency || 'MXN').toUpperCase() === 'MXN') {
        for (const verified of proofs) {
          const current = await tx.get(db.collection('paymentConnections').doc(connectionId(storeId, verified.provider)));
          const connection = current.exists ? current.data() : null;
          if (!connection || connection.ownerId !== store.userId || connection.status !== 'ready'
              || connection.enabled !== true || connection.disabledAt || connection.statusReason === 'payment_consent_revoked'
              || connectionProof(connection) !== verified.proof) continue;
          const config = getPaymentConfig(verified.provider);
          if (connection.mode !== config.mode || connection.agreementVersion !== config.agreementVersion || !connection.agreementAcceptedAt) continue;
          try { requirePaymentAvailability(config, storeId); }
          catch { continue; }
          integratedPaymentsReady = true;
          break;
        }
      }
      if (!publicationReadiness(store, products.docs.map(doc => doc.data()), integratedPaymentsReady)) fail(409, 'publish_readiness_incomplete');
    }
    const timestamp = FieldValue.serverTimestamp();
    const update = { ...createPublicationUpdate(published ? 'published' : 'draft', timestamp), updatedAt: timestamp };
    // Only stores created with this milestone contract have a known first-publication history.
    const firstPublication = published && store.milestoneSchemaVersion === 1 && !store.firstPublishedAt;
    if (firstPublication) {
      update.firstPublishedAt = timestamp;
      update.firstPublicationStatus = 'observed';
    } else if (!store.firstPublishedAt && !store.firstPublicationStatus) {
      update.firstPublicationStatus = 'legacy_unknown';
    }
    tx.update(ref, update);
    return { storeId, publicationStatus: update.publicationStatus, changed: true, firstPublication };
  });
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, POST, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  if (!['GET', 'POST'].includes(req.method)) return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  if (!checkCsrf(req, res)) return;
  const user = await verifyAuth(req, res, { required: true });
  if (!user || !(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60000, user }))) return;
  const { published } = req.body || {};
  const storeId = req.method === 'GET'
    ? new URL(req.url || '/', 'https://minitiendai.com').searchParams.get('storeId') : req.body?.storeId;
  if (typeof storeId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || (req.method === 'POST' && typeof published !== 'boolean')) {
    return sendError(res, { status: 400, code: 'invalid_publication_request', message: 'storeId and published are required', requestId });
  }
  try {
    if (req.method === 'GET') return sendOk(res, await getPublicationReadiness(getFirestoreDb(), user, storeId));
    return sendOk(res, await publishStore(getFirestoreDb(), user, storeId, published));
  } catch (error) {
    return sendError(res, { status: error.status || 500, code: error.code || 'publication_failed', message: error.status ? error.message : 'Could not update publication', requestId });
  }
}
