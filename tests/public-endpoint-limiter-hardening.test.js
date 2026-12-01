// Security W7 hardening contracts for the public unauthenticated surfaces:
//  - /api/csp-report is the report-uri sink for every CSP on the platform; it
//    must be rate limited per IP (memory, 30/min) BEFORE the report body is
//    read, so scripted reports can no longer flood the logs.
//  - /api/store-directory and /api/store-manifest must share the distributed
//    (Firestore-backed) limiter budget — a memory-only flag made the cap
//    per-instance, multiplying the intended budget by the instance count.
//  - The directory must keep failing closed (503 + Retry-After, never an
//    empty-looking page) when its Firestore read fails.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  getFirestoreDb: vi.fn(),
  listPublishedStoreEntries: vi.fn()
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: mocks.checkRateLimit,
  getFirestoreDb: mocks.getFirestoreDb,
  getRequestId: () => 'request-w7-limiter',
  handleCors: () => false,
  sendError: (res, { status = 500, code = 'internal_error' } = {}) =>
    res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, payload = {}) => res.status(200).json({ ok: true, ...payload })
}));

vi.mock('../api/sitemap.js', () => ({
  listPublishedStoreEntries: mocks.listPublishedStoreEntries
}));

const { default: cspReportHandler } = await import('../api/csp-report.js');
const { default: directoryHandler, resetDirectoryCacheForTests } = await import('../api/store-directory.js');
const { default: manifestHandler } = await import('../api/store-manifest.js');

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
    getHeader(name) { return this.headers[String(name).toLowerCase()]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; },
    end(payload) { if (payload !== undefined) this.body = payload; return this; }
  };
}

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

describe('csp-report rate limiting (W7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.checkRateLimit.mockResolvedValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  const legacyReport = JSON.stringify({
    'csp-report': {
      'violated-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/payload.js',
      'document-uri': 'https://minitiendai.com/',
      'status-code': 200
    }
  });

  function cspRequest(body) {
    const listeners = {};
    const req = {
      method: 'POST',
      url: '/api/csp-report',
      headers: { 'x-forwarded-for': '203.0.113.7' },
      socket: { remoteAddress: '203.0.113.7' },
      on: vi.fn((event, listener) => { listeners[event] = listener; return req; }),
      destroy: vi.fn()
    };
    return {
      req,
      on: req.on,
      deliver: () => {
        if (body) listeners.data(Buffer.from(body, 'utf8'));
        listeners.end();
      }
    };
  }

  it('applies a per-IP memory limiter at 30/min before the report body is read', async () => {
    const { req, deliver } = cspRequest(legacyReport);
    const res = response();

    await cspReportHandler(req, res);
    // Per-IP: no `user` key. Memory-only: no Firestore write per report hit.
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(req, res, {
      maxRequests: 30,
      windowMs: 60_000,
      useFirestore: false
    });

    deliver();
    expect(res.statusCode).toBe(204);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(String(console.warn.mock.calls[0][0])).toContain('csp_violation');
  });

  it('drops blocked reports unread: limiter 429 short-circuits and nothing is logged', async () => {
    mocks.checkRateLimit.mockImplementation(async (_req, res) => {
      // Mirror the real limiter: it writes the 429 itself and returns false.
      res.setHeader('Retry-After', '60');
      res.status(429).json({ ok: false, error: { code: 'rate_limited' } });
      return false;
    });
    const { req, on } = cspRequest(legacyReport);
    const res = response();

    await cspReportHandler(req, res);

    expect(res.statusCode).toBe(429);
    // The body stream is never attached, so the flood payload is never read…
    expect(on).not.toHaveBeenCalled();
    // …and no violation content reaches the logs (silent 429).
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('still rejects non-POST methods without consulting the limiter', async () => {
    const req = { method: 'GET', url: '/api/csp-report', headers: {}, on: vi.fn() };
    const res = response();

    await cspReportHandler(req, res);

    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('POST');
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
  });
});

