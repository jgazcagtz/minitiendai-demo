import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

const state = vi.hoisted(() => ({ db: null }));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    FieldValue: {
      increment: (value) => ({ increment: value }),
      serverTimestamp: () => 'server-timestamp'
    },
    getFirestoreDb: () => state.db,
    getRequestId: () => 'request-1'
  });
});

vi.mock('../api/lib/telegram.js', () => ({
  formatNewOrderMessage: () => 'order',
  sendTelegramMessage: vi.fn()
}));

const { default: createOrderHandler } = await import('../api/create-order.js');

function snapshot(id, data, exists = true) {
  return {
    id,
    exists,
    data: () => data
  };
}

function createDb({ initialStore, initialProduct, initialIdempotency = {}, transactionStore = initialStore, transactionProduct = initialProduct }) {
  function ref(kind, id) {
    if (kind === '_idempotency') {
      return {
        kind,
        id,
        async get() {
          return snapshot(id, initialIdempotency[id], initialIdempotency[id] != null);
        }
      };
    }
    return {
      kind,
      id,
      async get() {
        if (kind === 'store') return snapshot(id, initialStore, initialStore != null);
        return snapshot(id, null, false);
      },
      collection() {
        throw new Error('Unexpected nested collection access');
      }
    };
  }

  return {
    collection(name) {
      return {
        doc(id = `${name}-generated`) {
          if (name === 'stores') return ref('store', id);
          if (name === 'products') return ref('product', id);
          return ref(name, id);
        }
      };
    },
    async getAll(...refs) {
      return refs.map((productRef) => snapshot(productRef.id, initialProduct, initialProduct != null));
    },
    async runTransaction(callback) {
      const readRef = async (documentRef) => {
        if (documentRef.kind === '_idempotency') {
          return snapshot(documentRef.id, initialIdempotency[documentRef.id], initialIdempotency[documentRef.id] != null);
        }
        if (documentRef.kind === 'store') {
          return snapshot(documentRef.id, transactionStore, transactionStore != null);
        }
        if (documentRef.kind === 'product') {
          return snapshot(documentRef.id, transactionProduct, transactionProduct != null);
        }
        throw new Error(`Unexpected transaction read: ${documentRef.kind}`);
      };
      return callback({
        get: readRef,
        getAll: (...refs) => Promise.all(refs.map((ref) => readRef(ref))),
        set: vi.fn(),
        update: vi.fn()
      });
    }
  };
}

function response() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; }
  };
}

function request() {
  return {
    method: 'POST',
    headers: {},
    body: {
      storeId: 'store-1',
      items: [{ id: 'product-1', quantity: 1 }],
      paymentMethod: 'whatsapp',
      deliveryType: 'pickup',
      customerName: 'Smoke Customer',
      customerPhone: '5512345678'
    }
  };
}

const publishedStore = {
  name: 'Published Store',
  userId: 'owner-1',
  publicationStatus: 'published'
};
const availableProduct = {
  storeId: 'store-1',
  name: 'Available Product',
  price: 25,
  stock: 3,
  available: true,
  variants: []
};

describe('order publication and availability boundary', () => {
  beforeEach(() => {
    state.db = null;
  });

  it('rejects a draft store before reading its products', async () => {
    state.db = createDb({
      initialStore: { ...publishedStore, publicationStatus: 'draft', deployed: true },
      initialProduct: availableProduct
    });
    const res = response();

    await createOrderHandler(request(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('store_not_published');
  });

  it('rejects a product whose available flag is explicitly false', async () => {
    state.db = createDb({
      initialStore: publishedStore,
      initialProduct: { ...availableProduct, available: false }
    });
    const res = response();

    await createOrderHandler(request(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('product_unavailable');
  });

  it('rechecks publication inside the write transaction', async () => {
    state.db = createDb({
      initialStore: publishedStore,
      initialProduct: availableProduct,
      transactionStore: { ...publishedStore, publicationStatus: 'draft' }
    });
    const res = response();

    await createOrderHandler(request(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('store_not_published');
  });

  it('rechecks product availability inside the write transaction', async () => {
    state.db = createDb({
      initialStore: publishedStore,
      initialProduct: availableProduct,
      transactionProduct: { ...availableProduct, available: false }
    });
    const res = response();

    await createOrderHandler(request(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('product_unavailable');
  });

  it('returns stored idempotency snapshot before creating a new order', async () => {
    const idempotencyKey = 'REPLAY-TEST';
    const idempotencyDocumentId = `order-${createHash('sha256').update(`store-1:${idempotencyKey}`).digest('hex')}`;
    const existingPayload = {
      orderId: 'existing-order-id',
      orderNumber: 'PED-20260101-120000-001',
      total: 25,
      items: [{ id: 'product-1', name: 'Available Product', price: 25, quantity: 1 }]
    };
    const runTransaction = vi.fn(async () => {
      throw new Error('Transaction should not run on replay');
    });
    state.db = createDb({
      initialStore: publishedStore,
      initialProduct: availableProduct,
      initialIdempotency: {
        [idempotencyDocumentId]: existingPayload
      }
    });
    state.db.runTransaction = runTransaction;
    const res = response();

    await createOrderHandler({
      ...request(),
      body: {
        ...request().body,
        idempotencyKey
      }
    }, res);

    expect(res.statusCode, `replay body: ${JSON.stringify(res.body)}`).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      orderId: existingPayload.orderId,
      orderNumber: existingPayload.orderNumber,
      total: existingPayload.total,
      deduplicated: true,
      items: existingPayload.items
    });
    expect(runTransaction).not.toHaveBeenCalled();
  });
});
