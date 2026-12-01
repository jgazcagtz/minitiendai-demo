import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mocks = vi.hoisted(() => ({
  bucket: { deleteFiles: vi.fn() },
  db: null,
  getStorage: vi.fn(),
  user: null
}));

vi.mock('firebase-admin/storage', () => ({
  getStorage: mocks.getStorage
}));
vi.mock('../api/notify.js', () => ({ sendAdminNotification: async () => {} }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: async () => true,
  FieldValue: { serverTimestamp: () => 'server-time' },
  getFirebaseApp: () => ({ options: { projectId: 'minitiendai' } }),
  getFirestoreDb: () => mocks.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'request-1');
    return 'request-1';
  },
  handleCors: () => false,
  sanitizePrompt: (value, { maxLength = 5000 } = {}) => String(value ?? '').trim().slice(0, maxLength),
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload = {}) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => mocks.user
}));

const {
  filterActiveStores,
  getStoreLifecycleStatus,
  isStoreActive,
  STORE_LIFECYCLE_STATUS
} = await import('../api/lib/store-lifecycle.js');
const { evaluateStoreLimit } = await import('../api/lib/store-limits.js');
const { default: createHandler } = await import('../api/stores/create.js');
const {
  default: lifecycleHandler,
  deleteQueryInBatches,
  resolveStorageBucketName
} = await import('../api/stores/lifecycle.js');

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function response() {
  const headers = new Map();
  return {
    body: null,
    statusCode: 0,
    getHeader(name) {
      return headers.get(name.toLowerCase());
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    status(code) {
      this.statusCode = code;
      return this;
    }
  };
}

function request(body) {
  return { method: 'POST', headers: {}, body };
}

function createFirestore(initialDocuments) {
  const documents = new Map(Object.entries(initialDocuments));
  const transactionUpdates = [];
  let autoId = 0;
  let transactionQueue = Promise.resolve();

  function snapshot(ref) {
    const value = documents.get(ref.path);
    return {
      id: ref.id,
      exists: value !== undefined,
      ref,
      data: () => value
    };
  }

  function querySnapshot(query) {
    const docs = [];
    for (const path of documents.keys()) {
      const prefix = `${query.path}/`;
      if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) continue;
      const ref = docRef(query.path, path.slice(prefix.length));
      const snap = snapshot(ref);
      if (query.filters.every(filter => snap.data()?.[filter.field] === filter.value)) docs.push(snap);
    }
    const limited = query.max ? docs.slice(0, query.max) : docs;
    return { docs: limited, empty: limited.length === 0, size: limited.length };
  }

  function queryRef(path, filters = [], max = 0) {
    return {
      kind: 'query',
      path,
      filters,
      max,
      async get() {
        return querySnapshot(this);
      },
      limit(value) {
        return queryRef(path, filters, value);
      },
      where(field, _operator, value) {
        return queryRef(path, [...filters, { field, value }], max);
      }
    };
  }

  function docRef(collectionPath, id) {
    const path = `${collectionPath}/${id}`;
    return {
      kind: 'doc',
      id,
      path,
      collection(name) {
        return queryRef(`${path}/${name}`);
      },
      async delete() {
        documents.delete(path);
      },
      async get() {
        return snapshot(this);
      }
    };
  }

  const db = {
    documents,
    transactionUpdates,
    batch() {
      const refs = [];
      return {
        delete(ref) {
          refs.push(ref);
        },
        async commit() {
          refs.forEach(ref => documents.delete(ref.path));
        }
      };
    },
    collection(name) {
      const query = queryRef(name);
      return {
        ...query,
        doc(id) {
          return docRef(name, id || `generated-${++autoId}`);
        }
      };
    },
    async runTransaction(callback) {
      // Model Firestore's serialized commits; each callback reads the latest
      // state rather than the preflight snapshot held by competing requests.
      const previous = transactionQueue;
      let release;
      transactionQueue = new Promise(resolve => { release = resolve; });
      await previous;
      try {
      const operations = [];
      const result = await callback({
        async get(ref) {
          return ref.kind === 'query' ? querySnapshot(ref) : snapshot(ref);
        },
        delete(ref) {
          operations.push(() => documents.delete(ref.path));
        },
        set(ref, data, options) {
          operations.push(() => {
            const previous = options?.merge ? documents.get(ref.path) || {} : {};
            documents.set(ref.path, { ...previous, ...data });
            transactionUpdates.push({ type: 'set', path: ref.path, data });
          });
        },
        update(ref, data) {
          operations.push(() => {
            documents.set(ref.path, { ...(documents.get(ref.path) || {}), ...data });
            transactionUpdates.push({ type: 'update', path: ref.path, data });
          });
        }
      });
      operations.forEach(operation => operation());
      return result;
      } finally {
        release();
      }
    }
  };

  return db;
}

