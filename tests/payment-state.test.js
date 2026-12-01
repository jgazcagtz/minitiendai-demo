import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../api/lib/firebase-admin.js', () => ({ FieldValue: { serverTimestamp: () => new Date('2026-09-12T12:00:00Z') } }));
vi.mock('../api/lib/payment-providers.js', () => ({ getProviderPayment: vi.fn(), getProviderDispute: vi.fn(), captureProviderPayment: vi.fn(), refundProviderPayment: vi.fn(),
  loadLedgerConnection: vi.fn(async (db, ledger) => (await db.collection('paymentConnections').doc(`${ledger.storeId}_${ledger.provider}`).get()).data()) }));
const { getProviderPayment, getProviderDispute, captureProviderPayment, refundProviderPayment } = await import('../api/lib/payment-providers.js');
const { applyPaymentTruth, reconcilePayment, requestPaymentRefund, expireUnsubmittedPayment } = await import('../api/lib/payment-state.js');
const { mutateOwnerOrder } = await import('../api/lib/order-inventory.js');

// Transaction simulation includes optimistic retries, atomic writes and the
// Firestore restriction that every read must precede every write.
function paymentDb(seed) {
  const records = new Map(Object.entries(seed)); const versions = new Map();
  const snap = ref => ({ id: ref.id, ref, exists: records.has(ref.path), data: () => structuredClone(records.get(ref.path)) });
  const ref = path => ({ path, id: path.split('/').at(-1), get: async () => snap(ref(path)),
    update: async data => { records.set(path, { ...records.get(path), ...data }); versions.set(path, (versions.get(path) || 0) + 1); } });
  return { records, collection: name => ({ doc: id => ref(`${name}/${id}`) }),
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const reads = new Map(); const writes = [];
        const readRef = async r => {
          if (writes.length) throw new Error('read after write');
          reads.set(r.path, versions.get(r.path) || 0); return snap(r);
        };
        const result = await fn({ get: readRef,
        getAll: (...refs) => Promise.all(refs.map(ref => readRef(ref))),
        update: (r, value) => writes.push(['update', r.path, value]),
        set: (r, value) => writes.push(['set', r.path, value]), delete: r => writes.push(['delete', r.path]) });
        if ([...reads].some(([path, version]) => version !== (versions.get(path) || 0))) continue;
        for (const [action, path, value] of writes) {
          if (action === 'delete') records.delete(path);
          else records.set(path, action === 'update' ? { ...records.get(path), ...value } : value);
          versions.set(path, (versions.get(path) || 0) + 1);
        }
        return result;
      }
      throw new Error('retry exhausted');
    } };
}
const baseLedger = { orderId: 'order1', storeId: 'shop', ownerId: 'owner', provider: 'stripe', accountId: 'acct1',
  currency: 'MXN', amountMinor: 1000, feeMinor: 10, status: 'pending', sessionId: 'cs1',
  refundedMinor: 0, feeRefundedMinor: 0, inventoryBalances: { product: 1 } };
const baseTruth = { status: 'paid', ledgerId: 'order1', accountId: 'acct1', sessionId: 'cs1',
  amountMinor: 1000, feeMinor: 10, currency: 'MXN', providerPaymentId: 'pi1', refundedMinor: 0, feeRefundedMinor: 0 };
let db; let truth;
beforeEach(() => {
  vi.clearAllMocks(); truth = { ...baseTruth };
  db = paymentDb({ 'stores/shop': { userId: 'owner', publicationStatus: 'published' }, 'products/product': { storeId: 'shop', stock: 4, available: true },
    'paymentConnections/shop_stripe': { ownerId: 'owner', storeId: 'shop', provider: 'stripe', accountId: 'acct1', enabled: false },
    'paymentLedger/order1': { ...baseLedger },
    'orders/order1': { ownerId: 'owner', storeId: 'shop', integratedPayment: true, paymentStatus: 'pending',
      status: 'pending', items: [{ id: 'product', quantity: 1, price: 10 }], inventoryRevision: 1,
      inventoryAccounting: { version: 1, balances: { product: 1 } } } });
  getProviderPayment.mockImplementation(async () => ({ ...truth }));
});

