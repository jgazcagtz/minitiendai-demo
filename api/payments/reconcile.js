import { timingSafeEqual } from 'node:crypto';
import { getFirestoreDb, FieldValue } from '../lib/firebase-admin.js';
import { reconcilePayment, expireUnsubmittedPayment } from '../lib/payment-state.js';
import { ensurePaymentSession } from '../lib/payment-checkout.js';
import { reconcileNotificationClaims } from '../lib/order-notifications.js';

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  const expected = secret ? Buffer.from(`Bearer ${secret}`) : null;
  const actual = Buffer.from(typeof req.headers?.authorization === 'string' ? req.headers.authorization : '');
  return expected && expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function reconcileBatch(db, { maximum = 30, timeBudgetMs = 45000 } = {}) {
  const started = Date.now();
  const groups = [
    { statuses: ['creating', 'creation_retry', 'pending', 'refund_pending'], limit: Math.min(maximum, 20) },
    { statuses: ['paid', 'partially_refunded', 'disputed', 'expired', 'failed'], limit: Math.min(maximum, 10) }
  ];
  const counts = { inspected: 0, reconciled: 0, retrying: 0, deferred: 0, notificationClaimsLost: 0 };
  const inspectedOrderIds = [];
  for (const group of groups) {
    const snapshot = await db.collection('paymentLedger').where('status', 'in', group.statuses)
      .orderBy('updatedAt', 'asc').limit(group.limit).get();
    for (const document of snapshot.docs) {
      if (Date.now() - started > timeBudgetMs || counts.inspected >= maximum) { counts.deferred++; continue; }
      counts.inspected++;
      try {
        const ledger = document.data();
        if (ledger.orderId) inspectedOrderIds.push(ledger.orderId);
        if (['creating', 'creation_retry'].includes(ledger.status)) {
          if (ledger.creationAttempted === false && !ledger.sessionId && Number(ledger.expiresAt) <= Date.now()) {
            await expireUnsubmittedPayment(db, document.id);
            counts.reconciled++;
            continue;
          }
          await ensurePaymentSession(db, document.id, { reconciliation: true });
        }
        await reconcilePayment(db, document.id);
        counts.reconciled++;
      } catch (error) {
        counts.retrying++;
        // Rotate failed records without changing financial or inventory truth.
        // Otherwise one provider outage could starve all later pending payments.
        await document.ref.update({ lastReconcileError: String(error.code || 'provider_unavailable').slice(0, 100),
          updatedAt: FieldValue.serverTimestamp() });
        console.error('[payment-reconcile]', { ledgerId: document.id, code: error.code || 'provider_unavailable' });
      }
    }
  }
  // Claim-lost sweep (W2-5): an order whose notification round was claimed
  // (notificationsAttemptedAt) but whose send never resolved for >10 minutes
  // gets one notification_failures record instead of silently losing the
  // merchant/buyer alert. Never throws into the batch result.
  try {
    counts.notificationClaimsLost = await reconcileNotificationClaims(db, inspectedOrderIds);
  } catch (error) {
    console.error('[payment-reconcile] notification claim sweep failed:', { code: error?.code || error?.message });
  }
  return counts;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false });
  if (!authorized(req)) return res.status(401).json({ ok: false, code: 'unauthorized' });
  try {
    return res.status(200).json({ ok: true, ...(await reconcileBatch(getFirestoreDb())) });
  } catch (error) {
    console.error('[payment-reconcile-batch]', { code: error.code || 'batch_failed' });
    return res.status(500).json({ ok: false, code: 'reconciliation_failed' });
  }
}
