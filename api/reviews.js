import {
  checkCsrf,
  checkRateLimit,
  FieldValue,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk
} from './lib/auth-middleware.js';
import { getRequestUrl } from './lib/request-url.js';
import { isStorePublished } from './lib/store-publication.js';
import { resolveStoreRequestTenant } from './lib/custom-domain.js';
import { createHash, randomBytes } from 'crypto';

const PUBLIC_CACHE = 'public, max-age=0, s-maxage=30, stale-while-revalidate=30';
const REVIEWS_LIMIT = 5;

export function hashReviewToken(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}

// Public visibility (audit B1): approved only. Legacy documents written before
// moderation existed have no status field and stay visible — the lazy
// migration; any moderation action persists an explicit status forever.
export function isReviewPubliclyVisible(data = {}) {
  return data.status === undefined || data.status === 'approved';
}

function publicReviewDate(value) {
  if (!value) return null;
  try {
    const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  } catch {
    return null;
  }
}

export function sanitizePublicReview(id, value = {}) {
  const output = {
    id: String(id || '').slice(0, 100),
    reviewerName: sanitizePrompt(value.reviewerName, { maxLength: 100 }),
    comment: sanitizePrompt(value.comment, { maxLength: 500 }),
    rating: Math.min(5, Math.max(1, Number(value.rating) || 1)),
    createdAt: publicReviewDate(value.createdAt)
  };
  // W9: the merchant's public reply ships only when it exists (approved
  // reviews only ever reach this DTO; the reply text is sanitized the same
  // way as the review comment).
  const replyText = sanitizePrompt(String(value.ownerReply?.text || ''), { maxLength: 500 });
  if (replyText) {
    output.ownerReply = { text: replyText, at: publicReviewDate(value.ownerReply?.at) };
  }
  return output;
}

function reviewQueryInput(req) {
  const params = getRequestUrl(req).searchParams;
  return {
    storeId: sanitizePrompt(params.get('storeId'), { maxLength: 100 }),
    productId: sanitizePrompt(params.get('productId'), { maxLength: 100 })
  };
}

async function readPublishedProduct(db, storeId, productId) {
  const storeRef = db.collection('stores').doc(storeId);
  const [storeSnap, productSnap] = await Promise.all([
    storeRef.get(),
    db.collection('products').doc(productId).get()
  ]);
  const product = productSnap.exists ? (productSnap.data() || {}) : {};
  if (
    !storeSnap.exists ||
    !isStorePublished(storeSnap.data() || {}) ||
    !productSnap.exists ||
    product.storeId !== storeId ||
    product.available === false
  ) {
    return null;
  }
  return { storeRef, product };
}

