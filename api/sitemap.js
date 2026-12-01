/**
 * GET /api/sitemap
 *
 * Dynamic XML sitemap for MiniTiendAI.
 * Lists all published stores plus static pages so search engines can
 * discover every public storefront.
 *
 * Cached aggressively:
 *   - CDN: 24 h  (s-maxage)
 *   - Browser: 1 h (max-age)
 */

import { getFirestoreDb, checkRateLimit } from './lib/auth-middleware.js';
import { BLOG_POSTS, getBlogSitemapEntries, GROCERY_ROUTES, HARDWARE_ROUTES, HELP_ROUTES } from './lib/blog-content.js';
import { isStorePublished, PUBLICATION_STATUS } from './lib/store-publication.js';
import { getRequestHostname, isPlatformHostname, resolveCustomDomain } from './lib/custom-domain.js';
import { getStoreLocaleUrls } from './lib/seo-content.js';
import { sanitizeStorefrontStore } from './lib/storefront-dto.js';

const SITE = 'https://minitiendai.com';

/** Sitemap hreflang alternates for trilingual page groups, es being x-default. */
function localeAlternates(paths) {
    return Object.entries(paths).map(([locale, path]) => ({
        locale,
        hreflang: locale === 'es' ? 'es-MX' : locale === 'en' ? 'en' : 'pt-BR',
        path
    }));
}

const LANDING_ALTERNATES = localeAlternates({ es: '/', en: '/en/', pt: '/pt/' });
const BRAND_ALTERNATES = localeAlternates({ es: '/que-es-minitiendai/', en: '/en/what-is-minitiendai/', pt: '/pt/o-que-e-minitiendai/' });
const HELP_ALTERNATES = localeAlternates(HELP_ROUTES);
const GROCERY_ALTERNATES = localeAlternates(GROCERY_ROUTES);
const HARDWARE_ALTERNATES = localeAlternates(HARDWARE_ROUTES);

const STATIC_PAGES = [
    { loc: '/',                  changefreq: 'weekly',  priority: '1.0', alternates: LANDING_ALTERNATES },
    { loc: '/en/',               changefreq: 'weekly',  priority: '0.9', alternates: LANDING_ALTERNATES },
    { loc: '/pt/',               changefreq: 'weekly',  priority: '0.9', alternates: LANDING_ALTERNATES },
    { loc: '/tiendas',           changefreq: 'daily',   priority: '0.8' },
    { loc: '/que-es-minitiendai/',      changefreq: 'monthly', priority: '0.6', alternates: BRAND_ALTERNATES },
    { loc: '/en/what-is-minitiendai/',  changefreq: 'monthly', priority: '0.6', alternates: BRAND_ALTERNATES },
    { loc: '/pt/o-que-e-minitiendai/',  changefreq: 'monthly', priority: '0.6', alternates: BRAND_ALTERNATES },
    { loc: '/kb.html',           changefreq: 'weekly',  priority: '0.5', alternates: HELP_ALTERNATES },
    { loc: '/terms.html',        changefreq: 'monthly', priority: '0.3' },
    { loc: '/privacy.html',      changefreq: 'monthly', priority: '0.3' }
];

// Solution pages are generated from the matching guide posts, so their
// lastmod follows the source content instead of a frozen build date: the
// sitemap refreshes automatically when the guide's updatedAt moves.
function guideLastmod(postId) {
    const post = BLOG_POSTS.find((entry) => entry.id === postId);
    return post?.updatedAt || post?.publishedAt || null;
}

const PUBLIC_STATIC_PAGES = Object.freeze([
    ...STATIC_PAGES,
    ...Object.values(GROCERY_ROUTES).map((loc) => ({
        loc,
        changefreq: 'monthly',
        priority: '0.8',
        lastmod: guideLastmod('grocery-online-orders'),
        alternates: GROCERY_ALTERNATES
    })),
    ...Object.values(HARDWARE_ROUTES).map((loc) => ({
        loc,
        changefreq: 'monthly',
        priority: '0.8',
        lastmod: guideLastmod('hardware-store-catalog'),
        alternates: HARDWARE_ALTERNATES
    })),
    ...Object.values(HELP_ROUTES).filter((loc) => loc !== '/kb.html').map((loc) => ({ loc, changefreq: 'weekly', priority: '0.5', alternates: HELP_ALTERNATES })),
    ...getBlogSitemapEntries()
]);

