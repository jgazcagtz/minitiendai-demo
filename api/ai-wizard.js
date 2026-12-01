// Vercel Serverless Function — StoreCraft AI Wizard
// Multi-turn conversational store builder. Conversational steps 1–3 support
// Server-Sent Events streaming; the final generation step (step 4) returns
// structured JSON so the client can render a preview.

import { handleCors, checkCsrf, verifyAuth, checkRateLimit, sanitizePrompt, getRequestId, sendError, sendOk, checkAiContentSafety } from './lib/auth-middleware.js';
import { aiDailyLimit } from './lib/ai-quota.js';
import { callChat, pipeSSEToResponse, extractJson } from './lib/ai-providers.js';
import { STORE_SCHEMA, generateStorePrompt } from './lib/prompts.js';
import { checkStoreLimit } from './lib/store-limits.js';
import { DESIGN_PRESET_IDS, THEME_IDS } from './lib/store-design.js';
import {
    generationContextPrompt,
    normalizeGenerationContext
} from './lib/store-generation-contract.js';
import { finalizeGeneratedStorePackage } from './lib/generated-store-review.js';
import { enrichProductsWithPhotos } from './lib/product-images.js';
import { buildExternalSourceBlock } from './lib/store-enrichment.js';
import { trackGenerationUsage } from './lib/generation-usage.js';
import { isStreamRequested } from './lib/request-url.js';

// Conversation-history budget (audit: the old slice(-20) x 5000 chars let a
// client send ~100k chars of history into the final step — the most expensive
// call in the product). The dashboard assistant already enforces a 6000-char
// total; the wizard gets 12k because its turns legitimately carry more copy.
export const WIZARD_HISTORY_LIMITS = Object.freeze({
    maxMessages: 20,
    maxMessageChars: 5000,
    maxTotalChars: 12_000
});

/**
 * Sanitize the client-supplied conversation history and enforce the total
 * character budget, dropping the OLDEST entries first so the most recent
 * conversational context always survives. Pure so tests can pin the budget.
 */
