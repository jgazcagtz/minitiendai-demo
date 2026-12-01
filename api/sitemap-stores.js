/**
 * GET /api/sitemap-stores  (served at /sitemap-stores.xml)
 *
 * Store-only XML sitemap: exclusively the /tienda/<id> URLs (and their locale
 * alternates) of stores published under the canonical publicationStatus field
 * (with the safe legacy fallback). Static, marketing and blog URLs stay in
 * /sitemap.xml — this file lets search engines recrawl every storefront on
 * its own cadence, and is linked from robots.txt.
 *
 * Cached like the main sitemap:
 *   - CDN: 24 h  (s-maxage)
 *   - Browser: 1 h (max-age)
 */

import { checkRateLimit, getFirestoreDb } from './lib/auth-middleware.js';
import { getRequestHostname, isPlatformHostname, resolveCustomDomain } from './lib/custom-domain.js';
import { isStorePublished } from './lib/store-publication.js';
import { listPublishedStoreEntries, renderSitemapUrl, renderStoreSitemapEntries } from './sitemap.js';

const SITEMAP_CACHE_TTL_MS = 60_000;
let storesSitemapCache = { at: 0, body: null };

export function resetStoresSitemapCacheForTests() {
  storesSitemapCache = { at: 0, body: null };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end('Method Not Allowed');
  }

  // Anonymous hot read: same per-IP memory limiter as the other public feeds.
  if (!(await checkRateLimit(req, res, { maxRequests: 60, windowMs: 60_000, useFirestore: false }))) return;

  // Same CDN-key discipline as /api/sitemap: the cache key includes the query
  // string, so collapse every variant onto the canonical URL with a 308.
  const canonicalPath = (req.url || '').split('?')[0] || '/api/sitemap-stores';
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

    // Customer hosts mirror /api/sitemap: serve that host's own store only,
    // never platform URLs.
    if (hostname && !isPlatformHostname(hostname)) {
      const customDomain = await resolveCustomDomain(db, hostname);
      if (!customDomain) return res.status(404).end('Not Found');
      const storeSnapshot = await db.collection('stores').doc(customDomain.storeId).get();
      if (!storeSnapshot.exists || !isStorePublished(storeSnapshot.data() || {})) {
        return res.status(404).end('Not Found');
      }
      let customXml = '<?xml version="1.0" encoding="UTF-8"?>\n';
      customXml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';
      for (const entry of renderStoreSitemapEntries(customDomain.storeId, storeSnapshot.data() || {}, `https://${hostname}`)) {
        customXml += renderSitemapUrl(entry, '0.8');
      }
      customXml += '</urlset>\n';
      res.setHeader('X-MiniTiendAI-Sitemap-Status', 'ok');
      return res.status(200).send(customXml);
    }

    const now = Date.now();
    if (storesSitemapCache.body && now - storesSitemapCache.at < SITEMAP_CACHE_TTL_MS) {
      res.setHeader('X-MiniTiendAI-Sitemap-Status', 'ok');
      res.setHeader('X-MiniTiendAI-Sitemap-Cache', 'hit');
      return res.status(200).send(storesSitemapCache.body);
    }

    // Custom-domain stores keep their own canonical host out of this file,
    // exactly as in /sitemap.xml (listPublishedStoreEntries excludes them).
    const publishedStores = await listPublishedStoreEntries(db);
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';
    for (const store of publishedStores) {
      for (const entry of store.localeEntries) {
        xml += renderSitemapUrl(entry);
      }
    }
    xml += '</urlset>\n';

    storesSitemapCache = { at: Date.now(), body: xml };
    res.setHeader('X-MiniTiendAI-Sitemap-Status', 'ok');
    res.setHeader('X-MiniTiendAI-Sitemap-Cache', 'miss');
    return res.status(200).send(xml);
  } catch (err) {
    console.error(JSON.stringify({
      event: 'stores_sitemap_degraded',
      error: err.message,
      timestamp: new Date().toISOString()
    }));
    // Fail closed like /sitemap.xml: an empty-looking store sitemap would
    // silently tell crawlers there is nothing to index.
    res.setHeader('X-MiniTiendAI-Sitemap-Status', 'degraded');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Retry-After', '300');
    return res.status(503).send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n');
  }
}