/** Sitemap spec allows at most 50 000 URLs per file. */
const MAX_URLS = 50000;

// Per-instance cache for the platform sitemap. The CDN normally absorbs this
// route (s-maxage 86400), but cache-busting traffic (query strings before the
// 308 below, cold edges) would otherwise pay three full collection scans per
// request. One regeneration per TTL per warm instance is enough.
const SITEMAP_CACHE_TTL_MS = 60_000;
let platformSitemapCache = { at: 0, body: null };

export function resetSitemapCacheForTests() {
    platformSitemapCache = { at: 0, body: null };
}

function escapeXml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function toW3CDate(value) {
    if (!value) return null;
    try {
        // Firestore Timestamp
        if (typeof value.toDate === 'function') return value.toDate().toISOString();
        // JS Date or ISO string
        const d = new Date(value);
        return isNaN(d.getTime()) ? null : d.toISOString();
    } catch {
        return null;
    }
}

export function renderStoreSitemapEntries(storeId, data, publicOrigin = SITE) {
    // Match the same public translation shape used by storefront HTML; private
    // or unknown translation metadata alone cannot create an indexable locale.
    const locales = getStoreLocaleUrls(storeId, sanitizeStorefrontStore(storeId, data), publicOrigin);
    const lastmod = toW3CDate(data.updatedAt) || toW3CDate(data.createdAt);
    return locales.map(({ url }) => ({ loc: url, lastmod, alternates: locales }));
}

export function renderSitemapUrl(entry, priority = '0.7') {
    let xml = '  <url>\n';
    xml += `    <loc>${escapeXml(entry.loc)}</loc>\n`;
    if (entry.lastmod) xml += `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n`;
    if (entry.alternates?.length > 1) {
        for (const alternate of entry.alternates) {
            xml += `    <xhtml:link rel="alternate" hreflang="${escapeXml(alternate.hreflang)}" href="${escapeXml(alternate.url)}"/>\n`;
        }
        const defaultUrl = entry.alternates.find((alternate) => !new URL(alternate.url).searchParams.has('lang'))?.url;
        if (defaultUrl) xml += `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(defaultUrl)}"/>\n`;
    }
    xml += `    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n  </url>\n`;
    return xml;
}

