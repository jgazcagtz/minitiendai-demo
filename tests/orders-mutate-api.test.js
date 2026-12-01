// Real /api/orders/mutate handler coverage (audit W6-4c): until now only the
// fixture shape was asserted (conflation). This drives the actual handler with
// the shared auth-middleware mock and a stubbed mutateOwnerOrder.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: { marker: 'orders-db' },
  user: { uid: 'owner-1', email: 'owner@example.com' },
  mutate: vi.fn(),
  rateCalls: [],
  csrfOk: true,
  verify: vi.fn()
}));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    getFirestoreDb: () => state.db,
    checkCsrf: () => state.csrfOk,
    checkRateLimit: async (_req, _res, opts) => { state.rateCalls.push(opts); return true; },
    getRequestId: () => 'orders-mutate-test',
    verifyAuth: state.verify
  });
});
vi.mock('../api/lib/order-inventory.js', () => ({
  mutateOwnerOrder: (...args) => state.mutate(...args)
}));

import handler from '../api/orders/mutate.js';

function res() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

function request(body) {
  return { method: 'POST', headers: {}, body, url: '/api/orders/mutate' };
}

beforeEach(() => {
  state.mutate.mockReset();
  state.rateCalls.length = 0;
  state.csrfOk = true;
  state.verify.mockReset().mockResolvedValue(state.user);
});

describe('/api/orders/mutate handler', () => {
  it('answers 405 for non-POST methods', async () => {
    const response = res();
    await handler({ method: 'GET', headers: {} }, response);
    expect(response.statusCode).toBe(405);
    expect(response.body.error.code).toBe('method_not_allowed');
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it('stops at the CSRF gate without consulting auth or the db', async () => {
    state.csrfOk = false;
    const response = res();
    await handler(request({ action: 'status' }), response);
    expect(response.statusCode).toBe(0); // the middleware answered the preflight
    expect(state.verify).not.toHaveBeenCalled();
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it('requires an authenticated owner before any rate limit or mutation', async () => {
    state.verify.mockResolvedValueOnce(null);
    const response = res();
    await handler(request({ action: 'status' }), response);
    expect(state.rateCalls).toHaveLength(0);
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it('happy path: private no-store + success envelope with the mutation result', async () => {
    state.mutate.mockResolvedValueOnce({ order: { id: 'order-9' }, updated: true });
    const response = res();
    await handler(request({ action: 'status', orderId: 'order-9', status: 'confirmed' }), response);
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(expect.objectContaining({ ok: true, order: { id: 'order-9' }, updated: true }));
    expect(response.headers['Cache-Control']).toBe('private, no-store');
    expect(state.mutate).toHaveBeenCalledWith(state.db, state.user, {
      action: 'status', orderId: 'order-9', status: 'confirmed'
    });
  });

  it('delete actions ride BOTH the 60/min edit budget and the 20/min delete bucket', async () => {
    state.mutate.mockResolvedValueOnce({ deleted: true });
    const response = res();
    await handler(request({ action: 'delete', orderId: 'order-9' }), response);
    expect(response.statusCode).toBe(200);
    expect(state.rateCalls[0]).toEqual(expect.objectContaining({ maxRequests: 60, windowMs: 60000 }));
    expect(state.rateCalls[1]).toEqual({
      maxRequests: 20, windowMs: 60000, user: state.user, scope: 'orders-mutate:delete'
    });
    // Non-delete actions never touch the delete-scoped bucket.
    state.rateCalls.length = 0;
    await handler(request({ action: 'status', orderId: 'order-9' }), res());
    expect(state.rateCalls).toHaveLength(1);
  });

  it('maps client errors verbatim and keeps server errors opaque (es copy)', async () => {
    state.mutate.mockRejectedValueOnce(Object.assign(new Error('Pedido no encontrado'), {
      status: 404, code: 'order_not_found'
    }));
    const notFound = res();
    await handler(request({ action: 'status', orderId: 'missing' }), notFound);
    expect(notFound.statusCode).toBe(404);
    expect(notFound.body.error.code).toBe('order_not_found');
    expect(notFound.body.error.message).toBe('Pedido no encontrado');

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      state.mutate.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500, code: 'tx_failed' }));
      const crashed = res();
      await handler(request({ action: 'delete', orderId: 'any' }), crashed);
      expect(crashed.statusCode).toBe(500);
      expect(crashed.body.error.message).toBe('No pudimos guardar el pedido. Reintenta la misma operación.');
      expect(crashed.body.error.code).toBe('tx_failed');
      expect(consoleSpy).toHaveBeenCalledWith('[order-mutation]', expect.objectContaining({ requestId: 'orders-mutate-test' }));
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
