// GET /api/owner/unsubscribe — one-click owner email opt-out (HMAC token
// authentication, idempotent store update).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ stores: new Map(), updates: [] }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  handleCors: vi.fn(() => false),
  checkRateLimit: vi.fn(async () => true),
  getRequestId: (_req, res) => 'unsubscribe-test',
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } })
}));

vi.mock('../api/lib/firebase-admin.js', () => ({
  getFirestoreDb: () => ({
    collection(name) {
      if (name !== 'stores') throw new Error(`unexpected collection ${name}`);
      return {
        doc(id) {
          return {
            get: async () => {
              const value = state.stores.get(id);
              return { exists: Boolean(value), data: () => value };
            },
            set: async (data, opts) => { state.updates.push({ id, data, opts }); state.stores.set(id, { ...state.stores.get(id), ...data }); }
          };
        }
      };
    }
  }),
  FieldValue: { serverTimestamp: () => 'now' }
}));

const { default: handler, } = await import('../api/owner/unsubscribe.js');
const { buildUnsubscribeToken } = await import('../api/lib/engagement-emails.js');

function response() {
  return {
    headers: {}, statusCode: 0, body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    end(body = '') { this.body = body; return this; }
  };
}

function request(query) {
  return { method: 'GET', url: `/api/owner/unsubscribe${query}`, headers: { host: 'minitiendai.com' } };
}

describe('GET /api/owner/unsubscribe', () => {
  beforeEach(() => {
    state.stores = new Map([['store-1', { userId: 'owner-1', name: 'Café' }]]);
    state.updates = [];
    process.env.OWNER_EMAIL_SECRET = 'test-unsubscribe-secret';
    delete process.env.CRON_SECRET;
  });

  it('opts the store out with a valid token and renders the confirmation page', async () => {
    const token = buildUnsubscribeToken('store-1', 'owner-1');
    const res = response();
    await handler(request(`?s=store-1&t=${token}&lang=pt`), res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('não receberá mais');
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].data.ownerEmailOptOut).toBe(true);
    expect(state.updates[0].opts).toEqual({ merge: true });
  });

  it('rejects forged tokens, unknown stores and malformed input without leaking which', async () => {
    const goodToken = buildUnsubscribeToken('store-1', 'owner-1');
    for (const query of [
      `?s=store-1&t=${'0'.repeat(64)}`,
      `?s=store-404&t=${goodToken}`,
      `?s=../etc&t=${goodToken}`,
      `?s=store-1&t=short`
    ]) {
      const res = response();
      await handler(request(query), res);
      expect(res.statusCode).toBe(400);
      expect(state.updates).toHaveLength(0);
    }
  });

  it('is idempotent — a second valid click re-renders confirmation', async () => {
    const token = buildUnsubscribeToken('store-1', 'owner-1');
    await handler(request(`?s=store-1&t=${token}`), response());
    const second = response();
    await handler(request(`?s=store-1&t=${token}`), second);
    expect(second.statusCode).toBe(200);
  });
});