describe('provider truth and inventory reconciliation', () => {
  it('applies competing duplicate success notifications once and never downgrades paid', async () => {
    const options = { provider: 'stripe', eventId: 'evt1' };
    const result = await Promise.all([applyPaymentTruth(db, 'order1', truth, options), applyPaymentTruth(db, 'order1', truth, options)]);
    expect(result.filter(value => value.deduplicated)).toHaveLength(1);
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'pending' });
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
    expect(db.records.get('orders/order1').paymentStatus).toBe('paid');
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it.each([{ accountId: 'other' }, { amountMinor: 1 }, { currency: 'USD' }, { feeMinor: 0 }, { ledgerId: 'other' }, { sessionId: 'other' }])(
    'rejects mismatched provider identity or money without event journal or stock changes: %j', async change => {
      await expect(applyPaymentTruth(db, 'order1', { ...truth, ...change }, { provider: 'stripe', eventId: 'evt1' }))
        .rejects.toMatchObject({ code: 'payment_mismatch' });
      expect(db.records.get('paymentLedger/order1').status).toBe('pending');
      expect([...db.records.keys()].some(key => key.startsWith('paymentEvents/'))).toBe(false);
    });
  it('releases expired reservations once, and cannot regress expiry from old pending truth', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'pending' });
    expect(db.records.get('products/product').stock).toBe(5);
    expect(db.records.get('paymentLedger/order1').status).toBe('expired');
    expect(db.records.get('orders/order1').inventoryAccounting.balances).toEqual({});
  });
  it('reacquires a reservation for late success exactly once', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    await applyPaymentTruth(db, 'order1', truth);
    await applyPaymentTruth(db, 'order1', truth);
    expect(db.records.get('products/product').stock).toBe(4);
    expect(db.records.get('orders/order1')).toMatchObject({ status: 'pending', paymentStatus: 'paid' });
  });
  it('saves a retryable refund intent when late-paid stock has been sold', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    db.records.get('products/product').stock = 0;
    await applyPaymentTruth(db, 'order1', truth);
    const ledger = db.records.get('paymentLedger/order1');
    expect(ledger).toMatchObject({ status: 'refund_pending', pendingRefund: { amountMinor: 1000, feeRefundMinor: 10, reason: 'stock_unavailable' } });
    expect(db.records.get('products/product').stock).toBe(0);
    refundProviderPayment.mockRejectedValue(new Error('timeout'));
    await expect(reconcilePayment(db, 'order1')).rejects.toThrow('timeout');
    expect(db.records.get('paymentLedger/order1').pendingRefund.idempotencyKey).toBe('late-order1');
  });
  it('does not expire or release inventory when provider lookup fails', async () => {
    db.records.get('paymentLedger/order1').expiresAt = 0;
    getProviderPayment.mockRejectedValue(new Error('offline'));
    await expect(reconcilePayment(db, 'order1')).rejects.toThrow('offline');
    expect(db.records.get('products/product').stock).toBe(4);
    expect(db.records.get('paymentLedger/order1').status).toBe('pending');
  });
  it('releases never-submitted expired orders, but never assumes an attempted create failed', async () => {
    Object.assign(db.records.get('paymentLedger/order1'), { sessionId: null, status: 'creating', creationAttempted: true, expiresAt: 1 });
    await expireUnsubmittedPayment(db, 'order1');
    expect(db.records.get('products/product').stock).toBe(4);
    db.records.get('paymentLedger/order1').creationAttempted = false;
    await expireUnsubmittedPayment(db, 'order1');
    expect(db.records.get('products/product').stock).toBe(5);
    expect(db.records.get('paymentLedger/order1').status).toBe('expired');
  });
  it('captures only provider-approved PayPal orders with a stable idempotency key', async () => {
    getProviderPayment.mockResolvedValueOnce({ ...truth, status: 'approved', providerPaymentId: null });
    await reconcilePayment(db, 'order1');
    expect(captureProviderPayment).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'cs1', idempotencyKey: 'capture-order1' }));
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
  });
  it('does not capture a late approval after the reservation was released', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    truth = { ...truth, status: 'approved', providerPaymentId: null };
    await reconcilePayment(db, 'order1');
    expect(captureProviderPayment).not.toHaveBeenCalled();
    expect(db.records.get('paymentLedger/order1').status).toBe('expired');
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('withholds capture for withdrawn stores but ignores an advisory local timer when provider approval is valid', async () => {
    truth = { ...truth, status: 'approved', providerPaymentId: null };
    db.records.get('paymentLedger/order1').expiresAt = 1;
    db.records.get('stores/shop').publicationStatus = 'draft';
    await reconcilePayment(db, 'order1');
    expect(captureProviderPayment).not.toHaveBeenCalled();
    expect(db.records.get('paymentLedger/order1').captureReviewRequired).toBe(true);
    expect(db.records.get('products/product').stock).toBe(4);
    db.records.get('stores/shop').publicationStatus = 'published';
    captureProviderPayment.mockImplementationOnce(async () => { truth = { ...baseTruth }; });
    await reconcilePayment(db, 'order1');
    expect(captureProviderPayment).toHaveBeenCalledTimes(1);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'paid', captureReviewRequired: false });
  });
  it('holds disputed orders against stale paid events', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'disputed' });
    await applyPaymentTruth(db, 'order1', truth);
    expect(db.records.get('orders/order1').paymentStatus).toBe('disputed');
  });
  it('allows a declined attempt to be replaced by a successful one, but preserves captured identity thereafter', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'failed', providerPaymentId: 'declined1' });
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'paid', providerPaymentId: 'approved2' });
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'failed', providerPaymentId: 'declined1' });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'paid', providerPaymentId: 'approved2', capturedPaymentId: 'approved2' });
    expect(db.records.get('products/product').stock).toBe(4);
    await expect(applyPaymentTruth(db, 'order1', { ...truth, providerPaymentId: 'duplicate3' }))
      .rejects.toMatchObject({ code: 'payment_multiple_captures' });
  });
});

