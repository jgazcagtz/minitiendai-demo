import { beforeEach, describe, expect, it, vi } from 'vitest';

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

function snapshot(id, data, exists = data != null) {
  return { id, exists, data: () => data };
}

const publishedStore = {
  name: 'Published Store',
  userId: 'owner-1',
  publicationStatus: 'published'
};
const product25 = {
  storeId: 'store-1',
  name: 'Product',
  price: 25,
  stock: 5,
  available: true,
  variants: []
};

function createCouponDb({ coupon }) {
  const writes = { order: null, updates: [] };
  const couponsCollection = {
    where() {
      return this;
    },
    limit() {
      return this;
    },
    async get() {
      return coupon
        ? { docs: [{ id: 'coupon-1', ref: { kind: 'coupon', id: 'coupon-1' }, data: () => coupon }] }
        : { docs: [] };
    }
  };
  const storeDoc = {
    kind: 'store',
    id: 'store-1',
    async get() {
      return snapshot('store-1', publishedStore);
    },
    collection(name) {
      if (name === 'coupons') return couponsCollection;
      throw new Error(`unexpected subcollection ${name}`);
    }
  };
  return {
    writes,
    collection(name) {
      if (name === 'stores') return { doc: () => storeDoc };
      if (name === 'products') return { doc: (id) => ({ kind: 'product', id, async get() { return snapshot(id, product25); } }) };
      if (name === 'orders') return { doc: (id) => ({ kind: 'order', id }) };
      if (name === '_idempotency') return { doc: (id) => ({ kind: '_idempotency', id, async get() { return snapshot(id, null, false); } }) };
      throw new Error(`unexpected collection ${name}`);
    },
    async getAll(...refs) {
      return refs.map((ref) => snapshot(ref.id, product25));
    },
    async runTransaction(callback) {
      const readRef = async (ref) => {
        if (ref.kind === 'store') return snapshot(ref.id, publishedStore);
        if (ref.kind === 'product') return snapshot(ref.id, product25);
        if (ref.kind === 'coupon') return snapshot(ref.id, coupon);
        if (ref.kind === '_idempotency') return snapshot(ref.id, null, false);
        throw new Error(`unexpected transaction read: ${ref.kind}`);
      };
      return callback({
        get: readRef,
        getAll: (...refs) => Promise.all(refs.map((ref) => readRef(ref))),
        set: (_ref, data) => {
          writes.order = data;
        },
        update: (_ref, data) => {
          writes.updates.push(data);
        }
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

function couponRequest() {
  return {
    method: 'POST',
    headers: {},
    body: {
      storeId: 'store-1',
      items: [{ id: 'product-1', quantity: 1 }],
      paymentMethod: 'whatsapp',
      deliveryType: 'pickup',
      customerName: 'Coupon Customer',
      customerPhone: '5512345678',
      couponCode: 'TESTCODE'
    }
  };
}

function fixedCoupon(discountValue) {
  return { code: 'TESTCODE', active: true, discountType: 'fixed', discountValue, usedCount: 0 };
}

// The shared auth-middleware mock spreads the REAL module (the drift fix), so
// the firebase-admin import chain loads inside the first awaits — CI runners
// need a bigger budget than the 5s default (CI timeout caught 2026-11-21).
describe('fixed-amount coupon discount regression (audit A6)', { timeout: 20_000 }, () => {
  beforeEach(() => {
    state.db = null;
  });

  it('applies a numeric fixed coupon exactly', async () => {
    state.db = createCouponDb({ coupon: fixedCoupon(20) });
    const res = response();
    await createOrderHandler(couponRequest(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.total).toBe(5);
    expect(state.db.writes.order.total).toBe(5);
  });

  it('coerces a numeric-string discountValue instead of producing NaN', async () => {
    state.db = createCouponDb({ coupon: fixedCoupon('10') });
    const res = response();
    await createOrderHandler(couponRequest(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.total).toBe(15);
    expect(Number.isFinite(state.db.writes.order.total)).toBe(true);
  });

  it('rejects a non-numeric fixed discountValue without creating an order', async () => {
    state.db = createCouponDb({ coupon: fixedCoupon('20 pesos') });
    const res = response();
    await createOrderHandler(couponRequest(), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('coupon_invalid');
    expect(state.db.writes.order).toBeNull();
  });

  it.each([
    ['null', null],
    ['empty string', '']
  ])('treats a %s fixed discountValue as zero discount (percentage-branch parity)', async (_label, discountValue) => {
    state.db = createCouponDb({ coupon: fixedCoupon(discountValue) });
    const res = response();
    await createOrderHandler(couponRequest(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.total).toBe(25);
    expect(Number.isFinite(state.db.writes.order.total)).toBe(true);
  });

  it('keeps the percentage branch behavior for string discounts', async () => {
    state.db = createCouponDb({ coupon: { code: 'TESTCODE', active: true, discountType: 'percentage', discountValue: '50', usedCount: 0 } });
    const res = response();
    await createOrderHandler(couponRequest(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.total).toBe(12.5);
    expect(state.db.writes.order.total).toBe(12.5);
  });
});
