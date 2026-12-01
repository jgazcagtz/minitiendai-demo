// Vercel Serverless Function — AI Marketing Content Generator
// Routes through api/lib/ai-providers.js → Cerebras → DeepSeek cascade.

import { handleCors, checkCsrf, verifyAuth, checkRateLimit, sanitizePrompt, getFirestoreDb, getRequestId, sendError, sendOk, checkAiContentSafety } from './lib/auth-middleware.js';
import { aiDailyLimit } from './lib/ai-quota.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { marketingPrompt, MARKETING_SCHEMAS } from './lib/prompts.js';
import { cleanAiText, cleanAiKeywords, isAiObject } from './lib/ai-copy.js';

const VALID_CONTENT_TYPES = ['social_post', 'product_highlight', 'promotion', 'story'];

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 15, windowMs: 60_000, user, failClosed: true }))) return;
  // W2: premium owners get the ×5 shared quota (ai-quota is the single source).
  if (!(await checkRateLimit(req, res, {
    maxRequests: await aiDailyLimit('ai-marketing', user.uid),
    windowMs: 24 * 60 * 60 * 1000,
    user,
    scope: 'ai-marketing:daily',
    failClosed: true
  }))) return;

  try {
    const { storeId, contentType, context = '', language = 'es' } = req.body || {};

    // ── Validate inputs ────────────────────────────────────────────────────
    if (!storeId || typeof storeId !== 'string') {
      return sendError(res, { status: 400, code: 'missing_store_id', message: 'Store ID is required', requestId });
    }
    if (!contentType || !VALID_CONTENT_TYPES.includes(contentType)) {
      return sendError(res, {
        status: 400,
        code: 'invalid_content_type',
        message: `contentType must be one of: ${VALID_CONTENT_TYPES.join(', ')}`,
        requestId
      });
    }

    // ── Fetch store data + top products from Firestore ─────────────────────
    const db = getFirestoreDb();
    const storeSnap = await db.collection('stores').doc(storeId).get();

    if (!storeSnap.exists) {
      return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }

    const store = storeSnap.data();

    // Verify the authenticated user owns the store
    if (store.userId !== user.uid) {
      return sendError(res, { status: 403, code: 'forbidden', message: 'You do not own this store', requestId });
    }

    // Get top 5 products for context (top-level collection, not subcollection)
    const productsSnap = await db.collection('products')
      .where('storeId', '==', storeId)
      .orderBy('createdAt', 'desc')
      .limit(5)
      .get();

    const topProducts = productsSnap.docs.map(d => {
      const p = d.data();
      const price = p.price !== null && p.price !== undefined && p.price !== '' ? Number(p.price) : NaN;
      return { name: p.name || '', price: Number.isFinite(price) && price >= 0 ? price : null };
    });

    // ── Build prompt ───────────────────────────────────────────────────────
    const safeStoreName = sanitizePrompt(store.name, { maxLength: 500 });
    const safeDescription = sanitizePrompt(store.description, { maxLength: 2000 });
    const safeIndustry = sanitizePrompt(store.industry, { maxLength: 200 });
    const safeContext = sanitizePrompt(context, { maxLength: 1000 });

    const currency = /^[A-Z]{3}$/.test(String(store.currency || 'MXN').toUpperCase()) ? String(store.currency || 'MXN').toUpperCase() : 'MXN';
    const productList = topProducts
      .map(p => `${sanitizePrompt(p.name, { maxLength: 120 })}${p.price === null ? '' : ` (${p.price} ${currency})`}`)
      .join(', ');

    const outputLanguage = ['es', 'en', 'pt'].includes(language) ? language : 'es';
    const systemMsg = marketingPrompt({ contentType, language: outputLanguage });

    const userParts = [
      outputLanguage === 'en' ? 'Store' : (outputLanguage === 'pt' ? 'Loja' : 'Tienda'),
      `: ${safeStoreName}`,
      `\n${outputLanguage === 'en' ? 'Description' : (outputLanguage === 'pt' ? 'Descricao' : 'Descripcion')}: ${safeDescription || 'n/a'}`,
      `\n${outputLanguage === 'en' ? 'Industry' : (outputLanguage === 'pt' ? 'Setor' : 'Industria')}: ${safeIndustry || (outputLanguage === 'pt' ? 'Geral' : 'General')}`,
      `\n${outputLanguage === 'en' ? 'Top products' : (outputLanguage === 'pt' ? 'Produtos destacados' : 'Productos destacados')}: ${productList || 'n/a'}`
    ];
    if (safeContext) {
      userParts.push(`\n${outputLanguage === 'en' ? 'Additional context' : (outputLanguage === 'pt' ? 'Contexto adicional' : 'Contexto adicional')}: ${safeContext}`);
    }
    const userMessage = userParts.join('');

    const schema = MARKETING_SCHEMAS[contentType];

    // ── Call AI (non-streaming) ────────────────────────────────────────────
    const { content, provider, model } = await callChat({
      task: 'marketing',
      messages: [
        { role: 'system', content: systemMsg },
        { role: 'user', content: userMessage }
      ],
      temperature: 0.8,
      maxTokens: 1000,
      jsonSchema: schema,
      jsonMode: true,
      timeoutMs: 25_000
    });

    const parsed = extractJson(content);

    if (isAiObject(parsed)) {
      const normalized = {};
      for (const [key, property] of Object.entries(schema.schema.properties)) {
        normalized[key] = property.type === 'array'
          ? cleanAiKeywords(parsed[key], 10)
          : cleanAiText(parsed[key], key === 'twitter' ? 280 : 3000);
      }
      const items = formatContentItems(contentType, normalized).filter(item => item.text);
      if (!items.length) {
        return sendError(res, { status: 502, code: 'marketing_generation_failed', message: 'The generated marketing content was incomplete. Please try again.', requestId });
      }
      const textToCheck = items.map(item => item.text).join(' ');
      const safety = checkAiContentSafety(textToCheck);
      if (!safety.safe) {
        return sendError(res, { status: 422, code: 'content_policy', message: 'Generated content did not pass safety checks.', requestId });
      }
      return sendOk(res, { success: true, content: items, contentType, raw: normalized, provider, model });
    }

    // Fallback: return raw text as a single item
    const text = cleanAiText(content, 3000);
    if (parsed !== null || !text || text === 'null' || text.startsWith('[') || text.startsWith('{') || text.startsWith('```')) {
      return sendError(res, { status: 502, code: 'marketing_generation_failed', message: 'The generated marketing content was incomplete. Please try again.', requestId });
    }
    if (!checkAiContentSafety(text).safe) {
      return sendError(res, { status: 422, code: 'content_policy', message: 'Generated content did not pass safety checks.', requestId });
    }
    return sendOk(res, {
      success: true,
      content: [{ label: 'Contenido generado', text }],
      contentType,
      provider,
      model,
      parseFallback: true
    });
  } catch (err) {
    console.error('AI Marketing error:', err.message);
    return sendError(res, { status: 502, code: 'marketing_generation_failed', message: 'Failed to generate marketing content', requestId });
  }
}

