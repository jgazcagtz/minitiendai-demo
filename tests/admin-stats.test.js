import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mocks = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  getFirestoreDb: vi.fn(),
  verifyAuth: vi.fn()
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkRateLimit: mocks.checkRateLimit,
  getFirestoreDb: mocks.getFirestoreDb,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'admin-stats-test');
    return 'admin-stats-test';
  },
  handleCors: () => false,
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: mocks.verifyAuth
}));

const { collectAdminStats, default: handler } = await import('../api/admin/stats.js');
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const countValues = {
  'users:all': 120,
  'users:createdAt': 12,
  'users:storeCount': 65,
  'users:aiFeatureUsed': 48,
  'stores:all': 80,
  'stores:createdAt': 7,
  'stores:publicationStatus': 49,
  'products:all': 430,
  'orders:all': 310
};

class FakeQuery {
  constructor(collectionName, filter = null) {
    this.collectionName = collectionName;
    this.filter = filter;
  }

  where(field, operator, value) {
    return new FakeQuery(this.collectionName, { field, operator, value });
  }

  count() {
    return {
      get: async () => ({
        data: () => ({
          count: countValues[`${this.collectionName}:${this.filter?.field || 'all'}`] ?? 0
        })
      })
    };
  }

  aggregate() {
    if (this.collectionName !== 'payments' || this.filter?.field !== 'status') {
      throw new Error('Unexpected aggregate query');
    }
    return {
      get: async () => ({
        data: () => ({ completedPayments: 93, totalRevenue: 12345.678 })
      })
    };
  }

  select() {
    return this;
  }

  limit() {
    return this;
  }

  async get() {
    const isLegacyPublicationQuery = this.collectionName === 'stores' &&
      (this.filter?.field === 'deployed' || this.filter?.field === 'published');
    const isNotificationFailureScan = this.collectionName === 'notification_failures';
    const documents = isLegacyPublicationQuery
      ? [
          { id: 'legacy-published', data: () => ({}) },
          { id: 'canonical-draft-with-stale-flag', data: () => ({ publicationStatus: 'draft' }) }
        ]
      : isNotificationFailureScan
      ? notificationFailureDocs
      : [];
    return {
      size: documents.length,
      forEach(callback) {
        documents.forEach(callback);
      }
    };
  }
}

// Failure-scan fixture for the sampled flag (W2-8): reset per test.
let notificationFailureDocs = [];

function fakeDb() {
  return {
    collection(name) {
      return new FakeQuery(name);
    }
  };
}

function response() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return this.headers[name.toLowerCase()];
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

describe('/api/admin/stats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkRateLimit.mockResolvedValue(true);
    mocks.getFirestoreDb.mockReturnValue(fakeDb());
    notificationFailureDocs = [];
  });

  it('computes exact aggregate KPIs independently of table page sizes', async () => {
    const stats = await collectAdminStats(fakeDb(), new Date('2026-08-01T12:00:00.000Z'));

    expect(stats.totals).toEqual({
      users: 120,
      stores: 80,
      products: 430,
      orders: 310,
      completedPayments: 93,
      revenue: 12345.68
    });
    expect(stats.trends).toEqual({ newUsersThisWeek: 12, newStoresThisWeek: 7 });
    expect(stats.analytics).toEqual({
      usersWithStores: 65,
      conversionRate: 54.2,
      deployedStores: 50,
      aiUsers: 48,
      aiUsage: 40,
      newRegistrations: 12
    });
  });

  it('flags the notification-failure summary as sampled when the bounded scan hits its cap (W2-8)', async () => {
    // Exactly the scan cap (500, mirroring the source's .limit(500)): the
    // week's counts are a subset, not an exhaustive total.
    notificationFailureDocs = Array.from({ length: 500 }, (_unused, index) => ({
      id: `failure-${index}`,
      data: () => ({ type: index % 2 ? 'email' : 'telegram' })
    }));
    const stats = await collectAdminStats(fakeDb(), new Date('2026-08-01T12:00:00.000Z'));

    expect(stats.notifications.sampled).toBe(true);
    expect(stats.notifications.failuresTotal).toBe(500);
    expect(stats.notifications.failuresLast7d).toEqual({ email: 250, telegram: 250 });
  });

  it('does not claim sampled while the failure scan stays under the cap', async () => {
    notificationFailureDocs = [
      { id: 'failure-1', data: () => ({ type: 'push' }) },
      { id: 'failure-2', data: () => ({ type: 'push' }) }
    ];
    const stats = await collectAdminStats(fakeDb(), new Date('2026-08-01T12:00:00.000Z'));

    expect(stats.notifications.sampled).toBeUndefined();
    expect(stats.notifications.failuresTotal).toBe(2);
  });

  it('requires the authoritative admin custom claim', async () => {
    mocks.verifyAuth.mockResolvedValue({ uid: 'ordinary-user', admin: false });
    const res = response();

    await handler({ method: 'GET', headers: {}, url: '/api/admin/stats' }, res);

    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('admin_required');
    expect(mocks.getFirestoreDb).not.toHaveBeenCalled();
  });

  it('returns protected aggregate statistics to a claimed admin', async () => {
    mocks.verifyAuth.mockResolvedValue({ uid: 'admin-user', admin: true });
    const res = response();

    await handler({ method: 'GET', headers: {}, url: '/api/admin/stats' }, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.stats.totals.users).toBe(120);
    expect(res.body.stats.totals.orders).toBe(310);
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(
      expect.anything(),
      res,
      expect.objectContaining({ user: { uid: 'admin-user', admin: true } })
    );
  });

  it('declares the production index required by the payment revenue aggregate', () => {
    const indexes = JSON.parse(readFileSync(join(repoRoot, 'firestore.indexes.json'), 'utf8'));
    expect(indexes.indexes).toContainEqual({
      collectionGroup: 'payments',
      queryScope: 'COLLECTION',
      fields: [
        { fieldPath: 'status', order: 'ASCENDING' },
        { fieldPath: 'amount', order: 'ASCENDING' }
      ]
    });
  });
});

describe('admin aggregate UI contract', () => {
  const source = readFileSync(join(repoRoot, 'js/admin-dashboard.js'), 'utf8');
  const html = readFileSync(join(repoRoot, 'admin-dashboard.html'), 'utf8');
  const statsRendering = source.slice(
    source.indexOf('function finiteMetric'),
    source.indexOf('// Load recent activity')
  );

  it('fetches protected stats and never derives KPIs from paginated arrays', () => {
    expect(source).toContain("fetch('/api/admin/stats'");
    expect(source).toContain('currentUser.getIdToken()');
    expect(statsRendering).not.toContain('allUsers.length');
    expect(statsRendering).not.toContain('allOrders.length');
    expect(statsRendering).not.toContain('allStores.filter');
    expect(statsRendering).not.toContain('allPayments.filter');
  });

  it('preserves cursor pagination and removes the admin redirect loop', () => {
    expect(source).toContain('.limit(usersPagination.pageSize)');
    expect(source).toContain('.limit(ordersPagination.pageSize)');
    expect(html).not.toContain('Ir al Dashboard');
    expect(html).not.toContain('<a href="/dashboard.html" class="btn btn-outline"');
  });
});
