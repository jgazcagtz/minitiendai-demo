// Vercel Serverless Function — StoreCraft AI one-shot store generator
// Routes through api/lib/ai-providers.js → Cerebras → GLM → DeepSeek cascade.
/* Quick-mode full store generation. The wizard's conversational steps stream
 * through /api/ai-wizard; this endpoint always answers with classic JSON. */

import { handleCors, checkCsrf, verifyAuth, checkRateLimit, sanitizePrompt, getRequestId, sendError, sendOk, checkAiContentSafety } from './lib/auth-middleware.js';
import { callChat, extractJson } from './lib/ai-providers.js';
import { checkStoreLimit } from './lib/store-limits.js';
import { trackGenerationUsage } from './lib/generation-usage.js';
import { generateStorePrompt } from './lib/prompts.js';
import {
  generationContextPrompt,
  normalizeGenerationContext
} from './lib/store-generation-contract.js';
import { finalizeGeneratedStorePackage } from './lib/generated-store-review.js';
import { enrichProductsWithPhotos } from './lib/product-images.js';
import { buildExternalSourceBlock } from './lib/store-enrichment.js';


export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  // Anonymous visitors reach this endpoint from the pre-auth StoreCraft modal
  // (missing or invalid token). Meter those attempts per IP; signed-in
  // merchants keep the per-user bucket below.
  const user = await verifyAuth(req, res, { required: false });
  if (!user) {
    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, failClosed: true }))) return;
    return sendError(res, { status: 401, code: 'auth_required', message: 'Authentication required', requestId });
  }
  if (!(await checkRateLimit(req, res, { maxRequests: 15, windowMs: 60_000, user, failClosed: true }))) return;
  // Full store generations are the most expensive AI operation: cap them per
  // account per day so throwaway signups cannot farm provider spend.
  if (!(await checkRateLimit(req, res, {
    maxRequests: 40,
    windowMs: 24 * 60 * 60 * 1000,
    user,
    scope: 'generate-store:daily',
    failClosed: true
  }))) return;

  try {
    const { prompt, language = 'es', storeType = 'store', context = {} } = req.body || {};
    const generationContext = normalizeGenerationContext(context, { language, storeType });
    const outputLanguage = generationContext.sourceLocale;

    // ── Server-side store-limit enforcement ────────────────────────────────
    const limitCheck = await checkStoreLimit(user.uid, generationContext.storeType, { isAdmin: user.admin === true });
    if (!limitCheck.allowed) {
      return sendError(res, {
        status: 403,
        code: 'store_limit_reached',
        message: limitCheck.message,
        requestId
      });
    }

    if (!prompt) {
      return sendError(res, { status: 400, code: 'missing_prompt', message: 'Prompt is required', requestId });
    }
    if (typeof prompt !== 'string' || prompt.length > 5000) {
      return sendError(res, { status: 400, code: 'prompt_too_long', message: 'Prompt too long (max 5000 characters)', requestId });
    }

    const safePrompt = sanitizePrompt(prompt);
    const safeContext = {
      ...generationContext,
      storeName: sanitizePrompt(generationContext.storeName || '', { maxLength: 100 }),
      storeDescription: sanitizePrompt(generationContext.storeDescription || '', { maxLength: 1200 }),
      industry: sanitizePrompt(generationContext.industry || '', { maxLength: 100 })
    };
    const storeTypeText = outputLanguage === 'pt'
      ? (generationContext.storeType === 'menu' ? 'cardapio digital' : 'loja online')
      : (outputLanguage === 'es'
          ? (generationContext.storeType === 'menu' ? 'menú digital' : 'tienda en línea')
          : (generationContext.storeType === 'menu' ? 'digital menu' : 'online store'));
    // Single shared generation prompt (limits + fact rules + design guide
    // live in api/lib/prompts.js so quick mode and the wizard final step
    // always enforce the same quality bar.
    const systemPrompt = generateStorePrompt({
      language: outputLanguage,
      storeType: generationContext.storeType,
      currency: generationContext.currency
    });


    // FUENTE EXTERNA: best-effort extraction of the first public URL in the
    // merchant brief, scraped only through the approved reader hosts. Fail-open
    // — '' simply omits the block and generation proceeds unchanged.
    const externalSourceBlock = await buildExternalSourceBlock(prompt);

    const contextText = generationContextPrompt(safeContext);
    const externalBlockText = externalSourceBlock ? `${externalSourceBlock}\n` : '';
    const userPrompt = outputLanguage === 'pt'
      ? `Crie um ${storeTypeText} completo para o negocio do usuario. Nao responda sobre MiniTiendAI nem sobre a plataforma; gere a loja ou cardapio solicitado.\n${contextText ? `${contextText}\n` : ''}${externalBlockText}Solicitacao: ${safePrompt}`
      : (outputLanguage === 'es'
          ? `Crea un ${storeTypeText} completo para el negocio del usuario. No respondas sobre MiniTiendAI ni sobre la plataforma; genera la tienda o menú solicitado.\n${contextText ? `${contextText}\n` : ''}${externalBlockText}Solicitud: ${safePrompt}`
          : `Create a complete ${storeTypeText} for the user's business. Do not answer about MiniTiendAI or the platform; generate the requested store or menu.\n${contextText ? `${contextText}\n` : ''}${externalBlockText}Request: ${safePrompt}`);

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ];

    // ── Classic JSON path ───────────────────────────────────────────────
    // A former SSE branch lived here; no production client ever requested it
    // (both the wizard and quick mode consume JSON), and it offered a single
    // "generating" status frame around a non-streaming call — removed 2026-10.
    const { content, provider, model } = await callChat({
      task: 'generate_store',
      messages,
      temperature: 0.7,
      maxTokens: 8000,
      jsonMode: true,
      timeoutMs: 48_000
    });

    const storeData = await validateAndPrepareGeneratedStore(content, safeContext, generationContext);
    // Shared usage counter (api/lib/generation-usage.js) — the wizard's final
    // step counts the same ~8k-token generation through the same helper.
    await trackGenerationUsage(user.uid);

    return sendOk(res, {
      success: true,
      data: storeData,
      language: outputLanguage,
      provider,
      model
    });
  } catch (error) {
    if (error.status) {
      return sendError(res, { status: error.status, code: error.code, message: error.message, requestId });
    }
    console.error('Error generating store:', error.message);
    return sendError(res, { status: 502, code: error.code || 'internal_error', message: 'Failed to generate store', requestId });
  }
}

