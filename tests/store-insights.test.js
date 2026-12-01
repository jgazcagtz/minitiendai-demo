// W11 — premium store insights: Firestore truth only (orders + payment
// ledger), ledger-verified paid revenue, funnel, channels, star product and
// buyer cohorts. Premium gate binds ownership server-side.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

const mocks = vi.hoisted(() => ({
  db: null,
  user: { uid: 'owner-1' },
  verifyAuth: vi.fn(),
  checkRateLimit: vi.fn(async () => true),
  getFirestoreDb: vi.fn(() => mocks.db)
}));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    verifyAuth: mocks.verifyAuth,
    checkRateLimit: mocks.checkRateLimit,
    getFirestoreDb: mocks.getFirestoreDb
  });
});

const { default: handler, computeInsights } = await import('../api/stores/insights.js');

const now = Date.parse('2026-11-21T12:00:00.000Z');
const day = 24 * 60 * 60 * 1000;
const future = new Date(now + 30 * day).toISOString();

function order(overrides = {}) {
  return { createdAt: new Date(now - 2 * day), status: 'pending', total: 200,
    currency: 'MXN', paymentMethod: 'whatsapp', paymentStatus: 'pending',
    customerPhone: '+525500000001', items: [{ name: 'Cafe', quantity: 2 }], ...overrides };
}

// Minimal query chain; ordering itself is proven against the Firestore model
// in the "newest first" test below.
function rowsQuery(rows) {
  const query = {
    limit: () => ({ get: async () => ({ docs: rows.map((row, i) => ({ id: `r${i}`, data: () => row })) }) }),
    orderBy: () => query
  };
  return query;
}

function insightsDb({ plan = 'premium', orders = [], ledger = [], views = 0 } = {}) {
  return {
    collection(name) {
      if (name === 'orders') return { where: () => rowsQuery(orders) };
      if (name === 'paymentLedger') return { where: () => rowsQuery(ledger) };
      if (name === 'stores') {
        return { doc: () => ({ get: async () => ({ exists: true, data: () => ({ userId: 'owner-1', plan, premiumUntil: plan === 'premium' ? future : undefined, views }) }) }) };
      }
      throw new Error(`unexpected collection ${name}`);
    }
  };
}

function request() {
  return { method: 'GET', url: '/api/stores/insights?storeId=st_1',
    headers: { authorization: 'Bearer t', host: 'minitiendai.com', origin: 'https://minitiendai.com', 'x-forwarded-proto': 'https' } };
}

function response() {
  return { statusCode: 0, body: null, headers: {},
    setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n] ?? null; },
    status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; } };
}

describe('insights computation (Firestore truth)', () => {
  it('computes funnel, verified revenue, channels, star product and cohorts', () => {
    const insights = computeInsights({
      now,
      orders: [
        order(), order({ status: 'completed', paymentMethod: 'stripe_checkout', paymentStatus: 'paid', total: 500,
          customerPhone: '+525500000002', items: [{ name: 'Cafe', quantity: 1 }] }),
        order({ status: 'processing', total: 100 }), // repeat buyer (same phone as order 1)
        order({ status: 'cancelled', total: 999 }),
        { createdAt: new Date(now - 40 * day), status: 'pending', total: 50, items: [] } // outside window
      ],
      ledger: [
        { createdAt: new Date(now - 2 * day), status: 'paid', amountMinor: 50000 },
        { createdAt: new Date(now - 40 * day), status: 'paid', amountMinor: 99000 }, // outside window
        { createdAt: new Date(now - 1 * day), status: 'pending', amountMinor: 100 } // not captured
      ],
      views: 42
    });
    expect(insights.funnel.orders).toBe(4);
    expect(insights.funnel.completed).toBe(1);
    expect(insights.funnel.cancelled).toBe(1);
    expect(insights.funnel.paid).toBe(1);
    // Ledger truth: only the in-window captured row counts.
    expect(insights.revenue.paidRevenueMinor).toBe(50000);
    // Order revenue excludes cancelled + outside-window orders.
    expect(insights.revenue.orderRevenue).toBe(800);
    expect(insights.revenue.byChannel).toEqual({ whatsapp: 300, stripe_checkout: 500 });
    expect(insights.starProduct).toBe('Cafe');
    expect(insights.cohorts).toEqual({ buyers: 2, repeatBuyers: 1, repeatRate: 50, firstTimeBuyers: 1 });
    expect(insights.views).toBe(42);
  });

  it('handles empty stores with zero-value honest shapes', () => {
    const insights = computeInsights({ now, orders: [], ledger: [] });
    expect(insights.funnel.orders).toBe(0);
    expect(insights.revenue.paidRevenueMinor).toBe(0);
    expect(insights.starProduct).toBeNull();
    expect(insights.cohorts.repeatRate).toBe(0);
  });
});

describe('insights endpoint gating', () => {
  beforeEach(() => {
    mocks.user = { uid: 'owner-1' };
    mocks.verifyAuth.mockResolvedValue(mocks.user);
    mocks.db = insightsDb({ orders: [order()], ledger: [{ createdAt: new Date(now - day), status: 'paid', amountMinor: 20000 }] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers 403 premium_required for a free store', async () => {
    mocks.db = insightsDb({ plan: 'free', orders: [order()] });
    const res = response();
    await handler(request(), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
  });

  it('returns the computed insights for a premium store', async () => {
    const res = response();
    await handler(request(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.insights.funnel.orders).toBe(1);
    expect(res.body.insights.revenue.paidRevenueMinor).toBe(20000);
    expect(res.body.insights.views).toBe(0);
  });

  it('scans the store\'s NEWEST rows: a big store\'s last 30 days are never cut off by the scan limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    try {
      const initial = { 'stores/st_1': { userId: 'owner-1', name: 'Mi Tienda', plan: 'premium', premiumUntil: future } };
      // 505 lifetime rows outside the window, all sorting BEFORE the recent
      // ones by document id — an unordered scan would return only these.
      for (let index = 0; index < 505; index++) {
        const key = `a-old-${String(index).padStart(4, '0')}`;
        initial[`orders/${key}`] = { storeId: 'st_1', ...order({ createdAt: new Date(now - 400 * day), status: 'completed' }) };
        initial[`paymentLedger/${key}`] = { storeId: 'st_1', createdAt: new Date(now - 400 * day), status: 'paid', amountMinor: 1000 };
      }
      initial['orders/zz-recent'] = { storeId: 'st_1', ...order({ createdAt: new Date(now - 3 * day), status: 'completed' }) };
      initial['paymentLedger/zz-recent'] = { storeId: 'st_1', createdAt: new Date(now - 3 * day), status: 'paid', amountMinor: 25000 };
      mocks.db = mockFirestore(initial);
      const res = response();
      await handler(request(), res);
      expect(res.statusCode).toBe(200);
      expect(res.body.insights.funnel).toMatchObject({ orders: 1, completed: 1 });
      expect(res.body.insights.revenue.paidRevenueMinor).toBe(25000);
    } finally {
      vi.useRealTimers();
    }
  });
});
