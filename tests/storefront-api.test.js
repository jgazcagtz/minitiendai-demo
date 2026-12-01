import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifiedCustomDomain } from './helpers/custom-domain-fixture.js';

const state = vi.hoisted(() => ({ db: null, user: null }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'request-1');
    return 'request-1';
  },
  handleCors: () => false,
  checkRateLimit: async () => true,
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, data) => res.status(200).json({ ok: true, ...data, requestId: 'request-1' }),
  verifyAuth: vi.fn(async () => state.user)
}));

const { default: storefrontHandler } = await import('../api/storefront.js');

function documentSnapshot(id, data) {
  return { id, exists: data != null, data: () => data };
}

function createDb({ store, products = [], categories = [], customDomains = {} }) {
  const reads = { store: 0, products: 0, categories: 0 };
  const db = {
    reads,
    collection(name) {
      if (name === 'stores') {
        return {
          doc(id) {
            return {
              async get() {
                reads.store += 1;
                return documentSnapshot(id, store);
              }
            };
          }
        };
      }
      if (name === 'custom_domains') {
        return {
          doc(id) {
            return {
              async get() {
                return documentSnapshot(id, customDomains[id] || null);
              }
            };
          }
        };
      }
      const rows = name === 'products' ? products : categories;
      return {
        where(field, operator, value) {
          expect([field, operator, value]).toEqual(['storeId', '==', 'store-1']);
          return {
            limit() {
              return this;
            },
            async get() {
              reads[name] += 1;
              return { docs: rows.map((row) => documentSnapshot(row.id, row.data)) };
            }
          };
        }
      };
    }
  };
  return db;
}

function request({ authorization = '', method = 'GET', id = 'store-1', host = '' } = {}) {
  const headers = authorization ? { authorization } : {};
  if (host) headers.host = host;
  return {
    method,
    url: `/api/storefront?id=${encodeURIComponent(id)}`,
    headers
  };
}

