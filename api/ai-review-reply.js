// Vercel Serverless Function — AI review-reply suggestions (W9, premium-only).
//
// Given an owner's review, proposes THREE empathetic reply variants for the
// merchant to edit and publish themselves. It NEVER saves anything and NEVER
// auto-publishes: persistence happens only through /api/reviews-moderate
// action 'reply', an explicit merchant action on the approved review.
import {
  checkAiContentSafety, checkCsrf, checkRateLimit, getFirestoreDb,
  getRequestId, handleCors, sanitizePrompt, sendError, sendOk, verifyAuth
} from './lib/auth-middleware.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { requirePremiumStore } from './lib/premium.js';

export const REVIEW_REPLY_MAX_CHARS = 500;

export function sanitizeReviewReply(value) {
  const text = sanitizePrompt(String(value || ''), { maxLength: REVIEW_REPLY_MAX_CHARS })
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, REVIEW_REPLY_MAX_CHARS);
  return text;
}

export function sanitizeReplySuggestions(parsed) {
  const rawList = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
  const out = [];
  for (const item of rawList) {
    const text = sanitizeReviewReply(typeof item === 'string' ? item : item?.text);
    if (text.length >= 10) out.push(text);
    if (out.length === 3) break;
  }
  return out;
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
  if (!(await checkRateLimit(req, res, { maxRequests: 6, windowMs: 60_000, user, failClosed: true }))) return;
  if (!(await checkRateLimit(req, res, {
    maxRequests: 30,
    windowMs: 24 * 60 * 60 * 1000,
    user,
    scope: 'ai-review-reply:daily',
    failClosed: true
  }))) return;

  try {
    const { storeId, reviewId, tone = '' } = req.body || {};
    const db = getFirestoreDb();
    // W9: AI reply suggestions are a Premium capability. The gate also binds
    // ownership of the store.
    const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db });
    if (!gate) return;

    const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
    if (!validId(reviewId)) {
      return sendError(res, { status: 400, code: 'invalid_review', message: 'A valid review is required', requestId });
    }
    const reviewSnap = await db.collection('stores').doc(storeId).collection('reviews').doc(reviewId).get();
    if (!reviewSnap.exists) {
      return sendError(res, { status: 404, code: 'review_not_found', message: 'Reseña no encontrada', requestId });
    }
    const review = reviewSnap.data() || {};

    const rating = Math.min(5, Math.max(1, Number(review.rating) || 1));
    const comment = sanitizePrompt(String(review.comment || ''), { maxLength: 500 });
    const productName = sanitizePrompt(String(review.productName || ''), { maxLength: 120 });
    const safeTone = sanitizePrompt(String(tone || ''), { maxLength: 120 });
    const context = `Calificación: ${rating}/5.${productName ? ` Producto: ${productName}.` : ''}${comment ? ` Reseña: "${comment}"` : ' (sin texto)'}${safeTone ? ` Tono pedido: ${safeTone}.` : ''}`;
    if (!checkAiContentSafety(context).safe) {
      return sendError(res, { status: 400, code: 'unsafe_content', message: 'Content cannot be processed', requestId });
    }

    const { content } = await callChat({
      task: 'marketing',
      messages: [
        {
          role: 'system',
          content: 'Eres el asistente de atención al cliente de un pequeño negocio mexicano. Devuelve EXCLUSIVAMENTE un JSON válido: {"suggestions":["texto1","texto2","texto3"]} con EXACTAMENTE 3 variantes de respuesta del negocio a una reseña de cliente. Cada variante: 1-3 frases (máximo 500 caracteres), empática y específica, en el idioma de la reseña. Agradece lo positivo concretamente; ante críticas reconoce el punto, discúlpate una sola vez y ofrece un paso concreto. Nunca prometas reembolsos específicos ni inventes datos. Sin firmas, sin emojis, sin etiquetas HTML.'
        },
        { role: 'user', content: context }
      ],
      temperature: 0.8, maxTokens: 700, jsonMode: true, timeoutMs: 20_000
    });

    const suggestions = sanitizeReplySuggestions(extractJson(content));
    if (suggestions.length === 0) {
      return sendError(res, {
        status: 502,
        code: 'reply_suggestion_invalid',
        message: 'La IA no pudo proponer respuestas útiles. Intenta de nuevo.',
        requestId
      });
    }
    return sendOk(res, { suggestions });
  } catch (error) {
    console.error('[ai-review-reply]', { code: error.code || 'unknown' });
    return sendError(res, {
      status: error.status || 502,
      code: error.code || 'reply_suggestion_failed',
      message: error.message || 'Could not generate reply suggestions.',
      requestId
    });
  }
}
