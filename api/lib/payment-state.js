import { createHash, randomUUID } from 'node:crypto';
import { FieldValue } from './firebase-admin.js';
import { isStorePublished } from './store-publication.js';
import { isStoreActive } from './store-lifecycle.js';
import { getProviderPayment, getProviderDispute, captureProviderPayment, refundProviderPayment, loadLedgerConnection } from './payment-providers.js';
import { notifyPaidOrder } from './order-notifications.js';
import { emitGa4Purchase } from './ga4-measurement.js';

const PROVIDER_STATES = new Set(['pending', 'approved', 'paid', 'failed', 'expired', 'refunded', 'disputed']);
const PAYMENT_ID = /^[a-zA-Z0-9_-]{1,200}$/;
const timestamp = () => FieldValue.serverTimestamp();
const capturedStates = new Set(['paid', 'partially_refunded', 'refund_pending', 'refunded', 'disputed']);
function capturedReference(ledger) {
  return ledger.capturedPaymentId || (capturedStates.has(ledger.status) ? ledger.providerPaymentId : null);
}
export function paymentError(status, code, message) { return Object.assign(new Error(message), { status, code }); }
function fail(status, code, message) { throw paymentError(status, code, message); }
export function validPaymentId(value) { return typeof value === 'string' && PAYMENT_ID.test(value); }
function integer(value) { return Number.isSafeInteger(value) && value >= 0; }
function digest(value) { return createHash('sha256').update(value).digest('hex'); }
function providerReadUnavailable(error) {
  return ['payment_provider_unavailable', 'payment_provider_rejected', 'provider_response_invalid'].includes(error?.code);
}
function publicState(ledger) {
  return { orderId: ledger.orderId, status: ledger.status, amountMinor: ledger.amountMinor,
    currency: ledger.currency, refundedMinor: ledger.refundedMinor || 0, feeMinor: ledger.feeMinor,
    feeRefundedMinor: ledger.feeRefundedMinor || 0, settlementStatus: ledger.settlementStatus || 'unknown' };
}

function paypalDisputeState(ledger, truth, { dispute, disputeId, disputeAt, reversalAt }) {
  if (ledger.provider !== 'paypal') return { held: ledger.status === 'disputed' || dispute || truth.status === 'disputed', patch: {} };
  const records = { ...(ledger.paypalDisputes || {}) };
  if (disputeId) {
    if (!/^[A-Za-z0-9-]{1,128}$/.test(disputeId)) fail(409, 'payment_dispute_mismatch', 'La disputa requiere revisión.');
    if (!Object.hasOwn(records, disputeId)) records[disputeId] = { id: disputeId, status: 'UNVERIFIED', outcome: null, updatedAt: 0 };
  }
  for (const value of truth.disputes || []) {
    if (!/^[A-Za-z0-9-]{1,128}$/.test(value.id || '') || value.providerPaymentId !== truth.providerPaymentId
        || !integer(value.updatedAt) || typeof value.status !== 'string') fail(409, 'payment_dispute_mismatch', 'La disputa no coincide con el pago.');
    const previous = Object.hasOwn(records, value.id) ? records[value.id] : null;
    // Provider update time orders concurrent reads. Equal-time resolution may
    // close an open case; an older open event cannot undo a verified resolution.
    if (!previous || value.updatedAt > previous.updatedAt || (value.updatedAt === previous.updatedAt
        && value.status === 'RESOLVED' && previous.status !== 'RESOLVED')) records[value.id] = value;
  }
  if (Object.keys(records).length > 20) fail(409, 'payment_dispute_manual_review', 'Las disputas de este pago requieren revisión manual.');
  if (reversalAt !== undefined && !integer(reversalAt)) fail(409, 'payment_dispute_mismatch', 'La notificación de reversión no es válida.');
  if (disputeAt !== undefined && !integer(disputeAt)) fail(409, 'payment_dispute_mismatch', 'La notificación de disputa no es válida.');
  const paymentReversalAt = Math.max(ledger.paymentReversalAt || 0, reversalAt || 0);
  const values = Object.values(records);
  const resolved = values.length > 0 && values.every(value => value.status === 'RESOLVED'
    && ['RESOLVED_SELLER_FAVOUR', 'CANCELED_BY_BUYER'].includes(value.outcome));
  const resolutionAt = resolved ? Math.max(...values.map(value => value.updatedAt)) : 0;
  const resolutionCoversReversal = resolved && resolutionAt >= paymentReversalAt;
  const mayClear = resolutionCoversReversal && ['paid', 'refunded'].includes(truth.status);
  const olderResolvedNotice = disputeId && disputeAt !== undefined && resolved && records[disputeId]?.status === 'RESOLVED'
    && records[disputeId].updatedAt >= disputeAt;
  const noticeHeld = dispute && !olderResolvedNotice && !(reversalAt !== undefined && resolutionCoversReversal);
  const held = truth.status === 'disputed' || noticeHeld || (values.length > 0 && !resolved)
    || (ledger.status === 'disputed' && !mayClear) || (paymentReversalAt > 0 && !resolutionCoversReversal);
  return { held, patch: {
    ...(values.length ? { paypalDisputes: records } : {}),
    ...(paymentReversalAt ? { paymentReversalAt } : {}),
    ...(truth.riskReason ? { paymentRiskReason: truth.riskReason } : mayClear ? { paymentRiskReason: null } : {})
  } };
}

