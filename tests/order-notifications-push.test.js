// W7 — owner new-order push route: guaranteed for every plan (pinned so a
// future change cannot silently drop it), plus a premium-only diagnostic when
// no push tokens are registered. Free stores keep the existing silence.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  push: vi.fn(async () => ({ removed: 0 })),
  telegram: vi.fn(async () => ({ ok: true })),
  sendEmail: vi.fn(async () => ({ ok: true })),
  ownerAlert: vi.fn(async () => ({ status: 'skipped' }))
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => ({ sentinel: 'serverTimestamp' }) }
}));
vi.mock('../api/lib/telegram.js', () => ({
  formatNewOrderMessage: () => 'order message',
  sendTelegramMessage: mocks.telegram
}));
vi.mock('../api/lib/push.js', () => ({
  sendOrderPushToOwner: mocks.push
}));
vi.mock('../api/lib/email-sender.js', () => ({
  emailProviderConfigured: () => false,
  sendEmail: mocks.sendEmail
}));
vi.mock('../api/lib/owner-order-email.js', () => ({
  sendOwnerOrderAlert: mocks.ownerAlert
}));
vi.mock('../api/lib/auth-middleware.js', () => ({
  checkRateLimit: vi.fn(async () => true),
  escapeHtml: value => String(value ?? ''),
  sanitizePrompt: value => String(value ?? '')
}));

const { sendOrderNotifications } = await import('../api/lib/order-notifications.js');

const now = Date.now();
const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

function premiumStore(plan = 'premium') {
  return plan === 'premium'
    ? { userId: 'owner-1', name: 'Premium', plan: 'premium', premiumUntil: future, currency: 'MXN' }
    : { userId: 'owner-1', name: 'Free', currency: 'MXN' };
}

function notificationsDb() {
  const failures = [];
  return {
    failures,
    collection(name) {
      if (name === 'notification_failures') {
        return { add: async (payload) => { failures.push(payload); } };
      }
      return { add: async () => {} };
    }
  };
}

const orderParams = (storeId = 'st_1') => ({
  storeId,
  orderId: 'order-1',
  orderNumber: 'PED-1',
  items: [{ name: 'Cafe', quantity: 1, price: 30 }],
  total: 30,
  currency: 'MXN',
  customerName: 'Ana',
  paymentMethod: 'whatsapp',
  deliveryType: 'pickup',
  locale: 'es',
  storeName: 'Mi Tienda',
  emailRequest: null
});

describe('owner new-order push route (W7)', () => {
  beforeEach(() => {
    mocks.push.mockClear();
  });

  it('push is attempted for a PREMIUM store even without tokens (route guaranteed)', async () => {
    const db = notificationsDb();
    mocks.push.mockResolvedValueOnce({ removed: 0, skipped: 'no_tokens' });
    await sendOrderNotifications(db, { store: premiumStore('premium'), ...orderParams() });
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(db.failures.some(f => f.kind === 'push_no_tokens' && f.type === 'push')).toBe(true);
    expect(db.failures.some(f => f.error === 'no_registered_tokens')).toBe(true);
  });

  it('push is attempted for a FREE store too — free keeps the existing silent behavior', async () => {
    const db = notificationsDb();
    mocks.push.mockResolvedValueOnce({ removed: 0, skipped: 'no_tokens' });
    await sendOrderNotifications(db, { store: premiumStore('free'), ...orderParams() });
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(db.failures.some(f => f.kind === 'push_no_tokens')).toBe(false);
  });

  it('push send results (tokens exist) produce no failure record', async () => {
    const db = notificationsDb();
    mocks.push.mockResolvedValueOnce({ removed: 0, sent: 2 });
    await sendOrderNotifications(db, { store: premiumStore('premium'), ...orderParams() });
    expect(db.failures.some(f => f.type === 'push')).toBe(false);
  });

  it('push errors still land in notification_failures for every plan', async () => {
    const db = notificationsDb();
    mocks.push.mockRejectedValueOnce(new Error('fcm down'));
    await sendOrderNotifications(db, { store: premiumStore('free'), ...orderParams() });
    expect(db.failures.some(f => f.type === 'push' && f.error === 'fcm down')).toBe(true);
  });
});
