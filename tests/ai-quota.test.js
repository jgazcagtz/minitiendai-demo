// W2 — shared AI daily caps: free numbers stay exactly as shipped, premium
// multiplies ×5 and never removes a cap. Premium tier derives from the
// OWNER's stores (wizard/products/seo/marketing carry no storeId).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({ db: null }));
vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    getFirestoreDb: () => state.db
  });
});

const {
  AI_DAILY_CAPS, CHATBOT_USER_DAILY, CHATBOT_ANON_DAILY, CHATBOT_PER_STORE_DAILY,
  PREMIUM_AI_MULTIPLIER, aiDailyCap, premiumAiCap,
  userHasPremiumStore, storeHasPremium, aiDailyLimit, __resetAiQuotaMemoForTests
} = await import('../api/lib/ai-quota.js');

const now = Date.parse('2026-11-21T12:00:00.000Z');

function premiumDb(stores = {}) {
  return {
    collection: () => ({
      where: () => ({
        select: () => ({
          limit: () => ({
            get: async () => ({ docs: Object.entries(stores).map(([id, data]) => ({ id, data: () => data })) })
          })
        })
      })
    })
  };
}

describe('AI daily cap constants pin the shipped free numbers', () => {
  it('free caps match the endpoints as deployed before W2', () => {
    expect(AI_DAILY_CAPS).toEqual({ 'ai-wizard': 60, 'ai-marketing': 100, 'ai-products': 300, 'ai-seo': 200 });
    expect(CHATBOT_USER_DAILY).toBe(400);
    expect(CHATBOT_ANON_DAILY).toBe(200);
    expect(CHATBOT_PER_STORE_DAILY).toBe(500);
    expect(PREMIUM_AI_MULTIPLIER).toBe(5);
  });

  it('multiplies for premium without ever shrinking a cap', () => {
    for (const feature of Object.keys(AI_DAILY_CAPS)) {
      expect(aiDailyCap(feature)).toBe(AI_DAILY_CAPS[feature]);
      expect(premiumAiCap(aiDailyCap(feature))).toBe(AI_DAILY_CAPS[feature] * 5);
    }
    expect(premiumAiCap(0)).toBe(0);
    expect(aiDailyCap('unknown-feature')).toBe(0);
  });
});

