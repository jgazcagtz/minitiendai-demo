// Vercel Serverless Function — Premium store insights (W11).
//
// Merchant-facing analytics from Firestore truth only (orders + the payment
// ledger): 30-day order funnel, paid revenue (ledger-verified), revenue by
// channel, star product and buyer cohorts. No GA4 client calls, no inferred
// revenue: a paid figure exists only when a webhook-verified ledger row
// exists. Premium-gated with requirePremiumStore (binds ownership).
import {
  checkRateLimit, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth
} from '../lib/auth-middleware.js';
import { requirePremiumStore } from '../lib/premium.js';

export const INSIGHTS_WINDOW_DAYS = 30;
export const INSIGHTS_ORDERS_SCAN_LIMIT = 500;
export const INSIGHTS_LEDGER_SCAN_LIMIT = 500;

function createdAtMillis(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    return Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
}

export function computeInsights({ orders = [], ledger = [], now = Date.now(), views = 0 } = {}) {
    const start = now - INSIGHTS_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const inWindow = (value) => {
        const millis = createdAtMillis(value);
        return millis >= start && millis <= now;
    };

    const windowOrders = orders.filter(order => inWindow(order.createdAt));
    const statusCounts = { pending: 0, processing: 0, completed: 0, cancelled: 0 };
    for (const order of windowOrders) {
        const status = String(order.status || 'pending');
        statusCounts[status] = (statusCounts[status] || 0) + 1;
    }

    const channelTotals = {};
    const productTotals = new Map();
    const buyerCounts = new Map();
    let orderRevenue = 0;
    for (const order of windowOrders) {
        if (order.status === 'cancelled') continue;
        const total = Number(order.total) || 0;
        orderRevenue += total;
        const channel = String(order.paymentMethod || 'whatsapp');
        channelTotals[channel] = (channelTotals[channel] || 0) + total;
        for (const item of Array.isArray(order.items) ? order.items : []) {
            const name = String(item?.name || '').trim();
            if (!name) continue;
            const qty = Number(item?.quantity) || 0;
            productTotals.set(name, (productTotals.get(name) || 0) + qty);
        }
        const buyerKey = String(order.customerPhone || order.customerEmail || '').trim().toLowerCase();
        if (buyerKey) buyerCounts.set(buyerKey, (buyerCounts.get(buyerKey) || 0) + 1);
    }

    // Ledger-verified paid revenue: exists only where a webhook-verified
    // paymentLedger row is in a captured state (same contract as the GA4
    // purchase emission and the dashboard's paidRevenue card).
    const paidRevenueMinor = (Array.isArray(ledger) ? ledger : [])
        .filter(row => inWindow(row.createdAt) && row.status === 'paid' && !Number.isNaN(Number(row.amountMinor)))
        .reduce((sum, row) => sum + Number(row.amountMinor), 0);

    const buyers = buyerCounts.size;
    const repeatBuyers = [...buyerCounts.values()].filter(count => count >= 2).length;
    const topProduct = [...productTotals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;

    return {
        window: { days: INSIGHTS_WINDOW_DAYS },
        funnel: {
            orders: windowOrders.length,
            ...statusCounts,
            paid: windowOrders.filter(order => order.paymentStatus === 'paid').length
        },
        revenue: {
            orderRevenue,
            paidRevenueMinor,
            currency: String(windowOrders[0]?.currency || 'MXN'),
            byChannel: channelTotals
        },
        starProduct: topProduct,
        cohorts: {
            buyers,
            repeatBuyers,
            repeatRate: buyers ? Math.round((repeatBuyers / buyers) * 100) : 0,
            firstTimeBuyers: buyers - repeatBuyers
        },
        views: Number(views) || 0
    };
}

export default async function handler(req, res) {
    if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
    const requestId = getRequestId(req, res);
    if (req.method !== 'GET') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }
    const user = await verifyAuth(req, res, { required: true });
    if (!user) return;
    if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;

    const storeId = String(new URL(req.url || '/api/stores/insights', 'https://minitiendai.com').searchParams.get('storeId') || '');
    const db = getFirestoreDb();
    const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db });
    if (!gate) return;

    // Newest first on the EXISTING composite indexes (storeId ASC, createdAt
    // DESC). The window is the last 30 days, so an unordered scan would hand
    // back an arbitrary subset for a store with more lifetime rows than the
    // limit, and a silently incomplete funnel.
    const [ordersSnap, ledgerSnap, storeSnap] = await Promise.all([
        db.collection('orders').where('storeId', '==', storeId)
            .orderBy('createdAt', 'desc').limit(INSIGHTS_ORDERS_SCAN_LIMIT).get(),
        db.collection('paymentLedger').where('storeId', '==', storeId)
            .orderBy('createdAt', 'desc').limit(INSIGHTS_LEDGER_SCAN_LIMIT).get(),
        db.collection('stores').doc(storeId).get()
    ]);
    const insights = computeInsights({
        orders: ordersSnap.docs.map(doc => ({ ...doc.data(), id: doc.id })),
        ledger: ledgerSnap.docs.map(doc => doc.data() || {}),
        now: Date.now(),
        views: storeSnap.exists ? storeSnap.data()?.views : 0
    });
    return sendOk(res, { insights });
}
