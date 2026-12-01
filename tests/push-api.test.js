import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/auth-middleware.js', () => ({
  FieldValue: { serverTimestamp: () => 'timestamp' },
  getFirestoreDb: vi.fn(),
  handleCors: vi.fn(() => false),
  checkCsrf: vi.fn(() => true),
  checkRateLimit: vi.fn(async () => true),
  verifyAuth: vi.fn(),
  escapeHtml: (value) => String(value || ''),
  sanitizePrompt: (value, { maxLength = 5000 } = {}) => String(value || '').slice(0, maxLength).trim(),
  getRequestId: (_req, res) => { res.setHeader('x-request-id', 'push-test'); return 'push-test'; },
  sendError: (res, { status, code, message, requestId }) => res.status(status).json({
    ok: false,
    error: { code, message },
    requestId
  }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload })
}));

vi.mock('../api/lib/push.js', async (importOriginal) => ({
  ...(await importOriginal()),
  registerPushToken: vi.fn(),
  removePushTokens: vi.fn()
}));

import subscribeHandler from '../api/push/subscribe.js';
import unsubscribeHandler from '../api/push/unsubscribe.js';
import { checkRateLimit, getFirestoreDb, verifyAuth } from '../api/lib/auth-middleware.js';
import { registerPushToken, removePushTokens } from '../api/lib/push.js';

const VALID_TOKEN = `${'B'.repeat(120)}AgC`;

function reqRes(body, headers = {}) {
  const req = { method: 'POST', headers, body, url: '/api/push/subscribe' };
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

describe('/api/push/subscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkRateLimit.mockResolvedValue(true);
    getFirestoreDb.mockReturnValue({ __fakeDb: true });
    verifyAuth.mockResolvedValue({ uid: 'owner-1', email: 'owner@example.com' });
    registerPushToken.mockResolvedValue('registered');
  });

  it('rejects non-POST requests', async () => {
    const { req, res } = reqRes({});
    req.method = 'GET';
    await subscribeHandler(req, res);
    expect(res.statusCode).toBe(405);
  });

  it('rejects malformed tokens without registering anything', async () => {
    for (const token of ['short', `${'ok'.repeat(3000)}!injected`, null, 42]) {
      const { req, res } = reqRes({ token });
      await subscribeHandler(req, res);
      expect(res.statusCode).toBe(400);
      expect(res.body.error.code).toBe('invalid_token');
    }
    expect(registerPushToken).not.toHaveBeenCalled();
  });

  it('registers a valid token for the authenticated user', async () => {
    const { req, res } = reqRes(
      { token: VALID_TOKEN },
      { 'user-agent': 'Mozilla/5.0 (test)' }
    );
    await subscribeHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('registered');
    expect(registerPushToken).toHaveBeenCalledWith(
      expect.anything(),
      { uid: 'owner-1', token: VALID_TOKEN, userAgent: 'Mozilla/5.0 (test)' }
    );
  });

  it('never responds when authentication fails', async () => {
    verifyAuth.mockResolvedValue(null);
    const { req, res } = reqRes({ token: VALID_TOKEN });
    await subscribeHandler(req, res);
    expect(res.statusCode).toBe(0);
    expect(res.body).toBeNull();
  });

  it('maps registration failures to a 500', async () => {
    registerPushToken.mockRejectedValue(new Error('firestore down'));
    const { req, res } = reqRes({ token: VALID_TOKEN });
    await subscribeHandler(req, res);
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('push_subscribe_failed');
  });
});

describe('/api/push/unsubscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkRateLimit.mockResolvedValue(true);
    getFirestoreDb.mockReturnValue({ __fakeDb: true });
    verifyAuth.mockResolvedValue({ uid: 'owner-1', email: 'owner@example.com' });
    removePushTokens.mockResolvedValue(1);
  });

  it('removes a single device by token', async () => {
    const { req, res } = reqRes({ token: VALID_TOKEN });
    await unsubscribeHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(removePushTokens).toHaveBeenCalledWith(expect.anything(), { token: VALID_TOKEN, uid: 'owner-1' });
  });

  it('removes every device for the user with all:true', async () => {
    removePushTokens.mockResolvedValue(3);
    const { req, res } = reqRes({ all: true });
    await unsubscribeHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.removed).toBe(3);
    expect(removePushTokens).toHaveBeenCalledWith(expect.anything(), { uid: 'owner-1' });
  });

  it('rejects a non-token body without all:true', async () => {
    const { req, res } = reqRes({});
    await unsubscribeHandler(req, res);
    expect(res.statusCode).toBe(400);
    expect(removePushTokens).not.toHaveBeenCalled();
  });

  it('rejects non-POST requests', async () => {
    const { req, res } = reqRes({ all: true });
    req.method = 'PUT';
    await unsubscribeHandler(req, res);
    expect(res.statusCode).toBe(405);
  });
});
