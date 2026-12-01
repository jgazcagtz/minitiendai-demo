import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null, user: null, rateAllowed: true }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkRateLimit: async (_req, res) => {
    if (state.rateAllowed) return true;
    res.status(429).json({ ok: false, error: { code: 'rate_limited', message: 'Too many requests' } });
    return false;
  },
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'request-1');
    return 'request-1';
  },
  handleCors: () => false,
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload, requestId: 'request-1' }),
  verifyAuth: async (_req, res, { required }) => {
    if (state.user) return state.user;
    if (required) res.status(401).json({ ok: false, error: { code: 'auth_required' } });
    return null;
  }
}));

const {
  buildAccountExport,
  default: accountExportHandler,
  serializeFirestoreValue
} = await import('../api/account/export.js');

function createFirestore(initialDocuments) {
  const documents = new Map(Object.entries(initialDocuments));

  function documentSnapshot(path) {
    const value = documents.get(path);
    return {
      id: path.split('/').at(-1),
      exists: value !== undefined,
      data: () => value
    };
  }

  function querySnapshot(path, filters = []) {
    const prefix = `${path}/`;
    const docs = [];
    for (const [documentPath, value] of documents) {
      if (!documentPath.startsWith(prefix)) continue;
      if (documentPath.slice(prefix.length).includes('/')) continue;
      if (!filters.every((filter) => value?.[filter.field] === filter.value)) continue;
      docs.push(documentSnapshot(documentPath));
    }
    return { docs, empty: docs.length === 0, size: docs.length };
  }

  function collection(path, filters = []) {
    return {
      doc(id) {
        const documentPath = `${path}/${id}`;
        return {
          id,
          path: documentPath,
          async get() {
            return documentSnapshot(documentPath);
          },
          collection(name) {
            return collection(`${documentPath}/${name}`);
          }
        };
      },
      async get() {
        return querySnapshot(path, filters);
      },
      where(field, operator, value) {
        expect(operator).toBe('==');
        return collection(path, [...filters, { field, value }]);
      }
    };
  }

  return { collection };
}