/**
 * Normalize parsed AI output into an array of { label, text } for the client.
 */
function formatContentItems(contentType, parsed) {
  switch (contentType) {
    case 'social_post':
      return [
        { label: 'Instagram', text: parsed.instagram || '', icon: 'fab fa-instagram' },
        { label: 'Facebook', text: parsed.facebook || '', icon: 'fab fa-facebook' },
        { label: 'Twitter / X', text: parsed.twitter || '', icon: 'fab fa-x-twitter' }
      ];
    case 'product_highlight':
      return [
        { label: 'Version corta', text: parsed.shortVersion || '' },
        { label: 'Version completa', text: parsed.longVersion || '' },
        { label: 'Hashtags', text: (parsed.hashtags || []).map(h => h.startsWith('#') ? h : `#${h}`).join('  ') }
      ];
    case 'promotion':
      return [
        { label: 'Titular', text: parsed.headline || '' },
        { label: 'SMS / WhatsApp', text: parsed.shortVersion || '' },
        { label: 'Email / Redes', text: parsed.longVersion || '' },
        { label: 'Llamado a la accion', text: parsed.callToAction || '' }
      ];
    case 'story':
      return [
        { label: 'Historia de marca', text: parsed.story || '' },
        { label: 'Tagline', text: parsed.tagline || '' }
      ];
    default:
      return [{ label: 'Contenido', text: JSON.stringify(parsed) }];
  }
}