function response() {
  const headers = new Map();
  return {
    statusCode: 0,
    body: null,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name) {
      return headers.get(name.toLowerCase());
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

describe('GET /api/storefront', () => {
  beforeEach(() => {
    state.db = null;
    state.user = null;
  });

  it('serves a cached sanitized snapshot for a canonically published store', async () => {
    state.db = createDb({
      store: {
        name: 'Published Store',
        userId: 'owner-1',
        telegramChatId: 'private-chat',
        publicationStatus: 'published',
        views: 12,
        updatedAt: { seconds: 5 },
        phone: '5512345678',
        designSettings: { heroStyle: 'split', internal: true }
      },
      products: [
        { id: 'older', data: { storeId: 'store-1', name: 'Older', price: 10, available: true, createdAt: new Date(1) } },
        { id: 'newer', data: { storeId: 'store-1', name: 'Newer', price: 20, available: true, createdAt: new Date(2), userId: 'owner-1' } },
        { id: 'hidden', data: { storeId: 'store-1', name: 'Hidden', available: false } }
      ],
      categories: [{ id: 'category-1', data: { storeId: 'store-1', name: 'Featured', createdAt: new Date(3) } }]
    });
    const res = response();

    await storefrontHandler(request(), res);

    expect(res.statusCode).toBe(200);
    expect(res.getHeader('cache-control')).toContain('s-maxage=30');
    expect(res.getHeader('vary')).toBe('Origin, Host, Authorization');
    expect(res.body.preview).toBe(false);
    expect(res.body.store).toMatchObject({ id: 'store-1', name: 'Published Store', phone: '5512345678' });
    expect(res.body.store).not.toHaveProperty('userId');
    expect(res.body.store).not.toHaveProperty('telegramChatId');
    expect(res.body.store).not.toHaveProperty('publicationStatus');
    expect(res.body.store).not.toHaveProperty('views');
    expect(res.body.store).not.toHaveProperty('updatedAt');
    expect(res.body.products.map((product) => product.id)).toEqual(['newer', 'older']);
    expect(res.body.products[0]).not.toHaveProperty('storeId');
    expect(res.body.products[0]).not.toHaveProperty('userId');
  });

  it('keeps legacy-published stores available during canonical migration', async () => {
    state.db = createDb({
      store: { name: 'Legacy Store', userId: 'owner-1', deployed: true, isDeployed: true },
      products: [{ id: 'product-1', data: { name: 'Do not read' } }]
    });
    const res = response();

    await storefrontHandler(request(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.store.name).toBe('Legacy Store');
    expect(state.db.reads.products).toBe(1);
    expect(state.db.reads.categories).toBe(1);
    expect(res.getHeader('cache-control')).toContain('s-maxage=30');
  });

  it('allows a verified owner to preview a draft without shared caching', async () => {
    state.user = { uid: 'owner-1' };
    state.db = createDb({
      store: { name: 'Draft Store', userId: 'owner-1', publicationStatus: 'draft', telegramChatId: 'private-chat' },
      products: [{ id: 'product-1', data: { storeId: 'store-1', name: 'Preview Product', available: true } }]
    });
    const res = response();

    await storefrontHandler(request({ authorization: 'Bearer owner-token' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.preview).toBe(true);
    expect(res.body.store).not.toHaveProperty('userId');
    expect(res.body.store).not.toHaveProperty('telegramChatId');
    expect(res.getHeader('cache-control')).toBe('private, no-store, max-age=0');
  });

  it('allows an admin preview but hides drafts from other authenticated users', async () => {
    state.user = { uid: 'admin-1', admin: true };
    state.db = createDb({ store: { name: 'Draft Store', userId: 'owner-1', publicationStatus: 'draft' } });
    const adminRes = response();
    await storefrontHandler(request({ authorization: 'Bearer admin-token' }), adminRes);
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.body.preview).toBe(true);

    state.user = { uid: 'other-user' };
    const otherRes = response();
    await storefrontHandler(request({ authorization: 'Bearer other-token' }), otherRes);
    expect(otherRes.statusCode).toBe(404);
    expect(otherRes.body.error.code).toBe('store_not_found');
  });

  it('resolves a published storefront from an active verified custom Host without a query id', async () => {
    state.db = createDb({
      store: { name: 'Custom Store', userId: 'owner-1', publicationStatus: 'published' },
      customDomains: {
        'shop.example.com': verifiedCustomDomain({
          hostname: 'shop.example.com',
          storeId: 'store-1',
          ownerId: 'owner-1',
          connectionGeneration: 'connection-storefront-1'
        })
      }
    });
    const res = response();

    await storefrontHandler(request({ id: '', host: 'shop.example.com' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.store).toMatchObject({ id: 'store-1', name: 'Custom Store' });
    expect(res.getHeader('x-minitiendai-store-id')).toBe('store-1');
    expect(res.getHeader('vary')).toBe('Origin, Host, Authorization');
  });

  it('advertises a legacy redirect target only after matching the active server-owned reservation', async () => {
    state.db = createDb({
      store: {
        name: 'Custom Store', userId: 'owner-1', publicationStatus: 'published',
        customDomain: 'shop.example.com', customDomainStatus: 'active'
      },
      customDomains: {
        'shop.example.com': verifiedCustomDomain({
          hostname: 'shop.example.com', storeId: 'store-1', ownerId: 'owner-1',
          connectionGeneration: 'connection-storefront-2'
        })
      }
    });
    const verified = response();
    await storefrontHandler(request(), verified);
    expect(verified.getHeader('x-minitiendai-custom-domain')).toBe('shop.example.com');

    state.db = createDb({
      store: {
        name: 'Unverified', userId: 'owner-1', publicationStatus: 'published',
        customDomain: 'unverified.example.com', customDomainStatus: 'active'
      },
      customDomains: {}
    });
    const unverified = response();
    await storefrontHandler(request(), unverified);
    expect(unverified.getHeader('x-minitiendai-custom-domain')).toBeUndefined();
  });

  it('rejects inactive custom hosts and a mismatched id instead of falling back to the query tenant', async () => {
    state.db = createDb({
      store: { name: 'Store', userId: 'owner-1', publicationStatus: 'published' },
      customDomains: {
        'pending.example.com': {
          hostname: 'pending.example.com', storeId: 'store-1', ownerId: 'owner-1',
          role: 'primary', status: 'dns_required'
        },
        'shop.example.com': verifiedCustomDomain({
          hostname: 'shop.example.com', storeId: 'store-1', ownerId: 'owner-1',
          connectionGeneration: 'connection-storefront-3'
        })
      }
    });

    const pendingRes = response();
    await storefrontHandler(request({ id: '', host: 'pending.example.com' }), pendingRes);
    expect(pendingRes.statusCode).toBe(404);

    const mismatchRes = response();
    await storefrontHandler(request({ id: 'other-store', host: 'shop.example.com' }), mismatchRes);
    expect(mismatchRes.statusCode).toBe(404);
  });
});