describe('PayPal dispute and failed-refund lifecycle', () => {
  const open = { id: 'PP-D-1', providerPaymentId: 'pi1', status: 'OPEN', outcome: null, updatedAt: 1000 };
  const resolved = { ...open, status: 'RESOLVED', outcome: 'RESOLVED_SELLER_FAVOUR', updatedAt: 2000 };
  beforeEach(() => {
    Object.assign(db.records.get('paymentLedger/order1'), { provider: 'paypal', mode: 'test', status: 'paid', providerPaymentId: 'pi1' });
    db.records.set('paymentConnections/shop_paypal', { ...db.records.get('paymentConnections/shop_stripe'), provider: 'paypal', mode: 'test' });
    getProviderDispute.mockReset();
  });
  it('holds a paid capture on a reversal and blocks merchant fulfillment without changing money or inventory', async () => {
    await reconcilePayment(db, 'order1', { provider: 'paypal', eventId: 'reverse1', dispute: true, reversalAt: 1000 });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'disputed', amountMinor: 1000, refundedMinor: 0, paymentReversalAt: 1000 });
    expect(db.records.get('products/product').stock).toBe(4);
    expect(captureProviderPayment).not.toHaveBeenCalled();
    expect(refundProviderPayment).not.toHaveBeenCalled();
    await expect(mutateOwnerOrder(db, { uid: 'owner' }, { action: 'update', storeId: 'shop', orderId: 'order1', operationKey: 'deliver',
      expectedRevision: 1, order: { status: 'processing' } })).rejects.toMatchObject({ code: 'payment_not_verified' });
  });
  it('preserves a risk hold when a captured chargeback has missing current commission proof', async () => {
    getProviderPayment.mockResolvedValueOnce({ ...truth, status: 'disputed', feeMinor: 0, riskReason: 'CHARGEBACK' });
    await expect(reconcilePayment(db, 'order1')).rejects.toMatchObject({ code: 'payment_mismatch' });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'disputed', amountMinor: 1000, feeMinor: 10 });
  });
  it('holds a verified reversal during provider outage without consuming its event or claiming money movement', async () => {
    getProviderPayment.mockRejectedValueOnce(Object.assign(new Error('provider offline'), { code: 'payment_provider_unavailable' }));
    await expect(reconcilePayment(db, 'order1', { provider: 'paypal', providerPaymentId: 'pi1', eventId: 'reverse1', dispute: true, reversalAt: 1000 })).rejects.toThrow('provider offline');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'disputed', amountMinor: 1000, refundedMinor: 0, providerPaymentId: 'pi1' });
    expect([...db.records.keys()].filter(key => key.startsWith('paymentEvents/'))).toEqual([]);
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it.each(['payment_provider_unavailable', 'payment_reference_mismatch', 'payment_mode_mismatch'])('does not mutate an unrelated capture from a signed notice during %s', async code => {
    const before = structuredClone(db.records.get('paymentLedger/order1'));
    getProviderPayment.mockRejectedValueOnce(Object.assign(new Error('lookup rejected'), { code }));
    await expect(reconcilePayment(db, 'order1', { providerPaymentId: 'OTHER_CAPTURE', dispute: true, reversalAt: 1000 })).rejects.toHaveProperty('code', code);
    expect(db.records.get('paymentLedger/order1')).toEqual(before);
  });
  it('does not persist a dispute that canonical lookup binds to another capture', async () => {
    const before = structuredClone(db.records.get('paymentLedger/order1'));
    getProviderDispute.mockRejectedValueOnce(Object.assign(new Error('wrong dispute'), { code: 'payment_dispute_mismatch' }));
    await expect(reconcilePayment(db, 'order1', { providerPaymentId: 'pi1', dispute: true, disputeId: open.id })).rejects.toHaveProperty('code', 'payment_dispute_mismatch');
    expect(db.records.get('paymentLedger/order1')).toEqual(before);
  });
  it('clears a seller-win only after canonical dispute lookup and rejects older open reads and reversed notices', async () => {
    getProviderDispute.mockResolvedValueOnce(open).mockResolvedValueOnce(resolved);
    const notice = { provider: 'paypal', dispute: true, disputeId: open.id, disputeAt: 1000 };
    await reconcilePayment(db, 'order1', { ...notice, eventId: 'opened' });
    expect(db.records.get('paymentLedger/order1').status).toBe('disputed');
    await reconcilePayment(db, 'order1', { ...notice, disputeAt: 2000, eventId: 'resolved' });
    expect(getProviderDispute).toHaveBeenLastCalledWith(expect.objectContaining({ disputeId: open.id, providerPaymentId: 'pi1', amountMinor: 1000, currency: 'MXN' }));
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'paid', paypalDisputes: { 'PP-D-1': resolved } });
    await applyPaymentTruth(db, 'order1', { ...truth, disputes: [open] });
    await reconcilePayment(db, 'order1', { provider: 'paypal', eventId: 'older-reversal', dispute: true, reversalAt: 1500 });
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
    expect(db.records.get('products/product').stock).toBe(4);
    await reconcilePayment(db, 'order1', { provider: 'paypal', eventId: 'new-reversal', dispute: true, reversalAt: 2500 });
    expect(db.records.get('paymentLedger/order1').status).toBe('disputed');
  });
  it('does not reopen a newer resolution when an old dispute notification lookup fails', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, disputes: [resolved] });
    getProviderDispute.mockRejectedValueOnce(Object.assign(new Error('provider offline'), { code: 'payment_provider_unavailable' }));
    await expect(reconcilePayment(db, 'order1', { dispute: true, disputeId: open.id, disputeAt: 1000 })).rejects.toThrow('provider offline');
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
  });
  it.each([{ disputeId: 'PP-D-1', disputeAt: 1000 }, { reversalAt: 1000 }])('ignores older resolved risk notices even during payment lookup outage: %j', async notice => {
    await applyPaymentTruth(db, 'order1', { ...truth, disputes: [resolved] });
    getProviderPayment.mockRejectedValueOnce(Object.assign(new Error('provider offline'), { code: 'payment_provider_unavailable' }));
    await expect(reconcilePayment(db, 'order1', { providerPaymentId: 'pi1', dispute: true, ...notice })).rejects.toThrow('provider offline');
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
  });
  it('clears a buyer-cancelled dispute only while capture truth remains paid', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, disputes: [open] });
    getProviderDispute.mockResolvedValueOnce({ ...resolved, outcome: 'CANCELED_BY_BUYER' });
    await reconcilePayment(db, 'order1', { dispute: true, disputeId: open.id });
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
  });
  it('persists an unverified dispute ID for later reconciliation when dispute access fails', async () => {
    getProviderDispute.mockRejectedValueOnce(Object.assign(new Error('access denied'), { code: 'payment_provider_rejected' })).mockResolvedValueOnce(resolved);
    await expect(reconcilePayment(db, 'order1', { providerPaymentId: 'pi1', dispute: true, disputeId: open.id })).rejects.toThrow('access denied');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'disputed', paypalDisputes: { 'PP-D-1': { status: 'UNVERIFIED' } } });
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1').status).toBe('paid');
  });
  it.each(['RESOLVED_BUYER_FAVOUR', 'ACCEPTED', 'NONE'])('retains review for %s without inventing a refund', async outcome => {
    getProviderDispute.mockResolvedValueOnce({ ...resolved, outcome });
    await reconcilePayment(db, 'order1', { dispute: true, disputeId: open.id });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'disputed', refundedMinor: 0 });
    expect(refundProviderPayment).not.toHaveBeenCalled();
  });
  it('cannot clear another unresolved dispute with a seller-win for this case', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, disputes: [open, { ...open, id: 'PP-D-2' }] });
    await applyPaymentTruth(db, 'order1', { ...truth, disputes: [resolved] });
    expect(db.records.get('paymentLedger/order1').status).toBe('disputed');
  });
  it.each(['FAILED', 'CANCELLED'])('persists terminal refund %s and never resubmits its principal', async terminalFailure => {
    refundProviderPayment.mockResolvedValueOnce({ id: 'REFUND', status: 'failed', providerStatus: terminalFailure, amountMinor: 333 });
    await expect(requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 333, operationKey: 'failure1' }))
      .rejects.toMatchObject({ code: 'payment_refund_failed' });
    const ledger = db.records.get('paymentLedger/order1');
    expect(ledger).toMatchObject({ status: 'refund_pending', refundedMinor: 0, lastReconcileError: 'payment_refund_failed',
      pendingRefund: { providerRefundId: 'REFUND', terminalFailure } });
    await expect(reconcilePayment(db, 'order1')).rejects.toMatchObject({ code: 'payment_refund_failed' });
    expect(refundProviderPayment).toHaveBeenCalledTimes(1);
    expect(db.records.get('paymentLedger/order1').lastReconcileError).toBe('payment_refund_failed');
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it('passes a pending receipt to the next refund lookup and completes once provider truth confirms money', async () => {
    refundProviderPayment.mockResolvedValueOnce({ id: 'REFUND', status: 'pending', providerStatus: 'PENDING', amountMinor: 333 });
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 333, operationKey: 'pending1' });
    refundProviderPayment.mockImplementationOnce(async () => {
      truth = { ...truth, refundedMinor: 333, feeRefundedMinor: 3 };
      return { id: 'REFUND', status: 'succeeded', providerStatus: 'COMPLETED', amountMinor: 333 };
    });
    await reconcilePayment(db, 'order1');
    expect(refundProviderPayment).toHaveBeenLastCalledWith(expect.objectContaining({ providerRefundId: 'REFUND', requestedAt: expect.any(Number) }));
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'partially_refunded', refundedMinor: 333, pendingRefund: null });
  });
});

