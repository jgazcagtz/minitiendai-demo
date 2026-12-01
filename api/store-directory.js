/**
 * GET /api/store-directory
 *
 * Public, indexable directory of published platform stores, served at
 * /tiendas. This is the crawlable internal-linking surface that lets Google
 * discover stores through links instead of relying on the sitemap alone.
 *
 * The output is derived only from the anonymous publication criteria shared
 * with the sitemap; drafts and custom-domain stores (which have their own
 * canonical host) are excluded.
 */

import { getFirestoreDb, handleCors, checkRateLimit } from './lib/auth-middleware.js';
import { listPublishedStoreEntries } from './sitemap.js';
import { getRequestHostname, isPlatformHostname } from './lib/custom-domain.js';
import { staticCsp } from './lib/csp.js';
import { escapeHtml } from './lib/seo-content.js';

const SITE = 'https://minitiendai.com';

// Instance cache mirroring api/sitemap.js: one directory render costs three
// full collection scans; a 60s body cache keeps hot crawls off Firestore. The
// CDN layer (s-maxage=3600) already accepts up to an hour of staleness, so
// this is strictly fresher than the accepted status quo.
const DIRECTORY_CACHE_TTL_MS = 60_000;
let directoryCache = { at: 0, body: null };

export function resetDirectoryCacheForTests() {
    directoryCache = { at: 0, body: null };
}

const DIRECTORY_COPY = {
    es: {
        title: 'Tiendas creadas con MiniTiendAI',
        description: 'Directorio público de tiendas online y menús digitales publicados con MiniTiendAI. Explora negocios reales creados con la plataforma.',
        heading: 'Tiendas publicadas con MiniTiendAI',
        intro: 'Cada enlace lleva a una tienda real publicada por un negocio con su propia cuenta gratuita de MiniTiendAI.',
        newHeading: 'Tiendas nuevas',
        empty: 'Aún no hay tiendas publicadas para mostrar. Puedes publicar la tuya gratis desde el panel.',
        visit: 'Visitar tienda',
        cta: 'Crea tu tienda gratis con IA'
    }
};

// The newest-stores slice: enough faces to look alive, small enough to stay
// cheap. The section reuses the same crawlable links as the full list below —
// the page ships no JavaScript by design (strict CSP), so "lazy" here means
// server-rendered newest-first plus the complete list, not client fetching.
const NEW_STORES_LIMIT = 8;
// A directory with a handful of stores is thin content for an indexable
// landing page; links stay crawlable (noindex, follow) until it grows.
const THIN_CONTENT_MIN = 5;

