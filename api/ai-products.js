// Vercel Serverless Function — AI Product Description Generator
// Routes through api/lib/ai-providers.js → Cerebras → DeepSeek cascade.

import { handleCors, checkCsrf, verifyAuth, checkRateLimit, sanitizePrompt, getRequestId, sendError, sendOk, checkAiContentSafety } from './lib/auth-middleware.js';
import { aiDailyLimit } from './lib/ai-quota.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { extractStructuredProductCopy, looksLikeStructuredProductContent } from './lib/product-copy.js';
import { productDescriptionPrompt, PRODUCT_DESCRIPTION_SCHEMA } from './lib/prompts.js';
import { cleanAiText, cleanAiKeywords } from './lib/ai-copy.js';
import { normalizeGenerationCurrency } from './lib/generated-store-review.js';

export function normalizeSuggestedPrice(value, currency = 'MXN') {
  const suggestedCurrency = normalizeGenerationCurrency(currency);
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return { min: value, max: value, currency: suggestedCurrency };
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  const min = Number(value.min);
  const max = Number(value.max);

  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= 0) {
    return null;
  }

  return {
    min: Math.round(Math.min(min, max) * 100) / 100,
    max: Math.round(Math.max(min, max) * 100) / 100,
    currency: suggestedCurrency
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
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user, failClosed: true }))) return;
  // W2: premium owners get the ×5 shared quota (ai-quota is the single source).
  if (!(await checkRateLimit(req, res, {
    maxRequests: await aiDailyLimit('ai-products', user.uid),
    windowMs: 24 * 60 * 60 * 1000,
    user,
    scope: 'ai-products:daily',
    failClosed: true
  }))) return;

  try {
    const { productName, categoryName, currentDescription, industry, language = 'es', mode = 'enhance', currency } = req.body || {};

    if (!productName) {
      return sendError(res, { status: 400, code: 'missing_product_name', message: 'Product name is required', requestId });
    }
    if (typeof productName !== 'string' || productName.length > 500) {
      return sendError(res, { status: 400, code: 'product_name_too_long', message: 'Product name too long (max 500 characters)', requestId });
    }

    const safeProductName = sanitizePrompt(productName, { maxLength: 500 });
    const safeCategoryName = sanitizePrompt(categoryName, { maxLength: 200 });
    const safeDescription = sanitizePrompt(currentDescription, { maxLength: 2000 });

    const outputLanguage = ['es', 'en', 'pt'].includes(language) ? language : 'es';
    const suggestedCurrency = normalizeGenerationCurrency(currency);
    const systemPrompt = productDescriptionPrompt({ language: outputLanguage, industry: sanitizePrompt(industry, { maxLength: 100 }), currency: suggestedCurrency });
    const userMessage = (mode === 'enhance' && safeDescription)
      ? (outputLanguage === 'en'
          ? `Improve this description for "${safeProductName}" (category: ${safeCategoryName || 'General'}): "${safeDescription}"`
          : (outputLanguage === 'pt'
              ? `Melhore esta descricao do produto "${safeProductName}" (categoria: ${safeCategoryName || 'Geral'}): "${safeDescription}"`
              : `Mejora esta descripción del producto "${safeProductName}" (categoría: ${safeCategoryName || 'General'}): "${safeDescription}"`))
      : (outputLanguage === 'en'
          ? `Write a description for product "${safeProductName}" (category: ${safeCategoryName || 'General'})`
          : (outputLanguage === 'pt'
              ? `Escreva uma descricao para o produto "${safeProductName}" (categoria: ${safeCategoryName || 'Geral'})`
              : `Genera una descripción para el producto "${safeProductName}" (categoría: ${safeCategoryName || 'General'})`));

    const { content, provider, model } = await callChat({
      task: 'products',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      temperature: 0.7,
      maxTokens: 500,
      jsonSchema: PRODUCT_DESCRIPTION_SCHEMA,
      jsonMode: true,
      timeoutMs: 25_000
    });

    const parsed = extractJson(content);
    const structuredCopy = parsed || extractStructuredProductCopy(content);

    // ── Validate required fields against schema ───────────────────────────
    if (structuredCopy && cleanAiText(structuredCopy.description)) {
      const description = cleanAiText(structuredCopy.description);
      const shortDescription = cleanAiText(structuredCopy.shortDescription, 300);
      const seoKeywords = cleanAiKeywords(structuredCopy.seoKeywords);
      const safety = checkAiContentSafety([description, shortDescription, ...seoKeywords].join(' '));
      if (!safety.safe) {
        return sendError(res, { status: 422, code: 'content_policy', message: 'Generated content did not pass safety checks. Please try again with a different prompt.', requestId });
      }
      return sendOk(res, { success: true, data: {
        description,
        shortDescription,
        seoKeywords,
        suggestedPrice: normalizeSuggestedPrice(structuredCopy.suggestedPrice, suggestedCurrency)
      }, provider, model, ...(!parsed ? { parseFallback: true } : {}) });
    }

    // Graceful fallback: return the raw text as description
    if (parsed !== null || !cleanAiText(content) || cleanAiText(content) === 'null' || looksLikeStructuredProductContent(content)) {
      return sendError(res, {
        status: 502,
        code: 'product_generation_invalid',
        message: 'The generated product description was incomplete. Please try again.',
        requestId
      });
    }
    const description = cleanAiText(content);
    if (!checkAiContentSafety(description).safe) {
      return sendError(res, { status: 422, code: 'content_policy', message: 'Generated content did not pass safety checks.', requestId });
    }
    return sendOk(res, {
      success: true,
      data: {
        description,
        shortDescription: '',
        seoKeywords: [],
        suggestedPrice: null
      },
      provider,
      model,
      parseFallback: true
    });
  } catch (err) {
    console.error('AI Products error:', err.message);
    return sendError(res, { status: 502, code: 'product_generation_failed', message: 'Failed to generate product description', requestId });
  }
}
