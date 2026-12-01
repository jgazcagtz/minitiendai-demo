import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../js/orders.js', import.meta.url), 'utf8');
function load(currentUser = { uid: 'owner' }) {
  const request = vi.fn(async () => ({ ok: true, orderId: 'server-order', orderNumber: 'PED-1', inventoryRevision: 1 }));
  const firebase = { auth: () => ({ currentUser }), firestore: vi.fn(() => { throw new Error('Client writes forbidden'); }) };
  const context = vm.createContext({ window: { StoreApi: { authenticatedRequest: request } }, firebase, crypto: { randomUUID: () => 'new-operation' }, showNotification: vi.fn() });
  new vm.Script(source).runInContext(context);
  return { create: context.window.createOrderManually, request, firebase };
}
describe('manual order authenticated inventory request', () => {
  it('preserves the caller operation key and sends canonical notes without client writes', async () => {
    const fixture = load();
    const result = await fixture.create('shop', { customerName: 'Customer', notes: 'legacy notes', items: [{ id: 'product', quantity: 1 }], total: 10 }, { operationKey: 'retry-key', orderNumber: 'PED-1', silent: true });
    expect(result).toEqual({ id: 'server-order', orderNumber: 'PED-1', inventoryRevision: 1 });
    expect(fixture.request).toHaveBeenCalledWith('/api/orders/mutate', { body: expect.objectContaining({ action: 'create', storeId: 'shop', operationKey: 'retry-key', order: expect.objectContaining({ customerNotes: 'legacy notes' }) }) });
    expect(fixture.firebase.firestore).not.toHaveBeenCalled();
  });
  it('does not call the server while signed out', async () => {
    const fixture = load(null);
    await expect(fixture.create('shop', {}, { silent: true })).rejects.toThrow('Not authenticated');
    expect(fixture.request).not.toHaveBeenCalled();
  });
  it('surfaces server stock errors so the form remains retryable', async () => {
    const fixture = load();
    fixture.request.mockRejectedValueOnce(Object.assign(new Error('Stock insuficiente'), { code: 'insufficient_stock' }));
    await expect(fixture.create('shop', {}, { operationKey: 'same-key', orderNumber: 'PED-1', silent: true })).rejects.toMatchObject({ code: 'insufficient_stock' });
  });
});