// ui-audit 2026-10-17 Phase 1b: the nonce is gone (JSON-LD is structured
// data, never executed — a nonce on it authorized nothing). Strict CSP.
export function renderPage(locale, stores) {
    const copy = DIRECTORY_COPY[locale] || DIRECTORY_COPY.es;
    const updated = new Date().toISOString().slice(0, 10);
    const items = stores.map(store => `<li><a href="${escapeHtml(store.url)}">${escapeHtml(store.name)}</a></li>`);
    // Newest first by sitemap lastmod (updatedAt/createdAt fallback); stores
    // without a comparable date are excluded instead of faking freshness.
    const newest = [...stores]
        .filter(entry => entry.lastmod)
        .sort((left, right) => String(right.lastmod).localeCompare(String(left.lastmod)))
        .slice(0, NEW_STORES_LIMIT);
    const newestItems = newest.map(store => `<li><a href="${escapeHtml(store.url)}">${escapeHtml(store.name)}</a></li>`);
    const robots = stores.length >= THIN_CONTENT_MIN ? 'index, follow, max-image-preview:large' : 'noindex, follow';
    // ItemList schema turns the directory into a machine-readable entity list
    // for answer engines; each entry resolves to its own storefront URL.
    const itemListSchema = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: copy.title,
        numberOfItems: stores.length,
        itemListElement: stores.map((store, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: store.url,
            name: store.name
        }))
    }).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(copy.title)} | MiniTiendAI</title>
  <meta name="description" content="${escapeHtml(copy.description)}">
  <meta name="robots" content="${robots}">
  <link rel="canonical" href="${SITE}/tiendas">
  <script type="application/ld+json">${itemListSchema}</script>
  <meta property="og:title" content="${escapeHtml(copy.title)}">
  <meta property="og:description" content="${escapeHtml(copy.description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${SITE}/tiendas">
  <meta property="og:site_name" content="MiniTiendAI">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iNCIgZmlsbD0iI2ZmMzEzMSIvPgo8c3ZnIHg9IjgiIHk9IjgiIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJ3aGl0ZSI+CjxwYXRoIGQ9Ik0xMiAyQzEzLjEgMiAxNCAyLjkgMTQgNFY2QzE1LjEgNiAxNiA2LjkgMTYgOFYxMEMxNy4xIDEwIDE4IDEwLjkgMTggMTJWMTRDMTkuMSAxNCAyMCAxNC45IDIwIDE2VjE4QzIxLjEgMTggMjIgMTguOSAyMiAyMEgyQzIuOSAyMCAyIDE5LjEgMiAxOFYxNkMzIDE2IDQgMTUuMSA0IDE0VjEyQzUgMTIgNiAxMS4xIDYgMTBWOEM3IDggOCA3LjEgOCA2VjRDOSA0IDEwIDMuMSAxMCAySDEyWiIvPgo8L3N2Zz4KPC9zdmc+">
  <style>
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 0; color: #1a1a1a; background: #fafafa; }
    main { max-width: 46rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    h1 { font-size: 1.9rem; margin: 0 0 .75rem; }
    .meta { color: #666; font-size: .85rem; margin-bottom: 2rem; }
    .new-stores { border: 1px solid #e5e5e5; border-radius: 12px; background: #fff; padding: 1.25rem 1.25rem 1rem; margin-bottom: 2rem; }
    .new-stores h2 { font-size: 1.05rem; margin: 0 0 .5rem; }
    ol { padding-left: 1.25rem; line-height: 2; }
    a { color: #c81e1e; }
    .cta { margin-top: 2.5rem; padding: 1.25rem; border: 1px solid #e5e5e5; border-radius: 12px; background: #fff; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(copy.heading)}</h1>
    <p>${escapeHtml(copy.intro)}</p>
    ${newest.length ? `<section class="new-stores" aria-labelledby="new-stores-heading">
      <h2 id="new-stores-heading">${escapeHtml(copy.newHeading)}</h2>
      <ol>${newestItems.join('')}</ol>
    </section>` : ''}
    <p class="meta">${stores.length} ${stores.length === 1 ? 'tienda' : 'tiendas'} · ${escapeHtml(updated)}</p>
    ${stores.length ? `<ol>${items.join('')}</ol>` : `<p>${escapeHtml(copy.empty)}</p>`}
    <p class="cta"><a href="/">${escapeHtml(copy.cta)}</a></p>
  </main>
</body>
</html>`;
}

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).end('Method Not Allowed');
    }

    const hostname = getRequestHostname(req);
    if (hostname && !isPlatformHostname(hostname)) {
        return res.status(404).end('Not Found');
    }

    // Distributed per-IP limiter (Firestore backend, memory fallback on
    // error — same backend as store-view.js). Security W7 (2026-11-20): the
    // former useFirestore:false flag made the cap per-instance, i.e. N x the
    // intended crawl budget across Vercel instances. Cost trade-off accepted:
    // one Firestore txn per uncached request, kept off the hot path by the
    // 60s body cache below plus CDN s-maxage=3600.
    if (!(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60_000 }))) return;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
    res.setHeader('Vary', 'Host');

    const cachedAt = Date.now();
    if (directoryCache.body && cachedAt - directoryCache.at < DIRECTORY_CACHE_TTL_MS) {
        res.setHeader('X-MiniTiendAI-Directory-Status', 'ok');
        res.setHeader('X-MiniTiendAI-Directory-Cache', 'hit');
        res.setHeader('Content-Security-Policy', staticCsp());
        return res.status(200).send(directoryCache.body);
    }

    try {
        const db = getFirestoreDb();
        const entries = await listPublishedStoreEntries(db, { includeCustomDomains: true });
        const stores = entries.map((entry) => ({
            // Custom-domain stores are listed too (a directory that hides its
            // most committed merchants is incomplete), but linked at their own
            // canonical host so the platform never advertises duplicate URLs.
            url: entry.customDomain
                ? `https://${encodeURIComponent(entry.customDomain)}`
                : (entry.localeEntries[0]?.url || `${SITE}/tienda/${encodeURIComponent(entry.id)}`),
            name: entry.name || entry.id,
            lastmod: entry.lastmod || null
        })).sort((left, right) => left.name.localeCompare(right.name, 'es'));

        res.setHeader('X-MiniTiendAI-Directory-Status', 'ok');
        res.setHeader('X-MiniTiendAI-Directory-Cache', 'miss');
        // Phase-1b re-tighten (ui-audit 2026-10-17): strict policy; the
        // directory page runs entirely on external scripts.
        res.setHeader('Content-Security-Policy', staticCsp());
        const body = renderPage('es', stores);
        directoryCache = { at: Date.now(), body };
        return res.status(200).send(body);
    } catch (error) {
        console.error(JSON.stringify({
            event: 'store_directory_degraded',
            error: error?.message,
            timestamp: new Date().toISOString()
        }));
        // Fail closed: a stale static directory would advertise stores that
        // may no longer exist. Let the CDN retry instead.
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('X-MiniTiendAI-Directory-Status', 'degraded');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Retry-After', '300');
        return res.status(503).send(`<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Directorio no disponible | MiniTiendAI</title><meta name="robots" content="noindex">
<style>body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fafafa;color:#1a1a1a}main{text-align:center;padding:2rem;max-width:30rem}h1{font-size:1.4rem;margin:0 0 .75rem}p{color:#555;line-height:1.6;margin:0 0 1.5rem}a{color:#c81e1e}</style>
</head><body><main><h1>Directorio temporalmente no disponible</h1>
<p>Estamos actualizando el directorio de tiendas. Vuelve a intentarlo en unos minutos.</p>
<a href="/">Ir a MiniTiendAI</a></main></body></html>`);
    }
}