// Shared finalization for both response modes: structure checks, safety,
// sanitization, factual-grounding provenance and image enrichment. Throws
// Error objects carrying `status`/`code` shaped for sendError.
async function validateAndPrepareGeneratedStore(content, safeContext, generationContext) {
  const storeData = extractJson(content);
  let finalized;
  try {
    finalized = finalizeGeneratedStorePackage(storeData, safeContext, { minProducts: 4 });
  } catch (error) {
    console.error('Invalid store structure from AI:', error.generationCode);
    const status = error.generationCode === 'ai_too_few_products' ? 502 : 502;
    const wrapped = new Error(error.generationCode === 'ai_too_few_products'
      ? 'AI generated too few products'
      : 'Invalid store structure from AI');
    wrapped.status = status;
    wrapped.code = error.generationCode;
    throw wrapped;
  }

  const merchandisingText = finalized.store.merchandising
    ? [
        finalized.store.merchandising.heroHeadline,
        finalized.store.merchandising.heroSubheadline,
        finalized.store.merchandising.announcement,
        ...(Array.isArray(finalized.store.merchandising.trustBadges) ? finalized.store.merchandising.trustBadges : [])
      ].filter(Boolean).join(' ')
    : '';
  const storeText = [finalized.store.name, finalized.store.description, merchandisingText].filter(Boolean).join(' ');
  const productTexts = finalized.products.map(function(p) { return [p.name, p.description].filter(Boolean).join(' '); }).join(' ');
  const safety = checkAiContentSafety(storeText + ' ' + productTexts);
  if (!safety.safe) {
    const wrapped = new Error('Generated content did not pass safety checks. Please try with a different business description.');
    wrapped.status = 422;
    wrapped.code = 'content_policy';
    throw wrapped;
  }

  finalized.products = await enrichProductsWithPhotos(finalized.products, finalized.categories, {
    storeType: generationContext.storeType,
    industry: finalized.store.industry,
    timeoutMs: 2800,
    replaceExisting: true
  });
  return finalized;
}
