import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({ db: null, rateLimited: false, customDomain: null }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkRateLimit: async () => !state.rateLimited,
  getFirestoreDb: () => state.db
}));

// resolveCustomDomain's verified-ownership chain has its own dedicated tests;
// here it is stubbed per-case so the sitemap behavior under test stays the
// host → store mapping. Host classification helpers stay real.
vi.mock('../api/lib/custom-domain.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    resolveCustomDomain: async (db, hostname) => (
      state.customDomain && state.customDomain.hostname === hostname ? state.customDomain : null
    )
  };
});

const { default: storesSitemapHandler, resetStoresSitemapCacheForTests } = await import('../api/sitemap-stores.js');
const { default: robotsHandler } = await import('../api/robots.js');

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    ended: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    end(body) {
      this.ended = true;
      this.body = body ?? this.body;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    }
  };
}

// Firestore-shaped fake mirroring tests/sitemap-api.test.js: the three
// publication scans behind listPublishedStoreEntries count as queries, plus
// doc gets for the custom-domain branch.
function fakeDb({ stores = [], customDomains = {} } = {}) {
  let collectionQueries = 0;
  const storeDocs = new Map(stores.map((store) => [store.id, store]));
  const collection = {
    where() {
      return this;
    },
    select() {
      return this;
    },
    async get() {
      collectionQueries += 1;
      const docs = [...storeDocs.entries()].map(([id, data]) => ({ id, data: () => data }));
      return { docs, forEach: (fn) => docs.forEach(fn) };
    }
  };
  return {
    get collectionQueries() {
      return collectionQueries;
    },
    collection(name) {
      if (name === 'stores') {
        return {
          doc(id) {
            return {
              get: async () => ({ id, exists: storeDocs.has(id), data: () => storeDocs.get(id) })
            };
          },
          ...collection
        };
      }
      if (name === 'custom_domains') {
        return {
          doc: (id) => ({ get: async () => ({ exists: id in customDomains, data: () => customDomains[id] }) })
        };
      }
      throw new Error(`unexpected collection ${name}`);
    }
  };
}

function platformReq(url = '/api/sitemap-stores') {
  return { method: 'GET', url, headers: { host: 'minitiendai.com' } };
}

const PUBLISHED_STORES = [
  { id: 'store-1', publicationStatus: 'published', name: 'Tienda Uno', updatedAt: '2026-11-01T00:00:00.000Z' },
  { id: 'draft-store', publicationStatus: 'draft', deployed: true, name: 'Borrador' },
  {
    id: 'custom-domain-store',
    publicationStatus: 'published',
    name: 'Con Dominio',
    customDomain: 'shop.example.com',
    customDomainStatus: 'active'
  }
];

