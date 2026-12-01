import { beforeEach, describe, expect, it, vi } from 'vitest';

const notifyDbMocks = vi.hoisted(() => {
  const runTransaction = vi.fn(async (run) => run({
    get: async () => ({ exists: false, data: () => ({}) }),
    set: () => {}
  }));
  const docSets = [];
  return { runTransaction, docSets };
});

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    FieldValue: { serverTimestamp: () => 'timestamp' },
    // The idempotency claim now runs before the env check, so the db stub must
    // carry the claim chain (doc + transaction + snapshot). The mocks are
    // hoisted/shared so tests can assert on the SAME instance the handler used.
    getFirestoreDb: vi.fn(() => ({
      collection: () => ({
        doc: () => ({
          set: async (data) => { notifyDbMocks.docSets.push(data); },
          get: async () => ({ exists: false, data: () => ({}) })
        })
      }),
      runTransaction: notifyDbMocks.runTransaction
    })),
    verifyAuth: vi.fn(),
    getRequestId: (_req, res) => { res.setHeader('x-request-id', 'notify-test'); return 'notify-test'; }
  });
});

import handler from '../api/notify.js';
import { verifyAuth } from '../api/lib/auth-middleware.js';

function reqRes(body) {
  const req = { method: 'POST', headers: {}, body, url: '/api/notify' };
  const res = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
  return { req, res };
}

describe('/api/notify signup authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete process.env.ADMIN_EMAIL;
    delete process.env.RESEND_API_KEY;
    verifyAuth.mockResolvedValue({ uid: 'user-1', email: 'person@example.com' });
  });

  it('allows a user to request only their own signup notification', async () => {
    const { req, res } = reqRes({
      type: 'new_user',
      data: { uid: 'user-1', email: 'person@example.com' }
    });
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('unavailable');
  });

  it('records WHY email is unavailable on the idempotency doc instead of a silent no-op', async () => {
    notifyDbMocks.runTransaction.mockClear();
    notifyDbMocks.docSets.length = 0;
    // Mirror production: ADMIN_EMAIL is set, RESEND_API_KEY is the missing one.
    process.env.ADMIN_EMAIL = 'admin@minitiendai.com';
    const { req, res } = reqRes({
      type: 'new_user',
      data: { uid: 'user-1', email: 'person@example.com' }
    });
    await handler(req, res);
    expect(res.statusCode).toBe(200);
    expect(notifyDbMocks.runTransaction).toHaveBeenCalled();
    // The claim sets 'pending', the unavailable branch records the reason.
    const unavailable = notifyDbMocks.docSets.find((data) => data?.status === 'unavailable');
    expect(unavailable?.reason).toBe('email_provider_missing');
  });

  it('rejects a mismatched UID or email', async () => {
    const { req, res } = reqRes({
      type: 'new_user',
      data: { uid: 'other-user', email: 'person@example.com' }
    });
    await handler(req, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('notification_identity_mismatch');
  });

  it('does not expose store or payment notification events publicly', async () => {
    const { req, res } = reqRes({ type: 'new_store', data: { storeName: 'Test' } });
    await handler(req, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('invalid_type');
  });
});
