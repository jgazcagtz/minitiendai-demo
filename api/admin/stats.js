import { AggregateField } from 'firebase-admin/firestore';
import {
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';
import { PUBLICATION_STATUS } from '../lib/store-publication.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function percentage(part, total) {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

async function count(query) {
  const snapshot = await query.count().get();
  return Math.max(0, safeNumber(snapshot.data().count));
}

export async function countPublishedStores(stores) {
  const selectedFields = ['publicationStatus'];
  const [canonicalCount, deployedSnapshot, publishedSnapshot] = await Promise.all([
    count(stores.where('publicationStatus', '==', PUBLICATION_STATUS.PUBLISHED)),
    stores.where('deployed', '==', true).select(...selectedFields).get(),
    stores.where('published', '==', true).select(...selectedFields).get()
  ]);

  // Legacy booleans remain readable only while the canonical status is absent.
  // Deduplicate docs that carry both legacy flags and fail closed when a stale
  // boolean conflicts with a canonical draft.
  const legacyPublishedIds = new Set();
  for (const snapshot of [deployedSnapshot, publishedSnapshot]) {
    snapshot.forEach((document) => {
      const data = document.data() || {};
      if (!Object.prototype.hasOwnProperty.call(data, 'publicationStatus')) {
        legacyPublishedIds.add(document.id);
      }
    });
  }
  return canonicalCount + legacyPublishedIds.size;
}

export async function collectAdminStats(db, now = new Date()) {
  const weekStart = new Date(now.getTime() - WEEK_MS);
  const users = db.collection('users');
  const stores = db.collection('stores');
  const products = db.collection('products');
  const orders = db.collection('orders');
  const completedPayments = db.collection('payments').where('status', '==', 'completed');

  const [
    totalUsers,
    totalStores,
    totalProducts,
    totalOrders,
    newUsersThisWeek,
    newStoresThisWeek,
    usersWithStores,
    aiUsers,
    deployedStores,
    paymentSnapshot
  ] = await Promise.all([
    count(users),
    count(stores),
    count(products),
    count(orders),
    count(users.where('createdAt', '>=', weekStart)),
    count(stores.where('createdAt', '>=', weekStart)),
    count(users.where('storeCount', '>', 0)),
    count(users.where('aiFeatureUsed', '==', true)),
    countPublishedStores(stores),
    completedPayments.aggregate({
      completedPayments: AggregateField.count(),
      totalRevenue: AggregateField.sum('amount')
    }).get()
  ]);

  const paymentData = paymentSnapshot.data();
  const completedPaymentCount = Math.max(0, safeNumber(paymentData.completedPayments));
  const totalRevenue = Math.round(safeNumber(paymentData.totalRevenue) * 100) / 100;

  // Notification channel health (retention 2026-11): failures are written by
  // every sender but nothing read them. Count by type for the last 7 days —
  // bounded scan; the failure volume is naturally low. The scan is capped, so
  // hitting the limit means the summary is a sample, not the whole week:
  // sampled:true keeps the report honest instead of exhaustive-looking.
  const NOTIFICATION_FAILURE_SCAN_LIMIT = 500;
  const failuresByType = {};
  let failuresSampled = false;
  try {
    const failureSnap = await db.collection('notification_failures')
      .where('createdAt', '>=', weekStart)
      .limit(NOTIFICATION_FAILURE_SCAN_LIMIT)
      .get();
    failuresSampled = Number(failureSnap.size) >= NOTIFICATION_FAILURE_SCAN_LIMIT;
    failureSnap.forEach(doc => {
      const type = doc.data()?.type || 'unknown';
      failuresByType[type] = (failuresByType[type] || 0) + 1;
    });
  } catch (error) {
    console.warn('[admin/stats] notification failure summary failed:', error?.message);
  }

  return {
    totals: {
      users: totalUsers,
      stores: totalStores,
      products: totalProducts,
      orders: totalOrders,
      completedPayments: completedPaymentCount,
      revenue: totalRevenue
    },
    trends: {
      newUsersThisWeek,
      newStoresThisWeek
    },
    analytics: {
      usersWithStores,
      conversionRate: percentage(usersWithStores, totalUsers),
      deployedStores,
      aiUsers,
      aiUsage: percentage(aiUsers, totalUsers),
      newRegistrations: newUsersThisWeek
    },
    // Read-only observability: which notification channel is failing and how
    // often (telegram / push / email, last 7 days). sampled:true warns that
    // the bounded scan hit its cap and the counts are a subset.
    notifications: {
      failuresLast7d: failuresByType,
      failuresTotal: Object.values(failuresByType).reduce((sum, value) => sum + value, 0),
      ...(failuresSampled ? { sampled: true } : {})
    },
    generatedAt: now.toISOString()
  };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  const requestId = getRequestId(req, res);

  if (req.method !== 'GET') {
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (user.admin !== true) {
    return sendError(res, {
      status: 403,
      code: 'admin_required',
      message: 'Administrator access required',
      requestId
    });
  }

  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;

  try {
    const stats = await collectAdminStats(getFirestoreDb());
    res.setHeader('Cache-Control', 'private, no-store');
    return sendOk(res, { stats });
  } catch (error) {
    console.error('[admin/stats]', { requestId, message: error.message });
    return sendError(res, {
      status: 500,
      code: 'admin_stats_failed',
      message: 'Could not load administration statistics',
      requestId
    });
  }
}