export function validatePaymentTruth(ledger, truth) {
  if (!truth || !PROVIDER_STATES.has(truth.status)) fail(502, 'payment_provider_state_invalid', 'El proveedor devolvió un estado de pago no válido.');
  if (String(truth.accountId || '') !== String(ledger.accountId || '') || !ledger.accountId ||
      truth.currency?.toUpperCase() !== ledger.currency || truth.amountMinor !== ledger.amountMinor ||
      truth.feeMinor !== ledger.feeMinor) {
    fail(409, 'payment_mismatch', 'Los datos del proveedor no coinciden con el pago registrado.');
  }
  const capturedId = capturedReference(ledger);
  if (capturedId && truth.providerPaymentId && capturedId !== truth.providerPaymentId &&
      ['paid', 'refunded', 'disputed'].includes(truth.status)) {
    fail(409, 'payment_multiple_captures', 'El proveedor registró otro cobro para este pedido; requiere revisión.');
  }
  if (ledger.sessionId && truth.sessionId && ledger.sessionId !== truth.sessionId) {
    fail(409, 'payment_mismatch', 'La sesión del proveedor no coincide.');
  }
  if (truth.ledgerId !== ledger.orderId) fail(409, 'payment_mismatch', 'El pago no pertenece a este pedido.');
  if (!integer(truth.refundedMinor || 0) || (truth.refundedMinor || 0) > ledger.amountMinor ||
      (truth.feeRefundedMinor != null && (!integer(truth.feeRefundedMinor) || truth.feeRefundedMinor > ledger.feeMinor))) {
    fail(409, 'payment_refund_mismatch', 'El reembolso del proveedor no coincide.');
  }
  if (['paid', 'refunded', 'disputed'].includes(truth.status) && !truth.providerPaymentId) {
    fail(502, 'payment_reference_missing', 'Falta la referencia del pago confirmado.');
  }
  if (truth.status === 'refunded' && truth.refundedMinor !== ledger.amountMinor) {
    fail(409, 'payment_refund_mismatch', 'El reembolso completo no coincide con el importe cobrado.');
  }
}

async function loadPayment(db, ledgerId) {
  if (!validPaymentId(ledgerId)) fail(400, 'invalid_payment_id', 'Referencia de pago no válida.');
  const snap = await db.collection('paymentLedger').doc(ledgerId).get();
  if (!snap.exists) fail(404, 'payment_not_found', 'No encontramos este pago.');
  const ledger = snap.data();
  const connection = await loadLedgerConnection(db, ledger);
  if (connection.ownerId !== ledger.ownerId || String(connection.accountId) !== String(ledger.accountId) || connection.mode !== ledger.mode) {
    fail(409, 'payment_connection_changed', 'La cuenta original del pago requiere revisión.');
  }
  return { ledger, connection };
}

