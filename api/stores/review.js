// Vercel Serverless Function — merchant confirmation of AI-suggested facts.
//
// AI-created stores carry a server-owned `aiReview` state that blocks
// publication until the merchant has reviewed the generated commercial facts
// (catalog prices, merchandising copy). This endpoint is the only writer of
// the confirmation: Firestore rules freeze `aiReview` for client SDK updates,
// so the dashboard cannot flip it locally.

import {
  checkCsrf, checkRateLimit, FieldValue, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth
} from '../lib/auth-middleware.js';
import { PRICE_STATUS } from '../lib/generated-store-review.js';

const ACTIONS = new Set(['confirm', 'reset']);

function fail(status, code, message) {
  const error = new Error(message || code);
  Object.assign(error, { status, code });
  throw error;
}

function requireOwnedStore(snap, user) {
  if (!snap.exists) fail(404, 'store_not_found');
  const store = snap.data();
  if (store.userId !== user.uid && user.admin !== true) fail(403, 'store_forbidden');
  return store;
}

export async function confirmStoreFacts(db, user, storeId) {
  const storeRef = db.collection('stores').doc(storeId);
  return db.runTransaction(async tx => {
    const store = requireOwnedStore(await tx.get(storeRef), user);
    if (store.aiReview?.required !== true) {
      return { storeId, reviewRequired: false, factsConfirmed: true, changed: false };
    }
    if (store.aiReview.factsConfirmed === true) {
      return { storeId, reviewRequired: true, factsConfirmed: true, changed: false };
    }
    // Every product needs an explicit, valid price before the generated
    // catalog can be treated as reviewed commercial data.
    const productsSnap = await tx.get(db.collection('products').where('storeId', '==', storeId));
    const pending = [];
    productsSnap.docs.forEach(doc => {
      const product = doc.data() || {};
      const price = typeof product.price === 'number' ? product.price : parseFloat(product.price);
      if (!Number.isFinite(price) || price < 0 || product.priceStatus === PRICE_STATUS.UNCONFIRMED) {
        pending.push({ id: doc.id, name: String(product.name || doc.id) });
      }
    });
    if (pending.length > 0) {
      fail(422, 'review_prices_pending', 'Set a price for every product before confirming the generated catalog.');
    }
    const timestamp = FieldValue.serverTimestamp();
    productsSnap.docs.forEach(doc => {
      const product = doc.data() || {};
      if (product.priceStatus !== PRICE_STATUS.MERCHANT) {
        tx.update(doc.ref, { priceStatus: PRICE_STATUS.MERCHANT, updatedAt: timestamp });
      }
    });
    tx.update(storeRef, {
      'aiReview.factsConfirmed': true,
      'aiReview.confirmedAt': timestamp,
      'aiReview.confirmedBy': user.uid,
      updatedAt: timestamp
    });
    return { storeId, reviewRequired: true, factsConfirmed: true, changed: true };
  });
}

export async function resetStoreFactsReview(db, user, storeId) {
  const storeRef = db.collection('stores').doc(storeId);
  return db.runTransaction(async tx => {
    const store = requireOwnedStore(await tx.get(storeRef), user);
    if (store.aiReview?.required !== true) {
      return { storeId, reviewRequired: false, factsConfirmed: true, changed: false };
    }
    const timestamp = FieldValue.serverTimestamp();
    tx.update(storeRef, {
      'aiReview.factsConfirmed': false,
      'aiReview.confirmedAt': null,
      'aiReview.resetAt': timestamp,
      updatedAt: timestamp
    });
    return { storeId, reviewRequired: true, factsConfirmed: false, changed: true };
  });
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'POST, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }
  if (!checkCsrf(req, res)) return;
  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, user }))) return;

  const { storeId, action = 'confirm' } = req.body || {};
  if (typeof storeId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !ACTIONS.has(action)) {
    return sendError(res, {
      status: 400, code: 'invalid_review_request',
      message: 'storeId and a supported action are required', requestId
    });
  }
  try {
    const db = getFirestoreDb();
    if (action === 'reset') return sendOk(res, await resetStoreFactsReview(db, user, storeId));
    try {
      return sendOk(res, await confirmStoreFacts(db, user, storeId));
    } catch (error) {
      if (error.code === 'review_prices_pending') {
        const productsSnap = await db.collection('products').where('storeId', '==', storeId).get();
        const pendingProducts = [];
        productsSnap.docs.forEach(doc => {
          const product = doc.data() || {};
          const price = typeof product.price === 'number' ? product.price : parseFloat(product.price);
          if (!Number.isFinite(price) || price < 0 || product.priceStatus === PRICE_STATUS.UNCONFIRMED) {
            pendingProducts.push({ id: doc.id, name: String(product.name || doc.id) });
          }
        });
        return sendError(res, {
          status: 422, code: 'review_prices_pending',
          message: 'Set a price for every product before confirming the generated catalog.',
          requestId, pending: pendingProducts
        });
      }
      throw error;
    }
  } catch (error) {
    return sendError(res, {
      status: error.status || 500, code: error.code || 'review_update_failed',
      message: error.status ? error.message : 'Could not update the review state', requestId
    });
  }
}
