import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../api/lib/firebase-admin.js', () => ({ FieldValue: { serverTimestamp: () => new Date('2026-09-05T12:00:00Z') } }));
const { mutateOwnerOrder, createInventoryAccounting } = await import('../api/lib/order-inventory.js');

// Optimistic transaction fixture: conflicting concurrent readers retry before
// buffered writes commit, and errors never commit partial stock/order writes.
export function inventoryDb(seed) {
  const records = new Map(Object.entries(seed));
  const versions = new Map();
  const ref = path => ({ path, id: path.split('/').at(-1) });
  return { records, collection: name => ({ doc: id => ref(`${name}/${id}`) }),
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const reads = new Map(); const writes = [];
        const readRef = async (r) => { reads.set(r.path, versions.get(r.path) || 0); const value = records.get(r.path);
          return { id: r.id, exists: value !== undefined, data: () => structuredClone(value) }; };
        const result = await fn({
          get: readRef,
          getAll: (...refs) => Promise.all(refs.map((ref) => readRef(ref))),
          set: (r, data) => writes.push(['set', r.path, data]),
          update: (r, data) => writes.push(['update', r.path, data]),
          delete: r => writes.push(['delete', r.path])
        });
        if ([...reads].some(([path, version]) => version !== (versions.get(path) || 0))) continue;
        for (const [action, path, value] of writes) {
          if (action === 'delete') records.delete(path);
          else records.set(path, action === 'update' ? { ...records.get(path), ...value } : value);
          versions.set(path, (versions.get(path) || 0) + 1);
        }
        return result;
      }
      throw new Error('transaction retries exhausted');
    } };
}
const user = { uid: 'owner' };
const create = (operationKey = 'op1', quantity = 1) => ({ action: 'create', storeId: 'shop', operationKey,
  order: { customerName: 'Customer', items: [{ id: 'product', quantity, price: 10 }], status: 'pending' } });
let db;
beforeEach(() => { db = inventoryDb({ 'stores/shop': { userId: 'owner' },
  'products/product': { storeId: 'shop', name: 'Product', price: 10, stock: 5 } }); });

