// Coupon numeric-cap fail-closed guards (W2-3) and the hoisted price
// re-validation for WhatsApp/manual orders (W2-4), exercised through the real
// create-order handler with a fake Firestore whose transaction reads can
// differ from the pre-transaction reads (the drift window the guards cover).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null }));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    FieldValue: {
      increment: value => ({ increment: value }),
      serverTimestamp: () => 'server-timestamp'
    },
    getFirestoreDb: () => state.db,
    getRequestId: () => 'request-money-guards'
  });
});

vi.mock('../api/lib/order-notifications.js', () => ({
  sendOrderNotifications: vi.fn(async () => undefined)
}));

const { default: createOrderHandler } = await import('../api/create-order.js');

function snapshot(id, data, exists = data != null) {
  return { id, exists, data: () => data };
}

const publishedStore = { name: 'Published Store', userId: 'owner-1', publicationStatus: 'published' };

// Base catalog fixture — every money expectation below derives from these
// numbers, never from a hardcoded total.
const CATALOG = Object.freeze({ price: 25, quantity: 2 });

function productDoc(overrides = {}) {
  return {
    storeId: 'store-1',
    name: 'Product',
    price: CATALOG.price,
    stock: 5,
    available: true,
    variants: [],
    ...overrides
  };
}

function couponDoc(overrides = {}) {
  return { code: 'TESTCODE', active: true, discountType: 'fixed', discountValue: 5, usedCount: 0, ...overrides };
}

// db where the transaction wave can observe different docs than the initial
// reads (txCoupon/txProduct default to the initial docs).
function createDb({ coupon = null, txCoupon = null, txProduct = null, product = null } = {}) {
  const writes = { order: null, updates: [] };
  const initialCoupon = coupon;
  const txCouponDoc = txCoupon === null ? coupon : txCoupon;
  const initialProduct = productDoc(product || {});
  const txProductDoc = productDoc(txProduct === null ? (product || {}) : txProduct);
  const couponsCollection = {
    where() { return this; },
    limit() { return this; },
    async get() {
      return initialCoupon
        ? { docs: [{ id: 'coupon-1', ref: { kind: 'coupon', id: 'coupon-1' }, data: () => initialCoupon }] }
        : { docs: [] };
    }
  };
  const storeDoc = {
    kind: 'store',
    id: 'store-1',
    async get() { return snapshot('store-1', publishedStore); },
    collection(name) {
      if (name === 'coupons') return couponsCollection;
      throw new Error(`unexpected subcollection ${name}`);
    }
  };
  return {
    writes,
    collection(name) {
      if (name === 'stores') return { doc: () => storeDoc };
      if (name === 'products') return { doc: id => ({ kind: 'product', id }) };
      if (name === 'orders') return { doc: id => ({ kind: 'order', id }) };
      if (name === '_idempotency') return { doc: id => ({ kind: '_idempotency', id }) };
      throw new Error(`unexpected collection ${name}`);
    },
    async getAll(...refs) {
      return refs.map(ref => snapshot(ref.id, initialProduct));
    },
    async runTransaction(callback) {
      const readRef = async ref => {
        if (ref.kind === 'store') return snapshot(ref.id, publishedStore);
        if (ref.kind === 'product') return snapshot(ref.id, txProductDoc);
        if (ref.kind === 'coupon') return snapshot(ref.id, txCouponDoc);
        if (ref.kind === '_idempotency') return snapshot(ref.id, null, false);
        throw new Error(`unexpected transaction read: ${ref.kind}`);
      };
      return callback({
        get: readRef,
        getAll: (...refs) => Promise.all(refs.map(ref => readRef(ref))),
        set: (_ref, data) => { writes.order = data; },
        update: (_ref, data) => { writes.updates.push(data); }
      });
    }
  };
}

function response() {
  return {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; }
  };
}

