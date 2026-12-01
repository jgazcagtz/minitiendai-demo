import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = vi.hoisted(() => ({ db: null }));
const middleware = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: middleware.checkRateLimit,
  FieldValue: {
    increment: (value) => ({ increment: value }),
    serverTimestamp: () => 'server-time'
  },
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'view-test');
    return 'view-test';
  },
  handleCors: () => false,
  sanitizePrompt: (value, { maxLength = 1000 } = {}) => String(value || '').trim().slice(0, maxLength),
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload })
}));

const { default: viewHandler, normalizeViewedStoreId, normalizeViewSessionId } = await import('../api/store-view.js');
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function fakeDb(store) {
  const writes = [];
  const fingerprints = new Set();
  const storeRef = {
    id: 'store-1',
    collection: (name) => ({
      doc: (day) => ({
        id: day,
        daily: true,
        collection: (sub) => ({
          doc: (fingerprint) => ({
            id: fingerprint,
            fingerprintRef: true
          })
        })
      })
    })
  };
  return {
    writes,
    fingerprints,
    collection: () => ({ doc: () => storeRef }),
    async runTransaction(callback) {
      return callback({
        get: async (ref) => {
          if (ref.fingerprintRef) return { exists: fingerprints.has(ref.id), data: () => ({}) };
          return { exists: store != null, data: () => store };
        },
        create: (ref, value) => {
          if (fingerprints.has(ref.id)) {
            const error = new Error('already exists');
            error.code = 6;
            throw error;
          }
          fingerprints.add(ref.id);
          writes.push({ ref, value, op: 'create' });
        },
        update: (ref, value) => writes.push({ ref, value, op: 'update' }),
        set: (ref, value) => writes.push({ ref, value, op: 'set' })
      });
    }
  };
}

function response() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return this.headers[name.toLowerCase()];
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

function viewRequest(body = { storeId: 'store-1' }, headers = {
  'x-requested-with': 'XMLHttpRequest',
  'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  'x-mt-session': 'session-abcdef123456'
}) {
  return { method: 'POST', url: '/api/store-view', headers, body };
}

describe('store view endpoint', () => {
  beforeEach(() => {
    middleware.checkRateLimit.mockReset().mockResolvedValue(true);
  });

  it('records one counted view per session through the server boundary', async () => {
    state.db = fakeDb({ publicationStatus: 'published', views: 4 });
    const res = response();

    await viewHandler(viewRequest(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.recorded).toBe(true);
    expect(res.body.counted).toBe(true);
    expect(state.db.writes).toHaveLength(3);
    expect(state.db.writes.find(write => write.op === 'update')).toMatchObject({
      ref: { id: 'store-1' },
      value: { views: { increment: 1 }, lastViewedAt: 'server-time', metricsStartedAt: 'server-time' }
    });
    expect(state.db.writes.find(write => write.op === 'set')).toMatchObject({
      ref: { daily: true }, value: { timeZone: 'UTC', views: { increment: 1 } }
    });
    expect(res.headers['cache-control']).toBe('private, no-store, max-age=0');
  });

  it('counts a repeat view from the same session as a duplicate, not a view', async () => {
    state.db = fakeDb({ publicationStatus: 'published', views: 4 });
    const first = response();
    await viewHandler(viewRequest(), first);
    expect(first.body.counted).toBe(true);
    expect(state.db.writes).toHaveLength(3);

    const second = response();
    await viewHandler(viewRequest(), second);
    expect(second.statusCode).toBe(200);
    expect(second.body.recorded).toBe(true);
    expect(second.body.counted).toBe(false);
    expect(state.db.writes).toHaveLength(3);
  });

  it('never counts bot, headless, or missing user-agent traffic', async () => {
    state.db = fakeDb({ publicationStatus: 'published', views: 4 });
    for (const userAgent of [
      'Googlebot/2.1 (+http://www.google.com/bot.html)',
      'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120',
      'curl/8.4.0',
      ''
    ]) {
      const res = response();
      await viewHandler(viewRequest({ storeId: 'store-1' }, {
        'x-requested-with': 'XMLHttpRequest',
        'user-agent': userAgent,
        'x-mt-session': 'session-abcdef123456'
      }), res);
      expect(res.body).toMatchObject({ ok: true, recorded: false, counted: false });
      expect(state.db.writes).toHaveLength(0);
    }
  });

  it('still answers 404 for unpublished stores without writing metrics', async () => {
    state.db = fakeDb({ publicationStatus: 'draft', deployed: true, views: 4 });
    const res = response();

    await viewHandler(viewRequest(), res);

    expect(res.statusCode).toBe(404);
    expect(state.db.writes).toHaveLength(0);
  });

  it('rejects invalid store paths and malformed session ids', () => {
    expect(normalizeViewedStoreId('../private')).toBe('');
    expect(normalizeViewedStoreId(' store-1 ')).toBe('store-1');
    expect(normalizeViewSessionId('session-abcdef123456')).toBe('session-abcdef123456');
    expect(normalizeViewSessionId('bad session id!')).toBe('');
    expect(normalizeViewSessionId('short')).toBe('');
  });
});

describe('public storefront Firebase delivery', () => {
  it('does not eagerly ship Firestore/Auth SDKs and keeps preview auth lazy', () => {
    const html = readFileSync(join(repoRoot, 'store.html'), 'utf8');
    const storeSource = readFileSync(join(repoRoot, 'js/store.js'), 'utf8');
    const lazyFeatures = readFileSync(join(repoRoot, 'js/store-lazy-features.js'), 'utf8');
    const previewAuth = readFileSync(join(repoRoot, 'js/store-preview-auth.js'), 'utf8');

    expect(html).not.toContain('firebase-firestore-compat.js');
    expect(html).not.toContain('firebase-auth-compat.js');
    expect(html).not.toContain('js/firebase.js');
    expect(html).not.toContain('js/store-preview-auth.js');
    expect(html).toContain('js/store-lazy-features.js');
    expect(lazyFeatures).toContain("loadScript('js/store-preview-auth.js')");
    expect(lazyFeatures).toContain('root.ensureStorePreviewAuth = ensurePreviewAuth');
    expect(storeSource).toContain("typeof window.ensureStorePreviewAuth === 'function'");
    expect(previewAuth).toContain('getStorePreviewAuth');
    expect(previewAuth).toContain('firebase-auth-compat.js');
    expect(storeSource).toContain("fetch('/api/store-view'");
    expect(storeSource).not.toContain(".collection('stores')");
  });
});
