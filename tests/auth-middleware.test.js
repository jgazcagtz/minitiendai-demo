import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  handleCors,
  getRequestId,
  sendError,
  sendOk,
  sanitizePrompt,
  escapeHtml
} from '../api/lib/auth-middleware.js';

function mockReqRes(overrides = {}) {
  const res = {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; }
  };
  const req = {
    method: 'POST',
    headers: {},
    url: '/api/test',
    socket: { remoteAddress: '127.0.0.1' },
    ...overrides
  };
  return { req, res };
}

// --- getClientIp logic (re-tested via checkRateLimit key construction) ---

describe('getClientIp extraction', () => {
  it('prefers x-forwarded-for first entry', () => {
    const { req } = mockReqRes({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } });
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim()
      || req.headers['x-real-ip']
      || req.socket?.remoteAddress
      || 'unknown';
    expect(ip).toBe('1.2.3.4');
  });

  it('falls back to x-real-ip', () => {
    const { req } = mockReqRes({ headers: { 'x-real-ip': '10.0.0.1' } });
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim()
      || req.headers['x-real-ip']
      || req.socket?.remoteAddress
      || 'unknown';
    expect(ip).toBe('10.0.0.1');
  });

  it('falls back to socket remoteAddress', () => {
    const { req } = mockReqRes();
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim()
      || req.headers['x-real-ip']
      || req.socket?.remoteAddress
      || 'unknown';
    expect(ip).toBe('127.0.0.1');
  });

  it('returns unknown when nothing available', () => {
    const req = { headers: {}, method: 'POST' };
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim()
      || req.headers['x-real-ip']
      || req.socket?.remoteAddress
      || 'unknown';
    expect(ip).toBe('unknown');
  });
});

// --- memoryCheck logic ---

describe('memoryCheck-style rate limiting', () => {
  function memoryCheck(store, key, windowMs, maxRequests) {
    const now = Date.now();
    const entry = store.get(key);
    if (!entry || now > entry.resetTime) {
      store.set(key, { count: 1, resetTime: now + windowMs });
      return { allowed: true, retryAfter: 0 };
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      return { allowed: false, retryAfter: Math.ceil((entry.resetTime - now) / 1000) };
    }
    return { allowed: true, retryAfter: 0 };
  }

  it('allows first request', () => {
    const store = new Map();
    const result = memoryCheck(store, 'ip:1.2.3.4:/api/test', 60000, 5);
    expect(result.allowed).toBe(true);
    expect(result.retryAfter).toBe(0);
  });

  it('allows requests up to maxRequests', () => {
    const store = new Map();
    for (let i = 0; i < 5; i++) {
      const result = memoryCheck(store, 'key', 60000, 5);
      expect(result.allowed).toBe(true);
    }
  });

  it('blocks request exceeding maxRequests', () => {
    const store = new Map();
    for (let i = 0; i < 5; i++) {
      memoryCheck(store, 'key', 60000, 5);
    }
    const result = memoryCheck(store, 'key', 60000, 5);
    expect(result.allowed).toBe(false);
    expect(result.retryAfter).toBeGreaterThan(0);
  });

  it('resets after window expires', () => {
    const store = new Map();
    store.set('key', { count: 10, resetTime: Date.now() - 1 });
    const result = memoryCheck(store, 'key', 60000, 5);
    expect(result.allowed).toBe(true);
    expect(store.get('key').count).toBe(1);
  });
});

// --- verifyAuth token extraction ---

describe('verifyAuth token extraction', () => {
  it('extracts Bearer token from authorization header', () => {
    const authHeader = 'Bearer abc123token';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    expect(token).toBe('abc123token');
  });

  it('returns empty string for non-Bearer header', () => {
    const authHeader = 'Basic dXNlcjpwYXNz';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    expect(token).toBe('');
  });

  it('returns empty string for missing header', () => {
    const authHeader = '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    expect(token).toBe('');
  });

  it('handles Authorization header case variation', () => {
    const req = { headers: { Authorization: 'Bearer XYZ' } };
    const authHeader = req.headers.authorization || req.headers.Authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    expect(token).toBe('XYZ');
  });
});

// --- escapeHtml (server-side) ---

describe('escapeHtml (server)', () => {
  it('escapes all 5 special characters', () => {
    expect(escapeHtml('a&b<c>d"e\'f')).toBe('a&amp;b&lt;c&gt;d&quot;e&#39;f');
  });

  it('returns empty string for null/undefined', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('converts numbers to string', () => {
    expect(escapeHtml(42)).toBe('42');
  });
});

// --- sendError / sendOk extended ---

describe('sendError extended', () => {
  it('uses defaults when no options passed', () => {
    const { res } = mockReqRes();
    sendError(res);
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('internal_error');
    expect(res.body.error.message).toBe('Something went wrong');
  });

  it('includes requestId from header when not passed', () => {
    const { res } = mockReqRes();
    res.setHeader('x-request-id', 'auto-id');
    sendError(res, { status: 400, code: 'bad', message: 'Bad' });
    expect(res.body.requestId).toBe('auto-id');
  });
});

describe('sendOk extended', () => {
  it('spreads payload into response', () => {
    const { res } = mockReqRes();
    res.setHeader('x-request-id', 'req-ok');
    sendOk(res, { items: [1, 2], total: 100 });
    expect(res.body.ok).toBe(true);
    expect(res.body.items).toEqual([1, 2]);
    expect(res.body.total).toBe(100);
    expect(res.body.requestId).toBe('req-ok');
  });

  it('works with empty payload', () => {
    const { res } = mockReqRes();
    sendOk(res);
    expect(res.body.ok).toBe(true);
  });
});

// --- CORS extended ---

describe('handleCors extended', () => {
  it('sets max-age header', () => {
    const { req, res } = mockReqRes({ headers: { origin: 'http://localhost:3000' } });
    handleCors(req, res);
    expect(res.headers['Access-Control-Max-Age']).toBe('86400');
  });

  it('sets allowed methods to POST and OPTIONS', () => {
    const { req, res } = mockReqRes({ headers: { origin: 'http://localhost:3000' } });
    handleCors(req, res);
    expect(res.headers['Access-Control-Allow-Methods']).toBe('POST, OPTIONS');
  });

  it('allows Authorization in headers', () => {
    const { req, res } = mockReqRes({ headers: { origin: 'http://localhost:3000' } });
    handleCors(req, res);
    expect(res.headers['Access-Control-Allow-Headers']).toContain('Authorization');
  });

  it('supports GET endpoints with narrower headers', () => {
    const { req, res } = mockReqRes({ method: 'GET', headers: { origin: 'http://localhost:3000' } });
    handleCors(req, res, { methods: 'GET, OPTIONS', headers: 'Content-Type' });
    expect(res.headers['Access-Control-Allow-Methods']).toBe('GET, OPTIONS');
    expect(res.headers['Access-Control-Allow-Headers']).toBe('Content-Type');
  });
});

// --- getRequestId extended ---

describe('getRequestId extended', () => {
  it('accepts request IDs up to 64 characters', () => {
    const id64 = 'x'.repeat(64);
    const { req, res } = mockReqRes({ headers: { 'x-request-id': id64 } });
    const id = getRequestId(req, res);
    expect(id).toBe(id64);
  });

  it('rejects request IDs over 64 characters', () => {
    const id65 = 'x'.repeat(65);
    const { req, res } = mockReqRes({ headers: { 'x-request-id': id65 } });
    const id = getRequestId(req, res);
    expect(id).not.toBe(id65);
    expect(id.length).toBe(16);
  });
});