describe('integrated coupon reservations', () => {
  beforeEach(() => {
    Object.assign(db.records.get('paymentLedger/order1'), { couponReservation: { couponId: 'save', quantity: 1 }, couponState: 'reserved' });
    db.records.set('stores/shop/coupons/save', { code: 'SAVE', active: true, maxUses: 1, usedCount: 1 });
  });
  it('releases an unpaid expired coupon once and reacquires it once for a late paid order', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(0);
    expect(db.records.get('paymentLedger/order1').couponState).toBe('released');
    await applyPaymentTruth(db, 'order1', truth);
    await applyPaymentTruth(db, 'order1', truth);
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(1);
    expect(db.records.get('paymentLedger/order1').couponState).toBe('consumed');
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it.each([{ usedCount: 1 }, { active: false }, { expiresAt: 1 }])(
    'refunds a late payment without reacquiring stock when the released coupon is no longer eligible: %j', async change => {
      await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
      Object.assign(db.records.get('stores/shop/coupons/save'), change);
      const counter = db.records.get('stores/shop/coupons/save').usedCount;
      await applyPaymentTruth(db, 'order1', truth);
      expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refund_pending', couponState: 'released',
        pendingRefund: { reason: 'coupon_unavailable', amountMinor: 1000 } });
      expect(db.records.get('products/product').stock).toBe(5);
      expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(counter);
    });
  it('does not reacquire coupon quota when inventory cannot be recovered', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    db.records.get('products/product').stock = 0;
    await applyPaymentTruth(db, 'order1', truth);
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(0);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refund_pending', couponState: 'released' });
  });
  it('retains consumed quota on paid-sale refunds and ignores stale failure events', async () => {
    await applyPaymentTruth(db, 'order1', truth);
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'failed' });
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'refunded', refundedMinor: 1000, feeRefundedMinor: 10 });
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(1);
    expect(db.records.get('paymentLedger/order1').couponState).toBe('consumed');
  });
  it('never makes a reset counter negative and flags malformed counters for review', async () => {
    db.records.get('stores/shop/coupons/save').usedCount = 0;
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'failed' });
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(0);
    Object.assign(db.records.get('paymentLedger/order1'), { status: 'pending', couponState: 'reserved' });
    db.records.get('stores/shop/coupons/save').usedCount = -1;
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'failed' });
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(-1);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ couponReviewRequired: true, couponState: 'reserved' });
    db.records.get('stores/shop/coupons/save').usedCount = 1;
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'failed' });
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(0);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ couponReviewRequired: false, couponState: 'released' });
  });
  it('does not recreate a coupon the seller deleted', async () => {
    db.records.delete('stores/shop/coupons/save');
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    expect(db.records.has('stores/shop/coupons/save')).toBe(false);
    await applyPaymentTruth(db, 'order1', truth);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refund_pending', pendingRefund: { reason: 'coupon_unavailable' } });
  });
  it('grants the final coupon use to only one of two concurrent late payments', async () => {
    await applyPaymentTruth(db, 'order1', { ...truth, status: 'expired' });
    db.records.set('paymentLedger/order2', { ...structuredClone(db.records.get('paymentLedger/order1')),
      orderId: 'order2', sessionId: 'cs2', providerPaymentId: null });
    db.records.set('orders/order2', { ...structuredClone(db.records.get('orders/order1')) });
    db.records.get('products/product').stock = 6;
    await Promise.all([applyPaymentTruth(db, 'order1', truth), applyPaymentTruth(db, 'order2', {
      ...truth, ledgerId: 'order2', sessionId: 'cs2', providerPaymentId: 'pi2'
    })]);
    const states = [db.records.get('paymentLedger/order1').status, db.records.get('paymentLedger/order2').status].sort();
    expect(states).toEqual(['paid', 'refund_pending']);
    expect(db.records.get('stores/shop/coupons/save').usedCount).toBe(1);
    expect(db.records.get('products/product').stock).toBe(5);
  });
});

