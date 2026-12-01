// Vercel Serverless Function — public reader for published W12 Auto-SEO posts.
//
// GET …/api/stores/seo-post-view?storeId=<id>&slug=<slug>
// On a custom domain the store resolves from the Host header and storeId is
// only a cross-check. Renders one complete HTML page: indexable title/meta on
// the merchant's own hostname, escaped body paragraphs, and a link back to
// the storefront. Nothing user- or AI-typed ever reaches the page unescaped.
//
// A post stays visible once published even if the plan later lapses — it was
// reviewed and approved by a paying owner, exactly like a published store
// stays live. Drafts are invisible from here (Firestore rules also deny it).
import { escapeHtml } from '../lib/auth-middleware.js';
import { resolveStoreRequestTenant } from '../lib/custom-domain.js';
import { getFirestoreDb } from '../lib/firebase-admin.js';

const SEO_POST_COLLECTION = 'seo_posts';
const POST_MAX_AGE_SECONDS = 600;

function page({ storeName, title, summary, paragraphs, canonical, storefrontHref }) {
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} — ${escapeHtml(storeName)}</title><meta name="description" content="${escapeHtml(summary)}"><link rel="canonical" href="${escapeHtml(canonical)}"><meta property="og:type" content="article"><meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(summary)}"><style>body{font-family:'Segoe UI',system-ui,sans-serif;margin:0;background:#fafafa;color:#1f2937}main{max-width:720px;margin:0 auto;padding:48px 20px}header{margin-bottom:28px}h1{font-size:1.9rem;line-height:1.25;margin:0 0 8px}.meta{color:#6b7280;font-size:.95rem;margin:0}article p{font-size:1.05rem;line-height:1.8;margin:0 0 18px}.back{display:inline-block;margin-top:24px;color:#4f46e5;text-decoration:none;font-weight:600}</style></head><body><main><header><h1>${escapeHtml(title)}</h1><p class="meta">${escapeHtml(storeName)}</p></header><article>${paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')}</article><a class="back" href="${escapeHtml(storefrontHref)}">${escapeHtml(storeName)}</a></main></body></html>`;
}

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(405).json({ ok: false, error: { code: 'method_not_allowed' } });
    }
    try {
        const url = new URL(req.url || '/', `https://${req.headers?.host || 'minitiendai.com'}`);
        const slug = String(url.searchParams.get('slug') || '').toLowerCase();
        const requestedStoreId = String(url.searchParams.get('storeId') || '');
        if (!/^[a-z0-9-]{2,80}$/.test(slug)) {
            return res.status(400).send('<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Post no válido</title></head><body><p>Post no válido.</p></body></html>');
        }
        const db = getFirestoreDb();
        const tenant = await resolveStoreRequestTenant(db, req, requestedStoreId);
        const storeId = String(tenant?.storeId || '');
        if (!storeId) {
            return res.status(404).send('<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Post no encontrado</title></head><body><p>Este post no existe o ya no está publicado.</p></body></html>');
        }
        const [postSnap, storeSnap] = await Promise.all([
            db.collection(SEO_POST_COLLECTION)
                .where('storeId', '==', storeId).where('slug', '==', slug)
                .where('status', '==', 'published').limit(1).get(),
            db.collection('stores').doc(storeId).get()
        ]);
        const post = (postSnap.docs || [])[0]?.data() || {};
        const storeName = String(storeSnap.exists ? (storeSnap.data() || {}).name || '' : '').trim().slice(0, 120);
        if (!post.title || !post.body || !storeName) {
            return res.status(404).send('<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Post no encontrado</title></head><body><p>Este post no existe o ya no está publicado.</p></body></html>');
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', `public, max-age=${POST_MAX_AGE_SECONDS}`);
        const host = String(req.headers?.host || 'minitiendai.com');
        const canonical = `https://${host}/api/stores/seo-post-view?storeId=${encodeURIComponent(storeId)}&slug=${encodeURIComponent(slug)}`;
        const paragraphs = String(post.body).split(/\r?\n\s*\r?\n/).map((part) => part.trim()).filter(Boolean).slice(0, 20);
        return res.status(200).send(page({
            storeName,
            title: String(post.title).slice(0, 120),
            summary: String(post.summary || post.title).slice(0, 300),
            paragraphs,
            canonical,
            storefrontHref: tenant?.customDomain ? '/' : `/tienda/${encodeURIComponent(storeId)}`
        }));
    } catch (error) {
        console.error('[seo-post-view]', { code: String(error?.message || error).slice(0, 80) });
        return res.status(500).send('<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Error</title></head><body><p>No se pudo cargar el post.</p></body></html>');
    }
}
