import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null,
  connection: null,
  refreshCalls: [],
  refreshImpl: null,
  denyRefresh: false,
  rateLimitOpts: []
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: vi.fn(async (_req, _res, opts = {}) => {
    state.rateLimitOpts.push(opts);
    if (opts.scope === 'payments:connections:refresh') return !state.denyRefresh;
    return true;
  }),
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'connections-test');
    return 'connections-test';
  },
  handleCors: () => false,
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => ({ uid: 'u1', admin: false })
}));

vi.mock('../api/lib/payment-config.js', () => ({
  PAYMENT_PROVIDERS: ['mercadopago'],
  PAYMENT_AGREEMENT_VERSION: '2026-09-12-v1',
  PAYMENT_FEE_BPS: 100,
  connectionId: (storeId, provider) => `${storeId}_${provider}`,
  getPaymentConfig: () => ({ onboardingAvailable: true, mode: 'test' }),
  requirePaymentAvailability: () => {},
  ownedPaymentStore: async () => {},
  paymentError: (status, code, message) => Object.assign(new Error(message), { status, code })
}));

vi.mock('../api/lib/payment-providers.js', () => ({
  paymentMillis: (value) => (value instanceof Date ? value.getTime() : Number(value)),
  refreshProviderConnection: vi.fn(async (...args) => {
    state.refreshCalls.push(args);
    return state.refreshImpl(...args);
  })
}));

vi.mock('../api/payments/connect.js', () => ({
  paymentBody: () => ({}),
  paymentRouteError: (res, error) => res.status(error.status || 500).json({ ok: false, error: { code: error.code } })
}));

const { default: connectionsHandler } = await import('../api/payments/connections.js');

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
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

function fakeReq(url) {
  return { method: 'GET', url, headers: {}, body: {} };
}

function fakeDb(connection) {
  return {
    collection(name) {
      if (name !== 'paymentConnections') throw new Error(`unexpected collection ${name}`);
      return {
        doc: (id) => ({
          get: async () => ({ id, exists: connection != null, data: () => connection })
        })
      };
    }
  };
}

function readyConnection({ checkedAgoMs = 120_000 } = {}) {
  return {
    ownerId: 'u1',
    storeId: 'store1',
    provider: 'mercadopago',
    status: 'ready',
    enabled: true,
    disabledAt: null,
    mode: 'test',
    accountCheckedAt: new Date(Date.now() - checkedAgoMs)
  };
}

describe('GET /api/payments/connections provider-refresh gating (audit A4)', () => {
  beforeEach(() => {
    state.refreshCalls = [];
    state.refreshImpl = async () => ({ ...state.connection, status: 'ready' });
    state.denyRefresh = false;
    state.rateLimitOpts = [];
    state.connection = readyConnection();
    state.db = fakeDb(state.connection);
  });

  it('serves the cached verdict without any provider round-trip on a plain GET', async () => {
    const res = fakeRes();
    await connectionsHandler(fakeReq('/api/payments/connections?storeId=store1'), res);

    expect(res.statusCode).toBe(200);
    expect(state.refreshCalls).toHaveLength(0);
    const provider = res.body.providers[0];
    expect(provider.status).toBe('ready');
    expect(provider.accountReady).toBe(true);
    expect(provider.enabled).toBe(true);
  });

  it('refreshes only with ?refresh=1, behind a 3/min fail-closed limiter', async () => {
    const res = fakeRes();
    await connectionsHandler(fakeReq('/api/payments/connections?storeId=store1&refresh=1'), res);

    expect(state.refreshCalls).toHaveLength(1);
    const refreshLimit = state.rateLimitOpts.find((opts) => opts.scope === 'payments:connections:refresh');
    expect(refreshLimit).toMatchObject({ maxRequests: 3, windowMs: 60_000, failClosed: true });
  });

  it('skips the provider call when the last verification is under 60s old', async () => {
    state.connection = readyConnection({ checkedAgoMs: 10_000 });
    state.db = fakeDb(state.connection);
    const res = fakeRes();
    await connectionsHandler(fakeReq('/api/payments/connections?storeId=store1&refresh=1'), res);

    expect(res.statusCode).toBe(200);
    expect(state.refreshCalls).toHaveLength(0);
    expect(res.body.providers[0].accountReady).toBe(true);
  });

  it('blocks the refresh opt-in when the dedicated limiter denies it', async () => {
    state.denyRefresh = true;
    const res = fakeRes();
    await connectionsHandler(fakeReq('/api/payments/connections?storeId=store1&refresh=1'), res);

    expect(state.refreshCalls).toHaveLength(0);
    // Handler short-circuits (the limiter already wrote the 429) — no providers payload.
    expect(res.body).toBeNull();
  });

  it('degrades to requirements_due when an explicit refresh fails', async () => {
    state.refreshImpl = async () => {
      throw Object.assign(new Error('provider down'), { code: 'provider_unavailable' });
    };
    const res = fakeRes();
    await connectionsHandler(fakeReq('/api/payments/connections?storeId=store1&refresh=1'), res);

    expect(res.statusCode).toBe(200);
    const provider = res.body.providers[0];
    expect(provider.status).toBe('requirements_due');
    expect(provider.reason).toBe('provider_unavailable');
    expect(provider.accountReady).toBe(false);
  });
});