describe('durable proportional refunds', () => {
  beforeEach(() => { refundProviderPayment.mockImplementation(async request => {
    truth.refundedMinor += request.amountMinor; truth.feeRefundedMinor += request.feeRefundMinor;
    truth.status = truth.refundedMinor === truth.amountMinor ? 'refunded' : 'paid';
    return { id: `refund${truth.refundedMinor}`, status: 'succeeded', amountMinor: request.amountMinor };
  }); });
  it('uses cumulative fee rounding for partials, preserves paid totals and restocks once on full refund', async () => {
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 333, operationKey: 'r1' });
    expect(db.records.get('orders/order1').paymentStatus).toBe('partially_refunded');
    expect(db.records.get('products/product').stock).toBe(4);
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 333, operationKey: 'r1' });
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 333, operationKey: 'r2' });
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 334, operationKey: 'r3' });
    expect(refundProviderPayment.mock.calls.map(([request]) => request.feeRefundMinor)).toEqual([3, 4, 3]);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ amountMinor: 1000, feeMinor: 10, refundedMinor: 1000, feeRefundedMinor: 10 });
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('persists the same refund idempotency key after ambiguous provider failures', async () => {
    refundProviderPayment.mockRejectedValueOnce(new Error('timeout'));
    const request = { orderId: 'order1', amountMinor: 1000, operationKey: 'r1' };
    await expect(requestPaymentRefund(db, { uid: 'owner' }, request)).rejects.toThrow('timeout');
    expect(db.records.get('paymentLedger/order1').status).toBe('refund_pending');
    expect(db.records.get('products/product').stock).toBe(4);
    await requestPaymentRefund(db, { uid: 'owner' }, request);
    const calls = refundProviderPayment.mock.calls.map(([value]) => value.idempotencyKey);
    expect(calls[0]).toBe(calls[1]);
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('halts principal and fee retry when an external partial refund arrives during an ambiguous intent', async () => {
    refundProviderPayment.mockRejectedValueOnce(new Error('response lost'));
    const request = { orderId: 'order1', amountMinor: 500, operationKey: 'external-during-refund' };
    await expect(requestPaymentRefund(db, { uid: 'owner' }, request)).rejects.toThrow('response lost');
    const original = structuredClone(db.records.get('paymentLedger/order1').pendingRefund);
    // A seller refunds 250 directly at the provider. Retrying the original 500
    // would refund 750 against this request's target of 500, including extra fee.
    truth.refundedMinor = 250; truth.feeRefundedMinor = 3;
    await expect(reconcilePayment(db, 'order1')).rejects.toMatchObject({ code: 'payment_refund_manual_review' });
    await expect(reconcilePayment(db, 'order1')).rejects.toMatchObject({ code: 'payment_refund_manual_review' });
    expect(refundProviderPayment).toHaveBeenCalledTimes(1);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refund_pending', refundedMinor: 250, feeRefundedMinor: 3,
      pendingRefund: original, lastReconcileError: 'payment_refund_manual_review' });
    expect(db.records.get('products/product').stock).toBe(4);
    // Receipt reconciliation later proves the exact principal and commission
    // targets. Clear the completed intent without another outbound refund.
    truth.refundedMinor = 500; truth.feeRefundedMinor = 5;
    await reconcilePayment(db, 'order1');
    expect(refundProviderPayment).toHaveBeenCalledTimes(1);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'partially_refunded', pendingRefund: null, refundedMinor: 500, feeRefundedMinor: 5 });
  });
  it('does not restock delivered goods merely because money was refunded', async () => {
    db.records.get('orders/order1').status = 'completed';
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 1000, operationKey: 'r1' });
    expect(db.records.get('products/product').stock).toBe(4);
  });
  it('retries the fee leg after the customer refund succeeded but the fee request failed', async () => {
    const request = { orderId: 'order1', amountMinor: 1000, operationKey: 'two-legs' };
    refundProviderPayment.mockImplementationOnce(async () => {
      truth.refundedMinor = 1000; truth.status = 'refunded';
      throw new Error('fee refund timeout');
    });
    await expect(requestPaymentRefund(db, { uid: 'owner' }, request)).rejects.toThrow('fee refund timeout');
    await reconcilePayment(db, 'order1', { processRefund: false });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refund_pending', refundedMinor: 1000,
      feeRefundedMinor: 0, pendingRefund: { targetFeeRefundedMinor: 10 } });
    expect(db.records.get('products/product').stock).toBe(5);
    refundProviderPayment.mockImplementationOnce(async params => {
      // Replaying the principal leg is idempotent; only the missing fee changes.
      truth.feeRefundedMinor = 10;
      return { id: 'same-provider-refund', status: 'succeeded', amountMinor: params.amountMinor };
    });
    await requestPaymentRefund(db, { uid: 'owner' }, request);
    expect(refundProviderPayment.mock.calls[0][0].idempotencyKey).toBe(refundProviderPayment.mock.calls[1][0].idempotencyKey);
    expect(refundProviderPayment.mock.calls[1][0].skipPrincipal).toBe(true);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refunded', pendingRefund: null, feeRefundedMinor: 10 });
    expect(db.records.get('products/product').stock).toBe(5);
  });
  it('rejects unauthorized refund before contacting provider', async () => {
    await expect(requestPaymentRefund(db, { uid: 'other' }, { orderId: 'order1', amountMinor: 1, operationKey: 'r1' }))
      .rejects.toMatchObject({ code: 'payment_forbidden' });
    expect(getProviderPayment).not.toHaveBeenCalled(); expect(refundProviderPayment).not.toHaveBeenCalled();
  });
  it('requires fee reconciliation before another refund after an external principal-only refund', async () => {
    truth.refundedMinor = 333; truth.feeRefundedMinor = 0;
    const request = { orderId: 'order1', amountMinor: 333, operationKey: 'after-external' };
    await expect(requestPaymentRefund(db, { uid: 'owner' }, request)).rejects.toMatchObject({ code: 'payment_fee_refund_manual_review' });
    expect(refundProviderPayment).not.toHaveBeenCalled();
    expect(db.records.get('paymentLedger/order1').feeReconciliationRequired).toBe(true);
    expect([...db.records.keys()].some(key => key.startsWith('paymentRefunds/'))).toBe(false);
    truth.feeRefundedMinor = 3;
    await requestPaymentRefund(db, { uid: 'owner' }, request);
    expect(refundProviderPayment.mock.calls[0][0].feeRefundMinor).toBe(4);
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ refundedMinor: 666, feeRefundedMinor: 7, feeReconciliationRequired: false });
  });
  it('records Mercado Pago provider-managed fee uncertainty instead of claiming its fee was refunded', async () => {
    db.records.get('paymentLedger/order1').provider = 'mercadopago';
    db.records.set('paymentConnections/shop_mercadopago', { ownerId: 'owner', accountId: 'acct1' });
    refundProviderPayment.mockImplementationOnce(async params => {
      truth.refundedMinor = 1000; truth.status = 'refunded';
      return { id: 'mprefund1', status: 'succeeded', amountMinor: params.amountMinor, feeRefundStatus: 'provider_managed_unverified' };
    });
    await requestPaymentRefund(db, { uid: 'owner' }, { orderId: 'order1', amountMinor: 1000, operationKey: 'mp' });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'refunded', pendingRefund: null,
      refundedMinor: 1000, feeRefundedMinor: 0, feeReconciliationRequired: true });
  });
  it.each([{ refundedMinor: 333, verifiedFee: 3 }, { refundedMinor: 1000, verifiedFee: 10 }])(
    'tracks commission uncertainty for an external Mercado Pago refund of $refundedMinor without retrying money', async ({ refundedMinor, verifiedFee }) => {
    Object.assign(db.records.get('paymentLedger/order1'), { provider: 'mercadopago', status: 'paid' });
    db.records.set('paymentConnections/shop_mercadopago', { ownerId: 'owner', accountId: 'acct1' });
    const refundedStatus = refundedMinor === 1000 ? 'refunded' : 'partially_refunded';
    const providerTruth = { ...baseTruth, refundedMinor, status: refundedMinor === 1000 ? 'refunded' : 'paid' };
    delete providerTruth.feeRefundedMinor;
    truth = { ...providerTruth };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: refundedStatus, pendingRefund: null,
      refundedMinor, feeRefundedMinor: 0, feeReconciliationRequired: true });

    // An older payment read cannot hide the external refund or its missing fee proof.
    truth = { ...baseTruth };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: refundedStatus,
      refundedMinor, feeRefundedMinor: 0, feeReconciliationRequired: true });

    truth = { ...providerTruth, feeRefundedMinor: verifiedFee };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ refundedMinor,
      feeRefundedMinor: verifiedFee, feeReconciliationRequired: false });

    // Once verified, a stale fee read cannot erase evidence or reopen the review.
    truth = { ...baseTruth };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: refundedStatus, pendingRefund: null,
      refundedMinor, feeRefundedMinor: verifiedFee, feeReconciliationRequired: false });
    expect(db.records.get('products/product').stock).toBe(refundedMinor === 1000 ? 5 : 4);
    expect(refundProviderPayment).not.toHaveBeenCalled();
    expect([...db.records.keys()].some(key => key.startsWith('paymentRefunds/'))).toBe(false);
  });
  it.each([0, 1])('preserves an existing commission review when refund %i has no positive fee target', async refundedMinor => {
    Object.assign(db.records.get('paymentLedger/order1'), { provider: 'mercadopago', status: 'paid',
      feeReconciliationRequired: true, lastReconcileError: 'payment_fee_refund_manual_review' });
    await applyPaymentTruth(db, 'order1', { ...baseTruth, refundedMinor });
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ refundedMinor,
      feeRefundedMinor: 0, feeReconciliationRequired: true });
    expect(refundProviderPayment).not.toHaveBeenCalled();
  });
  it('keeps the cumulative commission gap when an external refund overtakes an older pending intent', async () => {
    Object.assign(db.records.get('paymentLedger/order1'), { provider: 'mercadopago', status: 'refund_pending',
      pendingRefund: { operationId: 'older-refund', amountMinor: 333, targetRefundedMinor: 333, targetFeeRefundedMinor: 3 } });
    db.records.set('paymentConnections/shop_mercadopago', { ownerId: 'owner', accountId: 'acct1' });
    truth = { ...baseTruth, refundedMinor: 666, feeRefundedMinor: 3 };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'partially_refunded', pendingRefund: null,
      refundedMinor: 666, feeRefundedMinor: 3, feeReconciliationRequired: true });

    truth = { ...baseTruth, refundedMinor: 333, feeRefundedMinor: 3 };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ refundedMinor: 666,
      feeRefundedMinor: 3, feeReconciliationRequired: true });

    truth = { ...baseTruth, refundedMinor: 666, feeRefundedMinor: 7 };
    await reconcilePayment(db, 'order1');
    expect(db.records.get('paymentLedger/order1')).toMatchObject({ status: 'partially_refunded', pendingRefund: null,
      refundedMinor: 666, feeRefundedMinor: 7, feeReconciliationRequired: false });
    expect(db.records.get('products/product').stock).toBe(4);
    expect(refundProviderPayment).not.toHaveBeenCalled();
    expect([...db.records.keys()].some(key => key.startsWith('paymentRefunds/'))).toBe(false);
  });
});

