import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null, rateLimited: false, rateLimitCalls: 0 }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkRateLimit: async () => {
    state.rateLimitCalls += 1;
    return !state.rateLimited;
  },
  getFirestoreDb: () => state.db
}));

const { default: sitemapHandler, resetSitemapCacheForTests } = await import('../api/sitemap.js');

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

// Firestore-shaped fake: counts the three collection scans behind
// listPublishedStoreEntries so the cache assertions are exact.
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

function platformReq(url = '/api/sitemap') {
  return { method: 'GET', url, headers: { host: 'minitiendai.com' } };
}

describe('GET /api/sitemap hardening', () => {
  beforeEach(() => {
    state.db = fakeDb({
      stores: [{ id: 'store-1', publicationStatus: 'published', name: 'Tienda Uno' }]
    });
    state.rateLimited = false;
    state.rateLimitCalls = 0;
    resetSitemapCacheForTests();
  });

  it('redirects query-string variants to the canonical URL so the CDN key collapses', async () => {
    const res = fakeRes();
    await sitemapHandler(platformReq('/api/sitemap?cachebust=1'), res);

    expect(res.statusCode).toBe(308);
    expect(res.headers.location).toBe('/api/sitemap');
    expect(res.headers['cache-control']).toContain('s-maxage=86400');
    expect(state.db.collectionQueries).toBe(0);
  });

  it('rate limits anonymous reads before touching Firestore', async () => {
    state.rateLimited = true;
    const res = fakeRes();
    await sitemapHandler(platformReq(), res);

    expect(state.rateLimitCalls).toBe(1);
    expect(state.db.collectionQueries).toBe(0);
    expect(res.statusCode).toBe(0);
    expect(res.body).toBeNull();
  });

  it('serves the platform sitemap from the in-memory cache within the TTL', async () => {
    const first = fakeRes();
    await sitemapHandler(platformReq(), first);

    expect(first.statusCode).toBe(200);
    expect(first.headers['x-minitiendai-sitemap-cache']).toBe('miss');
    // One regeneration = the three publication scans, exactly once.
    expect(state.db.collectionQueries).toBe(3);

    const second = fakeRes();
    await sitemapHandler(platformReq(), second);

    expect(second.statusCode).toBe(200);
    expect(second.headers['x-minitiendai-sitemap-cache']).toBe('hit');
    expect(second.body).toBe(first.body);
    expect(state.db.collectionQueries).toBe(3);
  });

  it('regenerates after the 60s TTL expires', async () => {
    vi.useFakeTimers();
    try {
      await sitemapHandler(platformReq(), fakeRes());
      expect(state.db.collectionQueries).toBe(3);

      vi.advanceTimersByTime(61_000);
      const second = fakeRes();
      await sitemapHandler(platformReq(), second);

      expect(second.headers['x-minitiendai-sitemap-cache']).toBe('miss');
      expect(state.db.collectionQueries).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not serve a cached body after a degraded response would have been due', async () => {
    // A Firestore failure must not poison later responses with a stale entry:
    // the degraded path bypasses the cache write, and the next healthy request
    // rebuilds it.
    state.db = {
      collection() {
        throw new Error('firestore down');
      }
    };
    const degraded = fakeRes();
    await sitemapHandler(platformReq(), degraded);
    expect(degraded.statusCode).toBe(503);
    expect(degraded.headers['x-minitiendai-sitemap-status']).toBe('degraded');

    state.db = fakeDb({ stores: [{ id: 'store-1', publicationStatus: 'published' }] });
    const recovered = fakeRes();
    await sitemapHandler(platformReq(), recovered);
    expect(recovered.statusCode).toBe(200);
    expect(recovered.headers['x-minitiendai-sitemap-cache']).toBe('miss');
  });
});
