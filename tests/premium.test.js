// W0 premium foundation: fail-closed gating + plan math + client/server parity.
// New tests run without vm; auth-middleware is mocked through the shared
// drift-proof helper (sprint rule 3).
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({ db: null }));
vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    getFirestoreDb: () => state.db
  });
});

const { isPremiumStore, nextPremiumUntil, requirePremiumStore, PREMIUM_PLAN } =
  await import('../api/lib/premium.js');
// The dashboard ships a client copy of the premium check: the classic script
// js/premium-plan.js, loaded on EVERY dashboard page before any feature
// module (domains, reviews and the Premium section all ask it). It must
// behave EXACTLY like the server module on the same fixtures — drift here
// would make the UI say "Premium" when the gate says free.
await import('../js/premium-plan.js');
await import('../js/dashboard-premium.js');
const { isPremium: clientIsPremium } = globalThis.MiniTiendAIPremiumUi;

const now = Date.parse('2026-11-21T12:00:00.000Z');
const future = new Date(now + 90 * 24 * 60 * 60 * 1000);
const past = new Date(now - 90 * 24 * 60 * 60 * 1000);
const timestampLike = { toMillis: () => future.getTime() };
const timestampPast = { toMillis: () => past.getTime() };

const fixtures = [
  { label: 'premium + future Date', store: { plan: 'premium', premiumUntil: future }, expected: true },
  { label: 'premium + future timestamp', store: { plan: 'premium', premiumUntil: timestampLike }, expected: true },
  { label: 'premium + future millis', store: { plan: 'premium', premiumUntil: future.getTime() }, expected: true },
  { label: 'premium + future ISO string', store: { plan: 'premium', premiumUntil: future.toISOString() }, expected: true },
  { label: 'premium + null until', store: { plan: 'premium', premiumUntil: null }, expected: true },
  { label: 'premium + missing until', store: { plan: 'premium' }, expected: true },
  { label: 'premium + expired Date', store: { plan: 'premium', premiumUntil: past }, expected: false },
  { label: 'premium + expired timestamp', store: { plan: 'premium', premiumUntil: timestampPast }, expected: false },
  { label: 'premium + garbage until', store: { plan: 'premium', premiumUntil: 'not-a-date' }, expected: false },
  { label: 'missing plan', store: {}, expected: false },
  { label: 'free plan', store: { plan: 'free', premiumUntil: future }, expected: false },
  { label: 'wrong plan value', store: { plan: 'PREMIUM' }, expected: false },
  { label: 'null store', store: null, expected: false }
];

describe('isPremiumStore fail-closed semantics', () => {
  for (const { label, store, expected } of fixtures) {
    it(`${label} → ${expected}`, () => {
      expect(isPremiumStore(store, now)).toBe(expected);
    });
  }
});

describe('client copy parity (js/premium-plan.js vs api/lib/premium.js)', () => {
  for (const { label, store, expected } of fixtures) {
    it(`${label} → ${expected}`, () => {
      expect(clientIsPremium(store)).toBe(expected);
      // The same clock the server is evaluated with gives the same answer.
      expect(clientIsPremium(store, now)).toBe(isPremiumStore(store, now));
    });
  }

  it('premium-plan.js is the only client copy and loads before every feature module', () => {
    const html = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
    const scriptAt = (src) => {
      const index = html.indexOf(`src="${src}"`);
      expect(index, `${src} is loaded by dashboard.html`).toBeGreaterThan(-1);
      return index;
    };
    expect(scriptAt('js/premium-plan.js')).toBeLessThan(scriptAt('js/dashboard-feature-loader.js'));
    // No private fallback anywhere: a second copy could drift from the gate.
    for (const source of ['js/dashboard-premium.js', 'js/dashboard-domains.js', 'js/dashboard-reviews.js']) {
      const code = readFileSync(new URL(`../${source}`, import.meta.url), 'utf8');
      expect(code, source).not.toMatch(/store\.plan === 'premium'/);
      expect(code, source).not.toMatch(/function isPremium\b/);
    }
  });
});

describe('nextPremiumUntil renewal stacking', () => {
  it('extends one year from an active window', () => {
    const current = new Date(now + 30 * 24 * 60 * 60 * 1000);
    expect(nextPremiumUntil(current, now).getTime())
      .toBe(now + 30 * 24 * 60 * 60 * 1000 + 365 * 24 * 60 * 60 * 1000);
  });
  it('extends one year from now when the window already expired', () => {
    const current = new Date(now - 30 * 24 * 60 * 60 * 1000);
    expect(nextPremiumUntil(current, now).getTime())
      .toBe(now + 365 * 24 * 60 * 60 * 1000);
  });
  it('extends from now when there is no window at all', () => {
    expect(nextPremiumUntil(null, now).getTime()).toBe(now + 365 * 24 * 60 * 60 * 1000);
    expect(nextPremiumUntil(undefined, now).getTime()).toBe(now + 365 * 24 * 60 * 60 * 1000);
  });
});

function responseMock() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; }
  };
}

describe('requirePremiumStore gating', () => {
  it('free store answers 403 premium_required with honest copy', async () => {
    state.db = {
      collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ userId: 'owner-1' }) }) }) })
    };
    const res = responseMock();
    const result = await requirePremiumStore(res, { storeId: 'st_1', ownerId: 'owner-1', requestId: 'r1', db: state.db, now });
    expect(result).toBeNull();
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(res.body.error.message).toContain('999 MXN');
  });

  it('expired premium answers 403 premium_required', async () => {
    state.db = {
      collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ userId: 'owner-1', plan: PREMIUM_PLAN, premiumUntil: past }) }) }) })
    };
    const res = responseMock();
    const result = await requirePremiumStore(res, { storeId: 'st_1', ownerId: 'owner-1', requestId: 'r1', db: state.db, now });
    expect(result).toBeNull();
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
  });

  it('active premium passes and returns the store', async () => {
    state.db = {
      collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ userId: 'owner-1', plan: PREMIUM_PLAN, premiumUntil: future }) }) }) })
    };
    const res = responseMock();
    const result = await requirePremiumStore(res, { storeId: 'st_1', ownerId: 'owner-1', requestId: 'r1', db: state.db, now });
    expect(result?.premium).toBe(true);
    expect(res.statusCode).toBe(0);
  });

  it('non-owner answers 403 store_forbidden', async () => {
    state.db = {
      collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ userId: 'owner-1', plan: PREMIUM_PLAN, premiumUntil: future }) }) }) })
    };
    const res = responseMock();
    const result = await requirePremiumStore(res, { storeId: 'st_1', ownerId: 'attacker', requestId: 'r1', db: state.db, now });
    expect(result).toBeNull();
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('store_forbidden');
  });

  it('missing store answers 404 and malformed storeId answers 400', async () => {
    state.db = {
      collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) })
    };
    const res = responseMock();
    expect(await requirePremiumStore(res, { storeId: 'st_1', ownerId: 'owner-1', requestId: 'r1', db: state.db, now })).toBeNull();
    expect(res.statusCode).toBe(404);
    const res2 = responseMock();
    expect(await requirePremiumStore(res2, { storeId: '../etc', ownerId: 'owner-1', requestId: 'r1', db: state.db, now })).toBeNull();
    expect(res2.statusCode).toBe(400);
    expect(res2.body.error.code).toBe('invalid_store');
  });
});
