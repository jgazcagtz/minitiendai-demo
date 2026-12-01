import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { mutateOwnerOrder } from '../api/lib/order-inventory.js';

const state = vi.hoisted(() => ({ db: null }));
vi.mock('../api/lib/auth-middleware.js', async () => {
  const { FieldValue } = await import('firebase-admin/firestore');
  return { FieldValue, getFirestoreDb: () => state.db, handleCors: () => false, checkCsrf: () => true,
    getRequestId: () => 'emulator-request', verifyAuth: async () => null, checkRateLimit: async () => true,
    sanitizePrompt: (value, { maxLength = 500 } = {}) => typeof value === 'string' ? value.trim().slice(0, maxLength) : '',
    escapeHtml: value => String(value || ''), sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
    sendOk: (res, data) => res.status(200).json({ ok: true, ...data }) };
});
vi.mock('../api/lib/telegram.js', () => ({ formatNewOrderMessage: () => '', sendTelegramMessage: vi.fn() }));
const { default: checkout } = await import('../api/create-order.js');
const localEmulator = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '');
const emulatorTests = localEmulator ? describe : describe.skip;

emulatorTests('real Firestore order inventory transactions (local emulator only)', () => {
  let app;
  beforeAll(() => {
    app = initializeApp({ projectId: 'minitiendai-inventory-test' }, `inventory-${randomUUID()}`);
    state.db = getFirestore(app);
  });
  afterAll(async () => { await state.db?.terminate(); if (app) await deleteApp(app); });
  async function seed(stock = 1) {
    const suffix = randomUUID();
    const storeId = `shop-${suffix}`; const productId = `product-${suffix}`;
    await state.db.collection('stores').doc(storeId).set({ userId: 'owner', publicationStatus: 'published', lifecycleStatus: 'active', name: 'Test shop' });
    await state.db.collection('products').doc(productId).set({ storeId, ownerId: 'owner', available: true, name: 'Product', price: 10, stock });
    return { storeId, productId };
  }
  const manual = ({ storeId, productId }, operationKey = randomUUID()) => ({ action: 'create', storeId, operationKey,
    order: { customerName: 'Synthetic', items: [{ id: productId, quantity: 1, price: 10 }] } });
  async function online(seed, key = randomUUID()) {
    const res = { statusCode: 0, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {} };
    await checkout({ method: 'POST', headers: { host: 'minitiendai.com' }, body: {
      storeId: seed.storeId, items: [{ id: seed.productId, quantity: 1 }], idempotencyKey: key,
      paymentMethod: 'whatsapp', deliveryType: 'pickup', customerName: 'Synthetic', customerPhone: '0000000000'
    } }, res);
    return res;
  }
  it('allows only one competing online/manual purchase of the final unit', async () => {
    const fixture = await seed();
    const outcomes = await Promise.allSettled([online(fixture), mutateOwnerOrder(state.db, { uid: 'owner' }, manual(fixture))]);
    const success = outcomes.filter(outcome => outcome.status === 'fulfilled' && (outcome.value.statusCode === 200 || outcome.value.orderId));
    expect(success).toHaveLength(1);
    expect((await state.db.collection('products').doc(fixture.productId).get()).data().stock).toBe(0);
    expect((await state.db.collection('orders').where('storeId', '==', fixture.storeId).count().get()).data().count).toBe(1);
  }, 30000);
  it('deduplicates concurrent online retries and records their inventory balance', async () => {
    const fixture = await seed(3); const key = randomUUID();
    const [a, b] = await Promise.all([online(fixture, key), online(fixture, key)]);
    expect(a.statusCode).toBe(200); expect(b.statusCode).toBe(200);
    expect(a.body.orderId).toBe(b.body.orderId);
    const order = (await state.db.collection('orders').doc(a.body.orderId).get()).data();
    expect(order.inventoryAccounting.balances).toEqual({ [fixture.productId]: 1 });
    expect((await state.db.collection('products').doc(fixture.productId).get()).data().stock).toBe(2);
  }, 30000);
  it('serializes cancellation against edits, then refuses cross-owner mutation', async () => {
    const fixture = await seed(3);
    const order = await mutateOwnerOrder(state.db, { uid: 'owner' }, manual(fixture));
    const common = { action: 'update', storeId: fixture.storeId, orderId: order.orderId, expectedRevision: 1 };
    const results = await Promise.allSettled([
      mutateOwnerOrder(state.db, { uid: 'owner' }, { ...common, operationKey: randomUUID(), order: { status: 'cancelled' } }),
      mutateOwnerOrder(state.db, { uid: 'owner' }, { ...common, operationKey: randomUUID(), order: { items: [{ id: fixture.productId, quantity: 2, price: 10 }] } })
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const saved = (await state.db.collection('orders').doc(order.orderId).get()).data();
    const stock = (await state.db.collection('products').doc(fixture.productId).get()).data().stock;
    expect(stock + (saved.inventoryAccounting.balances[fixture.productId] || 0)).toBe(3);
    await expect(mutateOwnerOrder(state.db, { uid: 'other' }, { ...common, expectedRevision: saved.inventoryRevision,
      operationKey: randomUUID(), order: { customerName: 'Intruder' } })).rejects.toMatchObject({ code: 'order_forbidden' });
  }, 30000);
  it('leaves a legacy cancellation untouched until its stock baseline is explicit', async () => {
    const fixture = await seed(3); const orderId = `legacy-${randomUUID()}`;
    await state.db.collection('orders').doc(orderId).set({ storeId: fixture.storeId, ownerId: 'owner', status: 'pending',
      items: [{ id: fixture.productId, quantity: 1, price: 10 }], createdAt: FieldValue.serverTimestamp() });
    const request = { action: 'update', storeId: fixture.storeId, orderId, operationKey: randomUUID(), expectedRevision: 0, order: { status: 'cancelled' } };
    await expect(mutateOwnerOrder(state.db, { uid: 'owner' }, request)).rejects.toMatchObject({ code: 'legacy_inventory_decision_required' });
    expect((await state.db.collection('products').doc(fixture.productId).get()).data().stock).toBe(3);
    const applied = { ...request, legacyInventory: 'already_deducted' };
    await Promise.all([mutateOwnerOrder(state.db, { uid: 'owner' }, applied), mutateOwnerOrder(state.db, { uid: 'owner' }, applied)]);
    expect((await state.db.collection('products').doc(fixture.productId).get()).data().stock).toBe(4);
  }, 30000);
});
