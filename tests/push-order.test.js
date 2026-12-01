import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: { serverTimestamp: () => 'timestamp' },
  getFirebaseMessaging: vi.fn()
}));

import { buildOrderPushMessage, isValidFcmToken, sendOrderPushToOwner } from '../api/lib/push.js';
import { getFirebaseMessaging } from '../api/lib/firebase-admin.js';

function fakeQuery(docs) {
  return Promise.resolve({ size: docs.length, empty: docs.length === 0, docs });
}

function fakeDb({ tokenDocs = [], deleted = [] } = {}) {
  const tokensCollection = {
    doc: (id) => ({
      id,
      set: vi.fn(async () => {}),
      update: vi.fn(async () => {}),
      delete: vi.fn(async () => { deleted.push(id); })
    })
  };
  return {
    collection: vi.fn((name) => ({
      ...tokensCollection,
      doc: (id) => ({ id, ...tokensCollection.doc(id) }),
      where: () => ({
        orderBy: () => ({ get: () => fakeQuery([]) }),
        get: () => fakeQuery(tokenDocs)
      })
    })),
    batch: () => ({
      delete: (ref) => { deleted.push(ref.id); },
      commit: vi.fn(async () => {})
    }),
    __deleted: deleted
  };
}

const OWNER_TOKEN = `${'B'.repeat(120)}AgC`;

describe('push token validation', () => {
  it('accepts realistic FCM tokens', () => {
    expect(isValidFcmToken(OWNER_TOKEN)).toBe(true);
    expect(isValidFcmToken(`fcm:${'x'.repeat(140)}`)).toBe(true);
  });

  it('rejects junk without hitting Firestore', () => {
    for (const bad of ['', 'short', `bad ${'x'.repeat(150)}`, null, undefined, 42]) {
      expect(isValidFcmToken(bad)).toBe(false);
    }
  });
});

describe('buildOrderPushMessage', () => {
  const base = {
    orderNumber: 'PED-20260926-101010-123',
    storeName: 'Tacos El Güero',
    itemCount: 3,
    total: 240.5,
    currency: 'mxn',
    orderId: 'order-1',
    storeId: 'store-1'
  };

  it('localizes the title for es, en and pt', () => {
    expect(buildOrderPushMessage({ ...base, locale: 'es' }).notification.title)
      .toBe('Nuevo pedido recibido — PED-20260926-101010-123');
    expect(buildOrderPushMessage({ ...base, locale: 'en' }).notification.title)
      .toBe('New order received — PED-20260926-101010-123');
    expect(buildOrderPushMessage({ ...base, locale: 'pt' }).notification.title)
      .toBe('Novo pedido recebido — PED-20260926-101010-123');
  });

  it('includes amount, currency and store in the body', () => {
    const message = buildOrderPushMessage({ ...base, locale: 'es' });
    expect(message.notification.body).toContain('$240.50 MXN');
    expect(message.notification.body).toContain('3 artículos');
    expect(message.notification.body).toContain('Tacos El Güero');
  });

  it('points notificationclick at the dashboard orders section', () => {
    const message = buildOrderPushMessage({ ...base, locale: 'es' });
    expect(message.webpush.data.url).toBe('/dashboard.html#orders');
    expect(message.webpush.data.orderId).toBe('order-1');
    expect(message.webpush.headers.TTL).toBe('86400');
    expect(message.webpush.notification.tag).toBe('order-order-1');
  });
});

describe('sendOrderPushToOwner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends one multicast with the owner tokens and reports the count', async () => {
    const sendEachForMulticast = vi.fn(async () => ({
      successCount: 2,
      failureCount: 0,
      responses: [{ success: true }, { success: true }]
    }));
    getFirebaseMessaging.mockReturnValue({ sendEachForMulticast });
    const db = fakeDb({
      tokenDocs: [
        { id: 'hash-1', data: () => ({ token: OWNER_TOKEN, uid: 'owner-1' }) },
        { id: 'hash-2', data: () => ({ token: `${'C'.repeat(120)}AgC`, uid: 'owner-1' }) }
      ]
    });

    const result = await sendOrderPushToOwner(db, {
      store: { userId: 'owner-1', name: 'Tacos' },
      order: { locale: 'es', orderNumber: 'PED-1', items: [{}], total: 100, orderId: 'o1', storeId: 's1' }
    });

    expect(result).toEqual({ sent: 2, removed: 0 });
    const call = sendEachForMulticast.mock.calls[0][0];
    expect(call.tokens).toHaveLength(2);
    expect(call.notification.title).toContain('Nuevo pedido');
  });

  it('falls back to ownerId and prunes unregistered tokens', async () => {
    const sendEachForMulticast = vi.fn(async () => ({
      successCount: 1,
      failureCount: 1,
      responses: [
        { success: true },
        { success: false, error: { code: 'messaging/registration-token-not-registered' } }
      ]
    }));
    getFirebaseMessaging.mockReturnValue({ sendEachForMulticast });
    const deleted = [];
    const db = fakeDb({
      deleted,
      tokenDocs: [
        { id: 'hash-live', data: () => ({ token: OWNER_TOKEN }) },
        { id: 'hash-dead', data: () => ({ token: `${'D'.repeat(120)}AgC` }) }
      ]
    });

    const result = await sendOrderPushToOwner(db, {
      store: { ownerId: 'owner-2' },
      order: { locale: 'es', orderNumber: 'PED-2', items: [], total: 50, orderId: 'o2', storeId: 's1' }
    });

    expect(result).toEqual({ sent: 1, removed: 1 });
    expect(deleted).toContain('hash-dead');
    expect(deleted).not.toContain('hash-live');
  });

  it('skips cleanly when the store has no owner or tokens', async () => {
    const sendEachForMulticast = vi.fn();
    getFirebaseMessaging.mockReturnValue({ sendEachForMulticast });

    const noOwner = await sendOrderPushToOwner(fakeDb(), { store: {}, order: {} });
    expect(noOwner).toEqual({ sent: 0, removed: 0, skipped: 'no_owner' });

    const noTokens = await sendOrderPushToOwner(fakeDb(), {
      store: { userId: 'owner-1' },
      order: {}
    });
    expect(noTokens).toEqual({ sent: 0, removed: 0, skipped: 'no_tokens' });
    expect(sendEachForMulticast).not.toHaveBeenCalled();
  });
});
