import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null,
  denyIdentities: [],
  limiterCalls: [],
  fetchCalls: []
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  FieldValue: {
    increment: (value) => ({ increment: value }),
    serverTimestamp: () => 'server-timestamp'
  },
  getFirestoreDb: () => state.db,
  handleCors: () => false,
  checkCsrf: () => true,
  getRequestId: () => 'request-email-1',
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, data) => res.status(200).json({ ok: true, ...data }),
  verifyAuth: async () => null,
  checkRateLimit: vi.fn(async (_req, _res, opts = {}) => {
    state.limiterCalls.push({ identity: opts.identity, scope: opts.scope, maxRequests: opts.maxRequests, windowMs: opts.windowMs });
    return !state.denyIdentities.includes(opts.identity);
  }),
  sanitizePrompt: (value) => typeof value === 'string' ? value.trim() : '',
  escapeHtml: (value) => String(value || '')
}));

vi.mock('../api/lib/telegram.js', () => ({
  formatNewOrderMessage: () => 'order',
  sendTelegramMessage: vi.fn()
}));

const { default: createOrderHandler } = await import('../api/create-order.js');

function snapshot(id, data, exists = data != null) {
  return { id, exists, data: () => data };
}

const publishedStore = {
  name: 'Published Store',
  userId: 'owner-1',
  publicationStatus: 'published'
};
const product25 = {
  storeId: 'store-1',
  name: 'Product',
  price: 25,
  stock: 5,
  available: true,
  variants: []
};

function fakeDb() {
  return {
    collection(name) {
      if (name === 'stores') {
        return {
          doc(id) {
            return {
              kind: 'store',
              id,
              async get() {
                return snapshot(id, publishedStore);
              },
              collection() {
                throw new Error('no subcollections expected');
              }
            };
          }
        };
      }
      if (name === 'products') return { doc: (id) => ({ kind: 'product', id, async get() { return snapshot(id, product25); } }) };
      if (name === 'orders') return { doc: (id) => ({ kind: 'order', id }) };
      if (name === '_idempotency') return { doc: (id) => ({ kind: '_idempotency', id, async get() { return snapshot(id, null, false); } }) };
      throw new Error(`unexpected collection ${name}`);
    },
    async getAll(...refs) {
      return refs.map((ref) => snapshot(ref.id, product25));
    },
    async runTransaction(callback) {
      const readRef = async (ref) => {
        if (ref.kind === 'store') return snapshot(ref.id, publishedStore);
        if (ref.kind === 'product') return snapshot(ref.id, product25);
        if (ref.kind === '_idempotency') return snapshot(ref.id, null, false);
        throw new Error(`unexpected transaction read: ${ref.kind}`);
      };
      return callback({
        get: readRef,
        getAll: (...refs) => Promise.all(refs.map((ref) => readRef(ref))),
        set: vi.fn(),
        update: vi.fn()
      });
    }
  };
}

function response() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader: vi.fn()
  };
}

function request(withEmail) {
  return {
    method: 'POST',
    headers: {},
    body: {
      storeId: 'store-1',
      items: [{ id: 'product-1', quantity: 1 }],
      paymentMethod: 'whatsapp',
      deliveryType: 'pickup',
      customerName: 'Email Customer',
      customerPhone: '5512345678',
      ...(withEmail ? { customerEmail: 'cliente@example.com' } : {})
    }
  };
}

describe('customer order-email relay cooldown (audit B6)', () => {
  beforeEach(() => {
    state.db = fakeDb();
    state.denyIdentities = [];
    state.limiterCalls = [];
    state.fetchCalls = [];
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      state.fetchCalls.push({ url, options });
      return new Response('', { status: 202 });
    }));
  });

  it('sends at most one email per (store,email) per 10 minutes and caps 20/hour per store', async () => {
    const res = response();
    await createOrderHandler(request(true), res);

    expect(res.statusCode).toBe(200);
    const emailLimiterCalls = state.limiterCalls.filter((call) => String(call.scope || '').startsWith('order-email'));
    expect(emailLimiterCalls).toEqual([
      expect.objectContaining({ scope: 'order-email-once', maxRequests: 1, windowMs: 600_000, identity: expect.stringMatching(/^hash:[0-9a-f]{40}$/) }),
      expect.objectContaining({ scope: 'order-email-hour', maxRequests: 20, windowMs: 3_600_000, identity: 'store:store-1' })
    ]);
    expect(state.fetchCalls).toHaveLength(1);
    expect(state.fetchCalls[0].url).toBe('https://api.resend.com/emails');
    expect(state.fetchCalls[0].options.headers.Authorization).toBe('Bearer re_test_key');
  });

  it('suppresses the email when the send-once cooldown denies it, without failing the order', async () => {
    // Simulate the cooldown bucket already consumed.
    const { checkRateLimit } = await import('../api/lib/auth-middleware.js');
    checkRateLimit.mockImplementation(async (_req, _res, opts = {}) => {
      state.limiterCalls.push(opts);
      if (opts.scope === 'order-email-once') return false;
      return true;
    });

    const res = response();
    await createOrderHandler(request(true), res);

    expect(res.statusCode).toBe(200);
    expect(state.fetchCalls).toHaveLength(0);
  });

  it('skips the relay entirely when no email is provided', async () => {
    const res = response();
    await createOrderHandler(request(false), res);

    expect(res.statusCode).toBe(200);
    expect(state.limiterCalls.filter((call) => String(call.scope || '').startsWith('order-email'))).toHaveLength(0);
    expect(state.fetchCalls).toHaveLength(0);
  });
});
