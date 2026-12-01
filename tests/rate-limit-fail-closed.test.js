import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const firebaseMocks = vi.hoisted(() => ({
  getFirestoreDb: vi.fn()
}));

vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: {},
  getFirebaseApp: vi.fn(),
  getFirebaseAuth: vi.fn(),
  getFirestoreDb: firebaseMocks.getFirestoreDb,
  probeFirebase: vi.fn()
}));

const { checkRateLimit } = await import('../api/lib/auth-middleware.js');

function request(scope = 'test') {
  return {
    method: 'POST',
    url: `/api/${scope}`,
    headers: { 'x-request-id': `request-${scope}` },
    socket: { remoteAddress: '127.0.0.1' }
  };
}

function response() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

describe('distributed rate limiter fail-closed mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    firebaseMocks.getFirestoreDb.mockImplementation(() => {
      throw new Error('firestore unavailable');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('denies with 503 when the Firestore quota cannot be checked', async () => {
    const req = request('assistant-quota');
    const res = response();
    const allowed = await checkRateLimit(req, res, {
      user: { uid: 'private-uid' },
      maxRequests: 10,
      windowMs: 60_000,
      useFirestore: true,
      failClosed: true,
      scope: 'dashboard-assistant:minute'
    });

    expect(allowed).toBe(false);
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ ok: false, error: { code: 'quota_unavailable' } });
    expect(JSON.stringify(res.body)).not.toContain('firestore unavailable');
  });

  it('preserves the legacy in-memory fallback for existing callers', async () => {
    const req = request('legacy-fallback');
    const res = response();
    const allowed = await checkRateLimit(req, res, {
      user: { uid: 'legacy-user' },
      maxRequests: 1,
      windowMs: 60_000,
      useFirestore: true,
      scope: 'legacy-test'
    });

    expect(allowed).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBeNull();
  });
});
