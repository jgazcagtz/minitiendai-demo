// Vercel Serverless Function — AI coupon suggestion (W5, premium-only).
//
// Proposes ONE coupon {code, discountType, discountValue, minOrder, motive}
// from the store's catalog context. It NEVER saves anything: the merchant
// previews and edits the suggestion, then saves through the existing coupon
// form (the same client path free stores use). Money-adjacent coupon
// validation stays fail-closed at checkout (/api/coupons/validate), untouched.
import {
  checkAiContentSafety, checkCsrf, checkRateLimit, getFirestoreDb,
  getRequestId, handleCors, sanitizePrompt, sendError, sendOk, verifyAuth
} from './lib/auth-middleware.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { requirePremiumStore } from './lib/premium.js';

const CODE_PATTERN = /^[A-Z0-9]{2,30}$/;
const AI_TIMEOUT_MS = 20_000;

export function sanitizeCouponSuggestion(raw, { existingCodes = [] } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const code = String(raw.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
  const discountType = raw.discountType === 'fixed' ? 'fixed' : raw.discountType === 'percentage' ? 'percentage' : null;
  const value = Number(raw.discountValue);
  const minOrder = Number(raw.minOrder);
  const maxUses = Number(raw.maxUses);
  if (!CODE_PATTERN.test(code) || existingCodes.includes(code)) return null;
  if (discountType === 'percentage') {
    if (!Number.isFinite(value) || value < 5 || value > 70 || !Number.isInteger(value)) return null;
  } else if (discountType === 'fixed') {
    if (!Number.isFinite(value) || value < 1 || value > 5000) return null;
  } else {
    return null;
  }
  const suggestion = { code, discountType, discountValue: value };
  if (Number.isFinite(minOrder) && minOrder >= 0 && minOrder <= 100000) suggestion.minOrder = Math.round(minOrder * 100) / 100;
  if (Number.isFinite(maxUses) && Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 1000) suggestion.maxUses = maxUses;
  const motive = sanitizePrompt(String(raw.motive || ''), { maxLength: 280 }).replace(/<[^>]*>/g, '').trim();
  if (motive) suggestion.motive = motive.slice(0, 280);
  return suggestion;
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
  if (!(await checkRateLimit(req, res, { maxRequests: 5, windowMs: 60_000, user, failClosed: true }))) return;
  if (!(await checkRateLimit(req, res, {
    maxRequests: 20,
    windowMs: 24 * 60 * 60 * 1000,
    user,
    scope: 'ai-coupon:daily',
    failClosed: true
  }))) return;

  try {
    const { storeId, motive = '' } = req.body || {};
    const db = getFirestoreDb();
    // W5: AI coupon generation is a Premium capability. The gate also binds
    // ownership — the store read doubles as the gate's store fetch.
    const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db });
    if (!gate) return;
    const store = gate.store;

    const existing = await db.collection('stores').doc(storeId)
      .collection('coupons').limit(100).get();
    const existingCodes = existing.docs
      .map(doc => String(doc.data()?.code || '').toUpperCase())
      .filter(Boolean);

    const safeMotive = sanitizePrompt(motive, { maxLength: 300 });
    const catalogHint = sanitizePrompt([
      store.industry ? `Industria: ${store.industry}` : '',
      store.name ? `Negocio: ${store.name}` : '',
      safeMotive ? `Motivo del descuento: ${safeMotive}` : ''
    ].filter(Boolean).join('. '), { maxLength: 400 });

    if (!checkAiContentSafety(catalogHint).safe) {
      return sendError(res, { status: 400, code: 'unsafe_content', message: 'Content cannot be processed', requestId });
    }

    const { content } = await callChat({
      task: 'marketing',
      messages: [
        {
          role: 'system',
          content: 'Eres un asistente de promociones para pequeños negocios mexicanos. Devuelve EXCLUSIVAMENTE un JSON válido con esta forma: {"code":"LETRAS Y NÚMEROS 2-30 CHARS","discountType":"percentage"|"fixed","discountValue":número,"minOrder":número opcional en pesos,"maxUses":entero opcional,"motive":"frase corta en el idioma del negocio"}. El código debe ser fácil de escribir y memorizar, en MAYÚSCULAS, sin espacios ni guiones. Para percentage usa enteros entre 5 y 70. Para fixed usa un monto en MXN entre 1 y 5000. Un descuento agresivo necesita un pedido mínimo razonable. No inventes fechas.'
        },
        { role: 'user', content: `Propón un cupón para este negocio: ${catalogHint || 'negocio local mexicano'}. Evita estos códigos ya existentes: ${existingCodes.slice(0, 50).join(', ') || 'ninguno'}.` }
      ],
      temperature: 0.7, maxTokens: 300, jsonMode: true, timeoutMs: AI_TIMEOUT_MS
    });

    const parsed = extractJson(content);
    const suggestion = sanitizeCouponSuggestion(parsed, { existingCodes });
    if (!suggestion) {
      return sendError(res, {
        status: 502,
        code: 'coupon_suggestion_invalid',
        message: 'La IA no propuso un cupón válido. Intenta de nuevo.',
        requestId
      });
    }
    return sendOk(res, { suggestion });
  } catch (error) {
    console.error('[ai-coupon]', { code: error.code || 'unknown' });
    return sendError(res, {
      status: error.status || 502,
      code: error.code || 'coupon_suggestion_failed',
      message: error.message || 'Could not generate the coupon suggestion.',
      requestId
    });
  }
}
