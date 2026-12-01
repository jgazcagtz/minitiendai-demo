// GET /api/notifications/health — owner-scoped notification channel health.
//
// notification_failures was write-only (2026-11 audit): senders recorded
// misses and nothing ever read them. This gives each owner a 7-day failure
// summary for THEIR stores so the dashboard can show an honest indicator.
// Admin SDK queries keep the collection server-side (rules never opened).
import { handleCors, checkRateLimit, verifyAuth, getRequestId, sendError, sendOk } from '../lib/auth-middleware.js';
import { getFirestoreDb } from '../lib/firebase-admin.js';

const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export default async function handler(req, res) {
    if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
    const requestId = getRequestId(req, res);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (req.method !== 'GET') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }
    const user = await verifyAuth(req, res, { required: false });
    if (!user) return; // verifyAuth answered
    if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user, failClosed: true }))) return;

    try {
        const db = getFirestoreDb();
        const owned = await db.collection('stores').where('userId', '==', user.uid).limit(25).get();
        const storeIds = owned.docs.map(doc => doc.id);
        if (storeIds.length === 0) {
            return sendOk(res, { health: { total: 0, byType: {}, latestAt: null } });
        }

        const since = new Date(Date.now() - WINDOW_MS);
        const byType = {};
        let total = 0;
        let latestAt = null;
        // Single-field createdAt range (automatic index — no new composite
        // indexes): failure volume is tiny, so filter ownership in memory.
        const snap = await db.collection('notification_failures')
            .where('createdAt', '>=', since)
            .limit(500)
            .get();
        snap.forEach(doc => {
            const data = doc.data() || {};
            if (!storeIds.includes(data.storeId)) return;
            const type = data.type || 'unknown';
            byType[type] = (byType[type] || 0) + 1;
            total++;
            const at = data.createdAt?.toDate?.() || null;
            if (at && (!latestAt || at > latestAt)) latestAt = at;
        });
        return sendOk(res, { health: { total, byType, latestAt: latestAt ? latestAt.toISOString() : null } });
    } catch (error) {
        console.error('[notifications/health]', { requestId, message: error?.message });
        return sendError(res, { status: 500, code: 'health_query_failed', message: 'Could not load notification health.', requestId });
    }
}
