import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: { uid: 'owner-1' },
  db: {},
  storeDoc: { userId: 'owner-1', plan: 'premium' },
  csrf: true,
  connect: vi.fn(),
  disconnect: vi.fn(),
  status: vi.fn()
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: vi.fn(() => state.csrf),
  checkRateLimit: vi.fn(async () => true),
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'domain-request');
    return 'domain-request';
  },
  handleCors: vi.fn(() => false),
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload, requestId: 'domain-request' }),
  verifyAuth: vi.fn(async () => state.user)
}));

vi.mock('../api/lib/custom-domain-service.js', () => ({
  connectCustomDomain: (...args) => state.connect(...args),
  disconnectCustomDomain: (...args) => state.disconnect(...args),
  getCustomDomainStatus: (...args) => state.status(...args),
  customDomainResponse: (domain) => domain,
  customDomainErrorResponse: (error) => error
}));

const { default: connectHandler } = await import('../api/domains/connect.js');
const { default: statusHandler } = await import('../api/domains/status.js');

function response() {
  const headers = new Map();
  return {
    statusCode: 0,
    body: null,
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    getHeader(name) { return headers.get(name.toLowerCase()); },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; }
  };
}

const originalFlag = process.env.CUSTOM_DOMAINS_ENABLED;

afterEach(() => {
  if (originalFlag === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
  else process.env.CUSTOM_DOMAINS_ENABLED = originalFlag;
});

beforeEach(() => {
  state.user = { uid: 'owner-1' };
  state.csrf = true;
  // W3: connecting requires an active premium store; the db fixture serves
  // the plan for requirePremiumStore (tests below override per case).
  const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  state.storeDoc = { userId: 'owner-1', plan: 'premium', premiumUntil: future };
  state.db = {
    collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => state.storeDoc }) }) })
  };
  state.connect.mockReset();
  state.disconnect.mockReset();
  state.status.mockReset();
});

describe('custom-domain API rollout and DTO contract', () => {
  it('fails closed when the server rollout flag is absent', async () => {
    delete process.env.CUSTOM_DOMAINS_ENABLED;
    const res = response();
    await connectHandler({
      method: 'POST',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { storeId: 'store-1', hostname: 'example.com', idempotencyKey: 'connect-1234' }
    }, res);

    expect(res.statusCode).toBe(503);
    expect(res.body.error.code).toBe('custom_domains_disabled');
    expect(state.connect).not.toHaveBeenCalled();
  });

  it('passes the authenticated owner input and returns the documented domain shape', async () => {
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    state.connect.mockResolvedValue({
      storeId: 'store-1', hostname: 'example.com', status: 'dns_required',
      records: [], verification: [], includeWww: true, updatedAt: null, errorCode: null
    });
    const res = response();
    await connectHandler({
      method: 'POST',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: {
        storeId: 'store-1', hostname: 'example.com', includeWww: true,
        idempotencyKey: 'connect-1234'
      }
    }, res);

    expect(state.connect).toHaveBeenCalledWith(state.db, {
      userId: 'owner-1',
      storeId: 'store-1',
      hostname: 'example.com',
      includeWww: true,
      idempotencyKey: 'connect-1234'
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      domain: { storeId: 'store-1', hostname: 'example.com', status: 'dns_required' }
    });
    expect(res.getHeader('vary')).toBe('Origin, Host, Authorization');
  });

  it('keeps owner status available when new connections are paused', async () => {
    delete process.env.CUSTOM_DOMAINS_ENABLED;
    state.status.mockResolvedValue({
      storeId: 'store-1', hostname: 'example.com', status: 'active',
      records: [], verification: [], includeWww: true, updatedAt: null, errorCode: null
    });
    const res = response();
    await statusHandler({ method: 'GET', url: '/api/domains/status?storeId=store-1', headers: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.domain.status).toBe('active');
    expect(state.status).toHaveBeenCalledWith(state.db, {
      userId: 'owner-1', hostname: '', storeId: 'store-1'
    });
  });

  it('disconnects with the same owner-bound contract even when rollout is paused', async () => {
    delete process.env.CUSTOM_DOMAINS_ENABLED;
    state.disconnect.mockResolvedValue({
      storeId: 'store-1', hostname: 'example.com', status: 'disconnected',
      records: [], verification: [], includeWww: false, updatedAt: null, errorCode: null
    });
    const res = response();
    await connectHandler({
      method: 'DELETE',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { storeId: 'store-1', hostname: 'example.com', idempotencyKey: 'delete-1234' }
    }, res);
    expect(state.disconnect).toHaveBeenCalledWith(state.db, {
      userId: 'owner-1', storeId: 'store-1', hostname: 'example.com', idempotencyKey: 'delete-1234'
    });
    expect(res.body.domain.status).toBe('disconnected');
  });

  it('answers 403 premium_required when the store has no active premium plan (free)', async () => {
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    state.storeDoc = { userId: 'owner-1' };
    const res = response();
    await connectHandler({
      method: 'POST',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { storeId: 'store-1', hostname: 'example.com', idempotencyKey: 'connect-free' }
    }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(state.connect).not.toHaveBeenCalled();
  });

  it('answers 403 premium_required when the premium window expired', async () => {
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    state.storeDoc = { userId: 'owner-1', plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' };
    const res = response();
    await connectHandler({
      method: 'POST',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { storeId: 'store-1', hostname: 'example.com', idempotencyKey: 'connect-expired' }
    }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(state.connect).not.toHaveBeenCalled();
  });

  it('lets a non-premium owner disconnect an existing domain (removal stays safe)', async () => {
    delete process.env.CUSTOM_DOMAINS_ENABLED;
    state.storeDoc = { userId: 'owner-1' };
    state.disconnect.mockResolvedValue({
      storeId: 'store-1', hostname: 'example.com', status: 'disconnected',
      records: [], verification: [], includeWww: false, updatedAt: null, errorCode: null
    });
    const res = response();
    await connectHandler({
      method: 'DELETE',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      body: { storeId: 'store-1', hostname: 'example.com', idempotencyKey: 'delete-free' }
    }, res);
    expect(res.statusCode).toBe(200);
    expect(state.disconnect).toHaveBeenCalled();
  });
});