describe('server-owned order inventory', () => {
  it('decrements once and refuses changed-payload operation reuse', async () => {
    const first = await mutateOwnerOrder(db, user, create());
    expect((await mutateOwnerOrder(db, user, create())).deduplicated).toBe(true);
    expect(db.records.get('products/product').stock).toBe(4);
    expect(db.records.get(`orders/${first.orderId}`).inventoryAccounting.balances).toEqual({ product: 1 });
    await expect(mutateOwnerOrder(db, user, create('op1', 2))).rejects.toMatchObject({ code: 'operation_conflict' });
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it('sells the final unit only once across competing orders', async () => {
    db.records.get('products/product').stock = 1;
    const results = await Promise.allSettled([mutateOwnerOrder(db, user, create('a')), mutateOwnerOrder(db, user, create('b'))]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(db.records.get('products/product').stock).toBe(0);
    expect([...db.records.keys()].filter(path => path.startsWith('orders/'))).toHaveLength(1);
  });
  it('fails closed for an unknown canonical lifecycle without changing inventory', async () => {
    db.records.get('stores/shop').lifecycleStatus = 'unknown';
    await expect(mutateOwnerOrder(db, user, create())).rejects.toMatchObject({ code: 'store_inactive' });
    expect(db.records.get('products/product').stock).toBe(5);
    expect([...db.records.keys()].filter(path => path.startsWith('orders/'))).toHaveLength(0);
  });
  it('deduplicates simultaneous same-key creations inside the transaction', async () => {
    const results = await Promise.all([mutateOwnerOrder(db, user, create()), mutateOwnerOrder(db, user, create())]);
    expect(results[0].orderId).toBe(results[1].orderId);
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it('cancels and reactivates with exact deltas, rejecting stale revisions', async () => {
    const order = await mutateOwnerOrder(db, user, create('first', 2));
    const update = { action: 'update', storeId: 'shop', orderId: order.orderId,
      operationKey: 'cancel', expectedRevision: 1, order: { status: 'cancelled' } };
    await mutateOwnerOrder(db, user, update);
    await mutateOwnerOrder(db, user, update);
    expect(db.records.get('products/product').stock).toBe(5);
    await expect(mutateOwnerOrder(db, user, { ...update, operationKey: 'stale' })).rejects.toMatchObject({ code: 'order_changed' });
    await mutateOwnerOrder(db, user, { ...update, operationKey: 'reactivate', expectedRevision: 2, order: { status: 'pending' } });
    expect(db.records.get('products/product').stock).toBe(3);
  });
  it('applies quantity edits atomically and does not trust submitted totals', async () => {
    const order = await mutateOwnerOrder(db, user, create());
    await mutateOwnerOrder(db, user, { action: 'update', storeId: 'shop', orderId: order.orderId,
      operationKey: 'edit', expectedRevision: 1, order: { items: [{ id: 'product', quantity: 3, price: 10 }], total: 1 } });
    expect(db.records.get('products/product').stock).toBe(2);
    expect(db.records.get(`orders/${order.orderId}`).total).toBe(30);
  });
  it('rejects cross-owner/store products and negative/fractional quantities without writes', async () => {
    await expect(mutateOwnerOrder(db, { uid: 'other' }, create())).rejects.toMatchObject({ code: 'order_forbidden' });
    await expect(mutateOwnerOrder(db, user, create('fraction', 1.5))).rejects.toMatchObject({ code: 'invalid_quantity' });
    db.records.get('products/product').storeId = 'other-shop';
    await expect(mutateOwnerOrder(db, user, create())).rejects.toMatchObject({ code: 'inventory_product_missing' });
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('requires a legacy stock decision and never infers a previous deduction', async () => {
    db.records.set('orders/legacy', { ownerId: 'owner', storeId: 'shop', status: 'pending',
      items: [{ id: 'product', quantity: 2, price: 10 }], total: 20 });
    const update = { action: 'update', storeId: 'shop', orderId: 'legacy', operationKey: 'cancel',
      expectedRevision: 0, order: { status: 'cancelled' } };
    await expect(mutateOwnerOrder(db, user, update)).rejects.toMatchObject({ code: 'legacy_inventory_decision_required' });
    expect(db.records.get('products/product').stock).toBe(5);
    await mutateOwnerOrder(db, user, { ...update, legacyInventory: 'not_deducted' });
    expect(db.records.get('products/product').stock).toBe(5);
    expect(db.records.get('orders/legacy').inventoryAccounting.balances).toEqual({});
  });
  it('deletion requires an explicit stock disposition and preserves the replay tombstone', async () => {
    const order = await mutateOwnerOrder(db, user, create());
    db.records.get(`orders/${order.orderId}`).orderLifecycleStatus = 'archived';
    const del = { action: 'delete', storeId: 'shop', orderId: order.orderId, operationKey: 'delete',
      expectedRevision: 1, confirmed: true, confirmation: order.orderNumber };
    await expect(mutateOwnerOrder(db, user, del)).rejects.toMatchObject({ code: 'stock_disposition_required' });
    const request = { ...del, stockDisposition: 'retain' };
    await mutateOwnerOrder(db, user, request);
    expect((await mutateOwnerOrder(db, user, request)).deduplicated).toBe(true);
    expect(db.records.has(`orders/${order.orderId}`)).toBe(false);
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it('returns reserved units on an explicitly chosen deletion restore', async () => {
    const order = await mutateOwnerOrder(db, user, create());
    db.records.get(`orders/${order.orderId}`).orderLifecycleStatus = 'archived';
    await mutateOwnerOrder(db, user, { action: 'delete', storeId: 'shop', orderId: order.orderId,
      operationKey: 'delete', expectedRevision: 1, confirmed: true, confirmation: order.orderNumber, stockDisposition: 'restore' });
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('can delete an archived order while retaining stock after its product was removed', async () => {
    const order = await mutateOwnerOrder(db, user, create());
    db.records.get(`orders/${order.orderId}`).orderLifecycleStatus = 'archived';
    db.records.delete('products/product');
    await mutateOwnerOrder(db, user, { action: 'delete', storeId: 'shop', orderId: order.orderId,
      operationKey: 'delete-missing', expectedRevision: 1, confirmed: true, confirmation: order.orderNumber, stockDisposition: 'retain' });
    expect(db.records.has(`orders/${order.orderId}`)).toBe(false);
    expect(db.records.has('products/product')).toBe(false);
    const journal = [...db.records.entries()].find(([path, record]) => path.startsWith('_order_operations/') && record.stockDisposition === 'retain')[1];
    expect(journal.retainedBalances).toEqual({ product: 1 });
  });
  it('does not invent an inventory baseline for legacy metadata-only edits', async () => {
    db.records.set('orders/legacy', { ownerId: 'owner', storeId: 'shop', status: 'pending', items: [{ name: 'Unlinked old item', quantity: 1 }] });
    await mutateOwnerOrder(db, user, { action: 'update', storeId: 'shop', orderId: 'legacy',
      operationKey: 'notes', expectedRevision: 0, order: { customerNotes: 'Call before delivery' } });
    expect(db.records.get('orders/legacy')).not.toHaveProperty('inventoryAccounting');
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('keeps untracked products untracked', async () => {
    delete db.records.get('products/product').stock;
    const order = await mutateOwnerOrder(db, user, create());
    expect(db.records.get(`orders/${order.orderId}`).inventoryAccounting).toEqual(createInventoryAccounting());
    expect(db.records.get('products/product')).not.toHaveProperty('stock');
  });
});