async function listProductReviews(storeRef, productId) {
  const baseQuery = storeRef.collection('reviews').where('productId', '==', productId);
  let snapshot;
  try {
    snapshot = await baseQuery.orderBy('createdAt', 'desc').limit(REVIEWS_LIMIT).get();
  } catch (error) {
    // Preserve availability while the composite index rolls out. The larger
    // bounded fallback is sorted server-side before the public DTO is built.
    console.warn('[reviews] ordered query unavailable, using bounded fallback:', error.message);
    snapshot = await baseQuery.limit(50).get();
  }
  return (snapshot.docs || [])
    .filter((doc) => isReviewPubliclyVisible(doc.data() || {}))
    .map((doc) => sanitizePublicReview(doc.id, doc.data() || {}))
    .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
    .slice(0, REVIEWS_LIMIT);
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, POST, OPTIONS' })) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Vary', 'Origin, Host');

  if (req.method === 'GET') {
    const { storeId: requestedStoreId, productId } = reviewQueryInput(req);
    const requestUrl = new URL(req.url || '/', `https://${req.headers?.host || 'minitiendai.com'}`);
    const myReviewId = sanitizePrompt(requestUrl.searchParams.get('mine'), { maxLength: 100 });
    const myManageToken = String(requestUrl.searchParams.get('manageToken') || '').trim();

    // Author status lookup (ui-audit 2026-10-17 P3): lets the review author
    // see moderation state and appeal a rejection. The manage token is the
    // only proof of authorship — only its hash is stored.
    if (myReviewId && myManageToken) {
      try {
        const db = getFirestoreDb();
        const tenant = await resolveStoreRequestTenant(db, req, requestedStoreId);
        if (!tenant) {
          return sendError(res, { status: 404, code: 'store_not_found', message: 'Tienda no encontrada', requestId });
        }
        const reviewSnap = await db.collection('stores').doc(tenant.storeId)
          .collection('reviews').doc(myReviewId).get();
        if (!reviewSnap.exists) {
          return sendError(res, { status: 404, code: 'review_not_found', message: 'Reseña no encontrada', requestId });
        }
        const review = reviewSnap.data() || {};
        if (!review.reviewTokenHash || hashReviewToken(myManageToken) !== review.reviewTokenHash) {
          return sendError(res, { status: 403, code: 'review_token_invalid', message: 'El token no coincide con esta reseña.', requestId });
        }
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        return sendOk(res, {
          mine: {
            reviewId: myReviewId,
            status: review.status === undefined ? 'approved' : review.status,
            ...(review.moderationReason ? { moderationReason: review.moderationReason } : {})
          }
        });
      } catch (error) {
        console.error('[reviews] author lookup failed:', error.message);
        return sendError(res, { status: 500, code: 'reviews_unavailable', message: 'No se pudo cargar la reseña', requestId });
      }
    }

    if (!productId) {
      return sendError(res, {
        status: 400,
        code: 'invalid_review_query',
        message: 'Store and product are required',
        requestId
      });
    }
    try {
      const db = getFirestoreDb();
      const tenant = await resolveStoreRequestTenant(db, req, requestedStoreId);
      if (!tenant) {
        return sendError(res, { status: 404, code: 'store_not_found', message: 'Tienda no encontrada', requestId });
      }
      const storeId = tenant.storeId;
      if (!storeId) {
        return sendError(res, {
          status: 400,
          code: 'invalid_review_query',
          message: 'Store and product are required',
          requestId
        });
      }
      const publishedProduct = await readPublishedProduct(db, storeId, productId);
      if (!publishedProduct) {
        return sendError(res, {
          status: 404,
          code: 'product_not_found',
          message: 'Producto no encontrado',
          requestId
        });
      }
      const reviews = await listProductReviews(publishedProduct.storeRef, productId);
      res.setHeader('Cache-Control', PUBLIC_CACHE);
      return sendOk(res, { reviews });
    } catch (error) {
      console.error('[reviews] read failed:', error.message);
      return sendError(res, {
        status: 500,
        code: 'reviews_unavailable',
        message: 'No se pudieron cargar las reseñas',
        requestId
      });
    }
  }

  if (req.method !== 'POST')
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  if (!(await checkRateLimit(req, res, { maxRequests: 5, windowMs: 24 * 60 * 60 * 1000, failClosed: true }))) return;
  const requestedStoreId = sanitizePrompt(req.body?.storeId, { maxLength: 100 });
  const productId = sanitizePrompt(req.body?.productId, { maxLength: 100 });
  const reviewerName = sanitizePrompt(req.body?.reviewerName, { maxLength: 100 });
  const comment = sanitizePrompt(req.body?.comment, { maxLength: 500 });
  const rating = Number(req.body?.rating);
  if (!productId || !reviewerName || !comment || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return sendError(res, {
      status: 400,
      code: 'invalid_review',
      message: 'Completa todos los campos de la reseña',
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
      code: 'invalid_review',
      message: 'Completa todos los campos de la reseña',
      requestId
    });
  }
  const publishedProduct = await readPublishedProduct(db, storeId, productId);
  if (!publishedProduct) {
    return sendError(res, { status: 404, code: 'product_not_found', message: 'Producto no encontrado', requestId });
  }
  // Audit B1: new reviews are born pending — the store owner approves or
  // rejects them; the author keeps a one-time manage token to appeal a
  // rejection (ecommerce moderation pattern).
  const manageToken = randomBytes(24).toString('base64url');
  const reviewRef = await publishedProduct.storeRef.collection('reviews').add({
    storeId,
    productId,
    productName: sanitizePrompt(publishedProduct.product.name, { maxLength: 120 }),
    reviewerName,
    comment,
    rating,
    status: 'pending',
    reviewTokenHash: hashReviewToken(manageToken),
    statusUpdatedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp()
  });
  return sendOk(res, {
    reviewId: reviewRef.id,
    manageToken,
    status: 'pending',
    message: 'Tu reseña quedó registrada. Será visible cuando el negocio la apruebe.'
  });
}
