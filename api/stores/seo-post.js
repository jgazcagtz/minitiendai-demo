// Vercel Serverless Function — W12 Auto-SEO: the store's monthly blog article.
//
// One AI draft per calendar month per store (premium-only). The draft is
// SUGGESTED content: it never publishes itself — the owner reviews it in the
// dashboard and approves it here (action 'publish'). Published posts are
// served as real HTML on the store's own domain by
// api/stores/seo-post-view.js, so they are indexable pages on the merchant's
// hostname, not content on minitiendai.com.
//
// Grounding rules live in seoPostPrompt (api/lib/prompts.js): the model may
// not invent verifiable facts or promise prices/stock. Output is safety-
// checked, length-clamped and stored as plain text — the public view escapes
// everything when it renders.
import { FieldValue } from '../lib/firebase-admin.js';
import {
  checkAiContentSafety, checkCsrf, checkRateLimit, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth
} from '../lib/auth-middleware.js';
import { requirePremiumStore } from '../lib/premium.js';
import { aiDailyLimit } from '../lib/ai-quota.js';
import { callChat, extractJson } from '../lib/ai-providers.js';
import { cleanAiText, cleanAiKeywords, isAiObject } from '../lib/ai-copy.js';
import { seoPostPrompt, SEO_POST_SCHEMA } from '../lib/prompts.js';

const MINUTE = 60_000;
export const SEO_POST_COLLECTION = 'seo_posts';
export const SEO_POST_MAX_BODY_CHARS = 6000;
export const SEO_POST_MAX_SUMMARY_CHARS = 300;
export const SEO_POST_MAX_KEYWORDS = 10;
export const SEO_POSTS_PER_MONTH = 1;
export const SEO_POST_MAX_PER_STORE = 24;
const SLUG_MAX_TRIES = 5;

export function monthKey(now = Date.now()) {
    return new Date(now).toISOString().slice(0, 7);
}

export function slugifyTitle(value) {
    const source = String(value ?? '').toLowerCase().normalize('NFD');
    const slug = source
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 70)
        .replace(/-+$/g, '');
    return slug.length >= 2 ? slug : '';
}

async function slugTaken(db, storeId, slug) {
    const snap = await db.collection(SEO_POST_COLLECTION)
        .where('storeId', '==', storeId).where('slug', '==', slug).limit(1).get();
    return (snap.docs || []).length > 0;
}

async function pickSlug(db, storeId, title) {
    const base = slugifyTitle(title);
    if (!base) return '';
    let candidate = base;
    for (let attempt = 1; attempt <= SLUG_MAX_TRIES; attempt++) {
        if (!(await slugTaken(db, storeId, candidate))) return candidate;
        candidate = `${base}-${attempt + 1}`.slice(0, 80);
    }
    return '';
}