/** Apply fetched provider truth and stock changes in one transaction. */
export async function applyPaymentTruth(db, ledgerId, truth, { eventId, provider, dispute = false, disputeId, disputeAt, reversalAt, unsubmittedExpiry = false, captureBlocked = false } = {}) {
  const ledgerRef = db.collection('paymentLedger').doc(ledgerId);
  const eventRef = eventId ? db.collection('paymentEvents').doc(digest(`${provider}:${eventId}`)) : null;
  return db.runTransaction(async transaction => {
    const ledgerSnap = await transaction.get(ledgerRef);
    if (!ledgerSnap.exists) fail(404, 'payment_not_found', 'No encontramos este pago.');
    const ledger = ledgerSnap.data();
    if (unsubmittedExpiry && (ledger.creationAttempted !== false || ledger.sessionId ||
        !['creating', 'creation_retry'].includes(ledger.status) || !(Number(ledger.expiresAt) <= Date.now()))) {
      return publicState(ledger);
    }
    validatePaymentTruth(ledger, truth);
    if (provider && ledger.provider !== provider) fail(409, 'payment_mismatch', 'El proveedor no coincide.');
    const eventSnap = eventRef ? await transaction.get(eventRef) : null;
    if (eventSnap?.exists) return { ...publicState(ledger), deduplicated: true };
    const orderRef = db.collection('orders').doc(ledger.orderId);
    const orderSnap = await transaction.get(orderRef);
    const order = orderSnap.exists ? orderSnap.data() : null;
    const storeSnap = await transaction.get(db.collection('stores').doc(ledger.storeId));
    const storeCanFulfil = storeSnap.exists && storeSnap.data().lifecycleStatus !== 'deleting';
    if (order && (order.storeId !== ledger.storeId || order.ownerId !== ledger.ownerId || !order.integratedPayment)) {
      fail(409, 'payment_order_mismatch', 'El pedido no coincide con el pago.');
    }
    const refundedMinor = Math.max(ledger.refundedMinor || 0, truth.refundedMinor || 0);
    const paidBefore = capturedStates.has(ledger.status);
    let status = truth.status === 'approved' ? 'pending' : truth.status;
    // Old provider reads and duplicate events cannot undo money already verified.
    if (paidBefore && ['pending', 'failed', 'expired'].includes(status)) status = ledger.status;
    if (['failed', 'expired'].includes(ledger.status) && status === 'pending') status = ledger.status;
    const disputeState = paypalDisputeState(ledger, truth, { dispute, disputeId, disputeAt, reversalAt });
    if (disputeState.held) status = 'disputed';
    if (refundedMinor === ledger.amountMinor) status = 'refunded';
    else if (refundedMinor > 0 && status === 'paid') status = 'partially_refunded';
    let pendingRefund = ledger.pendingRefund || null;
    const feeRefundedMinor = Math.max(ledger.feeRefundedMinor || 0, truth.feeRefundedMinor || 0);
    const expectedFeeRefundedMinor = Math.round(ledger.feeMinor * refundedMinor / ledger.amountMinor);
    let feeReconciliationRequired = ledger.feeReconciliationRequired === true;
    // Provider-dashboard refunds also need fee proof. A zero target alone
    // cannot resolve an existing commission review.
    if (expectedFeeRefundedMinor > 0) feeReconciliationRequired = feeRefundedMinor < expectedFeeRefundedMinor;
    if (pendingRefund && refundedMinor >= pendingRefund.targetRefundedMinor) {
      const targetFee = pendingRefund.targetFeeRefundedMinor ?? Math.round(ledger.feeMinor * pendingRefund.targetRefundedMinor / ledger.amountMinor);
      const feeVerified = feeRefundedMinor >= targetFee;
      // Mercado Pago manages its own split reversal and exposes no independent
      // fee-refund operation/proof. Preserve that uncertainty for accounting.
      const managedUnverified = ledger.provider === 'mercadopago' && pendingRefund.providerSucceeded === true &&
        pendingRefund.feeManagedUnverified === true;
      if (feeVerified || managedUnverified) {
        // Completing an older intent does not resolve a later external refund's fee gap.
        feeReconciliationRequired = feeReconciliationRequired || !feeVerified;
        pendingRefund = null;
      }
    }
    if (pendingRefund && status !== 'disputed') status = 'refund_pending';
    const patch = { status, refundedMinor, pendingRefund, ...disputeState.patch, updatedAt: timestamp(), lastReconciledAt: timestamp(),
      lastReconcileError: pendingRefund?.terminalFailure ? 'payment_refund_failed' : null,
      reconcileAfter: Date.now() + 15 * 60_000,
      providerPaymentId: capturedReference(ledger) || truth.providerPaymentId || ledger.providerPaymentId || null,
      feeRefundedMinor, feeReconciliationRequired,
      captureReviewRequired: captureBlocked || (ledger.captureReviewRequired === true &&
        !['paid', 'refunded', 'failed', 'expired'].includes(truth.status)) };
    if (['paid', 'refunded', 'disputed'].includes(truth.status)) patch.capturedPaymentId = truth.providerPaymentId;
    if (truth.providerFeeMinor != null && integer(truth.providerFeeMinor)) patch.providerFeeMinor = truth.providerFeeMinor;
    if (typeof truth.settlementStatus === 'string') patch.settlementStatus = truth.settlementStatus.slice(0, 80);
    const balances = order?.inventoryAccounting?.balances || ledger.inventoryBalances || {};
    const released = ledger.inventoryState === 'released';
    const release = !released && (['failed', 'expired'].includes(status) ||
      (refundedMinor === ledger.amountMinor && order && !['completed', 'delivered'].includes(order.status)));
    const reacquire = released && ['paid', 'partially_refunded'].includes(status);
    const couponReservation = ledger.couponReservation || null;
    const couponState = ledger.couponState || (couponReservation ? 'reserved' : null);
    const releaseCoupon = couponReservation && couponState === 'reserved' && ['failed', 'expired'].includes(status);
    const reacquireCoupon = couponReservation && couponState === 'released' && ['paid', 'partially_refunded'].includes(status);
    let couponRef; let coupon; let couponCount = 0; let couponCounterValid = true; let couponEligible = true;
    if (releaseCoupon || reacquireCoupon) {
      if (!validPaymentId(couponReservation.couponId) || couponReservation.quantity !== 1) {
        fail(409, 'payment_coupon_reservation_invalid', 'La reserva del cupón requiere revisión.');
      }
      couponRef = db.collection(`stores/${ledger.storeId}/coupons`).doc(couponReservation.couponId);
      const couponSnap = await transaction.get(couponRef);
      coupon = couponSnap.exists ? couponSnap.data() : null;
      couponCount = coupon?.usedCount ?? 0;
      couponCounterValid = integer(couponCount);
      const expiry = coupon?.expiresAt;
      const expiryMillis = expiry?.toMillis ? expiry.toMillis() : expiry?.toDate ? expiry.toDate().getTime()
        : typeof expiry === 'number' ? expiry : expiry ? new Date(expiry).getTime() : null;
      const maximum = coupon?.maxUses ?? 0;
      couponEligible = Boolean(coupon?.active) && couponCounterValid && integer(maximum) &&
        (!maximum || couponCount < maximum) && (!expiry || (Number.isFinite(expiryMillis) && expiryMillis > Date.now()));
    }
    const wanted = reacquire ? (ledger.releasedBalances || {}) : balances;
    const products = [];
    if (release || reacquire) {
      for (const [id, quantity] of Object.entries(wanted)) {
        if (!validPaymentId(id) || !Number.isSafeInteger(quantity) || quantity <= 0) {
          fail(409, 'payment_inventory_invalid', 'El inventario reservado requiere revisión.');
        }
        const ref = db.collection('products').doc(id);
        const snap = await transaction.get(ref);
        products.push({ ref, quantity, product: snap.exists ? snap.data() : null });
      }
    }
    const inventoryValid = products.every(({ product, quantity }) => product && product.storeId === ledger.storeId &&
      integer(product.stock) && (!reacquire || (product.stock >= quantity && product.available !== false)));
    const lateRecovery = reacquire || reacquireCoupon;
    const canRecover = inventoryValid && (!reacquireCoupon || couponEligible) && order && storeCanFulfil;
    const orderPatch = { paymentStatus: status, refundedMinor, updatedAt: timestamp() };
    if (release && !inventoryValid) {
      // Keep the reservation journal so an operator can reconcile removed products.
      patch.inventoryReviewRequired = true;
    } else if (release) {
      for (const { ref, product, quantity } of products) transaction.update(ref, { stock: product.stock + quantity, updatedAt: timestamp() });
      patch.inventoryState = 'released'; patch.releasedBalances = balances; patch.inventoryBalances = {};
      patch.inventoryReviewRequired = false;
      orderPatch.inventoryAccounting = { version: 1, balances: {} };
      orderPatch.inventoryRevision = (order?.inventoryRevision || 0) + 1;
      if (order && !['completed', 'delivered'].includes(order.status)) orderPatch.status = 'cancelled';
    } else if (reacquire && canRecover) {
      for (const { ref, product, quantity } of products) transaction.update(ref, { stock: product.stock - quantity, updatedAt: timestamp() });
      patch.inventoryState = 'reserved'; patch.inventoryBalances = wanted;
      patch.inventoryReviewRequired = false;
      orderPatch.inventoryAccounting = { version: 1, balances: wanted };
      orderPatch.inventoryRevision = (order.inventoryRevision || 0) + 1;
      orderPatch.status = 'pending';
    }
    if (releaseCoupon) {
      if (coupon && !couponCounterValid) {
        patch.couponReviewRequired = true;
      } else {
        if (coupon) transaction.update(couponRef, { usedCount: Math.max(0, couponCount - 1) });
        patch.couponState = 'released'; patch.couponReviewRequired = false;
      }
    } else if (reacquireCoupon && canRecover) {
      transaction.update(couponRef, { usedCount: couponCount + 1 });
      patch.couponState = 'consumed'; patch.couponReviewRequired = false;
    } else if (couponReservation && couponState === 'reserved' && ['paid', 'refunded', 'disputed'].includes(truth.status)) {
      // The original reservation already counted this use. Refunds after a paid
      // sale retain coupon usage, matching existing manual-order semantics.
      patch.couponState = 'consumed';
    }
    if (lateRecovery && !canRecover) {
      // Money arrived after reservation expiry and those goods are no longer
      // available. Persist a retryable full-refund intent before calling provider.
      const target = ledger.amountMinor;
      patch.status = 'refund_pending'; orderPatch.paymentStatus = 'refund_pending';
      patch.pendingRefund = { operationId: `late-${ledgerId}`, idempotencyKey: `late-${ledgerId}`,
        amountMinor: target - refundedMinor, targetRefundedMinor: target,
        targetFeeRefundedMinor: ledger.feeMinor,
        feeRefundMinor: ledger.feeMinor - (ledger.feeRefundedMinor || 0),
        requestedAt: Date.now(), reason: reacquireCoupon && !couponEligible ? 'coupon_unavailable' : 'stock_unavailable' };
    }
    if (!ledger.inventoryState && !release) {
      patch.inventoryState = 'reserved'; patch.inventoryBalances = balances;
    }
    if (refundedMinor === ledger.amountMinor && order && ['completed', 'delivered'].includes(order.status)) {
      patch.inventoryState = 'consumed';
    }
    transaction.update(ledgerRef, patch);
    if (order) transaction.update(orderRef, orderPatch);
    if (eventRef) transaction.set(eventRef, { provider: ledger.provider, eventId, ledgerId,
      appliedAt: timestamp(), status: patch.status });
    return publicState({ ...ledger, ...patch });
  });
}

