// W5 — AI coupon suggestion endpoint (premium-only, suggestion never saves).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: null,
  user: { uid: 'owner-1' },
  callChat: vi.fn(),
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
vi.mock('../api/lib/ai-providers.js', () => ({
  callChat: mocks.callChat,
  extractJson: (value) => { try { return JSON.parse(value); } catch { return null; } }
}));

const { default: handler, sanitizeCouponSuggestion } = await import('../api/ai-coupon.js');

const now = Date.now();
const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

function premiumDb({ plan = 'premium', coupons = [] } = {}) {
  const couponDocs = coupons.map(code => ({ data: () => ({ code }) }));
  return {
    collection(name) {
      if (name === 'stores') {
        return { doc: () => ({ get: async () => ({ exists: true, data: () => ({ userId: 'owner-1', name: 'Mi Tienda', industry: 'Abarrotes', plan, premiumUntil: plan === 'premium' ? future : undefined }) }), collection: sub => collectionModel(sub, couponDocs) }) };
      }
      return collectionModel(name, couponDocs);
    }
  };
}

function collectionModel(name, couponDocs) {
  if (name === 'coupons') {
    return { limit: () => ({ get: async () => ({ docs: couponDocs }) }) };
  }
  return { limit: () => ({ get: async () => ({ docs: [] }) }) };
}

function request(overrides = {}) {
  return {
    method: 'POST',
    url: '/api/ai-coupon',
    headers: {
      authorization: 'Bearer valid-token',
      'x-requested-with': 'XMLHttpRequest',
      accept: 'application/json',
      host: 'minitiendai.com',
      origin: 'https://minitiendai.com',
      'x-forwarded-proto': 'https'
    },
    body: { storeId: 'st_1' },
    ...overrides
  };
}

function response() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; }
  };
}

describe('coupon suggestion sanitizer (fail-closed shapes)', () => {
  it('keeps valid suggestions and normalizes the code', () => {
    expect(sanitizeCouponSuggestion({ code: 'ab-12!', discountType: 'percentage', discountValue: 15, motive: 'Buen fin' }))
      .toEqual({ code: 'AB12', discountType: 'percentage', discountValue: 15, motive: 'Buen fin' });
    expect(sanitizeCouponSuggestion({ code: 'FIESTA', discountType: 'fixed', discountValue: 50.5, minOrder: 200 }))
      .toEqual({ code: 'FIESTA', discountType: 'fixed', discountValue: 50.5, minOrder: 200 });
  });

  it('rejects hostile or out-of-range shapes', () => {
    expect(sanitizeCouponSuggestion(null)).toBeNull();
    expect(sanitizeCouponSuggestion({ discountType: 'percentage', discountValue: 15 })).toBeNull(); // no code
    expect(sanitizeCouponSuggestion({ code: 'A', discountType: 'percentage', discountValue: 15 })).toBeNull(); // too short
    expect(sanitizeCouponSuggestion({ code: 'OKCODE', discountType: 'percentage', discountValue: 95 })).toBeNull();
    expect(sanitizeCouponSuggestion({ code: 'OKCODE', discountType: 'percentage', discountValue: 12.5 })).toBeNull(); // non-integer
    expect(sanitizeCouponSuggestion({ code: 'OKCODE', discountType: 'fixed', discountValue: 99999 })).toBeNull();
    expect(sanitizeCouponSuggestion({ code: 'OKCODE', discountType: 'bogus', discountValue: 10 })).toBeNull();
    expect(sanitizeCouponSuggestion({ code: 'EXIST', discountType: 'percentage', discountValue: 10 }, { existingCodes: ['EXIST'] })).toBeNull();
    expect(sanitizeCouponSuggestion({ code: 'OKCODE', discountType: 'percentage', discountValue: 10, maxUses: 5000 })).toEqual({ code: 'OKCODE', discountType: 'percentage', discountValue: 10 });
    // script injection through the motive is sanitized away
    const sanitized = sanitizeCouponSuggestion({ code: 'OKCODE', discountType: 'percentage', discountValue: 10, motive: '<script>alert(1)</script> Hola' });
    expect(sanitized.motive).not.toContain('<script>');
  });
});

describe('AI coupon endpoint gating and behavior', () => {
  beforeEach(() => {
    mocks.user = { uid: 'owner-1' };
    mocks.verifyAuth.mockResolvedValue(mocks.user);
    mocks.callChat.mockReset();
    mocks.db = premiumDb();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers 403 premium_required for a free store without calling the AI', async () => {
    mocks.db = premiumDb({ plan: 'free' });
    const res = response();
    await handler(request(), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(mocks.callChat).not.toHaveBeenCalled();
  });

  it('returns a sanitized suggestion for a premium store', async () => {
    mocks.callChat.mockResolvedValue({ content: JSON.stringify({ code: 'bienvenido10', discountType: 'percentage', discountValue: 10, minOrder: 150, motive: 'Primeros clientes' }) });
    const res = response();
    await handler(request(), res);
    expect(res.statusCode, `body=${JSON.stringify(res.body)}`).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.suggestion).toEqual({ code: 'BIENVENIDO10', discountType: 'percentage', discountValue: 10, minOrder: 150, motive: 'Primeros clientes' });
  });

  it('maps an unusable AI answer to an honest 502 coupon_suggestion_invalid', async () => {
    mocks.db = premiumDb({ coupons: ['EXIST'] });
    mocks.callChat.mockResolvedValue({ content: JSON.stringify({ code: 'EXIST', discountType: 'percentage', discountValue: 10 }) });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = response();
      await handler(request(), res);
      expect(res.statusCode).toBe(502);
      expect(res.body.error.code).toBe('coupon_suggestion_invalid');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('never lets the suggestion save by itself — the endpoint returns data only', async () => {
    mocks.callChat.mockResolvedValue({ content: JSON.stringify({ code: 'NOWRITE', discountType: 'percentage', discountValue: 20 }) });
    const res = response();
    await handler(request(), res);
    expect(res.statusCode).toBe(200);
    // The endpoint contract: data only. There is no write call against the
    // coupons collection anywhere in the handler.
    expect(res.body).not.toHaveProperty('saved');
  });
});