function summarizePost(doc) {
    const data = doc.data() || {};
    return {
        id: doc.id,
        status: data.status,
        title: String(data.title || '').slice(0, 120),
        summary: String(data.summary || '').slice(0, SEO_POST_MAX_SUMMARY_CHARS),
        slug: String(data.slug || '').slice(0, 80),
        monthKey: String(data.monthKey || '').slice(0, 7),
        createdAt: data.createdAt?.toMillis?.() || null,
        publishedAt: data.publishedAt?.toMillis?.() || null
    };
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
    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: MINUTE, user, failClosed: true }))) return;

    try {
        const { storeId, action = 'list' } = req.body || {};
        const db = getFirestoreDb();
        // The premium gate also binds ownership of the store.
        const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db });
        if (!gate) return;
        const store = gate.store;

        if (action === 'list') {
            const snap = await db.collection(SEO_POST_COLLECTION)
                .where('storeId', '==', storeId).orderBy('createdAt', 'desc')
                .limit(SEO_POST_MAX_PER_STORE).get();
            return sendOk(res, { posts: (snap.docs || []).map(summarizePost), monthKey: monthKey() });
        }

        if (action === 'publish') {
            const postId = String(req.body?.postId || '');
            if (!/^[a-zA-Z0-9_-]{1,128}$/.test(postId)) {
                return sendError(res, { status: 400, code: 'invalid_post', message: 'Post no válido.', requestId });
            }
            const ref = db.collection(SEO_POST_COLLECTION).doc(postId);
            const published = await db.runTransaction(async (transaction) => {
                const snapshot = await transaction.get(ref);
                const data = snapshot.data() || {};
                if (!snapshot.exists || data.storeId !== storeId || data.status !== 'draft') return false;
                transaction.update(ref, {
                    status: 'published', publishedAt: FieldValue.serverTimestamp(),
                    publishedTitle: data.title || '', updatedAt: FieldValue.serverTimestamp()
                });
                return true;
            });
            if (!published) {
                return sendError(res, { status: 409, code: 'post_not_publishable', message: 'Ese borrador ya no existe o ya está publicado.', requestId });
            }
            return sendOk(res, { published: true, postId, url: `/api/stores/seo-post-view?storeId=${encodeURIComponent(storeId)}&slug=${encodeURIComponent(String(req.body?.slug || ''))}` });
        }

        // action 'draft': generate this month's article with AI.
        if (!(await checkRateLimit(req, res, {
            maxRequests: await aiDailyLimit('ai-seo', user.uid),
            windowMs: 24 * 60 * 60 * 1000,
            user,
            scope: 'ai-seo:daily',
            failClosed: true
        }))) return;

        const key = monthKey();
        const monthSnap = await db.collection(SEO_POST_COLLECTION)
            .where('storeId', '==', storeId).where('monthKey', '==', key).limit(SEO_POSTS_PER_MONTH).get();
        if ((monthSnap.docs || []).length >= SEO_POSTS_PER_MONTH) {
            return sendError(res, { status: 429, code: 'seo_post_month_limit',
                message: 'Ya generaste el artículo de este mes. Publícalo o espera al próximo mes.', requestId });
        }

        const products = Array.isArray(req.body?.products) ? req.body.products : [];
        const productList = products.slice(0, 10).map((product) => sanitizeName(product?.name)).filter(Boolean).join(', ');
        const language = ['es', 'en', 'pt'].includes(req.body?.language) ? req.body.language : 'es';
        const storeName = sanitizeName(store.name, 120);
        const userMessage = [
            `Store: ${storeName}`,
            `Description: ${sanitizeName(store.description, 500) || 'n/a'}`,
            `Industry: ${sanitizeName(store.industry, 120) || 'General'}`,
            `Products: ${productList || 'n/a'}`,
            `Language of the article: ${language}`
        ].join('\n');

        let parsed;
        try {
            const { content } = await callChat({
                task: 'seo',
                messages: [
                    { role: 'system', content: seoPostPrompt({ language }) },
                    { role: 'user', content: userMessage }
                ],
                temperature: 0.7,
                maxTokens: 1200,
                jsonSchema: SEO_POST_SCHEMA,
                jsonMode: true,
                timeoutMs: 25_000
            });
            parsed = extractJson(content);
        } catch (error) {
            console.error('[seo-post] generation failed', { code: String(error?.message || error).slice(0, 80) });
            return sendError(res, { status: 503, code: 'seo_post_unavailable',
                message: 'No se pudo generar el artículo ahora. Inténtalo más tarde.', requestId });
        }
        if (!isAiObject(parsed)) {
            return sendError(res, { status: 503, code: 'seo_post_unavailable',
                message: 'No se pudo generar el artículo ahora. Inténtalo más tarde.', requestId });
        }

        const title = cleanAiText(parsed.title, 70);
        const summary = cleanAiText(parsed.summary, SEO_POST_MAX_SUMMARY_CHARS);
        const body = cleanAiText(parsed.body, SEO_POST_MAX_BODY_CHARS);
        const keywords = cleanAiKeywords(parsed.keywords).slice(0, SEO_POST_MAX_KEYWORDS);
        if (!title || body.length < 200) {
            return sendError(res, { status: 503, code: 'seo_post_unavailable',
                message: 'El borrador salió demasiado corto. Inténtalo de nuevo.', requestId });
        }
        const outputText = `${title} ${summary} ${body}`;
        if (!checkAiContentSafety(outputText).safe) {
            return sendError(res, { status: 422, code: 'content_policy',
                message: 'El contenido generado no pasó las revisiones de seguridad.', requestId });
        }
        const slug = await pickSlug(db, storeId, title);
        if (!slug) {
            return sendError(res, { status: 409, code: 'seo_post_slug_unavailable',
                message: 'No se pudo encontrar una URL libre para este título.', requestId });
        }

        const ref = await db.collection(SEO_POST_COLLECTION).add({
            storeId, ownerId: user.uid, status: 'draft',
            title, summary, body, keywords, slug, monthKey: key,
            createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
        });
        return sendOk(res, { draft: { id: ref.id, title, summary, body, slug, status: 'draft', monthKey: key } });
    } catch (error) {
        console.error('[seo-post]', { code: error?.code || 'unknown', message: String(error?.message || error).slice(0, 120) });
        return sendError(res, {
            status: error?.status || 500,
            code: error?.code || 'seo_post_failed',
            message: error?.status ? error.message : 'No se pudo completar la operación.',
            requestId
        });
    }
}

function sanitizeName(value, maxLength = 200) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, maxLength);
}
