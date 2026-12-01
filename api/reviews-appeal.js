/**
 * POST /api/reviews-appeal
 *
 * Author-side appeal of a rejected review (audit B1). Reviews are anonymous;
 * authorship is proven with the one-time manage token returned when the
 * review was created (only its SHA-256 hash is stored). A successful appeal
 * moves the review to 'appeal', which only a super admin resolves via
 * /api/reviews-moderate — the store owner cannot veto it.
 */

import {
  checkCsrf,
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk
} from './lib/auth-middleware.js';
import { hashReviewToken } from './reviews.js';

function appealHttpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  if (!(await checkRateLimit(req, res, { maxRequests: 5, windowMs: 24 * 60 * 60 * 1000, failClosed: true }))) return;

  const body = req.body || {};
  const storeId = sanitizePrompt(body.storeId, { maxLength: 100 });
  const reviewId = sanitizePrompt(body.reviewId, { maxLength: 100 });
  const manageToken = typeof body.manageToken === 'string' ? body.manageToken.trim() : '';
  const message = sanitizePrompt(body.message, { maxLength: 500 }).trim();

  if (!storeId || !reviewId || !manageToken) {
    return sendError(res, { status: 400, code: 'invalid_appeal', message: 'Faltan datos de la reseña', requestId });
  }

  const db = getFirestoreDb();
  const storeSnap = await db.collection('stores').doc(storeId).get();
  if (!storeSnap.exists) {
    return sendError(res, { status: 404, code: 'store_not_found', message: 'Tienda no encontrada', requestId });
  }

  const reviewRef = storeSnap.ref.collection('reviews').doc(reviewId);
  const reviewSnap = await reviewRef.get();
  if (!reviewSnap.exists) {
    return sendError(res, { status: 404, code: 'review_not_found', message: 'Reseña no encontrada', requestId });
  }
  const review = reviewSnap.data() || {};

  if (!review.reviewTokenHash) {
    return sendError(res, { status: 409, code: 'appeal_unavailable', message: 'Esta reseña no admite apelación.', requestId });
  }
  if (hashReviewToken(manageToken) !== review.reviewTokenHash) {
    return sendError(res, { status: 403, code: 'appeal_token_invalid', message: 'El token de gestión no coincide con esta reseña.', requestId });
  }
  if (review.status !== 'rejected') {
    return sendError(res, { status: 409, code: 'appeal_invalid_state', message: 'Solo se pueden apelar reseñas rechazadas.', requestId });
  }

  // The transition re-reads the status inside a transaction: a plain
  // read-then-update let the author's appeal interleave with the owner's
  // moderation (e.g. an approve that landed in between) and overwrite it.
  // If the status moved since this request read it, fail with
  // 409 review_state_changed instead of writing.
  try {
    await db.runTransaction(async (transaction) => {
      const txSnap = await transaction.get(reviewRef);
      if (!txSnap.exists) {
        throw appealHttpError(404, 'review_not_found', 'Reseña no encontrada');
      }
      const txReview = txSnap.data() || {};
      if (txReview.status !== 'rejected') {
        if (txReview.status !== review.status) {
          throw appealHttpError(409, 'review_state_changed', 'La reseña cambió mientras se apelaba. Revisa su estado actual.');
        }
        throw appealHttpError(409, 'appeal_invalid_state', 'Solo se pueden apelar reseñas rechazadas.');
      }
      transaction.update(reviewRef, {
        status: 'appeal',
        appealMessage: message || null,
        appealedAt: new Date(),
        statusUpdatedAt: new Date()
      });
    });
  } catch (error) {
    const status = Number(error?.status) || 500;
    return sendError(res, {
      status,
      code: error?.code || 'appeal_failed',
      message: status < 500 ? error.message : 'No pudimos enviar la apelación. Inténtalo de nuevo.',
      requestId
    });
  }

  return sendOk(res, { reviewId, status: 'appeal', message: 'Tu apelación fue enviada. MiniTiendAI la revisará.' });
}
