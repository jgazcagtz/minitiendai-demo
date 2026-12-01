import { describe, it, expect, vi } from 'vitest';
import { handleCors, getRequestId, sendError, sendOk } from '../api/lib/auth-middleware.js';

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
    ...overrides
  };
  return { req, res };
}

describe('handleCors', () => {
  it('sets CORS headers for allowed origin', () => {
    const { req, res } = mockReqRes({ headers: { origin: 'http://localhost:3000' } });
    const preflight = handleCors(req, res);

    expect(preflight).toBe(false);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    expect(res.headers['Vary']).toBe('Origin');
  });

  it('falls back to default origin for unknown origins', () => {
    const { req, res } = mockReqRes({ headers: { origin: 'https://evil.com' } });
    handleCors(req, res);

    expect(res.headers['Access-Control-Allow-Origin']).not.toBe('https://evil.com');
  });

  it('returns true and 200 for OPTIONS preflight', () => {
    const { req, res } = mockReqRes({ method: 'OPTIONS', headers: { origin: 'http://localhost:3000' } });
    const preflight = handleCors(req, res);

    expect(preflight).toBe(true);
    expect(res.statusCode).toBe(200);
  });

  it('allows an exact same-origin custom hostname without widening the allowlist', () => {
    const { req, res } = mockReqRes({
      headers: {
        origin: 'https://shop.example.com',
        host: 'shop.example.com',
        'x-forwarded-proto': 'https'
      }
    });

    expect(handleCors(req, res)).toBe(false);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://shop.example.com');
    expect(res.headers.Vary).toBe('Origin, Host');
  });

  it('rejects a lookalike origin that does not exactly match the request host', () => {
    const { req, res } = mockReqRes({
      headers: {
        origin: 'https://shop.example.com.evil.test',
        host: 'shop.example.com',
        'x-forwarded-proto': 'https'
      }
    });

    expect(handleCors(req, res)).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('does not let a forwarded-host value override the concrete tenant host', () => {
    const { req, res } = mockReqRes({
      headers: {
        origin: 'https://attacker.example',
        host: 'shop.example.com',
        'x-forwarded-host': 'attacker.example',
        'x-forwarded-proto': 'https'
      }
    });

    expect(handleCors(req, res)).toBe(true);
    expect(res.statusCode).toBe(403);
  });
});

describe('getRequestId', () => {
  it('uses existing x-request-id header if valid', () => {
    const { req, res } = mockReqRes({ headers: { 'x-request-id': 'abc-123' } });
    const id = getRequestId(req, res);

    expect(id).toBe('abc-123');
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('generates new ID if none provided', () => {
    const { req, res } = mockReqRes();
    const id = getRequestId(req, res);

    expect(id).toBeTruthy();
    expect(id.length).toBe(16);
  });

  it('rejects overly long request IDs', () => {
    const longId = 'a'.repeat(100);
    const { req, res } = mockReqRes({ headers: { 'x-request-id': longId } });
    const id = getRequestId(req, res);

    expect(id).not.toBe(longId);
    expect(id.length).toBe(16);
  });
});

describe('sendError', () => {
  it('sends structured error response', () => {
    const { req, res } = mockReqRes();
    sendError(res, { status: 400, code: 'bad_input', message: 'Missing field', requestId: 'req-1' });

    expect(res.statusCode).toBe(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('bad_input');
    expect(res.body.error.message).toBe('Missing field');
    expect(res.body.requestId).toBe('req-1');
  });
});

describe('sendOk', () => {
  it('sends structured success response', () => {
    const { req, res } = mockReqRes();
    res.setHeader('x-request-id', 'req-2');
    sendOk(res, { orderId: '123' });

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.orderId).toBe('123');
    expect(res.body.requestId).toBe('req-2');
  });
});
