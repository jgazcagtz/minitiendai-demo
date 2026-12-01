/**
 * POST /api/reviews-moderate
 *
 * Store-owner moderation of customer reviews (audit B1, ecommerce pattern):
 * pending reviews are approved or rejected with a reason. Rejected authors
 * can appeal via /api/reviews-appeal; appeals are resolved by a super admin
 * only — the owner cannot overturn an appeal or un-publish an approved
 * review, so negative reviews cannot silently disappear.
 */

import {
  checkCsrf,
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk,
  verifyAuth
} from './lib/auth-middleware.js';
import { requirePremiumStore } from './lib/premium.js';

const ADMIN_ACTIONS = new Set(['approve', 'reject']);
// W9: publishing an owner reply is a Premium capability. It is orthogonal to
// the moderation state machine — the review status never changes on reply.
const OWNER_REPLY_ACTIONS = new Set(['reply']);
const OWNER_REPLY_MAX_CHARS = 500;

function reviewHttpError(status, code, message) {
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

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  const isSuperAdmin = user.admin === true;
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;

  const body = req.body || {};
  const storeId = sanitizePrompt(body.storeId, { maxLength: 100 });
  const reviewId = sanitizePrompt(body.reviewId, { maxLength: 100 });
  const action = String(body.action || '');
  const reason = sanitizePrompt(body.reason, { maxLength: 300 }).trim();

  if (!storeId || !reviewId || (!ADMIN_ACTIONS.has(action) && !OWNER_REPLY_ACTIONS.has(action))) {
    return sendError(res, { status: 400, code: 'invalid_moderation', message: 'storeId, reviewId y action son obligatorios', requestId });
  }
  if (action === 'reject' && reason.length < 3) {
    return sendError(res, { status: 400, code: 'rejection_reason_required', message: 'Explica brevemente por qué rechazas la reseña; el autor podrá apelar.', requestId });
  }

  // W9 reply path: an explicit, editable, premium-only merchant action. The
  // moderation state machine below is untouched.
  if (action === 'reply') {
    const replyText = sanitizePrompt(String(body.reply || ''), { maxLength: OWNER_REPLY_MAX_CHARS })
      .replace(/<[^>]*>/g, '').trim().slice(0, OWNER_REPLY_MAX_CHARS);
    if (replyText.length < 2) {
      return sendError(res, { status: 400, code: 'reply_text_required', message: 'Escribe la respuesta que quieres publicar.', requestId });
    }
    const replyDb = getFirestoreDb();
    const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db: replyDb });
    if (!gate) return;
    const replyReviewRef = replyDb.collection('stores').doc(storeId).collection('reviews').doc(reviewId);
    const replySnap = await replyReviewRef.get();
    if (!replySnap.exists) {
      return sendError(res, { status: 404, code: 'review_not_found', message: 'Reseña no encontrada', requestId });
    }
    const replyStatus = replySnap.data()?.status === undefined ? 'approved' : replySnap.data().status;
    if (replyStatus !== 'approved') {
      return sendError(res, { status: 409, code: 'review_not_approved', message: 'Solo puedes responder a reseñas publicadas. Apruébala primero.', requestId });
    }
    await replyReviewRef.update({
      ownerReply: { text: replyText, at: new Date(), by: 'owner' },
      ownerReplyUpdatedAt: new Date()
    });
    return sendOk(res, { reviewId, action: 'reply', reply: replyText });
  }

  const db = getFirestoreDb();
  const storeSnap = await db.collection('stores').doc(storeId).get();
  if (!storeSnap.exists) {
    return sendError(res, { status: 404, code: 'store_not_found', message: 'Tienda no encontrada', requestId });
  }
  const store = storeSnap.data() || {};
  if (!isSuperAdmin && store.userId !== user.uid) {
    return sendError(res, { status: 403, code: 'forbidden', message: 'No eres el dueño de esta tienda', requestId });
  }

  const reviewRef = storeSnap.ref.collection('reviews').doc(reviewId);
  const reviewSnap = await reviewRef.get();
  if (!reviewSnap.exists) {
    return sendError(res, { status: 404, code: 'review_not_found', message: 'Reseña no encontrada', requestId });
  }
  const initialStatus = reviewSnap.data()?.status === undefined ? 'approved' : reviewSnap.data().status;

  // Transitions (audit B1):
  //   pending  → approve | reject(reason)      — owner or super admin
  //   rejected → appeal handling is the author's; super admin may still approve
  //   appeal   → approve | reject(reason)      — SUPER ADMIN ONLY
  //   approved → reject(reason)                — SUPER ADMIN ONLY
  //
  // The decision is a transaction that re-reads the status: a plain
  // read-then-update let an owner-approve interleave with an author-appeal
  // (or another moderator) and overwrite it, violating the
  // "appeal → SUPER ADMIN ONLY" state machine. If the status moved since this
  // request read it, fail with 409 review_state_changed instead of writing.
  try {
    await db.runTransaction(async (transaction) => {
      const txSnap = await transaction.get(reviewRef);
      if (!txSnap.exists) {
        throw reviewHttpError(404, 'review_not_found', 'Reseña no encontrada');
      }
      const review = txSnap.data() || {};
      const status = review.status === undefined ? 'approved' : review.status;
      if (status !== initialStatus) {
        throw reviewHttpError(409, 'review_state_changed', 'La reseña cambió mientras se moderaba. Revisa su estado actual.');
      }
      if (status === 'appeal' && !isSuperAdmin) {
        throw reviewHttpError(409, 'review_appeal_pending', 'Esta reseña está en apelación; MiniTiendAI la resolverá.');
      }
      if (status === 'approved' && !isSuperAdmin && action === 'reject') {
        throw reviewHttpError(409, 'review_already_approved', 'Una reseña publicada solo puede retirar MiniTiendAI (apelación).');
      }
      if (status === 'rejected' && action === 'reject') {
        throw reviewHttpError(409, 'review_already_rejected', 'La reseña ya está rechazada.');
      }

      transaction.update(reviewRef, {
        status: action === 'approve' ? 'approved' : 'rejected',
        ...(action === 'reject' ? { moderationReason: reason } : {}),
        ...(status === 'appeal' ? { appealResolvedAt: new Date(), appealResolvedBy: isSuperAdmin ? 'admin' : 'owner' } : {}),
        moderatedAt: new Date(),
        moderatedBy: isSuperAdmin ? 'admin' : 'owner',
        statusUpdatedAt: new Date()
      });
    });
  } catch (error) {
    const status = Number(error?.status) || 500;
    return sendError(res, {
      status,
      code: error?.code || 'review_moderation_failed',
      message: status < 500 ? error.message : 'No pudimos moderar la reseña. Inténtalo de nuevo.',
      requestId
    });
  }

  return sendOk(res, { reviewId, status: action === 'approve' ? 'approved' : 'rejected' });
}
