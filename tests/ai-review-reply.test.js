// W9 — AI review replies: premium-only suggestions (never saved), the
// moderated 'reply' persistence action (premium, approved reviews only) and
// the public DTO shipping the owner reply.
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

const { default: replyHandler, sanitizeReplySuggestions } = await import('../api/ai-review-reply.js');
const { default: moderateHandler } = await import('../api/reviews-moderate.js');
const { sanitizePublicReview } = await import('../api/reviews.js');

const now = Date.now();
const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

function reviewDoc(overrides = {}) {
  return { rating: 5, comment: 'Me encantó el cafe', status: 'approved',
    reviewerName: 'Ana', productName: 'Cafe de olla', ...overrides };
}

function replyDb({ plan = 'premium', review = reviewDoc() } = {}) {
  const reviewUpdates = [];
  return {
    reviewUpdates,
    collection(name) {
      if (name === 'stores') {
        return {
          doc: () => ({
            get: async () => ({ exists: true, data: () => ({ userId: 'owner-1', plan, premiumUntil: plan === 'premium' ? future : undefined }) }),
            collection: () => ({
              doc: (id) => ({
                get: async () => ({ exists: id === 'rev-1', data: () => review })
              })
            })
          })
        };
      }
      return { doc: () => ({ get: async () => ({ exists: false }) }) };
    }
  };
}

function moderateDb({ plan = 'premium', review = reviewDoc() } = {}) {
  const reviewUpdates = [];
  const storeDoc = { userId: 'owner-1', plan, premiumUntil: plan === 'premium' ? future : undefined };
  const reviewRef = {
    id: 'rev-1',
    get: async () => ({ exists: true, data: () => review }),
    update: async (patch) => { reviewUpdates.push(patch); }
  };
  return {
    reviewUpdates,
    collection(name) {
      if (name === 'stores') {
        return {
          doc: () => ({
            get: async () => ({ exists: true, data: () => storeDoc }),
            collection: () => ({ doc: () => reviewRef })
          })
        };
      }
      return { doc: () => ({ get: async () => ({ exists: false }) }) };
    }
  };
}

function request(overrides = {}) {
  return {
    method: 'POST',
    url: '/api/ai-review-reply',
    headers: {
      authorization: 'Bearer valid-token',
      'x-requested-with': 'XMLHttpRequest',
      accept: 'application/json',
      host: 'minitiendai.com',
      origin: 'https://minitiendai.com',
      'x-forwarded-proto': 'https'
    },
    body: { storeId: 'st_1', reviewId: 'rev-1' },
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

describe('AI reply suggestions endpoint (premium)', () => {
  beforeEach(() => {
    mocks.user = { uid: 'owner-1' };
    mocks.verifyAuth.mockResolvedValue(mocks.user);
    mocks.callChat.mockReset();
    mocks.db = replyDb();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers 403 premium_required for a free store without calling the AI', async () => {
    mocks.db = replyDb({ plan: 'free' });
    const res = response();
    await replyHandler(request(), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(mocks.callChat).not.toHaveBeenCalled();
  });

  it('returns exactly the sanitized suggestions for a premium store', async () => {
    mocks.callChat.mockResolvedValue({ content: JSON.stringify({ suggestions: [
      '¡Gracias Ana! Nos alegra que el cafe de olla te haya gustado.',
      'Thank you Ana — so glad you enjoyed our coffee!',
      'Muito obrigado, Ana! Ficamos felizes que você gostou.'
    ] }) });
    const res = response();
    await replyHandler(request(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.suggestions).toHaveLength(3);
    expect(res.body.suggestions[0]).toContain('Gracias Ana');
  });

  it('never persists anything — the endpoint returns data only', async () => {
    mocks.callChat.mockResolvedValue({ content: JSON.stringify({ suggestions: ['Una respuesta suficientemente larga.'] }) });
    const res = response();
    await replyHandler(request(), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.db.reviewUpdates === undefined || mocks.db.reviewUpdates.length === 0).toBe(true);
  });

  it('maps an unusable answer to an honest 502', async () => {
    mocks.callChat.mockResolvedValue({ content: JSON.stringify({ suggestions: ['corto'] }) });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = response();
      await replyHandler(request(), res);
      expect(res.statusCode).toBe(502);
      expect(res.body.error.code).toBe('reply_suggestion_invalid');
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('reply suggestion sanitizer', () => {
  it('keeps 3 valid, strips tags, drops unusable entries', () => {
    const out = sanitizeReplySuggestions({ suggestions: [
      '<b>Hola</b>, gracias por tu visita yesterday y mañana también',
      'corto',
      'Otra respuesta suficientemente larga para publicar.'
    ] });
    expect(out).toHaveLength(2);
    expect(out[0]).not.toContain('<b>');
  });
});

describe('moderated reply action (premium persistence path)', () => {
  beforeEach(() => {
    mocks.user = { uid: 'owner-1' };
    mocks.verifyAuth.mockResolvedValue(mocks.user);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('publishes the owner reply on an approved review for a premium store', async () => {
    const db = moderateDb();
    mocks.db = db;
    const res = response();
    await moderateHandler(request({ body: { storeId: 'st_1', reviewId: 'rev-1', action: 'reply', reply: 'Gracias por tu visita!' } }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.action).toBe('reply');
    const patch = db.reviewUpdates[0];
    expect(patch.ownerReply.text).toBe('Gracias por tu visita!');
    expect(patch.ownerReply.by).toBe('owner');
  });

  it('answers 403 premium_required when the store is free', async () => {
    const db = moderateDb({ plan: 'free' });
    mocks.db = db;
    const res = response();
    await moderateHandler(request({ body: { storeId: 'st_1', reviewId: 'rev-1', action: 'reply', reply: 'Hola!' } }), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(db.reviewUpdates).toHaveLength(0);
  });

  it('refuses to reply to a non-approved review (409) — status machine untouched', async () => {
    const db = moderateDb({ review: reviewDoc({ status: 'pending' }) });
    mocks.db = db;
    const res = response();
    await moderateHandler(request({ body: { storeId: 'st_1', reviewId: 'rev-1', action: 'reply', reply: 'Hola!' } }), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('review_not_approved');
    expect(db.reviewUpdates).toHaveLength(0);
  });

  it('requires actual reply text', async () => {
    const res = response();
    await moderateHandler(request({ body: { storeId: 'st_1', reviewId: 'rev-1', action: 'reply', reply: '  ' } }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('reply_text_required');
  });
});

describe('public review DTO ships the owner reply', () => {
  it('includes ownerReply when present and omits it otherwise', () => {
    const withReply = sanitizePublicReview('rev-1', { rating: 5, comment: 'Bien', ownerReply: { text: 'Gracias!', at: new Date(now) } });
    expect(withReply.ownerReply).toMatchObject({ text: 'Gracias!' });
    const without = sanitizePublicReview('rev-2', { rating: 4, comment: 'Ok' });
    expect(without).not.toHaveProperty('ownerReply');
  });
});
