// notifyPaidOrder claim semantics (W2-5):
//  - claims on paid/partial_refunded/refunded/disputed (a capture first seen
//    in a refund/dispute state still owes its one alert round);
//  - the claim writes notificationsAttemptedAt in the transaction;
//    notificationsSentAt lands only after the send resolves;
//  - the payment reconcile cron reports attempted-without-sent >10min as a
//    'notification_claim_lost' notification_failure (once per order).
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => ({ sentinel: 'serverTimestamp' }) }
}));

vi.mock('../api/lib/telegram.js', () => ({
  formatNewOrderMessage: () => 'order message',
  sendTelegramMessage: vi.fn(async () => ({ ok: true }))
}));

vi.mock('../api/lib/push.js', () => ({
  sendOrderPushToOwner: vi.fn(async () => ({ removed: 0 }))
}));

vi.mock('../api/lib/email-sender.js', () => ({
  emailProviderConfigured: () => false,
  sendEmail: vi.fn(async () => ({ ok: false }))
}));

vi.mock('../api/lib/owner-order-email.js', () => ({
  sendOwnerOrderAlert: vi.fn(async () => ({ status: 'skipped' }))
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkRateLimit: vi.fn(async () => true),
  escapeHtml: value => String(value ?? ''),
  sanitizePrompt: value => String(value ?? '')
}));

const {
  NOTIFICATION_CLAIM_LOST_AFTER_MS,
  notifyPaidOrder,
  reconcileNotificationClaims
} = await import('../api/lib/order-notifications.js');

function snapshot(data, exists = true) {
  return { exists, data: () => data };
}

function claimDb({ order, store = { currency: 'MXN' } } = {}) {
  const calls = { txUpdates: [], orderUpdates: [], failures: [] };
  const orderSnapshot = () => snapshot({ storeId: 'store-1', orderNumber: 'PED-1', items: [], total: 100, ...order });
  const orderRef = {
    get: async () => orderSnapshot(),
    update: async patch => { calls.orderUpdates.push(patch); }
  };
  const db = {
    calls,
    collection(name) {
      if (name === 'orders') return { doc: () => orderRef };
      if (name === 'stores') return { doc: () => ({ get: async () => snapshot(store) }) };
      if (name === 'notification_failures') return { add: async doc => { calls.failures.push(doc); } };
      throw new Error(`unexpected collection ${name}`);
    },
    async runTransaction(callback) {
      return callback({
        get: async () => orderSnapshot(),
        update: (_ref, patch) => { calls.txUpdates.push(patch); }
      });
    }
  };
  return db;
}

describe('notifyPaidOrder claim states (W2-5)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it.each(['paid', 'partial_refunded', 'refunded', 'disputed'])(
    'claims and notifies when the first observed state is %s',
    async paymentStatus => {
      const db = claimDb({ order: { paymentStatus } });
      await expect(notifyPaidOrder(db, 'order-1')).resolves.toBe(true);
      expect(db.calls.txUpdates).toHaveLength(1);
      expect(db.calls.txUpdates[0].notificationsAttemptedAt).toEqual({ sentinel: 'serverTimestamp' });
      // Sent marker is written outside the claim, after the send resolved.
      expect(db.calls.orderUpdates).toHaveLength(1);
      expect(db.calls.orderUpdates[0].notificationsSentAt).toEqual({ sentinel: 'serverTimestamp' });
    }
  );

  it.each(['pending', 'unverified', 'creating', undefined])(
    'never claims a non-captured order (%s)',
    async paymentStatus => {
      const db = claimDb({ order: { paymentStatus } });
      await expect(notifyPaidOrder(db, 'order-1')).resolves.toBe(false);
      expect(db.calls.txUpdates).toHaveLength(0);
    }
  );

  it('stays exactly-once: an attempted or already-sent claim never re-fires', async () => {
    const attempted = await notifyPaidOrder(claimDb({ order: { paymentStatus: 'paid', notificationsAttemptedAt: new Date() } }), 'order-1');
    const sent = await notifyPaidOrder(claimDb({ order: { paymentStatus: 'paid', notificationsSentAt: new Date() } }), 'order-1');
    expect(attempted).toBe(false);
    expect(sent).toBe(false);
  });
});

function sweepDb(orders) {
  const calls = { failures: [], updates: [] };
  const refs = new Map(Object.entries(orders).map(([id, order]) => {
    const ref = {
      get: async () => snapshot(order, order != null),
      update: async patch => { calls.updates.push({ id, patch }); }
    };
    return [id, ref];
  }));
  const db = {
    calls,
    collection(name) {
      if (name === 'orders') return { doc: id => refs.get(id) };
      if (name === 'notification_failures') return { add: async doc => { calls.failures.push(doc); } };
      throw new Error(`unexpected collection ${name}`);
    }
  };
  return db;
}

describe('notification claim-lost reconcile sweep (W2-5)', () => {
  it('records attempted-without-sent older than the grace window, once per order', async () => {
    const now = Date.now();
    const db = sweepDb({
      lost: { storeId: 'store-1', paymentStatus: 'paid', notificationsAttemptedAt: new Date(now - NOTIFICATION_CLAIM_LOST_AFTER_MS - 60_000) },
      fresh: { storeId: 'store-1', paymentStatus: 'paid', notificationsAttemptedAt: new Date(now - 60_000) },
      sent: { storeId: 'store-1', paymentStatus: 'paid', notificationsAttemptedAt: new Date(now - NOTIFICATION_CLAIM_LOST_AFTER_MS - 60_000), notificationsSentAt: new Date(now) },
      unclaimed: { storeId: 'store-1', paymentStatus: 'paid' }
    });

    const recorded = await reconcileNotificationClaims(db, ['lost', 'fresh', 'sent', 'unclaimed', 'lost'], now);
    expect(recorded).toBe(1);
    expect(db.calls.failures).toHaveLength(1);
    expect(db.calls.failures[0]).toMatchObject({
      orderId: 'lost',
      storeId: 'store-1',
      type: 'notification_claim_lost'
    });
    expect(db.calls.updates).toHaveLength(1);
    expect(db.calls.updates[0].patch.notificationsClaimLostAt).toEqual({ sentinel: 'serverTimestamp' });

    // The marker keeps the record one-shot on the next sweep.
    const dbWithMarker = sweepDb({
      lost: { storeId: 'store-1', paymentStatus: 'paid', notificationsAttemptedAt: new Date(now - NOTIFICATION_CLAIM_LOST_AFTER_MS - 120_000), notificationsClaimLostAt: new Date(now - 30_000) }
    });
    await expect(reconcileNotificationClaims(dbWithMarker, ['lost'], now)).resolves.toBe(0);
    expect(dbWithMarker.calls.failures).toHaveLength(0);
  });

  it('is wired into the payment reconcile cron batch', () => {
    const source = readFileSync(new URL('../api/payments/reconcile.js', import.meta.url), 'utf8');
    expect(source).toContain('reconcileNotificationClaims');
    expect(source).toContain('notificationClaimsLost');
  });
});
