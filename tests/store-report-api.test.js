import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/auth-middleware.js', () => ({
  handleCors: vi.fn(() => false),
  getRequestId: vi.fn(() => 'report-test'),
  getFirestoreDb: vi.fn(() => 'test-db'),
  verifyAuth: vi.fn(async () => ({ uid: 'owner' })),
  checkRateLimit: vi.fn(async () => true),
  sendOk: (res, data) => res.status(200).json({ ok: true, ...data }),
  sendError: (res, error) => res.status(error.status).json({ ok: false, error })
}));
vi.mock('../api/lib/store-report.js', () => ({ collectStoreReport: vi.fn() }));

import handler from '../api/stores/report.js';
import { collectStoreReport } from '../api/lib/store-report.js';
import { verifyAuth } from '../api/lib/auth-middleware.js';

function response() {
  return {
    statusCode: 0,
    body: null,
    setHeader: vi.fn(),
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

describe('dashboard report API request contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAuth.mockResolvedValue({ uid: 'owner' });
    collectStoreReport.mockResolvedValue({ complete: true, totalOrders: 3 });
  });

  it('passes decoded report filters without invoking the deprecated runtime query getter', async () => {
    const req = {
      method: 'GET', headers: { host: 'minitiendai.com' },
      url: '/api/stores/report?storeId=shop-2&start=2026-09-01&end=2026-09-09&timeZone=America%2FMexico_City&userId=other',
      get query() { throw new Error('legacy query getter accessed'); }
    };
    const res = response();
    await handler(req, res);
    expect(collectStoreReport).toHaveBeenCalledWith('test-db', { uid: 'owner' }, {
      storeId: 'shop-2', start: '2026-09-01', end: '2026-09-09', timeZone: 'America/Mexico_City'
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.report.totalOrders).toBe(3);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  });

  it('keeps optional dates absent so the report service can use its default period', async () => {
    const res = response();
    await handler({ method: 'GET', url: '/api/stores/report?storeId=shop', headers: {} }, res);
    expect(collectStoreReport).toHaveBeenCalledWith('test-db', { uid: 'owner' }, { storeId: 'shop' });
    expect(res.statusCode).toBe(200);
  });

  it('preserves ownership errors without returning merchant data', async () => {
    collectStoreReport.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403, code: 'store_forbidden' }));
    const res = response();
    await handler({ method: 'GET', url: '/api/stores/report?storeId=other', headers: {} }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('store_forbidden');
    expect(res.body.report).toBeUndefined();
  });

  it('never reads merchant reports without an authenticated user', async () => {
    verifyAuth.mockResolvedValue(null);
    await handler({ method: 'GET', url: '/api/stores/report?storeId=shop' }, response());
    expect(collectStoreReport).not.toHaveBeenCalled();
  });
});