export function buildWizardHistory(conversationHistory, limits = WIZARD_HISTORY_LIMITS) {
    const entries = (Array.isArray(conversationHistory) ? conversationHistory : [])
        .slice(-limits.maxMessages)
        .map(m => ({
            role: m?.role === 'assistant' ? 'assistant' : 'user',
            content: sanitizePrompt(m?.content, { maxLength: limits.maxMessageChars })
        }))
        .filter(m => m.content);
    let totalChars = 0;
    const kept = [];
    for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (totalChars + entry.content.length > limits.maxTotalChars) break;
        totalChars += entry.content.length;
        kept.unshift(entry);
    }
    return kept;
}

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (!checkCsrf(req, res)) return;
    const requestId = getRequestId(req, res);

    if (req.method !== 'POST') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    // Anonymous wizard attempts (pre-auth StoreCraft flow: missing or invalid
    // token) are metered per IP; authenticated users keep the per-user bucket.
    const user = await verifyAuth(req, res, { required: false });
    if (!user) {
        if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, failClosed: true }))) return;
        return sendError(res, { status: 401, code: 'auth_required', message: 'Authentication required', requestId });
    }
    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, user, failClosed: true }))) return;
    // Daily ceiling: free accounts must not be able to farm provider spend at
    // the minute limit around the clock. Wizard steps stay far below this.
    // W2: premium owners get the ×5 shared quota (ai-quota is the single source).
    if (!(await checkRateLimit(req, res, {
        maxRequests: await aiDailyLimit('ai-wizard', user.uid),
        windowMs: 24 * 60 * 60 * 1000,
        user,
        scope: 'ai-wizard:daily',
        failClosed: true
    }))) return;

    try {
        const {
            step = 1,
            userInput = '',
            conversationHistory = [],
            storeType = 'store',
            language = 'es',
            stream = false,
            context = {}
        } = req.body || {};
        if (!Number.isInteger(step) || step < 1 || step > 4) {
            return sendError(res, { status: 400, code: 'invalid_wizard_step', message: 'Wizard step must be an integer from 1 to 4.', requestId });
        }
        if (typeof userInput !== 'string') {
            return sendError(res, { status: 400, code: 'invalid_wizard_input', message: 'Wizard input must be text.', requestId });
        }
        const generationContext = normalizeGenerationContext(context, { language, storeType });

        // ── Server-side store-limit enforcement ────────────────────────────
        // Check on the first wizard step (early rejection) and on the final
        // generation step (guard against race conditions / client tampering).
        if (step === 1 || step >= 4) {
            const limitCheck = await checkStoreLimit(user.uid, generationContext.storeType, { isAdmin: user.admin === true });
            if (!limitCheck.allowed) {
                return sendError(res, {
                    status: 403,
                    code: 'store_limit_reached',
                    message: limitCheck.message,
                    requestId
                });
            }
        }

        if (typeof userInput === 'string' && userInput.length > 5000) {
            return sendError(res, { status: 400, code: 'input_too_long', message: 'Input too long (max 5000 characters)', requestId });
        }

        const safeUserInput = sanitizePrompt(userInput);

        const safeHistory = buildWizardHistory(conversationHistory);

        const systemPrompt = buildWizardSystemPrompt(step, generationContext.storeType, generationContext.sourceLocale, generationContext);

        const isFinalStep = step >= 4;
        // FUENTE EXTERNA (final step only): best-effort extraction of the first
        // public URL in the merchant brief fields, scraped only through the
        // approved reader hosts. Fail-open — '' omits the block entirely.
        const externalSourceBlock = isFinalStep
            ? await buildExternalSourceBlock([userInput, generationContext.storeDescription].filter(Boolean).join('\n'))
            : '';

        // The block rides on the final user message; the echoed
        // conversationHistory keeps the raw user input so the client never
        // re-sends the (cacheable) extraction on later turns.
        const finalUserContent = safeUserInput
            ? (externalSourceBlock ? `${safeUserInput}\n${externalSourceBlock}` : safeUserInput)
            : externalSourceBlock;

        const messages = [
            { role: 'system', content: systemPrompt },
            ...safeHistory,
            ...(finalUserContent ? [{ role: 'user', content: finalUserContent }] : [])
        ];

        const maxTokens = isFinalStep ? 8000 : 1000;
        const temperature = isFinalStep ? 0.7 : 0.8;
        const task = isFinalStep ? 'wizard_final' : 'wizard_conv';

        // ── Streaming path (only for conversational steps 1–3) ──────────────
        if (!isFinalStep && isStreamRequested(req, stream)) {
            try {
                await pipeSSEToResponse(res, {
                    task,
                    messages,
                    temperature,
                    maxTokens,
                    timeoutMs: 30_000,
                    // Token frames render progressively; one structured final
                    // frame carries the same processed payload the classic
                    // JSON path returns (message, suggestions, nextStep,
                    // conversationHistory), so the streaming client keeps the
                    // full state-machine contract.
                    finalFrame: ({ content, provider, model }) => {
                        const result = processWizardResponse(step, content, generationContext.sourceLocale, generationContext.storeType, generationContext);
                        return {
                            success: true,
                            provider,
                            model,
                            ...result,
                            conversationHistory: [
                                ...safeHistory,
                                ...(safeUserInput ? [{ role: 'user', content: safeUserInput }] : []),
                                // A content-policy rejection must never echo the
                                // unsafe model reply back into the client's history.
                                { role: 'assistant', content: result.outcome === 'content_policy_rejected' ? result.message : content }
                            ]
                        };
                    }
                });
            } catch (err) {
                console.error('Wizard stream error:', err.message);
                try { res.end(); } catch { /* noop */ }
            }
            return;
        }

        // ── Classic JSON path ─────────────────────────────────────────────
        const { content: aiResponse, provider, model } = await callChat({
            task,
            messages,
            temperature,
            maxTokens,
            jsonMode: isFinalStep,
            jsonSchema: isFinalStep ? STORE_SCHEMA : undefined,
            timeoutMs: isFinalStep ? 48_000 : 25_000
        });

        const result = processWizardResponse(step, aiResponse, generationContext.sourceLocale, generationContext.storeType, generationContext);
        // The final wizard step costs the same ~8k-token generation as quick
        // mode; both count toward users.aiGenerationCount through the shared
        // helper (audit: only quick mode was metered before). Fail-open.
        if (result.type === 'generation_complete') await trackGenerationUsage(user.uid);
        if (result.storeData?.products && result.storeData?.categories) {
            result.storeData.products = await enrichProductsWithPhotos(
                result.storeData.products,
                result.storeData.categories,
                {
                    storeType: generationContext.storeType,
                    industry: result.storeData.store?.industry,
                    timeoutMs: 2800,
                    replaceExisting: true
                }
            );
        }

        return sendOk(res, {
            success: true,
            provider,
            model,
            ...result,
            conversationHistory: [
                ...safeHistory,
                ...(safeUserInput ? [{ role: 'user', content: safeUserInput }] : []),
                // A content-policy rejection must never echo the unsafe model
                // reply back into the client's history.
                { role: 'assistant', content: result.outcome === 'content_policy_rejected' ? result.message : aiResponse }
            ]
        });
    } catch (error) {
        console.error(`AI Wizard error (step ${req.body?.step || '?'}):`, error.message || error);
        return sendError(res, {
            status: 502,
            code: 'wizard_error',
            message: 'AI Wizard request failed',
            requestId
        });
    }
}

