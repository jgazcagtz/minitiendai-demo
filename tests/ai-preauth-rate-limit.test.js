// Pre-auth StoreCraft rate limiting.
// Anonymous (or invalid-token) visitors opening the AI creator from the
// landing must be metered per IP before any provider work; signed-in bearers
// must never consume the anonymous bucket.

import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.RATE_LIMIT_BACKEND = 'memory';

const mocks = vi.hoisted(() => ({ verifyAuth: vi.fn() }));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, verifyAuth: mocks.verifyAuth };
});

vi.mock('../api/lib/ai-providers.js', () => ({
  callChat: vi.fn(),
  pipeSSEToResponse: vi.fn(),
  extractJson: vi.fn()
}));

vi.mock('../api/lib/store-limits.js', () => ({ checkStoreLimit: vi.fn() }));
vi.mock('../api/lib/product-images.js', () => ({
  enrichProductsWithPhotos: vi.fn(),
  sanitizeImageSearchQuery: vi.fn()
}));

const { default: generateStore } = await import('../api/generate-store.js');
const { default: aiWizard } = await import('../api/ai-wizard.js');

function response() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; }
  };
}

function anonRequest(url, ip) {
  return {
    method: 'POST',
    headers: {
      'x-requested-with': 'XMLHttpRequest',
      'content-type': 'application/json',
      'x-forwarded-for': ip
    },
    url,
    body: { prompt: 'Una tienda de abarrotes', language: 'es' }
  };
}

function bearerRequest(url, ip) {
  const req = anonRequest(url, ip);
  req.headers.authorization = 'Bearer signed-in-token';
  return req;
}

beforeEach(() => {
  mocks.verifyAuth.mockReset();
  mocks.verifyAuth.mockResolvedValue(null);
});

describe('generate-store pre-auth rate limit', () => {
  it('allows up to 10 anonymous attempts and 429s the 11th without auth noise', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = response();
      await generateStore(anonRequest('/api/generate-store', '9.9.9.9'), res);
      expect(res.statusCode).toBe(401);
    }
    expect(mocks.verifyAuth).toHaveBeenCalledTimes(10);

    const limited = response();
    await generateStore(anonRequest('/api/generate-store', '9.9.9.9'), limited);
    expect(limited.statusCode).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers['Retry-After'])).toBeGreaterThan(0);
    // Verification runs first by design (invalid tokens share the anonymous
    // bucket); the limit must still fire before any provider work.
    expect(limited.body.data).toBeUndefined();
  });

  it('never spends the anonymous bucket for bearer requests', async () => {
    mocks.verifyAuth.mockResolvedValue({ uid: 'user-1', admin: false });
    for (let i = 0; i < 12; i += 1) {
      const res = response();
      await generateStore(bearerRequest('/api/generate-store', '8.8.8.8'), res);
      expect(res.statusCode).not.toBe(429);
    }
  });

  it('tracks anonymous buckets per IP', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = response();
      await generateStore(anonRequest('/api/generate-store', '7.7.7.7'), res);
      expect(res.statusCode).toBe(401);
    }
    const otherIp = response();
    await generateStore(anonRequest('/api/generate-store', '6.6.6.6'), otherIp);
    expect(otherIp.statusCode).toBe(401);
  });
});

describe('ai-wizard pre-auth rate limit', () => {
  it('429s the 11th anonymous wizard attempt', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = response();
      await aiWizard(anonRequest('/api/ai-wizard', '5.5.5.5'), res);
      expect(res.statusCode).toBe(401);
    }
    const limited = response();
    await aiWizard(anonRequest('/api/ai-wizard', '5.5.5.5'), limited);
    expect(limited.statusCode).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
  });
});
