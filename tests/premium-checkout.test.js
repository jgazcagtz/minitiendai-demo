// W0 premium checkout: platform Stripe charge, ownership, already-active guard.
// Stripe API is stubbed with fetch — zero real calls in CI (sprint rule 3).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: null,
  user: null,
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

const { default: handler, buildPremiumCheckoutForm, validatePremiumCheckoutUrl } =
  await import('../api/premium/checkout.js');

const now = Date.parse('2026-11-21T12:00:00.000Z');
const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

function request(overrides = {}) {
  return {
    method: 'POST',
    url: '/api/premium/checkout',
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

function responseMock() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; }
  };
}

function storeDoc(data, exists = true) {
  return { exists, data: () => data };
}

describe('premium checkout endpoint', () => {
  beforeEach(() => {
    vi.stubEnv('PAYMENT_MODE', 'test');
    vi.stubEnv('PAYMENT_STRIPE_SECRET_KEY', 'sk_test_premium_placeholder');
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://minitiendai.com');
    vi.stubEnv('PUBLIC_APP_ORIGIN', 'https://app.minitiendai.com');
    mocks.user = { uid: 'owner-1' };
    mocks.verifyAuth.mockResolvedValue(mocks.user);
    mocks.db = {
      collection: () => ({ doc: () => ({ get: async () => storeDoc({ userId: 'owner-1', name: 'Mi Tienda' }) }) })
    };
    // Zero real network in CI: a test that reaches Stripe without stubbing it
    // fails loudly here instead of calling the provider.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unexpected real fetch in test'); }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('creates a platform Stripe session for an owned free store with the exact $999 MXN form', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ id: 'cs_premium_1', url: 'https://checkout.stripe.com/c/pay/cs_premium_1' })
    }));
    vi.stubGlobal('fetch', fetchMock);
    const res = responseMock();
    await handler(request(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.url).toBe('https://checkout.stripe.com/c/pay/cs_premium_1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.headers.Authorization).toBe('Bearer sk_test_premium_placeholder');
    expect(init.headers['Idempotency-Key']).toBeTruthy();
    const form = new URLSearchParams(init.body);
    expect(form.get('mode')).toBe('payment');
    expect(form.get('line_items[0][price_data][currency]')).toBe('mxn');
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('99900');
    expect(form.get('line_items[0][price_data][product_data][name]')).toBe('MiniTiendAI Premium anual');
    expect(form.get('metadata[store_id]')).toBe('st_1');
    expect(form.get('metadata[owner_id]')).toBe('owner-1');
    expect(form.get('metadata[purpose]')).toBe('premium_annual');
    // Platform charge: no Connect account header and no application fee.
    expect(init.headers['Stripe-Account']).toBeUndefined();
    expect(form.get('payment_intent_data[application_fee_amount]')).toBeNull();
    expect(form.get('success_url')).toContain('https://app.minitiendai.com/dashboard.html?premium=success');
    expect(form.get('cancel_url')).toContain('https://app.minitiendai.com/dashboard.html?premium=cancelled');
  });

  it('refuses to double-charge an actively premium store', async () => {
    mocks.db = {
      collection: () => ({ doc: () => ({ get: async () => storeDoc({ userId: 'owner-1', plan: 'premium', premiumUntil: future }) }) })
    };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = responseMock();
    await handler(request(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, alreadyPremium: true });
    // The answer carries a verdict, never a raw Firestore Timestamp.
    expect(res.body).not.toHaveProperty('premiumUntil');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an expired premium window may renew: the webhook stacks from the lapse', async () => {
    mocks.db = {
      collection: () => ({ doc: () => ({ get: async () => storeDoc({ userId: 'owner-1', plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' }) }) })
    };
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ id: 'cs_renew', url: 'https://checkout.stripe.com/c/pay/cs_renew' }) }));
    vi.stubGlobal('fetch', fetchMock);
    const res = responseMock();
    await handler(request(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.url).toBe('https://checkout.stripe.com/c/pay/cs_renew');
  });

  it('refuses to charge in test mode from the production deployment — before calling Stripe', async () => {
    // beforeEach keeps PAYMENT_MODE=test; production must never take a test card.
    vi.stubEnv('VERCEL_ENV', 'production');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = responseMock();
      await handler(request(), res);
      expect(res.statusCode).toBe(503);
      expect(res.body.error.code).toBe('premium_unconfigured');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('rejects a malformed store id before any document read', async () => {
    for (const storeId of ['../etc/passwd', 'a/b', '', 'x'.repeat(101), 42, null]) {
      const res = responseMock();
      await handler(request({ body: { storeId } }), res);
      expect(res.statusCode, JSON.stringify(storeId)).toBe(400);
      expect(res.body.error.code).toBe('missing_store_id');
    }
  });

  it('answers 403 when the caller does not own the store', async () => {
    mocks.db = {
      collection: () => ({ doc: () => ({ get: async () => storeDoc({ userId: 'someone-else' }) }) })
    };
    const res = responseMock();
    await handler(request(), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('store_forbidden');
  });

  it('answers 404 for a missing store', async () => {
    mocks.db = {
      collection: () => ({ doc: () => ({ get: async () => storeDoc(null, false) }) })
    };
    const res = responseMock();
    await handler(request(), res);
    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('store_not_found');
  });

  it('fails closed 503 premium_unconfigured with a mode-mismatched key', async () => {
    vi.stubEnv('PAYMENT_STRIPE_SECRET_KEY', 'sk_live_premium_placeholder');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = responseMock();
      await handler(request(), res);
      expect(res.statusCode).toBe(503);
      expect(res.body.error.code).toBe('premium_unconfigured');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('maps a provider rejection to an honest 502 without forwarding provider bodies', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: { message: 'secret leak attempt' } }) })));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = responseMock();
      await handler(request(), res);
      expect(res.statusCode).toBe(502);
      expect(res.body.error.code).toBe('premium_provider_rejected');
      expect(JSON.stringify(res.body)).not.toContain('leak attempt');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('rejects non-HTTPS or non-Stripe checkout URLs returned by the provider', () => {
    expect(validatePremiumCheckoutUrl('https://checkout.stripe.com/c/pay/x')).toBe('https://checkout.stripe.com/c/pay/x');
    expect(validatePremiumCheckoutUrl('http://checkout.stripe.com/c/pay/x')).toBeNull();
    expect(validatePremiumCheckoutUrl('https://evil.example/c/pay/x')).toBeNull();
    expect(validatePremiumCheckoutUrl('https://checkout.stripe.com.evil.example/c/pay/x')).toBeNull();
    expect(validatePremiumCheckoutUrl('not a url')).toBeNull();
  });

  it('pins the checkout form builder output shape', () => {
    const form = new URLSearchParams(buildPremiumCheckoutForm({
      storeId: 'st_9', ownerId: 'owner-2',
      successUrl: 'https://app.minitiendai.com/dashboard.html?premium=success#premium',
      cancelUrl: 'https://app.minitiendai.com/dashboard.html?premium=cancelled#premium'
    }));
    expect(form.get('client_reference_id')).toBe('st_9');
    expect(form.get('line_items[0][quantity]')).toBe('1');
  });
});
