import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mocks = vi.hoisted(() => ({
  db: null,
  user: null
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: async () => true,
  FieldValue: { serverTimestamp: () => 'server-time' },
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
  default: orderLifecycleHandler,
  getOrderLifecycleStatus,
  ORDER_LIFECYCLE_STATUS
} = await import('../api/orders/lifecycle.js');

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function response() {
  const headers = new Map();
  return {
    body: null,
    statusCode: 0,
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
  return { method: 'POST', headers: {}, body: { ...(body.action === 'delete' ? { storeId: 'store-1', operationKey: 'delete-operation', expectedRevision: 0, stockDisposition: 'retain', legacyInventory: 'not_deducted' } : {}), ...body } };
}

function createFirestore(initialDocuments) {
  const documents = new Map(Object.entries({ 'stores/store-1': { userId: 'owner-1' }, ...initialDocuments }));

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
      async get() {
        return snapshot(this);
      }
    };
  }

  const db = {
    documents,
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
          return docRef(name, id);
        }
      };
    },
    async runTransaction(callback) {
      const operations = [];
      const readRef = async (ref) => ref.kind === 'query' ? querySnapshot(ref) : snapshot(ref);
      const result = await callback({
        get: readRef,
        getAll: (...refs) => Promise.all(refs.map((ref) => readRef(ref))),
        set(ref, data) { operations.push(() => documents.set(ref.path, data)); },
        delete(ref) {
          operations.push(() => documents.delete(ref.path));
        },
        update(ref, data) {
          operations.push(() => {
            documents.set(ref.path, { ...(documents.get(ref.path) || {}), ...data });
          });
        }
      });
      operations.forEach(operation => operation());
      return result;
    }
  };

  return db;
}

describe('canonical order lifecycle model', () => {
  beforeEach(() => {
    mocks.user = { uid: 'owner-1' };
    mocks.db = null;
  });

  it('treats legacy orders as active', () => {
    expect(getOrderLifecycleStatus({})).toBe(ORDER_LIFECYCLE_STATUS.ACTIVE);
    expect(getOrderLifecycleStatus({ orderLifecycleStatus: 'archived' })).toBe(ORDER_LIFECYCLE_STATUS.ARCHIVED);
    expect(getOrderLifecycleStatus({ orderLifecycleStatus: 'paused' })).toBe(ORDER_LIFECYCLE_STATUS.ACTIVE);
  });

  it('archives and restores an owner order through the authenticated API', async () => {
    mocks.db = createFirestore({
      'orders/order-1': { ownerId: 'owner-1', storeId: 'store-1', orderNumber: 'PED-1' }
    });

    const archiveRes = response();
    await orderLifecycleHandler(request({ action: 'archive', orderId: 'order-1', confirmed: true }), archiveRes);

    expect(archiveRes.statusCode).toBe(200);
    expect(mocks.db.documents.get('orders/order-1')).toMatchObject({
      orderLifecycleStatus: 'archived',
      archivedBy: 'owner-1'
    });

    const restoreRes = response();
    await orderLifecycleHandler(request({ action: 'restore', orderId: 'order-1', confirmed: true }), restoreRes);

    expect(restoreRes.statusCode).toBe(200);
    expect(mocks.db.documents.get('orders/order-1')).toMatchObject({
      orderLifecycleStatus: 'active',
      restoredBy: 'owner-1'
    });
  });

  it('requires archive and exact confirmation before permanent delete', async () => {
    mocks.db = createFirestore({
      'orders/order-1': { ownerId: 'owner-1', storeId: 'store-1', orderNumber: 'PED-1' }
    });

    const activeDeleteRes = response();
    await orderLifecycleHandler(request({
      action: 'delete',
      orderId: 'order-1',
      confirmed: true,
      confirmation: 'PED-1'
    }), activeDeleteRes);

    expect(activeDeleteRes.statusCode).toBe(409);
    expect(activeDeleteRes.body.error.code).toBe('order_must_be_archived');

    mocks.db.documents.set('orders/order-1', {
      ownerId: 'owner-1',
      storeId: 'store-1',
      orderNumber: 'PED-1',
      orderLifecycleStatus: 'archived'
    });

    const mismatchRes = response();
    await orderLifecycleHandler(request({
      action: 'delete',
      orderId: 'order-1',
      confirmed: true,
      confirmation: 'WRONG'
    }), mismatchRes);

    expect(mismatchRes.statusCode).toBe(400);
    expect(mismatchRes.body.error.code).toBe('delete_confirmation_mismatch');
    expect(mocks.db.documents.has('orders/order-1')).toBe(true);
  });

  it('deletes archived orders while retaining replay records to prevent duplicate inventory effects', async () => {
    mocks.db = createFirestore({
      'orders/order-1': {
        ownerId: 'owner-1',
        storeId: 'store-1',
        orderNumber: 'PED-1',
        orderLifecycleStatus: 'archived'
      },
      '_idempotency/key-1': { orderId: 'order-1' },
      'notification_failures/failure-1': { orderId: 'order-1' }
    });

    const res = response();
    await orderLifecycleHandler(request({
      action: 'delete',
      orderId: 'order-1',
      confirmed: true,
      confirmation: 'PED-1'
    }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.orderLifecycleStatus).toBe('deleted');
    expect(mocks.db.documents.has('orders/order-1')).toBe(false);
    expect(mocks.db.documents.has('_idempotency/key-1')).toBe(true);
    expect(mocks.db.documents.has('notification_failures/failure-1')).toBe(true);
    expect([...mocks.db.documents.keys()].some(path => path.startsWith('_order_operations/'))).toBe(true);
  });
});

describe('dashboard order lifecycle and CRM contract', () => {
  const dashboard = readFileSync(join(repoRoot, 'dashboard.html'), 'utf8');
  const ordersUi = readFileSync(join(repoRoot, 'js/dashboard-orders.js'), 'utf8');
  const rules = readFileSync(join(repoRoot, 'firestore.rules'), 'utf8');

  it('routes destructive pedido actions through the server lifecycle API', () => {
    expect(ordersUi).toContain("'/api/orders/lifecycle'");
    expect(ordersUi).toContain('function deleteArchivedOrder');
    expect(dashboard).toContain('id="order-lifecycle-filter"');
    expect(dashboard).toContain('id="bulk-archive"');
    expect(dashboard).toContain('id="bulk-restore"');
    expect(dashboard).toContain('id="bulk-delete"');
  });

  it('prevents direct Firestore lifecycle edits and deletes', () => {
    expect(rules).toContain('POST /api/orders/lifecycle');
    expect(rules).toContain('allow create, update, delete: if false;');
    expect(rules).toContain('allow delete: if false;');
  });

  it('adds the lightweight Clientes view from order history', () => {
    expect(dashboard).toContain('id="customers-section"');
    expect(dashboard).toContain('id="customer-search"');
    expect(ordersUi).toContain('function buildCustomerSummaries');
    expect(ordersUi).toContain('window.MiniTiendAIOrderCrm');
  });
});