describe('GET /api/sitemap-stores (served at /sitemap-stores.xml)', () => {
  beforeEach(() => {
    state.db = fakeDb({ stores: PUBLISHED_STORES });
    state.rateLimited = false;
    state.customDomain = null;
    resetStoresSitemapCacheForTests();
  });

  it('serves ONLY published /tienda/<id> URLs — no static, marketing or blog pages', async () => {
    const res = fakeRes();
    await storesSitemapHandler(platformReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/xml');
    expect(res.body).toContain('<loc>https://minitiendai.com/tienda/store-1</loc>');
    expect(res.body).toContain('<lastmod>2026-11-01T00:00:00.000Z</lastmod>');
    // Store pages only: every page type from the main sitemap is absent.
    expect(res.body).not.toContain('<loc>https://minitiendai.com/</loc>');
    expect(res.body).not.toContain('/tiendas');
    expect(res.body).not.toContain('/kb.html');
    expect(res.body).not.toContain('/blog/');
    expect(res.body).not.toContain('/en/');
    expect(res.body).not.toContain('/terms.html');
    // Draft stores never leak, custom-domain stores keep their own host out.
    expect(res.body).not.toContain('draft-store');
    expect(res.body).not.toContain('custom-domain-store');
    expect(res.body).not.toContain('shop.example.com');
  });

  it('collapses query-string variants onto the canonical URL', async () => {
    const res = fakeRes();
    await storesSitemapHandler(platformReq('/api/sitemap-stores?x=1'), res);

    expect(res.statusCode).toBe(308);
    expect(res.headers.location).toBe('/api/sitemap-stores');
    expect(state.db.collectionQueries).toBe(0);
  });

  it('rate limits anonymous reads before touching Firestore', async () => {
    state.rateLimited = true;
    const res = fakeRes();
    await storesSitemapHandler(platformReq(), res);

    expect(state.db.collectionQueries).toBe(0);
    expect(res.statusCode).toBe(0);
    expect(res.body).toBeNull();
  });

  it('serves from the in-memory cache within the TTL', async () => {
    const first = fakeRes();
    await storesSitemapHandler(platformReq(), first);
    expect(first.headers['x-minitiendai-sitemap-cache']).toBe('miss');
    // One regeneration = the three publication scans of the shared helper.
    expect(state.db.collectionQueries).toBe(3);

    const second = fakeRes();
    await storesSitemapHandler(platformReq(), second);
    expect(second.headers['x-minitiendai-sitemap-cache']).toBe('hit');
    expect(second.body).toBe(first.body);
    expect(state.db.collectionQueries).toBe(3);
  });

  it('fails closed with 503 + Retry-After when Firestore is down', async () => {
    state.db = {
      collection() {
        throw new Error('firestore down');
      }
    };
    const degraded = fakeRes();
    await storesSitemapHandler(platformReq(), degraded);
    expect(degraded.statusCode).toBe(503);
    expect(degraded.headers['x-minitiendai-sitemap-status']).toBe('degraded');
    expect(degraded.headers['retry-after']).toBe('300');
    expect(degraded.headers['cache-control']).toBe('private, no-store, max-age=0');

    // The degraded response must not poison the cache.
    state.db = fakeDb({ stores: PUBLISHED_STORES });
    const recovered = fakeRes();
    await storesSitemapHandler(platformReq(), recovered);
    expect(recovered.statusCode).toBe(200);
    expect(recovered.headers['x-minitiendai-sitemap-cache']).toBe('miss');
  });

  it('serves a customer host its own store only, never platform URLs', async () => {
    state.customDomain = { hostname: 'shop.example.com', storeId: 'custom-domain-store', ownerId: 'owner-1', status: 'active' };
    state.db = fakeDb({
      stores: PUBLISHED_STORES,
      customDomains: { 'shop.example.com': { storeId: 'custom-domain-store' } }
    });
    const res = fakeRes();
    await storesSitemapHandler({ method: 'GET', url: '/api/sitemap-stores', headers: { host: 'shop.example.com' } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<loc>https://shop.example.com/</loc>');
    expect(res.body).not.toContain('minitiendai.com/tienda');

    const unknown = fakeRes();
    await storesSitemapHandler({ method: 'GET', url: '/api/sitemap-stores', headers: { host: 'not-bound.example.com' } }, unknown);
    expect(unknown.statusCode).toBe(404);
  });
});

describe('robots.txt and routing expose the store sitemap', () => {
  it('robots.txt links both sitemaps on the platform host', async () => {
    const res = fakeRes();
    await robotsHandler({ method: 'GET', url: '/robots.txt', headers: { host: 'minitiendai.com' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Sitemap: https://minitiendai.com/sitemap.xml');
    expect(res.body).toContain('Sitemap: https://minitiendai.com/sitemap-stores.xml');
  });

  it('robots.txt keeps the sitemap links host-relative for customer hosts', async () => {
    const res = fakeRes();
    await robotsHandler({ method: 'GET', url: '/robots.txt', headers: { host: 'shop.example.com' } }, res);
    expect(res.body).toContain('Sitemap: https://shop.example.com/sitemap.xml');
    expect(res.body).toContain('Sitemap: https://shop.example.com/sitemap-stores.xml');
  });

  it('vercel.json serves /sitemap-stores.xml from the API with a bounded duration', () => {
    const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    expect(vercel.rewrites).toEqual(expect.arrayContaining([
      { source: '/sitemap-stores.xml', destination: '/api/sitemap-stores' }
    ]));
    expect(vercel.functions['api/sitemap-stores.js']).toEqual({ maxDuration: 10 });
  });
});