describe('canonical store lifecycle model', () => {
  it('keeps legacy stores active and fails closed for unknown canonical values', () => {
    expect(getStoreLifecycleStatus({})).toBe(STORE_LIFECYCLE_STATUS.ACTIVE);
    expect(isStoreActive({ lifecycleStatus: 'active' })).toBe(true);
    expect(isStoreActive({ lifecycleStatus: 'archived' })).toBe(false);
    expect(isStoreActive({ lifecycleStatus: 'deleting' })).toBe(false);
    expect(isStoreActive({ lifecycleStatus: 'unexpected' })).toBe(false);
  });

  it('excludes archived and deleting stores from active limits', () => {
    const stores = [
      { storeType: 'store', lifecycleStatus: 'archived' },
      { storeType: 'menu', lifecycleStatus: 'deleting' }
    ];
    expect(filterActiveStores(stores)).toHaveLength(0);
    expect(evaluateStoreLimit(stores, 'store')).toMatchObject({ allowed: true, activeStoreCount: 0 });
  });

  it('allows a second active business with the same type', () => {
    const result = evaluateStoreLimit([{ storeType: 'store', lifecycleStatus: 'active' }], 'store');
    expect(result).toMatchObject({ allowed: true, activeStoreCount: 1 });
  });

  it.each(['store', 'menu'])('rejects a third active %s regardless of the existing types', (storeType) => {
    const stores = [{ storeType: 'store' }, { storeType: 'store', lifecycleStatus: 'active' }];
    expect(evaluateStoreLimit(stores, storeType)).toMatchObject({ allowed: false, code: 'store_limit_reached', activeStoreCount: 2 });
    expect(evaluateStoreLimit(stores, storeType, { hasMultipleStores: true }).allowed).toBe(true);
    expect(evaluateStoreLimit(stores, storeType, { isAdmin: true }).allowed).toBe(true);
  });

  it('uses an explicit bucket override before the project default', () => {
    expect(resolveStorageBucketName({ options: { storageBucket: 'app-bucket' } }, {})).toBe('app-bucket');
    expect(resolveStorageBucketName({ options: {} }, { FIREBASE_STORAGE_BUCKET: 'override-bucket' }))
      .toBe('override-bucket');
  });

  it('deletes arbitrarily large owned queries in bounded batches', async () => {
    const documents = Object.fromEntries(
      Array.from({ length: 405 }, (_, index) => [
        `products/product-${index}`,
        { storeId: 'store-1' }
      ])
    );
    documents['orders/order-1'] = { storeId: 'store-1' };
    const db = createFirestore(documents);

    const deleted = await deleteQueryInBatches(
      db,
      db.collection('products').where('storeId', '==', 'store-1')
    );

    expect(deleted).toBe(405);
    expect([...db.documents.keys()].filter(path => path.startsWith('products/'))).toHaveLength(0);
    expect(db.documents.has('orders/order-1')).toBe(true);
  });
});

