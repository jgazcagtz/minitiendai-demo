// Payment reconcile cron wiring (audit W6-4a): authorized() is timing-safe and
// reconcileBatch routes both status groups, expires unsubmitted payments,
// defers past its budget, rotates failures, and sweeps lost notification
// claims — the money cron had zero coverage before this.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null, docs: [], reconcile: vi.fn(), expire: vi.fn(), session: vi.fn(), claimSweep: vi.fn() }));

vi.mock('../api/lib/firebase-admin.js', () => ({
  getFirestoreDb: () => state.db,
  FieldValue: { serverTimestamp: () => 'reconcile-now' }
}));
vi.mock('../api/lib/payment-state.js', () => ({
  reconcilePayment: (...args) => state.reconcile(...args),
  expireUnsubmittedPayment: (...args) => state.expire(...args)
}));
vi.mock('../api/lib/payment-checkout.js', () => ({
  ensurePaymentSession: (...args) => state.session(...args)
}));
vi.mock('../api/lib/order-notifications.js', () => ({
  reconcileNotificationClaims: (...args) => state.claimSweep(...args)
}));

import handler, { reconcileBatch } from '../api/payments/reconcile.js';

function ledgerDoc(id, data) {
  const updates = [];
  const doc = {
    id,
    data: () => data,
    ref: { update: async (patch) => { updates.push(patch); } }
  };
  doc.updates = updates;
  return doc;
}

function fakeDb(snapshotsByGroup) {
  const queries = [];
  const db = {
    queries,
    collection: (name) => ({
      where: (field, op, statuses) => ({
        orderBy: (orderField) => ({
          limit: (n) => ({
            get: async () => {
              const snapshot = snapshotsByGroup(statuses) ?? { docs: [] };
              queries.push({ name, field, op, statuses, orderField, limit: n, docs: snapshot.docs });
              return snapshot;
            }
          })
        })
      })
    })
  };
  return db;
}

// All-docs fixture: each group only sees the docs whose status it queried,
// mirroring the real `where('status', 'in', …)` semantics.
function dbWithDocs(docs) {
  return fakeDb((statuses) => ({ docs: docs.filter((doc) => statuses.includes(doc.data().status)) }));
}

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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-21T12:00:00Z'));
  state.reconcile.mockReset();
  state.expire.mockReset();
  state.session.mockReset();
  state.claimSweep.mockReset().mockResolvedValue(0);
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.CRON_SECRET;
});

describe('payment reconcile cron authorization', () => {
  it('rejects non-GET/POST methods before touching the database', async () => {
    process.env.CRON_SECRET = 'cron-secret';
    const response = res();
    await handler({ method: 'PUT', headers: {} }, response);
    expect(response.statusCode).toBe(405);
    // No batch ran: the response carries no count shape at all.
    expect(response.body).toEqual({ ok: false });
  });

  it('rejects without a configured secret even when a bearer is sent', async () => {
    delete process.env.CRON_SECRET;
    const response = res();
    await handler({ method: 'POST', headers: { authorization: 'Bearer cron-secret' } }, response);
    expect(response.statusCode).toBe(401);
    expect(response.body.code).toBe('unauthorized');
  });

  it('rejects a wrong bearer without throwing (timing-safe comparison guards length)', async () => {
    process.env.CRON_SECRET = 'cron-secret';
    const wrongLength = res();
    await handler({ method: 'POST', headers: { authorization: 'Bearer short' } }, wrongLength);
    expect(wrongLength.statusCode).toBe(401);

    const sameLength = res();
    await handler({ method: 'POST', headers: { authorization: 'Bearer cron-secreX' } }, sameLength);
    expect(sameLength.statusCode).toBe(401);
  });

  it('accepts the exact bearer secret and runs the batch', async () => {
    process.env.CRON_SECRET = 'cron-secret';
    state.db = dbWithDocs([]);
    const response = res();
    await handler({ method: 'POST', headers: { authorization: 'Bearer cron-secret' } }, response);
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual(expect.objectContaining({ ok: true, inspected: 0 }));
    expect(response.headers['Cache-Control']).toBe('no-store');
  });
});

