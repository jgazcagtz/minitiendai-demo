// POST /api/auth/redeem
//
// Redeems a one-time session ticket minted by POST /api/auth/ticket and
// returns a short-lived Firebase custom token the caller signs in with on
// app.minitiendai.com. Unauthenticated by design: the ticket itself is the
// 256-bit bearer secret, stored only as a SHA-256 digest. Atomic redeem —
// a ticket can be consumed exactly once before its 90s expiry; reused,
// expired, and unknown tickets all answer with the same generic 404 so the
// endpoint never reveals which state a guess landed on.

import crypto from 'crypto';

import {
    handleCors,
    checkCsrf,
    checkRateLimit,
    getRequestId,
    sendError,
    sendOk,
    FieldValue,
    getFirebaseAuth,
    getFirestoreDb
} from '../lib/auth-middleware.js';

const TICKET_COLLECTION = 'auth_tickets';
const TICKET_PATTERN = /^[A-Za-z0-9_-]{40,120}$/;

const TICKET_NOT_FOUND = { status: 404, code: 'ticket_not_found', message: 'This sign-in link expired. Start again from the site.' };

function ticketMillis(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (!checkCsrf(req, res)) return;
    const requestId = getRequestId(req, res);

    if (req.method !== 'POST') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    // No session exists on the app origin yet — the limit is per-IP.
    if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000 }))) return;

    const ticket = typeof req.body?.ticket === 'string' ? req.body.ticket.trim() : '';
    if (!TICKET_PATTERN.test(ticket)) {
        return sendError(res, { status: 400, code: 'invalid_ticket', message: 'Invalid ticket', requestId });
    }

    const ticketHash = crypto.createHash('sha256').update(ticket).digest('hex');
    const db = getFirestoreDb();
    const ref = db.collection(TICKET_COLLECTION).doc(ticketHash);

    let uid;
    try {
        uid = await db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(ref);
            if (!snapshot.exists) return null;
            const data = snapshot.data() || {};
            const expiresAt = ticketMillis(data.expiresAt);
            if (data.used === true || expiresAt <= 0 || Date.now() >= expiresAt) {
                transaction.delete(ref);
                return null;
            }
            if (typeof data.uid !== 'string' || !data.uid) return null;
            transaction.update(ref, {
                used: true,
                usedAt: FieldValue.serverTimestamp()
            });
            return data.uid;
        });
    } catch (error) {
        console.error('[auth/redeem] transaction failed:', error?.message || error);
        return sendError(res, { status: 500, code: 'redeem_failed', message: 'Could not complete the sign-in handoff', requestId });
    }

    if (!uid) {
        return sendError(res, { status: 404, code: 'ticket_not_found', message: TICKET_NOT_FOUND.message, requestId });
    }

    try {
        // The claim marks the session as handed off across origins; it grants
        // no privilege and keeps server-side audits able to tell handoff
        // sessions from direct sign-ins.
        const customToken = await getFirebaseAuth().createCustomToken(uid, { sessionHandoff: true });
        return sendOk(res, { customToken });
    } catch (error) {
        console.error('[auth/redeem] custom token failed:', error?.message || error);
        return sendError(res, { status: 500, code: 'redeem_failed', message: 'Could not complete the sign-in handoff', requestId });
    }
}