describe('store creation API quota', () => {
  beforeEach(() => {
    mocks.user = { uid: 'owner-1', email: 'owner@example.test', admin: false };
    mocks.db = createFirestore({
      'stores/store-1': { userId: 'owner-1', storeType: 'store' },
      'users/owner-1': { storeCount: 99, storesCreated: 42 }
    });
  });

  it.each(['manual', 'template', 'import', 'ai'])('creates a second store through %s despite stale lifetime and active counters', async (source) => {
    const res = response();
    await createHandler(request({ source, store: { name: 'Ferretería Dos', storeType: 'store' }, idempotencyKey: `second-${source}` }), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.db.documents.get(`stores/${res.body.storeId}`).storeType).toBe('store');
    expect(mocks.db.documents.get('users/owner-1')).toMatchObject({ storeCount: 2, storesCreated: 43 });
    const third = response();
    await createHandler(request({ store: { storeType: 'menu' }, idempotencyKey: `third-${source}` }), third);
    expect(third.statusCode).toBe(403);
    expect(third.body.error.code).toBe('store_limit_reached');
  });

  it('allows two menus and does not count archived or deleting businesses', async () => {
    mocks.db.documents.set('stores/store-1', { userId: 'owner-1', storeType: 'menu' });
    mocks.db.documents.set('stores/archived', { userId: 'owner-1', lifecycleStatus: 'archived' });
    mocks.db.documents.set('stores/deleting', { userId: 'owner-1', lifecycleStatus: 'deleting' });
    const res = response();
    await createHandler(request({ store: { storeType: 'menu' }, idempotencyKey: 'second-menu' }), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.db.documents.get('users/owner-1').storeCount).toBe(2);
  });

  it('deduplicates a retried successful request even when both active slots are now full', async () => {
    const payload = { store: { storeType: 'store' }, idempotencyKey: 'stable-request' };
    const first = response();
    const retry = response();
    await createHandler(request(payload), first);
    await createHandler(request(payload), retry);
    expect(retry.body).toMatchObject({ storeId: first.body.storeId, deduplicated: true });
    expect(mocks.db.documents.get('users/owner-1').storesCreated).toBe(43);
  });

  it('rechecks capacity inside each transaction so competing creates cannot take one remaining slot twice', async () => {
    const first = response();
    const second = response();
    await Promise.all([
      createHandler(request({ store: { storeType: 'store' }, idempotencyKey: 'concurrent-one' }), first),
      createHandler(request({ store: { storeType: 'store' }, idempotencyKey: 'concurrent-two' }), second)
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 403]);
    expect(mocks.db.documents.get('users/owner-1')).toMatchObject({ storeCount: 2, storesCreated: 43 });
  });
});

