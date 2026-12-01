import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    getFirestoreDb: vi.fn(),
    getRequestId: (_req, res) => { res.setHeader('x-request-id', 'track-test'); return 'track-test'; }
  });
});

import handler from '../api/track-order.js';
import { getFirestoreDb } from '../api/lib/auth-middleware.js';
import { verifiedCustomDomain } from './helpers/custom-domain-fixture.js';

function response() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

describe('/api/track-order URL parsing', () => {
  let query;
  let orderDocs;
  let domainDocs;

  beforeEach(() => {
    vi.resetAllMocks();
    orderDocs = [{
      orderNumber: 'PED-123',
      customerEmail: ' Buyer@Example.com ',
      customerPhone: '+52 55 1234 5678',
      status: 'pending',
      items: [{ name: 'Café', quantity: 1 }],
      total: 25,
      storeName: 'Tienda'
    }];
    domainDocs = new Map();
    query = {
      where: vi.fn(() => query),
      limit: vi.fn(() => query),
      get: vi.fn(async () => ({
        empty: orderDocs.length === 0,
        docs: orderDocs.map(order => ({ data: () => order }))
      }))
    };
    getFirestoreDb.mockReturnValue({
      collection: vi.fn(name => name === 'custom_domains'
        ? {
            doc: hostname => ({
              get: vi.fn(async () => {
                const value = domainDocs.get(hostname);
                return { exists: Boolean(value), data: () => value };
              })
            })
          }
        : query)
    });
  });

  it('uses req.url without touching Vercel\'s legacy req.query getter', async () => {
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&email=Buyer%40Example.com&phone=%2B52%2055%201234%205678',
      headers: { host: 'minitiendai.com' },
      get query() { throw new Error('legacy req.query must not be read'); }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, orderNumber: 'PED-123', status: 'pending' });
    expect(query.where).toHaveBeenCalledTimes(1);
    expect(query.where).toHaveBeenCalledWith('orderNumber', '==', 'PED-123');
    expect(query.limit).toHaveBeenCalledWith(10);
  });

  it('matches a formatted stored phone and email against normalized input (audit B7)', async () => {
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&email=buyer%40example.com&phone=%2B52%2055%201234-5678',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, orderNumber: 'PED-123' });
  });

  it('checks all same-number candidates and returns only the contact match', async () => {
    orderDocs.unshift({
      ...orderDocs[0],
      customerEmail: 'different@example.com',
      customerPhone: '5511111111',
      status: 'cancelled'
    });
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&email=buyer%40example.com&phone=%2B52%2055%201234%205678',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('pending');
  });

  it('rejects lookup without a valid email or normalized phone', async () => {
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&phone=12345',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('missing_contact');
    expect(getFirestoreDb).not.toHaveBeenCalled();
  });

  it('does not reveal an order when the supplied contact does not match', async () => {
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&phone=5511111111&email=wrong%40example.com',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('order_not_found');
  });

  it('tracks a phone-only order with a phone-only lookup (WhatsApp checkout)', async () => {
    orderDocs = [{ ...orderDocs[0], customerEmail: '' }];
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&phone=%2B52%2055%201234%205678',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.orderNumber).toBe('PED-123');
  });

  it('tracks an email-only order with an email-only lookup', async () => {
    orderDocs = [{ ...orderDocs[0], customerPhone: '' }];
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&email=buyer%40example.com',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
  });

  it('still requires the stored email when the order kept both channels', async () => {
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&phone=%2B52%2055%201234%205678',
      headers: { host: 'minitiendai.com' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('order_not_found');
  });

  it('binds a custom-host lookup to that host store and rejects cross-store matches', async () => {    domainDocs.set('shop.example.mx', verifiedCustomDomain({
      hostname: 'shop.example.mx',
      canonicalHostname: 'shop.example.mx',
      storeId: 'store-1',
      ownerId: 'merchant-1',
      connectionGeneration: 'connection-track-order-1'
    }));
    orderDocs = [{ ...orderDocs[0], storeId: 'store-2', status: 'cancelled' }];
    const req = {
      method: 'GET',
      url: '/api/track-order?orderNumber=PED-123&email=buyer%40example.com&phone=%2B52%2055%201234%205678',
      headers: { host: 'shop.example.mx' }
    };
    const res = response();

    await handler(req, res);

    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('order_not_found');
    expect(query.where).toHaveBeenCalledWith('storeId', '==', 'store-1');
  });
});