export async function listPublishedStoreEntries(db, { includeCustomDomains = false } = {}) {
    const collection = db.collection('stores');
    const selectedFields = [
        'publicationStatus', 'deployed', 'published', 'updatedAt', 'createdAt',
        'customDomain', 'customDomainStatus', 'defaultLocale', 'enabledLocales', 'translations',
        'name', 'storeName'
    ];
    const [canonicalSnapshot, deployedSnapshot, legacySnapshot] = await Promise.all([
        collection.where('publicationStatus', '==', PUBLICATION_STATUS.PUBLISHED).select(...selectedFields).get(),
        collection.where('deployed', '==', true).select(...selectedFields).get(),
        collection.where('published', '==', true).select(...selectedFields).get()
    ]);

    const stores = new Map();
    for (const snapshot of [canonicalSnapshot, deployedSnapshot, legacySnapshot]) {
        snapshot.forEach(doc => {
            const data = doc.data() || {};
            if (!isStorePublished(data)) return;
            const hasActiveCustomDomain = data.customDomainStatus === 'active' && typeof data.customDomain === 'string' && data.customDomain;
            if (hasActiveCustomDomain && !includeCustomDomains) {
                // Custom-domain stores keep their own canonical host out of the
                // platform sitemap; the directory opts in explicitly instead.
                return;
            }
            const lastmod = toW3CDate(data.updatedAt) || toW3CDate(data.createdAt);
            const existing = stores.get(doc.id);
            if (!existing || (!existing.lastmod && lastmod)) {
                const name = typeof data.name === 'string' && data.name.trim()
                    ? data.name.trim()
                    : (typeof data.storeName === 'string' ? data.storeName.trim() : '');
                stores.set(doc.id, {
                    id: doc.id,
                    lastmod,
                    name,
                    customDomain: hasActiveCustomDomain ? data.customDomain : null,
                    localeEntries: hasActiveCustomDomain
                        ? renderStoreSitemapEntries(doc.id, data, `https://${data.customDomain}`)
                        : renderStoreSitemapEntries(doc.id, data)
                });
            }
        });
    }

    return Array.from(stores.values());
}

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).end('Method Not Allowed');
    }

    // Anonymous hot read: same per-IP memory limiter as the public directory.
    if (!(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60_000, useFirestore: false }))) return;

    // The CDN cache key includes the query string, so /api/sitemap?x=1 would
    // bypass the cached document and hit Firestore directly. Collapse every
    // query variant onto the canonical URL; 308 keeps crawlers on one entry
    // point and the redirect itself stays CDN-cacheable.
    const canonicalPath = (req.url || '').split('?')[0] || '/api/sitemap';
    if ((req.url || '').includes('?')) {
        res.setHeader('Content-Type', 'application/xml');
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        res.setHeader('Location', canonicalPath);
        return res.status(308).end();
    }

    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.setHeader('Vary', 'Host');
    const hostname = getRequestHostname(req);

    try {
        const db = getFirestoreDb();
        if (hostname && !isPlatformHostname(hostname)) {
            const customDomain = await resolveCustomDomain(db, hostname);
            if (!customDomain) return res.status(404).end('Not Found');
            const storeSnapshot = await db.collection('stores').doc(customDomain.storeId).get();
            if (!storeSnapshot.exists || !isStorePublished(storeSnapshot.data() || {})) {
                return res.status(404).end('Not Found');
            }
            const data = storeSnapshot.data() || {};
            let customXml = '<?xml version="1.0" encoding="UTF-8"?>\n';
            customXml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';
            for (const entry of renderStoreSitemapEntries(customDomain.storeId, data, `https://${hostname}`)) customXml += renderSitemapUrl(entry, '0.8');
            customXml += '</urlset>\n';
            res.setHeader('X-MiniTiendAI-Sitemap-Status', 'ok');
            return res.status(200).send(customXml);
        }

        const now = Date.now();
        if (platformSitemapCache.body && now - platformSitemapCache.at < SITEMAP_CACHE_TTL_MS) {
            res.setHeader('X-MiniTiendAI-Sitemap-Status', 'ok');
            res.setHeader('X-MiniTiendAI-Sitemap-Cache', 'hit');
            return res.status(200).send(platformSitemapCache.body);
        }

        const publishedStores = await listPublishedStoreEntries(db);
        const maxStoreUrls = MAX_URLS - PUBLIC_STATIC_PAGES.length;
        const storeEntries = publishedStores.flatMap((store) => store.localeEntries).slice(0, maxStoreUrls);

        let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';

        // Static pages
        for (const page of PUBLIC_STATIC_PAGES) {
            xml += '  <url>\n';
            xml += `    <loc>${escapeXml(SITE + page.loc)}</loc>\n`;
            if (page.lastmod) {
                xml += `    <lastmod>${escapeXml(page.lastmod)}</lastmod>\n`;
            }
            if (page.alternates?.length > 1) {
                for (const alternate of page.alternates) {
                    xml += `    <xhtml:link rel="alternate" hreflang="${escapeXml(alternate.hreflang)}" href="${escapeXml(SITE + alternate.path)}"/>\n`;
                }
                const defaultEntry = page.alternates.find((alternate) => alternate.locale === 'es');
                if (defaultEntry) {
                    xml += `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(SITE + defaultEntry.path)}"/>\n`;
                }
            }
            xml += `    <changefreq>${page.changefreq}</changefreq>\n`;
            xml += `    <priority>${page.priority}</priority>\n`;
            xml += '  </url>\n';
        }

        // Store pages
        for (const store of storeEntries) {
            xml += renderSitemapUrl(store);
        }

        xml += '</urlset>\n';

        platformSitemapCache = { at: Date.now(), body: xml };
        res.setHeader('X-MiniTiendAI-Sitemap-Status', 'ok');
        res.setHeader('X-MiniTiendAI-Sitemap-Cache', 'miss');
        return res.status(200).send(xml);
    } catch (err) {
        console.error(JSON.stringify({
            event: 'sitemap_degraded',
            error: err.message,
            timestamp: new Date().toISOString()
        }));
        res.setHeader('X-MiniTiendAI-Sitemap-Status', 'degraded');
        // Fail closed on the platform host too: a static-only sitemap silently
        // drops every published store and looks healthy to crawlers. A 503
        // with Retry-After makes them come back for the complete list.
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Retry-After', '300');
        return res.status(503).send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n');
    }
}