describe('userHasPremiumStore', () => {
  beforeEach(() => {
    __resetAiQuotaMemoForTests();
  });
  afterEach(() => {
    __resetAiQuotaMemoForTests();
  });

  it('true when any owned store is active premium', async () => {
    const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
    const db = premiumDb({ s1: { plan: 'premium', premiumUntil: future } });
    await expect(userHasPremiumStore(db, 'u1', now)).resolves.toBe(true);
  });

  it('false for free or expired-only stores', async () => {
    const db = premiumDb({
      s1: { userId: 'u1' },
      s2: { plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' }
    });
    await expect(userHasPremiumStore(db, 'u2', now)).resolves.toBe(false);
  });

  it('false without db or uid, and on lookup failure (fail-open to free cap)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(userHasPremiumStore(null, 'u1', now)).resolves.toBe(false);
      await expect(userHasPremiumStore(premiumDb(), null, now)).resolves.toBe(false);
      const boom = { collection: () => { throw new Error('offline'); } };
      await expect(userHasPremiumStore(boom, 'u1', now)).resolves.toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it('memoizes the verdict for the TTL window and refreshes after it', async () => {
    const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
    const get = vi.fn(async () => ({ docs: [{ id: 's1', data: () => ({ plan: 'premium', premiumUntil: future }) }] }));
    const db = {
      collection: () => ({ where: () => ({ select: () => ({ limit: () => ({ get }) }) }) })
    };
    await expect(userHasPremiumStore(db, 'u9', now)).resolves.toBe(true);
    await expect(userHasPremiumStore(db, 'u9', now + 30_000)).resolves.toBe(true);
    expect(get).toHaveBeenCalledTimes(1); // served from memo
    await expect(userHasPremiumStore(db, 'u9', now + 61_000)).resolves.toBe(true);
    expect(get).toHaveBeenCalledTimes(2); // TTL expired → re-query
  });
});

describe('storeHasPremium (hot path: the storefront assistant, once per buyer message)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const reset = () => __resetAiQuotaMemoForTests();
  beforeEach(reset);
  afterEach(reset);

  function storeDb(store, get = vi.fn(async () => ({ exists: true, data: () => store }))) {
    return { db: { collection: () => ({ doc: () => ({ get }) }) }, get };
  }

  it('costs ONE store read a minute, not one per message', async () => {
    const { db, get } = storeDb({ plan: 'premium', premiumUntil: new Date(now + 30 * DAY).toISOString() });
    for (let message = 0; message < 50; message++) {
      expect(await storeHasPremium(db, 'st_1', now + message * 1_000)).toBe(true);
    }
    expect(get).toHaveBeenCalledTimes(1);
    await storeHasPremium(db, 'st_1', now + 60_001);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('free and lapsed stores stay on the free cap; an upgrade applies within the minute', async () => {
    let store = { userId: 'u1', name: 'Free' };
    const { db } = storeDb(store, vi.fn(async () => ({ exists: true, data: () => store })));
    expect(await storeHasPremium(db, 'st_1', now)).toBe(false);
    store = { plan: 'premium', premiumUntil: new Date(now + 30 * DAY).toISOString() };
    expect(await storeHasPremium(db, 'st_1', now + 10_000)).toBe(false); // still the memoized verdict
    expect(await storeHasPremium(db, 'st_1', now + 60_001)).toBe(true);
    store = { plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' };
    expect(await storeHasPremium(db, 'st_1', now + 120_002)).toBe(false);
  });

  it('never mixes verdicts between stores', async () => {
    const stores = {
      paid: { plan: 'premium', premiumUntil: new Date(now + 30 * DAY).toISOString() },
      free: { userId: 'u2' }
    };
    const get = vi.fn(async (id) => ({ exists: true, data: () => stores[id] }));
    const db = { collection: () => ({ doc: (id) => ({ get: () => get(id) }) }) };
    expect(await storeHasPremium(db, 'paid', now)).toBe(true);
    expect(await storeHasPremium(db, 'free', now)).toBe(false);
    expect(await storeHasPremium(db, 'paid', now + 1_000)).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('a failed read falls back to the free cap and is not retried on every message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { db, get } = storeDb({}, vi.fn(async () => { throw new Error('offline'); }));
      expect(await storeHasPremium(db, 'st_1', now)).toBe(false);
      expect(await storeHasPremium(db, 'st_1', now + 1_000)).toBe(false);
      expect(get).toHaveBeenCalledTimes(1);
      expect(await storeHasPremium(null, 'st_1', now)).toBe(false);
      expect(await storeHasPremium(db, '', now)).toBe(false);
      expect(get).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('the storefront assistant sizes its per-store daily cap from the memoized flag', () => {
    const source = readFileSync(new URL('../api/chatbot.js', import.meta.url), 'utf8');
    expect(source).toMatch(/storeHasPremium\(db, tenant\.storeId\)/);
    // A full store document per buyer message was the hot-path cost removed here.
    expect(source).not.toMatch(/collection\('stores'\)\.doc\(tenant\.storeId\)\.get\(\)/);
  });
});

describe('aiDailyLimit', () => {
  beforeEach(() => {
    __resetAiQuotaMemoForTests();
  });
  afterEach(() => {
    __resetAiQuotaMemoForTests();
  });

  it('returns the free cap for anonymous callers and free owners', async () => {
    state.db = premiumDb({});
    await expect(aiDailyLimit('ai-wizard', null, { now })).resolves.toBe(60);
    await expect(aiDailyLimit('ai-wizard', 'u1', { now })).resolves.toBe(60);
  });

  it('returns ×5 for premium owners across every metered feature', async () => {
    const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
    state.db = premiumDb({ s1: { plan: 'premium', premiumUntil: future } });
    await expect(aiDailyLimit('ai-wizard', 'u1', { now })).resolves.toBe(300);
    await expect(aiDailyLimit('ai-marketing', 'u1', { now })).resolves.toBe(500);
    await expect(aiDailyLimit('ai-products', 'u1', { now })).resolves.toBe(1500);
    await expect(aiDailyLimit('ai-seo', 'u1', { now })).resolves.toBe(1000);
  });

  it('degrades to the free cap when the db is unavailable (hand-rolled test mocks, cold start)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // getFirestoreDb mock resolves to a db whose stores query is unsupported.
      state.db = {};
      await expect(aiDailyLimit('ai-seo', 'u1', { now })).resolves.toBe(200);
    } finally {
      warn.mockRestore();
    }
  });
});
