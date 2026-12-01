// Money-audit W2-6 and W2-10 hardening contracts:
//  - payments/session.js and payments/status.js must log the failure cause
//    (requestId + code) before their generic 503 — no silent catches;
//  - /api/orders/mutate and /api/orders/lifecycle must expose the DELETE
//    action at the same strict 20/min (the looser 60/min edit budget on
//    mutate used to bypass the lifecycle cap).
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async () => true),
  mutateOwnerOrder: vi.fn(async () => ({ ok: true }))
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: mocks.checkRateLimit,
  getFirestoreDb: () => null,
  getRequestId: () => 'request-hardening',
  handleCors: () => false,
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => ({ uid: 'owner-1' })
}));

vi.mock('../api/lib/order-inventory.js', () => ({
  mutateOwnerOrder: mocks.mutateOwnerOrder
}));

const { default: mutateHandler } = await import('../api/orders/mutate.js');

function response() {
  return {
    statusCode: 0,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

describe('payments 503 observability (W2-6)', () => {
  it('payments/session.js logs requestId + code before the payment_availability_failed 503', () => {
    const source = read('api/payments/session.js');
    const logIndex = source.indexOf("console.error('[payments-session]'");
    const errorIndex = source.indexOf("'payment_availability_failed'");
    expect(logIndex).toBeGreaterThan(-1);
    expect(errorIndex).toBeGreaterThan(logIndex);
    const logBlock = source.slice(logIndex, errorIndex);
    expect(logBlock).toContain('requestId');
    expect(logBlock).toMatch(/error\?\.(code|message)/);
  });

  it('payments/status.js logs requestId + code before the payment_report_failed 503', () => {
    const source = read('api/payments/status.js');
    const logIndex = source.indexOf("console.error('[payments-status]'");
    const errorIndex = source.indexOf("'payment_report_failed'");
    expect(logIndex).toBeGreaterThan(-1);
    expect(errorIndex).toBeGreaterThan(logIndex);
    const logBlock = source.slice(logIndex, errorIndex);
    expect(logBlock).toContain('requestId');
    expect(logBlock).toMatch(/error\?\.(code|message)/);
  });
});

describe('order delete rate-limit alignment (W2-10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkRateLimit.mockResolvedValue(true);
  });

  it('deletes on /api/orders/mutate hit a dedicated 20/min bucket on top of the 60/min edit budget', async () => {
    const res = response();
    await mutateHandler({ method: 'POST', url: '/api/orders/mutate', headers: {}, body: { action: 'delete', orderId: 'order-1' } }, res);

    expect(res.statusCode).toBe(200);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);
    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, expect.anything(), expect.anything(),
      expect.objectContaining({ maxRequests: 60, windowMs: 60000 }));
    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, expect.anything(), expect.anything(),
      expect.objectContaining({ maxRequests: 20, windowMs: 60000, scope: 'orders-mutate:delete' }));
  });

  it('non-delete mutations keep the single 60/min budget', async () => {
    const res = response();
    await mutateHandler({ method: 'POST', url: '/api/orders/mutate', headers: {}, body: { action: 'edit', orderId: 'order-1' } }, res);

    expect(res.statusCode).toBe(200);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ maxRequests: 60, windowMs: 60000 }));
  });

  it('a delete blocked by the strict bucket never reaches the mutation', async () => {
    mocks.checkRateLimit.mockImplementation(async (_req, res, opts = {}) => {
      if (Object.prototype.hasOwnProperty.call(opts, 'scope')) {
        // Mirror the real limiter: it writes the 429 itself and returns false.
        res.status(429).json({ ok: false, error: { code: 'rate_limited' } });
        return false;
      }
      return true;
    });

    const res = response();
    await mutateHandler({ method: 'POST', url: '/api/orders/mutate', headers: {}, body: { action: 'delete', orderId: 'order-1' } }, res);

    expect(res.statusCode).toBe(429);
    expect(res.body.error.code).toBe('rate_limited');
    expect(mocks.mutateOwnerOrder).not.toHaveBeenCalled();
  });

  it('/api/orders/lifecycle keeps its blanket 20/min for every action including delete', () => {
    const source = read('api/orders/lifecycle.js');
    expect(source).toContain('maxRequests: 20');
    expect(source).toContain("ACTIONS = new Set(['archive', 'restore', 'delete'])");
    expect(source).not.toContain('maxRequests: 60');
  });
});