// This exception is based on a server-owned proof that no provider request ever
// started, checked in the same transaction that releases stock. A timeout never
// sets creationAttempted back to false.
export async function expireUnsubmittedPayment(db, ledgerId) {
  const snapshot = await db.collection('paymentLedger').doc(ledgerId).get();
  if (!snapshot.exists) fail(404, 'payment_not_found', 'No encontramos el pago.');
  const ledger = snapshot.data();
  return applyPaymentTruth(db, ledgerId, { status: 'expired', ledgerId: ledger.orderId,
    accountId: ledger.accountId, amountMinor: ledger.amountMinor, feeMinor: ledger.feeMinor,
    currency: ledger.currency, refundedMinor: 0 }, { unsubmittedExpiry: true });
}

export async function reconcilePayment(db, ledgerId, options = {}) {
  let { ledger, connection } = await loadPayment(db, ledgerId);
  let truth;
  try {
    truth = await getProviderPayment({ provider: ledger.provider, connection, sessionId: ledger.sessionId,
      providerPaymentId: options.providerPaymentId || capturedReference(ledger) || undefined });
    validatePaymentTruth(ledger, truth);
  } catch (error) {
    const knownRisk = truth?.status === 'disputed' && truth.accountId === ledger.accountId && truth.ledgerId === ledger.orderId
      && truth.sessionId === ledger.sessionId && truth.providerPaymentId === capturedReference(ledger);
    const boundNotice = options.dispute && options.providerPaymentId && options.providerPaymentId === capturedReference(ledger)
      && providerReadUnavailable(error);
    if (ledger.provider === 'paypal' && (boundNotice || knownRisk)) {
      // A verified risk notification can stop fulfilment during a provider
      // outage. This preserves all existing money and inventory, claims no
      // capture/refund, and does not consume the event before a successful read.
      await applyPaymentTruth(db, ledgerId, { status: 'pending', ledgerId: ledger.orderId, accountId: ledger.accountId,
        currency: ledger.currency, amountMinor: ledger.amountMinor, feeMinor: ledger.feeMinor,
        refundedMinor: ledger.refundedMinor || 0, feeRefundedMinor: ledger.feeRefundedMinor || 0 }, { ...options, eventId: undefined, dispute: true });
    }
    throw error;
  }
  if (ledger.provider === 'paypal') {
    const disputeIds = [...new Set([options.disputeId,
      ...Object.values(ledger.paypalDisputes || {}).filter(value => value.status !== 'RESOLVED').map(value => value.id)].filter(Boolean))];
    if (disputeIds.length) {
      try {
        truth.disputes = [];
        for (const disputeId of disputeIds) truth.disputes.push(await getProviderDispute({ provider: ledger.provider, connection,
          disputeId, providerPaymentId: truth.providerPaymentId || capturedReference(ledger), amountMinor: ledger.amountMinor, currency: ledger.currency }));
        options = { ...options, dispute: false };
      } catch (error) {
        const knownDispute = !options.disputeId || Object.hasOwn(ledger.paypalDisputes || {}, options.disputeId);
        if (providerReadUnavailable(error) && (knownDispute || options.providerPaymentId === truth.providerPaymentId)) {
          await applyPaymentTruth(db, ledgerId, truth, { ...options, eventId: undefined, dispute: true });
        }
        throw error;
      }
    }
  }
  if (truth.status === 'approved') {
    const store = await db.collection('stores').doc(ledger.storeId).get();
    const order = await db.collection('orders').doc(ledger.orderId).get();
    const reserved = (ledger.inventoryState === 'reserved' || !ledger.inventoryState) &&
      order.exists && order.data().inventoryAccounting?.version === 1;
    if (!store.exists || !isStoreActive(store.data()) || !isStorePublished(store.data()) ||
        !reserved || !['creating', 'pending'].includes(ledger.status)) {
      // Approval is not a charge. Do not capture an abandoned/deleted order and
      // then refund it merely to reconcile a late approval notification.
      return applyPaymentTruth(db, ledgerId, truth, { ...options, captureBlocked: true });
    }
    await captureProviderPayment({ provider: ledger.provider, connection, sessionId: ledger.sessionId,
      idempotencyKey: `capture-${ledgerId}` });
    truth = await getProviderPayment({ provider: ledger.provider, connection, sessionId: ledger.sessionId,
      providerPaymentId: truth.providerPaymentId || ledger.providerPaymentId });
  }
  let result = await applyPaymentTruth(db, ledgerId, truth, options);
  // Server-mediated GA4 `purchase` (2026-11 growth sprint): emitted exactly
  // when this reconcile observed the FIRST captured-money transition of the
  // ledger (the pre-read status was non-captured and the committed state is
  // captured). Later refund/dispute reads re-enter with an already-captured
  // ledger and never re-emit. Best-effort by contract: analytics can never
  // fail payment reconciliation.
  try {
    if (!capturedStates.has(ledger.status) && capturedStates.has(result.status)) {
      await emitGa4Purchase({
        orderId: ledger.orderId,
        orderNumber: ledger.orderNumber,
        amountMinor: ledger.amountMinor,
        currency: ledger.currency
      });
    }
  } catch (analyticsError) {
    console.warn('[payment-state] ga4 purchase emission failed:', analyticsError?.message);
  }
  ({ ledger } = await loadPayment(db, ledgerId));
  if (ledger.pendingRefund && options.processRefund !== false && ledger.status !== 'disputed') {
    if (ledger.pendingRefund.terminalFailure) fail(409, 'payment_refund_failed', 'El proveedor canceló o rechazó este reembolso. Revisa el recibo antes de solicitar otro.');
    const leaseRef = db.collection('paymentLedger').doc(ledgerId);
    const leaseToken = randomUUID();
    const leasedLedger = await db.runTransaction(async transaction => {
      const latest = (await transaction.get(leaseRef)).data();
      if (!latest.pendingRefund || latest.pendingRefund.terminalFailure || latest.status === 'disputed' || latest.refundLeaseUntil > Date.now()) return null;
      transaction.update(leaseRef, { refundLeaseToken: leaseToken, refundLeaseUntil: Date.now() + 120000 });
      return latest;
    });
    if (!leasedLedger) return result;
    ledger = leasedLedger;
    try {
    const pending = ledger.pendingRefund;
    const refunded = ledger.refundedMinor || 0;
    const baseline = pending.targetRefundedMinor - pending.amountMinor;
    // A separate provider-dashboard refund may arrive while this intent is
    // pending. An intermediate cumulative amount is not proof of our receipt;
    // replaying the original principal could exceed this intent's target.
    if (refunded > baseline && refunded < pending.targetRefundedMinor) {
      fail(409, 'payment_refund_manual_review', 'El importe reembolsado cambió durante esta solicitud. Revisa los recibos del proveedor antes de volver a reembolsar capital o comisión.');
    }
    const response = await refundProviderPayment({ provider: ledger.provider, connection,
      providerPaymentId: ledger.providerPaymentId, amountMinor: pending.amountMinor,
      feeRefundMinor: pending.feeRefundMinor, idempotencyKey: pending.idempotencyKey,
      feeRefundTargetMinor: pending.targetFeeRefundedMinor,
      skipPrincipal: (ledger.refundedMinor || 0) >= pending.targetRefundedMinor,
      providerRefundId: pending.providerRefundId || undefined, requestedAt: pending.requestedAt });
    if (!response?.id || !['pending', 'succeeded', 'failed'].includes(response.status) || response.amountMinor !== pending.amountMinor) {
      fail(502, 'refund_response_invalid', 'El proveedor no confirmó la solicitud de reembolso.');
    }
    await db.runTransaction(async transaction => {
      const ref = db.collection('paymentLedger').doc(ledgerId);
      const latest = (await transaction.get(ref)).data();
      if (latest.pendingRefund?.operationId === pending.operationId) {
        transaction.update(ref, { pendingRefund: { ...latest.pendingRefund, providerRefundId: response.id,
          providerSucceeded: response.status === 'succeeded',
          ...(response.status === 'failed' ? { terminalFailure: response.providerStatus || 'FAILED' } : {}),
          feeManagedUnverified: response.feeRefundStatus === 'provider_managed_unverified' }, updatedAt: timestamp() });
      }
    });
    if (response.status === 'failed') fail(409, 'payment_refund_failed', 'El proveedor canceló o rechazó este reembolso. Revisa el recibo antes de solicitar otro.');
    // A transport timeout does not mean refund failure. The persisted intent is
    // retried with the same provider idempotency key until truth confirms it.
    const after = await getProviderPayment({ provider: ledger.provider, connection,
      sessionId: ledger.sessionId, providerPaymentId: ledger.providerPaymentId });
    result = await applyPaymentTruth(db, ledgerId, after);
    } catch (error) {
      await db.runTransaction(async transaction => {
        const latest = (await transaction.get(leaseRef)).data();
        if (latest.refundLeaseToken === leaseToken) transaction.update(leaseRef, {
          lastReconcileError: String(error.code || 'refund_provider_unavailable').slice(0, 100),
          ...(error.code === 'payment_fee_refund_manual_review' ? { feeReconciliationRequired: true } : {}),
          updatedAt: timestamp()
        });
      });
      throw error;
    } finally {
      await db.runTransaction(async transaction => {
        const latest = (await transaction.get(leaseRef)).data();
        if (latest.refundLeaseToken === leaseToken) transaction.update(leaseRef, { refundLeaseUntil: 0 });
      });
    }
  }
  // Merchant/buyer notifications for the captured-money transition live on
  // this side: the checkout handler returns before the payment clears, so
  // the first reconcile that observes `paid` owns the alert (exactly once —
  // notifyPaidOrder claims a flag on the order). Webhook callers pass the
  // request so the buyer email limiter works; cron callers pass none and the
  // email is skipped while Telegram/push still fire.
  try {
    await notifyPaidOrder(db, ledger.orderId, { emailRequest: options.emailRequest || null });
  } catch (notifyError) {
    console.warn('[payment-state] capture notification failed:', notifyError?.message);
  }
  return result;
}