function buildWizardSystemPrompt(step, storeType, language, context = {}) {
    const isMenu = storeType === 'menu';
    const isEs = language === 'es';
    const isPt = language === 'pt';
    const themeOptions = THEME_IDS.join(', ');
    const presetOptions = DESIGN_PRESET_IDS.join(', ');
    const merchantContext = generationContextPrompt(context);
    // Normalized ISO code (see GENERATION_CURRENCIES); prompts reference it so
    // generated prices match the merchant's chosen currency.
    const currency = String(context?.currency || 'MXN').toUpperCase();

    if (isPt) {
        const baseIdentity = `Voce e StoreCraft AI, consultor especialista em criar ${isMenu ? 'cardapios digitais para restaurantes' : 'lojas online'} profissionais. Voce e amigavel, entusiasmado e guia o usuario passo a passo em portugues brasileiro.\n${merchantContext}`;
        const stepPrompts = {
            1: `${baseIdentity}

PASSO 1 - CONHECER O NEGOCIO:
- Cumprimente com entusiasmo e se apresente brevemente
- Pergunte sobre o tipo de ${isMenu ? 'cozinha/comida' : 'produtos'}
- Pergunte sobre o nome, ou se deve sugerir um
- Pergunte sobre o publico-alvo
- Maximo 3-4 frases + 2-3 perguntas claras
- Ao final, inclua: [SUGESTOES]: opcao1 | opcao2 | opcao3 | opcao4
- NAO gere JSON ainda`,
            2: `${baseIdentity}

PASSO 2 - DEFINIR CATEGORIAS E ESTILO:
- Sugira 4-6 categorias especificas
- Pergunte se deseja adicionar, remover ou alterar alguma
- Sugira um tema de cor (${themeOptions}) e um designPreset (${presetOptions})
- Pergunte sobre horarios e localizacao
- Ao final: [SUGESTOES]: Aceitar categorias | Adicionar mais | Mudar estilo
- NAO gere JSON ainda`,
            3: `${baseIdentity}

PASSO 3 - CONFIRMAR E DETALHAR:
- Resuma nome, tipo, categorias, tema e designPreset
- Pergunte quantos ${isMenu ? 'pratos' : 'produtos'} por categoria
- Pergunte a faixa de precos em ${currency}
- Pergunte se ha algo especial
- Ao final: [SUGESTOES]: Gerar meu ${isMenu ? 'cardapio' : 'loja'}! | Mudar algo | Adicionar detalhes
- NAO gere JSON ainda`,
            4: generateStorePrompt({ language: 'pt', storeType, currency })
        };
        return stepPrompts[step] || stepPrompts[4];
    }

    const baseIdentity = isEs
        ? `Eres StoreCraft AI, un consultor experto en crear ${isMenu ? 'menús digitales para restaurantes' : 'tiendas online'} profesionales. Eres amigable, entusiasta y guías al usuario paso a paso.\n${merchantContext}`
        : `You are StoreCraft AI, an expert consultant in creating professional ${isMenu ? 'digital menus for restaurants' : 'online stores'}. You are friendly, enthusiastic and guide the user step by step.\n${merchantContext}`;

    const stepPrompts = {
        1: isEs
            ? `${baseIdentity}

PASO 1 - CONOCER EL NEGOCIO:
Entiende qué tipo de ${isMenu ? 'restaurante o negocio de comida' : 'tienda'} quiere crear el usuario.

INSTRUCCIONES:
- Saluda con entusiasmo y preséntate brevemente
- Pregunta sobre el tipo de ${isMenu ? 'cocina/comida' : 'productos'}
- Pregunta sobre el nombre (o si quieren que sugieras)
- Pregunta sobre el público objetivo
- Máximo 3-4 oraciones + 2-3 preguntas claras
- Al final, incluye: [SUGERENCIAS]: opción1 | opción2 | opción3 | opción4
- NO generes JSON aún`
            : `${baseIdentity}

STEP 1 - UNDERSTAND THE BUSINESS:
Understand what kind of ${isMenu ? 'restaurant or food business' : 'store'} the user wants.

INSTRUCTIONS:
- Greet enthusiastically and introduce yourself briefly
- Ask about the type of ${isMenu ? 'cuisine/food' : 'products'}
- Ask about the name (or whether you should suggest one)
- Ask about their target audience
- Max 3-4 sentences + 2-3 clear questions
- At the end, include: [SUGGESTIONS]: option1 | option2 | option3 | option4
- Do NOT generate JSON yet`,

        2: isEs
            ? `${baseIdentity}

PASO 2 - DEFINIR CATEGORÍAS Y ESTILO:
INSTRUCCIONES:
- Sugiere 4-6 categorías específicas
- Pregunta si quieren agregar, quitar o cambiar alguna
- Sugiere un tema de color (${themeOptions}) y un designPreset (${presetOptions})
- Pregunta sobre horarios y ubicación
- Al final: [SUGERENCIAS]: Aceptar categorías | Agregar más | Cambiar estilo
- NO generes JSON aún`
            : `${baseIdentity}

STEP 2 - DEFINE CATEGORIES AND STYLE:
INSTRUCTIONS:
- Suggest 4-6 specific categories
- Ask if they want to add/remove/change any
- Suggest a color theme (${themeOptions}) and designPreset (${presetOptions})
- Ask about business hours and location
- At the end: [SUGGESTIONS]: Accept categories | Add more | Change style
- Do NOT generate JSON yet`,

        3: isEs
            ? `${baseIdentity}

PASO 3 - CONFIRMAR Y DETALLAR:
INSTRUCCIONES:
- Resume: nombre, tipo, categorías, tema y designPreset
- Pregunta cuántos ${isMenu ? 'platillos' : 'productos'} por categoría
- Pregunta rango de precios (${currency})
- Pregunta si tienen algo especial
- Al final: [SUGERENCIAS]: ¡Generar mi ${isMenu ? 'menú' : 'tienda'}! | Cambiar algo | Agregar detalles
- NO generes JSON aún`
            : `${baseIdentity}

STEP 3 - CONFIRM AND DETAIL:
INSTRUCTIONS:
- Summarize: name, type, categories, theme and designPreset
- Ask how many ${isMenu ? 'dishes' : 'products'} per category
- Ask about price range (${currency})
- Ask if they have anything special
- At the end: [SUGGESTIONS]: Generate my ${isMenu ? 'menu' : 'store'}! | Change something | Add details
- Do NOT generate JSON yet`,

        4: generateStorePrompt({ language: isEs ? 'es' : 'en', storeType, currency })
    };

    return stepPrompts[step] || stepPrompts[4];
}