function response() {
  const headers = new Map();
  return {
    body: null,
    statusCode: 0,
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

describe('account data export', () => {
  beforeEach(() => {
    state.db = null;
    state.user = { uid: 'user-1', email: 'owner@example.com', email_verified: true, admin: true };
    state.rateAllowed = true;
  });

  it('serializes Firestore values without SDK internals or secrets', () => {
    const timestamp = {
      _seconds: 10,
      _nanoseconds: 20,
      toDate: () => new Date('2026-08-01T12:00:00.000Z')
    };
    const serialized = serializeFirestoreValue({
      createdAt: timestamp,
      nested: { enabled: true, apiKey: 'server-secret', _internal: 'hidden' },
      location: { latitude: 19.4326, longitude: -99.1332, _validator: 'hidden' },
      reference: { path: 'stores/store-1', firestore: { credentials: 'server-secret' } }
    });

    expect(serialized).toEqual({
      createdAt: '2026-08-01T12:00:00.000Z',
      nested: { enabled: true },
      location: { latitude: 19.4326, longitude: -99.1332 },
      reference: { path: 'stores/store-1' }
    });
  });

  it('exports only UID-owned and owned-store records', async () => {
    const timestamp = { toDate: () => new Date('2026-07-31T10:00:00.000Z') };
    state.db = createFirestore({
      'users/user-1': {
        email: 'owner@example.com',
        displayName: 'Owner',
        subscriptionStatus: 'free',
        isSuperAdmin: true,
        customClaims: { admin: true },
        createdAt: timestamp
      },
      'users/user-2': { email: 'other@example.com' },
      'stores/store-1': { userId: 'user-1', name: 'My Store', telegramChatId: 'my-chat', createdAt: timestamp },
      'stores/store-2': { userId: 'user-2', name: 'Other Store' },
      'products/product-1': { storeId: 'store-1', ownerId: 'user-1', name: 'Mine' },
      'products/product-2': { storeId: 'store-2', ownerId: 'user-2', name: 'Other' },
      'categories/category-1': { storeId: 'store-1', ownerId: 'user-1', name: 'Mine' },
      'categories/category-2': { storeId: 'store-2', ownerId: 'user-2', name: 'Other' },
      'orders/order-1': { ownerId: 'user-1', storeId: 'store-1', customerName: 'Customer', createdAt: timestamp },
      'orders/order-2': { ownerId: 'user-2', storeId: 'store-2', customerName: 'Other customer' },
      'payments/payment-1': { userId: 'user-1', amount: 100, providerResponse: { signature: 'secret' } },
      'payments/payment-2': { userId: 'user-2', amount: 999 },
      'subscriptions/user-1': { status: 'free', updatedAt: timestamp },
      'subscriptions/user-2': { status: 'premium' },
      'domain_purchases/user-1': { domain: 'mine.store' },
      'premium_store_purchases/user-1': { storeId: 'store-1', status: 'complete' },
      'support_messages/ticket-1': {
        userId: 'user-1',
        subject: 'privacy',
        message: 'My request',
        adminNotes: 'Internal note',
        replies: [{ message: 'Received', sentAt: timestamp, adminId: 'admin-1' }]
      },
      'support_messages/ticket-2': { userId: 'user-2', message: 'Other ticket' },
      'stores/store-1/reviews/review-1': { reviewerName: 'Customer', comment: 'Great', createdAt: timestamp },
      'stores/store-1/coupons/coupon-1': { code: 'MINE', active: true },
      'stores/store-2/reviews/review-2': { reviewerName: 'Other', comment: 'Private to other owner' },
      'stores/store-2/coupons/coupon-2': { code: 'OTHER' }
    });

    const accountExport = await buildAccountExport(state.db, state.user, new Date('2026-08-01T00:00:00.000Z'));

    expect(accountExport.account).toEqual({
      uid: 'user-1',
      email: 'owner@example.com',
      emailVerified: true,
      displayName: null,
      phoneNumber: null,
      photoURL: null
    });
    expect(accountExport.data.profile).toMatchObject({
      id: 'user-1',
      email: 'owner@example.com',
      subscriptionStatus: 'free',
      createdAt: '2026-07-31T10:00:00.000Z'
    });
    expect(accountExport.data.profile).not.toHaveProperty('isSuperAdmin');
    expect(accountExport.data.profile).not.toHaveProperty('customClaims');
    expect(accountExport.data.stores.map((item) => item.id)).toEqual(['store-1']);
    expect(accountExport.data.products.map((item) => item.id)).toEqual(['product-1']);
    expect(accountExport.data.categories.map((item) => item.id)).toEqual(['category-1']);
    expect(accountExport.data.orders.map((item) => item.id)).toEqual(['order-1']);
    expect(accountExport.data.payments.map((item) => item.id)).toEqual(['payment-1']);
    expect(accountExport.data.payments[0]).not.toHaveProperty('providerResponse');
    expect(accountExport.data.subscriptions.map((item) => item.id)).toEqual(['user-1']);
    expect(accountExport.data.purchases.domains).toEqual([{ domain: 'mine.store', id: 'user-1', type: 'domain' }]);
    expect(accountExport.data.purchases.premiumStores[0]).toMatchObject({ id: 'user-1', storeId: 'store-1' });
    expect(accountExport.data.supportTickets.map((item) => item.id)).toEqual(['ticket-1']);
    expect(accountExport.data.supportTickets[0]).not.toHaveProperty('adminNotes');
    expect(accountExport.data.supportTickets[0].replies).toEqual([
      { message: 'Received', sentAt: '2026-07-31T10:00:00.000Z' }
    ]);
    expect(accountExport.data.reviews).toEqual([
      { reviewerName: 'Customer', comment: 'Great', createdAt: '2026-07-31T10:00:00.000Z', id: 'review-1', storeId: 'store-1' }
    ]);
    expect(accountExport.data.coupons).toEqual([
      { code: 'MINE', active: true, id: 'coupon-1', storeId: 'store-1' }
    ]);
    expect(JSON.stringify(accountExport)).not.toContain('other@example.com');
    expect(JSON.stringify(accountExport)).not.toContain('Other Store');
    expect(accountExport.counts).toMatchObject({ stores: 1, products: 1, orders: 1, reviews: 1, coupons: 1 });
  });

  it('requires authentication, rate limits exports and marks responses no-store', async () => {
    const unauthenticatedResponse = response();
    state.user = null;
    await accountExportHandler({ method: 'GET', headers: {} }, unauthenticatedResponse);
    expect(unauthenticatedResponse.statusCode).toBe(401);
    expect(unauthenticatedResponse.getHeader('cache-control')).toContain('no-store');

    state.user = { uid: 'user-1' };
    state.rateAllowed = false;
    const limitedResponse = response();
    await accountExportHandler({ method: 'GET', headers: {} }, limitedResponse);
    expect(limitedResponse.statusCode).toBe(429);
    expect(limitedResponse.body.error.code).toBe('rate_limited');
    expect(limitedResponse.getHeader('cache-control')).toContain('no-store');
  });

  it('returns a downloadable JSON envelope for the authenticated account', async () => {
    state.db = createFirestore({ 'users/user-1': { email: 'owner@example.com' } });
    const res = response();

    await accountExportHandler({ method: 'GET', headers: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.export.account.uid).toBe('user-1');
    expect(res.getHeader('cache-control')).toBe('private, no-store, max-age=0');
    expect(res.getHeader('content-disposition')).toContain('minitiendai-datos-');
  });
});