describe('reconcileBatch routing', () => {
  it('queries the two status groups with their own caps', async () => {
    state.db = dbWithDocs([]);
    const counts = await reconcileBatch(state.db);
    expect(counts).toEqual({ inspected: 0, reconciled: 0, retrying: 0, deferred: 0, notificationClaimsLost: 0 });
    const statuses = state.db.queries.map((query) => query.statuses);
    expect(statuses[0]).toEqual(['creating', 'creation_retry', 'pending', 'refund_pending']);
    expect(statuses[1]).toEqual(['paid', 'partially_refunded', 'disputed', 'expired', 'failed']);
    // Group caps: min(maximum, 20) and min(maximum, 10) for the default maximum 30.
    expect(state.db.queries.map((query) => query.limit)).toEqual([20, 10]);
  });

  it('expires unsubmitted creating ledgers past their expiry instead of reconciling', async () => {
    const expired = ledgerDoc('ledger-expired', {
      orderId: 'order-1', status: 'creating', creationAttempted: false,
      sessionId: null, expiresAt: Date.now() - 1000
    });
    state.db = dbWithDocs([expired]);
    const counts = await reconcileBatch(state.db);
    expect(state.expire).toHaveBeenCalledWith(state.db, 'ledger-expired');
    expect(state.reconcile).not.toHaveBeenCalled();
    expect(counts.reconciled).toBe(1);
    expect(counts.inspected).toBe(1);
  });

  it('re-ensures the session then reconciles a live creating ledger', async () => {
    const live = ledgerDoc('ledger-live', { orderId: 'order-2', status: 'creating', expiresAt: Date.now() + 60_000 });
    const paidLedger = ledgerDoc('ledger-paid', { orderId: 'order-3', status: 'paid' });
    state.db = dbWithDocs([live, paidLedger]);
    await reconcileBatch(state.db);
    expect(state.session).toHaveBeenCalledWith(state.db, 'ledger-live', { reconciliation: true });
    expect(state.reconcile).toHaveBeenCalledWith(state.db, 'ledger-paid');
    expect(state.session).not.toHaveBeenCalledWith(state.db, 'ledger-paid', expect.anything());
  });

  it('defers documents once the time budget or the maximum is exhausted', async () => {
    const docs = [
      ledgerDoc('a', { orderId: 'o-a', status: 'pending' }),
      ledgerDoc('b', { orderId: 'o-b', status: 'pending' })
    ];
    state.db = dbWithDocs(docs);
    // Zero budget: every document (including the first) is deferred, not inspected.
    const counts = await reconcileBatch(state.db, { timeBudgetMs: -1 });
    expect(counts).toMatchObject({ inspected: 0, deferred: 2 });
    expect(state.reconcile).not.toHaveBeenCalled();

    // maximum: 1 → second document deferred even with a huge time budget.
    const capped = await reconcileBatch(state.db, { maximum: 1, timeBudgetMs: 60_000 });
    expect(capped).toMatchObject({ inspected: 1, deferred: 1 });
  });

  it('rotates a failing provider ledger without touching financial truth', async () => {
    const failing = ledgerDoc('ledger-fail', { orderId: 'order-4', status: 'pending' });
    state.db = dbWithDocs([failing]);
    state.reconcile.mockRejectedValueOnce(Object.assign(new Error('provider down'), { code: 'provider_timeout' }));
    const counts = await reconcileBatch(state.db);
    expect(counts.retrying).toBe(1);
    expect(counts.reconciled).toBe(0);
    expect(failing.updates).toEqual([
      { lastReconcileError: 'provider_timeout', updatedAt: 'reconcile-now' }
    ]);
  });

  it('sweeps lost notification claims for inspected orders and never fails the batch on sweep errors', async () => {
    const doc = ledgerDoc('ledger-1', { orderId: 'order-sweep', status: 'paid' });
    state.db = dbWithDocs([doc]);
    state.claimSweep.mockResolvedValueOnce(2);
    const counts = await reconcileBatch(state.db);
    expect(state.claimSweep).toHaveBeenCalledWith(state.db, ['order-sweep']);
    expect(counts.notificationClaimsLost).toBe(2);

    state.claimSweep.mockRejectedValueOnce(new Error('sweep down'));
    const resilient = await reconcileBatch(state.db);
    expect(resilient.notificationClaimsLost).toBe(0);
  });
});
