// Vercel Serverless Function — AI SEO & Marketing Copy Generator
// Routes through api/lib/ai-providers.js → Cerebras → DeepSeek cascade.

import { handleCors, checkCsrf, verifyAuth, checkRateLimit, sanitizePrompt, getRequestId, sendError, sendOk, checkAiContentSafety } from './lib/auth-middleware.js';
import { aiDailyLimit } from './lib/ai-quota.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { seoPrompt, SEO_SCHEMA } from './lib/prompts.js';
import { cleanAiText, cleanAiKeywords, isAiObject } from './lib/ai-copy.js';

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60_000, user, failClosed: true }))) return;
  // W2: premium owners get the ×5 shared quota (ai-quota is the single source).
  if (!(await checkRateLimit(req, res, {
    maxRequests: await aiDailyLimit('ai-seo', user.uid),
    windowMs: 24 * 60 * 60 * 1000,
    user,
    scope: 'ai-seo:daily',
    failClosed: true
  }))) return;

  try {
    const { storeName, storeDescription, industry, products, categories, language = 'es' } = req.body || {};

    if (!storeName) {
      return sendError(res, { status: 400, code: 'missing_store_name', message: 'Store name is required', requestId });
    }
    if (typeof storeName !== 'string' || storeName.length > 500) {
      return sendError(res, { status: 400, code: 'store_name_too_long', message: 'Store name too long (max 500 characters)', requestId });
    }

    const productList = Array.isArray(products)
        ? products.slice(0, 10).map(p => sanitizePrompt(p?.name, { maxLength: 120 })).join(', ')
        : '';
    const categoryList = Array.isArray(categories)
        ? categories.slice(0, 20).map(c => sanitizePrompt(c?.name, { maxLength: 120 })).join(', ')
        : '';
    const safeStoreName = sanitizePrompt(storeName, { maxLength: 500 });
    const safeStoreDescription = sanitizePrompt(storeDescription, { maxLength: 2000 });
    const safeIndustry = sanitizePrompt(industry, { maxLength: 200 });

    const outputLanguage = ['es', 'en', 'pt'].includes(language) ? language : 'es';
    const systemPrompt = seoPrompt({ language: outputLanguage });
    const userMessage = outputLanguage === 'en'
      ? `Store: ${safeStoreName}\nDescription: ${safeStoreDescription || 'n/a'}\nIndustry: ${safeIndustry || 'General'}\nProducts sample: ${productList || 'n/a'}\nCategories sample: ${categoryList || 'n/a'}`
      : (outputLanguage === 'pt'
          ? `Loja: ${safeStoreName}\nDescricao: ${safeStoreDescription || 'n/a'}\nSetor: ${safeIndustry || 'Geral'}\nProdutos de exemplo: ${productList || 'n/a'}\nCategorias de exemplo: ${categoryList || 'n/a'}`
          : `Tienda: ${safeStoreName}\nDescripción: ${safeStoreDescription || 'n/a'}\nIndustria: ${safeIndustry || 'General'}\nProductos muestra: ${productList || 'n/a'}\nCategorías muestra: ${categoryList || 'n/a'}`);

    const { content, provider, model } = await callChat({
      task: 'seo',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      temperature: 0.7,
      maxTokens: 700,
      jsonSchema: SEO_SCHEMA,
      jsonMode: true,
      timeoutMs: 25_000
    });

    const parsed = extractJson(content);
    if (isAiObject(parsed)) {
      // Back-compat field names for existing clients
      const data = {
        metaTitle: cleanAiText(parsed.seoTitle, 60) || cleanAiText(parsed.metaTitle, 60),
        metaDescription: cleanAiText(parsed.metaDescription, 160),
        keywords: cleanAiKeywords(parsed.keywords),
        storeSlogan: cleanAiText(parsed.slogan, 200) || cleanAiText(parsed.storeSlogan, 200),
        socialBio: cleanAiText(parsed.socialBio, 500),
        instagramBio: cleanAiText(parsed.socialBio, 500) || cleanAiText(parsed.instagramBio, 500),
        whatsappWelcome: cleanAiText(parsed.marketingCopy, 2000) || cleanAiText(parsed.whatsappWelcome, 2000)
      };
      const outputText = Object.values(data).flat().filter(Boolean).join(' ');
      if (outputText) {
        if (!checkAiContentSafety(outputText).safe) {
          return sendError(res, { status: 422, code: 'content_policy', message: 'Generated content did not pass safety checks.', requestId });
        }
        // Preserve the documented canonical fields alongside existing aliases.
        data.seoTitle = data.metaTitle;
        data.slogan = data.storeSlogan;
        data.marketingCopy = data.whatsappWelcome;
        return sendOk(res, { success: true, data, provider, model });
      }
    }

    return sendError(res, {
      status: 502, code: 'seo_generation_failed',
      message: 'The generated SEO content was incomplete. Please try again.', requestId
    });
  } catch (err) {
    console.error('AI SEO error:', err.message);
    return sendError(res, { status: 502, code: 'seo_generation_failed', message: 'Failed to generate SEO content', requestId });
  }
}