describe('store lifecycle API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bucket.deleteFiles.mockResolvedValue(undefined);
    mocks.getStorage.mockReturnValue({ bucket: vi.fn(() => mocks.bucket) });
    mocks.user = { uid: 'owner-1', admin: false };
  });

  it('archives only an owner store and atomically returns publication to draft', async () => {
    mocks.db = createFirestore({
      'stores/store-1': {
        name: 'Mi Negocio',
        userId: 'owner-1',
        storeType: 'store',
        lifecycleStatus: 'active',
        publicationStatus: 'published',
        deployed: true,
        published: true
      },
      'users/owner-1': { storeCount: 1, storesCreated: 1 }
    });
    const res = response();

    await lifecycleHandler(request({ action: 'archive', storeId: 'store-1', confirmed: true }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      action: 'archive',
      lifecycleStatus: 'archived',
      publicationStatus: 'draft',
      activeStoreCount: 0
    });
    expect(mocks.db.documents.get('stores/store-1')).toMatchObject({
      lifecycleStatus: 'archived',
      publicationStatus: 'draft',
      deployed: false,
      published: false
    });
    expect(mocks.db.documents.get('users/owner-1')).toMatchObject({ storeCount: 0, storesCreated: 1 });
  });

  it('rejects a different signed-in owner', async () => {
    mocks.user = { uid: 'attacker', admin: false };
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'active' }
    });
    const res = response();

    await lifecycleHandler(request({ action: 'archive', storeId: 'store-1', confirmed: true }), res);

    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('store_forbidden');
  });

  it('allows an admin claim to archive a store for its canonical owner', async () => {
    mocks.user = { uid: 'admin-1', admin: true };
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'active' },
      'users/owner-1': { storeCount: 1, storesCreated: 1 }
    });
    const res = response();

    await lifecycleHandler(request({ action: 'archive', storeId: 'store-1', confirmed: true }), res);

    expect(res.statusCode).toBe(200);
    expect(mocks.db.documents.get('stores/store-1')).toMatchObject({
      lifecycleStatus: 'archived',
      archivedBy: 'admin-1'
    });
    expect(mocks.db.documents.get('users/owner-1')).toMatchObject({ storeCount: 0 });
  });

  it('restores an archived store as a draft when an active slot is available', async () => {
    mocks.db = createFirestore({
      'stores/store-1': {
        name: 'Mi Negocio',
        userId: 'owner-1',
        storeType: 'store',
        lifecycleStatus: 'archived',
        publicationStatus: 'published',
        deployed: true
      },
      'stores/menu-1': { name: 'Mi Menú', userId: 'owner-1', storeType: 'menu', lifecycleStatus: 'active' },
      'users/owner-1': { storeCount: 1, storesCreated: 2 }
    });
    const res = response();

    await lifecycleHandler(request({ action: 'restore', storeId: 'store-1', confirmed: true }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      lifecycleStatus: 'active',
      publicationStatus: 'draft',
      activeStoreCount: 2
    });
    expect(mocks.db.documents.get('stores/store-1')).toMatchObject({
      lifecycleStatus: 'active',
      publicationStatus: 'draft',
      deployed: false,
      archivedAt: null
    });
  });

  it('restores a second business with the same type', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Archivada', userId: 'owner-1', storeType: 'store', lifecycleStatus: 'archived' },
      'stores/store-2': { name: 'Activa', userId: 'owner-1', storeType: 'store', lifecycleStatus: 'active' },
      'users/owner-1': { storeCount: 1, storesCreated: 2 }
    });
    const res = response();

    await lifecycleHandler(request({ action: 'restore', storeId: 'store-1', confirmed: true }), res);

    expect(res.statusCode).toBe(200);
    expect(mocks.db.documents.get('stores/store-1').lifecycleStatus).toBe('active');
  });

  it('refuses restore when two other businesses are active even if counters are stale', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Archivada', userId: 'owner-1', storeType: 'store', lifecycleStatus: 'archived' },
      'stores/store-2': { name: 'Activa', userId: 'owner-1', storeType: 'store', lifecycleStatus: 'active' },
      'stores/menu-1': { name: 'Menú', userId: 'owner-1', storeType: 'menu' },
      'users/owner-1': { storeCount: 0, storesCreated: 0 }
    });
    const res = response();
    await lifecycleHandler(request({ action: 'restore', storeId: 'store-1', confirmed: true }), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('store_limit_reached');
    expect(mocks.db.documents.get('stores/store-1').lifecycleStatus).toBe('archived');
  });

  it('requires an archived store and exact typed name before permanent deletion', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'active' }
    });
    const res = response();

    await lifecycleHandler(request({
      action: 'delete',
      storeId: 'store-1',
      confirmed: true,
      confirmation: 'Mi Negocio'
    }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('store_must_be_archived');
    expect(mocks.bucket.deleteFiles).not.toHaveBeenCalled();
  });

  it('rejects archive/restore when lifecycleStatus is an unknown enum value', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'paused' }
    });
    const archiveRes = response();

    await lifecycleHandler(request({
      action: 'archive',
      storeId: 'store-1',
      confirmed: true
    }), archiveRes);

    expect(archiveRes.statusCode).toBe(409);
    expect(archiveRes.body.error.code).toBe('invalid_lifecycle_status');

    const restoreRes = response();
    await lifecycleHandler(request({
      action: 'restore',
      storeId: 'store-1',
      confirmed: true
    }), restoreRes);

    expect(restoreRes.statusCode).toBe(409);
    expect(restoreRes.body.error.code).toBe('invalid_lifecycle_status');
  });

  it('rejects permanent deletion when the typed name does not match', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'archived' }
    });
    const res = response();

    await lifecycleHandler(request({
      action: 'delete',
      storeId: 'store-1',
      confirmed: true,
      confirmation: 'Otro negocio'
    }), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('delete_confirmation_mismatch');
    expect(mocks.bucket.deleteFiles).not.toHaveBeenCalled();
  });

  it('blocks permanent deletion until the store custom domain is fully disconnected', async () => {
    mocks.db = createFirestore({
      'stores/store-1': {
        name: 'Mi Negocio',
        userId: 'owner-1',
        lifecycleStatus: 'archived',
        customDomain: 'example.com',
        customDomainStatus: 'active'
      },
      'custom_domains/example.com': {
        hostname: 'example.com',
        storeId: 'store-1',
        ownerId: 'owner-1',
        role: 'primary',
        status: 'active',
        providerDetached: false
      }
    });
    const res = response();

    await lifecycleHandler(request({
      action: 'delete',
      storeId: 'store-1',
      confirmed: true,
      confirmation: 'Mi Negocio'
    }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('custom_domain_disconnect_required');
    expect(mocks.db.documents.get('stores/store-1').lifecycleStatus).toBe('archived');
    expect(mocks.bucket.deleteFiles).not.toHaveBeenCalled();
  });

  it('removes owned content and images but preserves order and payment history', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', storeType: 'store', lifecycleStatus: 'archived' },
      'stores/store-1/reviews/review-1': { rating: 5 },
      'stores/store-1/coupons/coupon-1': { code: 'SAVE' },
      'users/owner-1': { storeCount: 0, storesCreated: 1 },
      'products/product-1': { storeId: 'store-1', ownerId: 'owner-1' },
      'categories/category-1': { storeId: 'store-1', ownerId: 'owner-1' },
      'orders/order-1': { storeId: 'store-1', ownerId: 'owner-1' },
      'payments/payment-1': { storeId: 'store-1', userId: 'owner-1' },
      'notification_failures/failure-1': { storeId: 'store-1' },
      '_idempotency/order-key': { storeId: 'store-1' },
      '_notifications/new-store-store-1': { sent: true }
    });
    const res = response();

    await lifecycleHandler(request({
      action: 'delete',
      storeId: 'store-1',
      confirmed: true,
      confirmation: 'Mi Negocio'
    }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      action: 'delete',
      lifecycleStatus: 'deleted',
      deleted: { products: 1, categories: 1, reviews: 1, coupons: 1 },
      storagePrefixDeleted: true,
      retainedRecords: ['orders', 'payments', 'notification_failures', '_idempotency',
        'paymentLedger', 'paymentRefunds', 'paymentEvents', 'paymentConnections', 'paymentConnectionVersions']
    });
    expect(mocks.db.documents.has('stores/store-1')).toBe(false);
    expect(mocks.db.documents.has('products/product-1')).toBe(false);
    expect(mocks.db.documents.has('categories/category-1')).toBe(false);
    expect(mocks.db.documents.has('stores/store-1/reviews/review-1')).toBe(false);
    expect(mocks.db.documents.has('stores/store-1/coupons/coupon-1')).toBe(false);
    expect(mocks.db.documents.has('orders/order-1')).toBe(true);
    expect(mocks.db.documents.has('payments/payment-1')).toBe(true);
    expect(mocks.db.documents.has('notification_failures/failure-1')).toBe(true);
    expect(mocks.db.documents.has('_idempotency/order-key')).toBe(true);
    expect(mocks.db.documents.has('_store_deletions/store-1')).toBe(false);
    expect(mocks.bucket.deleteFiles).toHaveBeenCalledTimes(2);
    expect(mocks.bucket.deleteFiles).toHaveBeenCalledWith({ prefix: 'stores/store-1/', force: true });
  });

  it.each(['creating', 'creation_retry', 'pending', 'paid', 'partially_refunded', 'refund_pending', 'disputed'])(
    'blocks store deletion while an integrated payment is %s before removing any content', async status => {
      mocks.db = createFirestore({
        'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'archived' },
        'products/product-1': { storeId: 'store-1', stock: 4 },
        'paymentLedger/order-1': { storeId: 'store-1', ownerId: 'owner-1', status, inventoryState: 'reserved' }
      });
      const res = response();
      await lifecycleHandler(request({ action: 'delete', storeId: 'store-1', confirmed: true, confirmation: 'Mi Negocio' }), res);
      expect(res.statusCode).toBe(409);
      expect(res.body.error.code).toBe('store_payments_unresolved');
      expect(mocks.bucket.deleteFiles).not.toHaveBeenCalled();
      expect(mocks.db.documents.get('stores/store-1').lifecycleStatus).toBe('archived');
      expect(mocks.db.documents.has('products/product-1')).toBe(true);
    });

  it('allows archiving with open payments and preserves resolved marketplace history on later deletion', async () => {
    mocks.db = createFirestore({
      'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'active' },
      'users/owner-1': { storeCount: 1 },
      'paymentLedger/order-1': { storeId: 'store-1', ownerId: 'owner-1', status: 'paid', inventoryState: 'reserved' },
      'paymentConnectionVersions/version-1': { storeId: 'store-1', ownerId: 'owner-1' }
    });
    const archived = response();
    await lifecycleHandler(request({ action: 'archive', storeId: 'store-1', confirmed: true }), archived);
    expect(archived.statusCode).toBe(200);
    Object.assign(mocks.db.documents.get('paymentLedger/order-1'), { status: 'refunded', inventoryState: 'released', pendingRefund: null });
    const deleted = response();
    await lifecycleHandler(request({ action: 'delete', storeId: 'store-1', confirmed: true, confirmation: 'Mi Negocio' }), deleted);
    expect(deleted.statusCode).toBe(200);
    expect(mocks.db.documents.has('paymentLedger/order-1')).toBe(true);
    expect(mocks.db.documents.has('paymentConnectionVersions/version-1')).toBe(true);
  });

  it.each(['pendingRefund', 'inventoryReviewRequired', 'couponReviewRequired', 'feeReconciliationRequired', 'captureReviewRequired'])(
    'blocks deletion of terminal payments with unresolved %s', async flag => {
      mocks.db = createFirestore({
        'stores/store-1': { name: 'Mi Negocio', userId: 'owner-1', lifecycleStatus: 'archived' },
        'paymentLedger/order-1': { storeId: 'store-1', ownerId: 'owner-1', status: 'refunded', inventoryState: 'released', [flag]: true }
      });
      const res = response();
      await lifecycleHandler(request({ action: 'delete', storeId: 'store-1', confirmed: true, confirmation: 'Mi Negocio' }), res);
      expect(res.body.error.code).toBe('store_payments_unresolved');
      expect(mocks.bucket.deleteFiles).not.toHaveBeenCalled();
    });

  it('resumes cleanup from a tombstone after the store document is already gone', async () => {
    mocks.db = createFirestore({
      '_store_deletions/store-1': {
        ownerId: 'owner-1',
        storeId: 'store-1',
        storeName: 'Mi Negocio'
      },
      'products/late-product': { storeId: 'store-1', ownerId: 'owner-1' },
      'orders/order-1': { storeId: 'store-1', ownerId: 'owner-1' }
    });
    const res = response();

    await lifecycleHandler(request({
      action: 'delete',
      storeId: 'store-1',
      confirmed: true,
      confirmation: 'Mi Negocio'
    }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.deleted.products).toBe(1);
    expect(mocks.db.documents.has('products/late-product')).toBe(false);
    expect(mocks.db.documents.has('orders/order-1')).toBe(true);
    expect(mocks.db.documents.has('_store_deletions/store-1')).toBe(false);
  });

  it('does not resume tombstone cleanup while a custom domain remains attached', async () => {
    mocks.db = createFirestore({
      '_store_deletions/store-1': {
        ownerId: 'owner-1',
        storeId: 'store-1',
        storeName: 'Mi Negocio'
      },
      'custom_domains/example.com': {
        hostname: 'example.com',
        storeId: 'store-1',
        ownerId: 'owner-1',
        role: 'primary',
        status: 'disconnecting',
        providerDetached: false
      }
    });
    const res = response();

    await lifecycleHandler(request({
      action: 'delete',
      storeId: 'store-1',
      confirmed: true,
      confirmation: 'Mi Negocio'
    }), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('custom_domain_disconnect_required');
    expect(mocks.db.documents.has('_store_deletions/store-1')).toBe(true);
    expect(mocks.bucket.deleteFiles).not.toHaveBeenCalled();
  });
});

describe('dashboard lifecycle UX contract', () => {
  const dashboard = readFileSync(join(repoRoot, 'dashboard.html'), 'utf8');
  const lifecycleUi = readFileSync(join(repoRoot, 'js/dashboard-store-lifecycle.js'), 'utf8');
  const deploy = readFileSync(join(repoRoot, 'js/dashboard-deploy.js'), 'utf8');

  it('uses an accessible confirmation dialog and exact-name field for destructive deletion', () => {
    expect(dashboard).toMatch(/id="store-lifecycle-modal"[^>]*role="dialog"[^>]*aria-modal="true"/);
    expect(dashboard).toContain('aria-describedby="store-lifecycle-modal-description"');
    expect(dashboard).toContain('id="store-delete-confirmation"');
    expect(lifecycleUi).toContain("initialFocus: isDelete ? '#store-delete-confirmation'");
    expect(lifecycleUi).toContain('deleteConfirmationMatches()');
  });

  it('explains retained history and blocks publishing until restoration', () => {
    expect(dashboard).toContain('Los pedidos y pagos históricos se conservan');
    expect(lifecycleUi).toContain("'/api/stores/lifecycle'");
    expect(deploy).toContain('Restaura el negocio antes de publicarlo.');
  });
});