describe('integrated order financial boundary', () => {
  const edit = order => ({ storeId: 'shop', orderId: 'order1', action: 'update', operationKey: 'edit', expectedRevision: 1, order });
  it.each([{ items: [{ id: 'product', quantity: 2 }] }, { total: 1 }, { platformFeeMinor: 0 }, { paymentStatus: 'paid' }])(
    'blocks financial mutation %j', async order => {
      await expect(mutateOwnerOrder(db, { uid: 'owner' }, edit(order))).rejects.toHaveProperty('status', 409);
      expect(db.records.get('products/product').stock).toBe(4);
    });
  it('blocks unverified fulfillment and merchant cancellation, but permits paid processing', async () => {
    db.records.get('orders/order1').paymentStatus = 'paid';
    await expect(mutateOwnerOrder(db, { uid: 'owner' }, edit({ status: 'processing' }))).rejects.toMatchObject({ code: 'payment_not_verified' });
    await expect(mutateOwnerOrder(db, { uid: 'owner' }, edit({ status: 'cancelled' }))).rejects.toMatchObject({ code: 'payment_refund_required' });
    await applyPaymentTruth(db, 'order1', truth);
    await mutateOwnerOrder(db, { uid: 'owner' }, edit({ status: 'processing' }));
    expect(db.records.get('orders/order1').status).toBe('processing');
  });
});