export async function requestPaymentRefund(db, user, { orderId, amountMinor, operationKey }) {
  if (!validPaymentId(orderId) || !validPaymentId(operationKey) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    fail(400, 'invalid_refund', 'Indica un importe de reembolso válido en centavos.');
  }
  // Authorization precedes even provider lookup/capture or reconciliation.
  const initial = await db.collection('paymentLedger').doc(orderId).get();
  if (!initial.exists) fail(404, 'payment_not_found', 'No encontramos el pago.');
  const initialLedger = initial.data();
  const store = await db.collection('stores').doc(initialLedger.storeId).get();
  if (!user?.uid || !store.exists || (user.admin !== true &&
      (initialLedger.ownerId !== user.uid || store.data().userId !== user.uid))) {
    fail(403, 'payment_forbidden', 'No tienes permiso para reembolsar este pago.');
  }
  const operationId = digest(`${user.uid}:${orderId}:${operationKey}`);
  const operationRef = db.collection('paymentRefunds').doc(operationId);
  const ledgerRef = db.collection('paymentLedger').doc(orderId);
  // Reconcile provider-side refunds before calculating cumulative rounding.
  await reconcilePayment(db, orderId, { processRefund: false });
  const reservation = await db.runTransaction(async transaction => {
    const [ledgerSnap, operationSnap] = await Promise.all([transaction.get(ledgerRef), transaction.get(operationRef)]);
    const ledger = ledgerSnap.data();
    if (operationSnap.exists) {
      if (operationSnap.data().amountMinor !== amountMinor) fail(409, 'refund_operation_conflict', 'Esta solicitud ya se usó con otro importe.');
      return;
    }
    if (ledger.pendingRefund) fail(409, 'refund_in_progress', 'Espera a que termine el reembolso anterior.');
    if (!['paid', 'partially_refunded'].includes(ledger.status)) fail(409, 'payment_not_refundable', 'Este pago no permite un reembolso ahora.');
    const priorExpectedFee = Math.round(ledger.feeMinor * (ledger.refundedMinor || 0) / ledger.amountMinor);
    if (ledger.provider !== 'mercadopago' && (ledger.feeRefundedMinor || 0) < priorExpectedFee) {
      transaction.update(ledgerRef, { feeReconciliationRequired: true, lastReconcileError: 'payment_fee_refund_manual_review', updatedAt: timestamp() });
      return { manualReview: true };
    }
    const targetRefundedMinor = (ledger.refundedMinor || 0) + amountMinor;
    if (targetRefundedMinor > ledger.amountMinor) fail(400, 'refund_amount_exceeded', 'El importe supera el saldo que se puede reembolsar.');
    const targetFee = targetRefundedMinor === ledger.amountMinor ? ledger.feeMinor :
      Math.round(ledger.feeMinor * targetRefundedMinor / ledger.amountMinor);
    const pendingRefund = { operationId, idempotencyKey: `refund-${operationId}`,
      amountMinor, targetRefundedMinor,
      targetFeeRefundedMinor: targetFee,
      feeRefundMinor: Math.max(0, targetFee - (ledger.provider === 'mercadopago'
        ? Math.max(ledger.feeRefundedMinor || 0, priorExpectedFee) : (ledger.feeRefundedMinor || 0))),
      requestedAt: Date.now(), reason: 'merchant' };
    const orderRef = db.collection('orders').doc(orderId);
    const orderSnap = await transaction.get(orderRef);
    transaction.set(operationRef, { ledgerId: orderId, ownerId: user.uid, amountMinor, targetRefundedMinor,
      feeRefundMinor: pendingRefund.feeRefundMinor, createdAt: timestamp() });
    transaction.update(ledgerRef, { pendingRefund, status: 'refund_pending', updatedAt: timestamp(), reconcileAfter: Date.now() });
    if (orderSnap.exists) transaction.update(orderRef, { paymentStatus: 'refund_pending', updatedAt: timestamp() });
  });
  if (reservation?.manualReview) fail(409, 'payment_fee_refund_manual_review',
    'El proveedor ya reembolsó parte de la venta sin verificar su comisión. Reconcilia esa devolución antes de solicitar otro reembolso.');
  return reconcilePayment(db, orderId);
}