function orderRequest(extraBody = {}) {
  return {
    method: 'POST',
    headers: {},
    body: {
      storeId: 'store-1',
      items: [{ id: 'product-1', quantity: CATALOG.quantity }],
      paymentMethod: 'whatsapp',
      deliveryType: 'pickup',
      customerName: 'Money Customer',
      customerPhone: '5512345678',
      ...extraBody
    }
  };
}

describe('coupon numeric caps fail closed (W2-3)', () => {
  beforeEach(() => { state.db = null; });

  it('applies the maxUses cap when the fields are well-formed numbers', async () => {
    state.db = createDb({ coupon: couponDoc({ maxUses: 1, usedCount: 1 }) });
    const res = response();
    await createOrderHandler(orderRequest({ couponCode: 'TESTCODE' }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('coupon_max_uses');
    expect(state.db.writes.order).toBeNull();
  });

  it.each([
    ['NaN maxUses', couponDoc({ maxUses: NaN })],
    ['string maxUses', couponDoc({ maxUses: 'unlimited' })],
    ['negative maxUses', couponDoc({ maxUses: -5 })],
    ['NaN minOrderAmount', couponDoc({ minOrderAmount: NaN })],
    ['string minOrderAmount', couponDoc({ minOrderAmount: 'muchos' })],
    ['negative minOrderAmount', couponDoc({ minOrderAmount: -1 })]
  ])('rejects the coupon for a %s instead of silently disabling the cap', async (_label, coupon) => {
    state.db = createDb({ coupon });
    const res = response();
    await createOrderHandler(orderRequest({ couponCode: 'TESTCODE' }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('coupon_invalid');
    expect(state.db.writes.order).toBeNull();
  });

  it('still accepts absent caps and a zero minimum (no cap configured)', async () => {
    state.db = createDb({ coupon: couponDoc({ maxUses: null, minOrderAmount: 0 }) });
    const res = response();
    await createOrderHandler(orderRequest({ couponCode: 'TESTCODE' }), res);
    expect(res.statusCode).toBe(200);
    // Expected total derived from the catalog and the coupon fixture.
    const subtotal = CATALOG.price * CATALOG.quantity;
    expect(res.body.total).toBe(subtotal - couponDoc().discountValue);
  });

  it('re-validates the same guard inside the transaction when the coupon drifts', async () => {
    // Pre-read: valid caps. Between the read and the transaction the merchant
    // saved a malformed maxUses — the in-tx re-validation must reject it.
    state.db = createDb({
      coupon: couponDoc({ maxUses: 5 }),
      txCoupon: couponDoc({ maxUses: NaN })
    });
    const res = response();
    await createOrderHandler(orderRequest({ couponCode: 'TESTCODE' }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('coupon_invalid');
    expect(state.db.writes.order).toBeNull();
  });
});

describe('price re-validation covers WhatsApp/manual orders (W2-4)', () => {
  beforeEach(() => { state.db = null; });

  it('commits the server price when nothing drifted (regression guard)', async () => {
    state.db = createDb();
    const res = response();
    await createOrderHandler(orderRequest(), res);
    expect(res.statusCode).toBe(200);
    const expectedTotal = CATALOG.price * CATALOG.quantity;
    expect(res.body.total).toBe(expectedTotal);
    expect(state.db.writes.order.total).toBe(expectedTotal);
  });

  it('soft-fails with checkout_pricing_changed when the price moves inside the tx window', async () => {
    // Pre-read sees the catalog price; the merchant raises it before the
    // transaction runs. A WhatsApp order used to commit the stale price —
    // now every method re-validates and the buyer retries on fresh prices.
    state.db = createDb({ txProduct: { price: CATALOG.price + 10 } });
    const res = response();
    await createOrderHandler(orderRequest(), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('checkout_pricing_changed');
    expect(state.db.writes.order).toBeNull();
  });

  it('also guards variant changes for non-integrated payment methods', async () => {
    state.db = createDb({ txProduct: { variants: [{ name: 'Tamaño', options: ['Grande'] }] } });
    const res = response();
    await createOrderHandler(orderRequest(), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('checkout_pricing_changed');
  });
});
