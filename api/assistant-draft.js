// Vercel Serverless Function — one-click AI draft of a store's assistant persona.
// Reads the merchant's own store data (catalog, shipping, hours, contacts) and
// proposes {name, tone, greeting, instructions}. The merchant reviews and saves
// it through the normal store settings form; nothing is written by this route.
// Routes through api/lib/ai-providers.js → configured provider cascade.

import {
  handleCors,
  checkCsrf,
  verifyAuth,
  checkRateLimit,
  sanitizePrompt,
  getFirestoreDb,
  getRequestId,
  sendError,
  sendOk
} from './lib/auth-middleware.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { assistantDraftPrompt, assistantDraftUserMessage, ASSISTANT_DRAFT_SCHEMA, STORE_ASSISTANT_TONES } from './lib/prompts.js';

function stripControlChars(value) {
  return Array.from(String(value ?? ''))
    .filter((character) => {
      const code = character.codePointAt(0);
      return code === 10 || (code >= 32 && code !== 127);
    })
    .join('');
}

function cleanSingleLine(value, maxLength) {
  return stripControlChars(value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

/** Clamp the model draft to the exact shape the settings form and chatbot accept. */
export function sanitizeAssistantDraft(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const name = cleanSingleLine(value.name, 40);
  const greeting = cleanSingleLine(value.greeting, 200);
  const tone = STORE_ASSISTANT_TONES.includes(value.tone) ? value.tone : 'friendly';
  const instructions = stripControlChars(value.instructions)
    .split('\n')
    .map((line) => cleanSingleLine(line, 200))
    .filter(Boolean)
    .slice(0, 12)
    .join('\n')
    .slice(0, 1000);
  if (!name && !greeting && !instructions) return null;
  return { name, tone, greeting, instructions };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');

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
    scope: 'assistant-draft:daily',
    failClosed: true
  }))) return;

  const { storeId, language } = req.body || {};
  if (!storeId || typeof storeId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(storeId)) {
    return sendError(res, { status: 400, code: 'invalid_store_id', message: 'Store ID is required', requestId });
  }
  const lang = ['es', 'en', 'pt'].includes(language) ? language : 'es';

  try {
    const db = getFirestoreDb();
    const [storeSnap, productsSnap] = await Promise.all([
      db.collection('stores').doc(storeId).get(),
      db.collection('products').where('storeId', '==', storeId).limit(12).get()
    ]);
    if (!storeSnap.exists) {
      return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }
    const store = storeSnap.data() || {};
    const ownerId = String(store.userId || store.ownerId || '');
    if (!ownerId || ownerId !== user.uid) {
      return sendError(res, { status: 403, code: 'forbidden', message: 'You do not own this store', requestId });
    }

    const products = (productsSnap.docs || [])
      .map((doc) => doc.data() || {})
      .filter((product) => product.available !== false && typeof product.name === 'string')
      .slice(0, 10)
      .map((product) => ({
        name: sanitizePrompt(product.name, { maxLength: 80 }),
        price: Number.isFinite(Number(product.price)) ? Number(product.price) : null
      }));

    const facts = {
      name: sanitizePrompt(store.name, { maxLength: 120 }),
      description: sanitizePrompt(store.description, { maxLength: 400 }),
      storeType: store.storeType === 'menu' ? 'menu' : 'store',
      currency: sanitizePrompt(store.currency || 'MXN', { maxLength: 3 }).toUpperCase(),
      industry: sanitizePrompt(store.industry, { maxLength: 100 }),
      hours: sanitizePrompt(store.businessHours || store.hours, { maxLength: 300 }) || null,
      phone: sanitizePrompt(store.phone, { maxLength: 60 }) || null,
      address: sanitizePrompt(store.address, { maxLength: 300 }) || null,
      website: sanitizePrompt(store.website, { maxLength: 300 }) || null,
      shipping: (store.shipping && typeof store.shipping === 'object') ? {
        enabled: store.shipping.enabled === true,
        flatRate: Number.isFinite(Number(store.shipping.flatRate)) ? Number(store.shipping.flatRate) : null,
        freeShippingThreshold: Number.isFinite(Number(store.shipping.freeShippingThreshold)) ? Number(store.shipping.freeShippingThreshold) : null,
        pickupEnabled: store.shipping.pickupEnabled === true
      } : null,
      paymentLinks: {
        paypal: typeof store.paypalMeLink === 'string' && store.paypalMeLink ? true : null,
        mercadoPago: typeof store.mercadoPagoLink === 'string' && store.mercadoPagoLink ? true : null
      },
      categories: (Array.isArray(store.keywords) ? store.keywords.slice(0, 8) : []).map((k) => sanitizePrompt(k, { maxLength: 40 })).filter(Boolean),
      products
    };

    const result = await callChat({
      task: 'assistant-draft',
      messages: [
        { role: 'system', content: assistantDraftPrompt({ language: lang, storeType: facts.storeType }) },
        { role: 'user', content: assistantDraftUserMessage(JSON.stringify(facts)) }
      ],
      temperature: 0.8,
      maxTokens: 700,
      jsonMode: true,
      jsonSchema: ASSISTANT_DRAFT_SCHEMA,
      timeoutMs: 20_000
    });

    const draft = sanitizeAssistantDraft(extractJson(result.content) || {});
    if (!draft) {
      return sendError(res, { status: 502, code: 'draft_unparseable', message: 'The drafted assistant configuration was unusable; try again', requestId });
    }
    console.info('[assistant-draft]', JSON.stringify({ requestId, storeId, provider: result.provider, model: result.model, outcome: 'drafted' }));
    return sendOk(res, { assistant: draft, provider: result.provider, model: result.model });
  } catch (error) {
    console.error('[assistant-draft] failed:', error.message);
    return sendError(res, { status: 502, code: 'draft_failed', message: 'Could not draft the assistant configuration', requestId });
  }
}
