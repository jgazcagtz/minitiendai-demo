// W2 — the storefront assistant's per-store daily cap, through the real handler.
//
// Premium raises the cap ×5 and never removes it, and the premium read that
// sizes it runs on EVERY buyer message: it is memoized for a minute per store
// (api/lib/ai-quota.js storeHasPremium) instead of costing a full store
// document per message. The limiter mock passes everything except the
// per-store daily cap, so the handler stops there — before any AI call — with
// the cap it computed on record. Zero network, zero AI.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthMiddlewareMock } from './helpers/auth-middleware-mock.js';

const state = vi.hoisted(() => ({ db: null, limiterCalls: [] }));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => buildAuthMiddlewareMock(await importOriginal(), {
  FieldValue: { increment: (value) => ({ increment: value }), serverTimestamp: () => 'server-ts' },
  verifyAuth: async () => null,
  checkRateLimit: async (_req, _res, options) => {
    state.limiterCalls.push(options);
    return options.scope !== 'chatbot:store-daily';
  },
  getFirestoreDb: () => state.db
}));
vi.mock('../api/lib/custom-domain.js', () => ({ resolveStoreRequestTenant: async () => ({ storeId: 'st_1' }) }));
vi.mock('../api/lib/ai-providers.js', () => ({ streamChat: vi.fn(), callChat: vi.fn() }));

const { default: chatbot } = await import('../api/chatbot.js');
const { CHATBOT_PER_STORE_DAILY, PREMIUM_AI_MULTIPLIER, __resetAiQuotaMemoForTests } = await import('../api/lib/ai-quota.js');

const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function storeDb(store) {
  const state2 = { reads: 0 };
  state2.db = {
    collection: () => ({
      doc: () => ({
        get: async () => { state2.reads++; return { exists: true, data: () => store }; },
        update: async () => {}
      })
    })
  };
  return state2;
}

function response() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

const say = () => chatbot({ method: 'POST', url: '/api/chatbot', headers: {}, body: { storeId: 'st_1', message: 'hola' } }, response());
const storeCaps = () => state.limiterCalls.filter((call) => call.scope === 'chatbot:store-daily');

beforeEach(() => {
  __resetAiQuotaMemoForTests();
  state.limiterCalls = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  __resetAiQuotaMemoForTests();
});

describe('per-store daily cap', () => {
  it('free store: the shipped number, unchanged', async () => {
    state.db = storeDb({ userId: 'u1', name: 'Free' }).db;
    await say();
    expect(storeCaps()).toHaveLength(1);
    expect(storeCaps()[0]).toMatchObject({
      maxRequests: CHATBOT_PER_STORE_DAILY, identity: 'store:st_1', windowMs: DAY, failClosed: true,
      errorCode: 'assistant_daily_limit'
    });
  });

  it('premium store: ×5 — a bigger cap, never no cap', async () => {
    state.db = storeDb({ plan: 'premium', premiumUntil: new Date(NOW + 200 * DAY).toISOString() }).db;
    await say();
    expect(storeCaps()[0]).toMatchObject({ maxRequests: CHATBOT_PER_STORE_DAILY * PREMIUM_AI_MULTIPLIER, failClosed: true });
    // A lapsed plan is back on the free number.
    __resetAiQuotaMemoForTests();
    state.limiterCalls = [];
    state.db = storeDb({ plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' }).db;
    await say();
    expect(storeCaps()[0].maxRequests).toBe(CHATBOT_PER_STORE_DAILY);
  });
});

describe('the premium read on the hot path', () => {
  it('is paid once a minute per store, not once per buyer message', async () => {
    const db = storeDb({ plan: 'premium', premiumUntil: new Date(NOW + 200 * DAY).toISOString() });
    state.db = db.db;
    await say();
    await say();
    // Two messages: one plan read (memoized) + one quota-notice read each.
    expect(db.reads).toBe(3);
    expect(storeCaps()).toHaveLength(2);
    // A minute later the verdict is refreshed.
    vi.setSystemTime(NOW + 60_001);
    await say();
    expect(db.reads).toBe(5);
  });

  it('an upgrade applies within the minute', async () => {
    let store = { userId: 'u1', name: 'Free' };
    const db = {
      collection: () => ({ doc: () => ({
        get: async () => ({ exists: true, data: () => store }), update: async () => {}
      }) })
    };
    state.db = db;
    await say();
    expect(storeCaps()[0].maxRequests).toBe(CHATBOT_PER_STORE_DAILY);
    store = { plan: 'premium', premiumUntil: new Date(NOW + 200 * DAY).toISOString() };
    vi.setSystemTime(NOW + 60_001);
    await say();
    expect(storeCaps()[1].maxRequests).toBe(CHATBOT_PER_STORE_DAILY * PREMIUM_AI_MULTIPLIER);
  });

  it('a failing store read sizes the FREE cap — a lost lookup never widens anything', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.db = { collection: () => ({ doc: () => ({ get: async () => { throw new Error('offline'); }, update: async () => {} }) }) };
    await say();
    expect(storeCaps()[0].maxRequests).toBe(CHATBOT_PER_STORE_DAILY);
  });
});