describe('store-directory limiter distribution (W7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.checkRateLimit.mockResolvedValue(true);
    mocks.listPublishedStoreEntries.mockResolvedValue([
      { id: 'alpha', name: 'Tienda Alpha', localeEntries: [{ url: 'https://minitiendai.com/tienda/alpha' }], lastmod: '2026-11-01' },
      { id: 'beta', name: 'Tienda Beta', localeEntries: [{ url: 'https://minitiendai.com/tienda/beta' }], lastmod: '2026-11-02' }
    ]);
    resetDirectoryCacheForTests();
  });
  afterEach(() => vi.restoreAllMocks());

  const directoryRequest = () => ({
    method: 'GET',
    url: '/api/store-directory',
    headers: { host: 'minitiendai.com' }
  });

  it('shares the distributed Firestore budget instead of a per-instance memory cap', async () => {
    const req = directoryRequest();
    const res = response();

    await directoryHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-minitiendai-directory-status']).toBe('ok');
    // Exact call shape pins the fix: no useFirestore flag → Firestore backend
    // with memory fallback, the same budget store-view.js already uses.
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(req, res, {
      maxRequests: 60,
      windowMs: 60_000
    });
  });

  it('rate-limited crawls get the shared 429 and never reach Firestore', async () => {
    mocks.checkRateLimit.mockImplementation(async (_req, res) => {
      res.status(429).json({ ok: false, error: { code: 'rate_limited' } });
      return false;
    });
    const res = response();

    await directoryHandler(directoryRequest(), res);

    expect(res.statusCode).toBe(429);
    expect(mocks.listPublishedStoreEntries).not.toHaveBeenCalled();
  });

  it('still fails closed with 503 + Retry-After when the directory read fails', async () => {
    mocks.listPublishedStoreEntries.mockRejectedValue(new Error('firestore down'));
    const res = response();

    await directoryHandler(directoryRequest(), res);

    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('300');
    expect(res.headers['x-minitiendai-directory-status']).toBe('degraded');
    expect(String(res.body)).toContain('Directorio');
    // Never an empty-looking directory: the "no stores yet" copy is reserved
    // for a real empty result, not for a degraded read.
    expect(String(res.body)).not.toContain('Aún no hay tiendas');
  });
});

describe('store-manifest limiter distribution (W7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkRateLimit.mockResolvedValue(true);
    mocks.getFirestoreDb.mockReturnValue({
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: false })
        })
      })
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const manifestRequest = () => ({
    method: 'GET',
    url: '/api/store-manifest?id=store_1',
    headers: { host: 'www.minitiendai.com' }
  });

  it('shares the distributed Firestore budget instead of a per-instance memory cap', async () => {
    const req = manifestRequest();
    const res = response();

    await manifestHandler(req, res);

    // A 404 store lookup proves the request passed the limiter into the handler.
    expect(res.statusCode).toBe(404);
    expect(res.body).toMatchObject({ ok: false, error: { code: 'store_not_found' } });
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(req, res, {
      maxRequests: 120,
      windowMs: 60_000
    });
  });

  it('rate-limited requests get the shared 429 before any store lookup', async () => {
    mocks.checkRateLimit.mockImplementation(async (_req, res) => {
      res.status(429).json({ ok: false, error: { code: 'rate_limited' } });
      return false;
    });
    const res = response();

    await manifestHandler(manifestRequest(), res);

    expect(res.statusCode).toBe(429);
    expect(mocks.getFirestoreDb).not.toHaveBeenCalled();
  });
});

describe('public limiter source contracts (W7)', () => {
  it('directory and manifest no longer opt out of the distributed limiter', () => {
    for (const path of ['api/store-directory.js', 'api/store-manifest.js']) {
      expect(read(path)).not.toContain('useFirestore: false');
    }
  });

  it('hot-path memory limiters on storefront/health stay intentional (do-not-regress)', () => {
    for (const path of ['api/storefront.js', 'api/health.js']) {
      const source = read(path);
      expect(source).toContain('checkRateLimit');
      expect(source).toContain('useFirestore: false');
    }
  });
});
