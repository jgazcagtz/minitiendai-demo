// POST /api/auth/ticket
//
// Mints a one-time, 90-second session ticket so a visitor signed in on the
// marketing origin (minitiendai.com) can hand the session to
// app.minitiendai.com. Firebase Auth stores sessions per-origin, so the
// cross-origin hop needs a server-brokered handoff: the raw ticket is
// returned once and never stored — Firestore keeps only its SHA-256 digest
// bound to the authenticated uid. The ticket is redeemed (and consumed) by
// POST /api/auth/redeem, which returns a short-lived custom token.

import crypto from 'crypto';

import {
    handleCors,
    checkCsrf,
    checkRateLimit,
    verifyAuth,
    getRequestId,
    sendError,
    sendOk,
    FieldValue,
    getFirestoreDb
} from '../lib/auth-middleware.js';

const TICKET_TTL_MS = 90 * 1000;
const TICKET_COLLECTION = 'auth_tickets';
// Tickets are tiny and short-lived; each mint opportunistically sweeps a
// bounded batch of expired docs so the collection never grows unbounded
// without needing a Firestore TTL policy.
const CLEANUP_BATCH_LIMIT = 25;

function nowMillis() {
    return Date.now();
}

async function sweepExpiredTickets(db) {
    try {
        const expired = await db.collection(TICKET_COLLECTION)
            .where('expiresAt', '<', new Date(nowMillis() - 60 * 1000))
            .limit(CLEANUP_BATCH_LIMIT)
            .get();
        if (expired.empty) return;
        const batch = db.batch();
        expired.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
    } catch (error) {
        // Sweeping is housekeeping; a failure must never block a handoff.
        console.warn('[auth/ticket] expired sweep skipped:', error?.message || error);
    }
}

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (!checkCsrf(req, res)) return;
    const requestId = getRequestId(req, res);

    if (req.method !== 'POST') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    const user = await verifyAuth(req, res, { required: true });
    if (!user) return;
    if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;

    const ticket = crypto.randomBytes(32).toString('base64url');
    const ticketHash = crypto.createHash('sha256').update(ticket).digest('hex');
    const db = getFirestoreDb();

    try {
        await db.collection(TICKET_COLLECTION).doc(ticketHash).set({
            uid: user.uid,
            used: false,
            createdAt: FieldValue.serverTimestamp(),
            expiresAt: new Date(nowMillis() + TICKET_TTL_MS)
        });
    } catch (error) {
        console.error('[auth/ticket] mint failed:', error?.message || error);
        return sendError(res, { status: 500, code: 'ticket_mint_failed', message: 'Could not start the session handoff', requestId });
    }

    void sweepExpiredTickets(db);

    return sendOk(res, { ticket, expiresInMs: TICKET_TTL_MS });
}