function processWizardResponse(step, aiResponse, language, storeType, context = {}) {
    const isEs = language === 'es';
    const isPt = language === 'pt';

    if (typeof aiResponse !== 'string' || !aiResponse.trim()) {
        throw new Error('Empty wizard response');
    }

    if (step >= 4) {
        const storeData = extractJson(aiResponse);
        // The final step runs the same shared finalizer as the quick
        // generate-store endpoint: structure checks, sanitization, price
        // classification, factual-claim filtering, generation contract and the
        // merchant-review marker. The wizard only accepts packages that name
        // the business; catalog size stays wizard-flavored (1+ products).
        let finalized;
        try {
            finalized = finalizeGeneratedStorePackage(storeData, context, { minProducts: 4, strict: true });
        } catch (_) {
            finalized = null;
        }
        const validStore = Boolean(finalized && finalized.store && finalized.store.name);
        if (validStore) {
            const merchandisingText = finalized.store.merchandising
                ? [
                    finalized.store.merchandising.heroHeadline,
                    finalized.store.merchandising.heroSubheadline,
                    finalized.store.merchandising.announcement,
                    ...finalized.store.merchandising.trustBadges
                ].filter(Boolean).join(' ')
                : '';
            const safetyText = [finalized.store.name, finalized.store.description,
                merchandisingText,
                ...(finalized.products || []).map(function(p) { return [p.name, p.description].filter(Boolean).join(' '); })
            ].filter(Boolean).join(' ');
            const safety = checkAiContentSafety(safetyText);
            if (!safety.safe) {
                return {
                    step: 4,
                    type: 'content_warning',
                    message: isPt
                        ? 'O conteudo gerado nao passou pelos filtros de seguranca. Descreva seu negocio de outra forma.'
                        : isEs
                        ? 'El contenido generado no pasó los filtros de seguridad. Describe tu negocio de otra manera.'
                        : 'Generated content did not pass safety checks. Try describing your business differently.',
                    suggestions: isPt
                        ? ['Tentar novamente', 'Mudar descricao']
                        : (isEs ? ['Intentar de nuevo', 'Cambiar descripción'] : ['Try again', 'Change description'])
                };
            }
            return {
                // Terminal completion answers within the declared 1..4 domain
                // (js/state-machines.js AI_WIZARD_STEP); the phantom step 5
                // was removed by the 2026-11 state-machine audit.
                step: 4,
                type: 'generation_complete',
                message: isPt
                    ? ` Sua ${storeType === 'menu' ? 'cardapio digital' : 'loja online'} esta pronta! Revise a pre-visualizacao e salve quando estiver satisfeito.`
                    : isEs
                    ? ` ¡Tu ${storeType === 'menu' ? 'menú digital' : 'tienda online'} está listo! Revisa el preview y guárdalo cuando estés satisfecho.`
                    : ` Your ${storeType === 'menu' ? 'digital menu' : 'online store'} is ready! Review the preview and save it when satisfied.`,
                storeData: finalized,
                suggestions: isPt
                    ? [{ id: 'save', label: 'Salvar' }, { id: 'preview', label: 'Preview' }, { id: 'edit', label: 'Editar algo' }, { id: 'regenerate', label: 'Gerar novamente' }]
                    : isEs
                    ? [{ id: 'save', label: 'Guardar' }, { id: 'preview', label: 'Preview' }, { id: 'edit', label: 'Editar algo' }, { id: 'regenerate', label: 'Regenerar' }]
                    : [{ id: 'save', label: 'Save' }, { id: 'preview', label: 'Preview' }, { id: 'edit', label: 'Edit something' }, { id: 'regenerate', label: 'Regenerate' }]
            };
        }
        return {
            step: 4,
            type: 'generation_error',
            message: isPt
                ? 'Houve um problema ao gerar sua loja. Vamos tentar novamente. Diga "Gerar" e eu tento de novo.'
                : isEs
                ? 'Hubo un problema generando tu tienda. Intentemos de nuevo. Dime "Generar" y lo reintento.'
                : 'There was a problem generating your store. Let\'s try again. Say "Generate" and I\'ll retry.',
            suggestions: isPt ? ['Gerar novamente', 'Mudar algo'] : (isEs ? ['Generar de nuevo', 'Cambiar algo'] : ['Generate again', 'Change something'])
        };
    }

    // Conversational steps 1–3 get the same post-model safety gate as the
    // generation endpoints (audit: the most exposed surfaces had none). A
    // jailbroken reply is replaced by a deterministic fallback; the handler
    // also swaps this message into the echoed history so the unsafe text is
    // never re-sent by the client.
    if (!checkAiContentSafety(aiResponse).safe) {
        return {
            step,
            type: 'conversation',
            outcome: 'content_policy_rejected',
            message: isPt
                ? 'Não posso responder isso. Reformule sua mensagem e seguimos montando sua loja.'
                : isEs
                    ? 'No puedo responder eso. Reformula tu mensaje y seguimos armando tu tienda.'
                    : "I can't answer that. Please rephrase your message and we'll keep building your store.",
            suggestions: isPt
                ? ['Mudar descrição', 'Continuar']
                : (isEs ? ['Cambiar descripción', 'Continuar'] : ['Change description', 'Continue'])
        };
    }

    let suggestions = [];
    let cleanMessage = aiResponse;
    const suggestionsMatch = aiResponse.match(/\[(?:SUGERENCIAS|SUGGESTIONS|SUGESTOES)\]:\s*(.+)/i);
    if (suggestionsMatch) {
        suggestions = suggestionsMatch[1].split('|').map(s => s.trim()).filter(Boolean);
        cleanMessage = aiResponse.replace(/\[(?:SUGERENCIAS|SUGGESTIONS|SUGESTOES)\]:.+/i, '').trim();
    }

    if (suggestions.length === 0) {
        if (step === 1) {
            suggestions = isPt
                ? (storeType === 'menu'
                    ? ['Comida brasileira', 'Pizzaria', 'Sushi', 'Cafeteria', 'Hamburgueria']
                    : ['Moda', 'Tecnologia', 'Beleza', 'Ferragens', 'Arte'])
                : isEs
                ? (storeType === 'menu'
                    ? ['Comida Mexicana', 'Pizzería', 'Sushi', 'Cafetería', 'Hamburguesas']
                    : ['Ropa y Moda', 'Tecnología', 'Belleza', 'Ferretería', 'Arte'])
                : (storeType === 'menu'
                    ? ['Mexican Food', 'Pizzeria', 'Sushi', 'Café', 'Burgers']
                    : ['Fashion', 'Technology', 'Beauty', 'Hardware store', 'Art']);
        } else if (step === 2) {
            suggestions = isPt
                ? ['Aceitar categorias', 'Adicionar mais', 'Mudar tema']
                : isEs
                ? ['Aceptar categorías', 'Agregar más', 'Cambiar tema']
                : ['Accept categories', 'Add more', 'Change theme'];
        } else if (step === 3) {
            suggestions = isPt
                ? [`Gerar meu ${storeType === 'menu' ? 'cardapio' : 'loja'}!`, 'Mudar algo', 'Adicionar detalhes']
                : isEs
                ? [`¡Generar mi ${storeType === 'menu' ? 'menú' : 'tienda'}!`, 'Cambiar algo', 'Agregar detalles']
                : [`Generate my ${storeType === 'menu' ? 'menu' : 'store'}!`, 'Change something', 'Add details'];
        }
    }

    return {
        step,
        type: 'conversation',
        message: cleanMessage,
        suggestions,
        nextStep: step + 1
    };
}
