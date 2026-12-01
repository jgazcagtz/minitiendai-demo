// POST /api/push/subscribe
//
// Registers (or refreshes) an FCM web-push token for the authenticated user.
// Tokens are stored server-side only; Firestore rules forbid client writes to
// `fcmTokens`. The browser token is a credential tied to this origin's VAPID
// key — it can only be used to push to this project, but we still validate
// shape and rate-limit per user to keep the collection clean.

import {
    handleCors,
    checkCsrf,
    checkRateLimit,
    verifyAuth,
    getRequestId,
    sendError,
    sendOk,
    getFirestoreDb
} from '../lib/auth-middleware.js';
import { isValidFcmToken, registerPushToken } from '../lib/push.js';

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (!checkCsrf(req, res)) return;
    const requestId = getRequestId(req, res);

    if (req.method !== 'POST') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    const user = await verifyAuth(req, res, { required: true });
    if (!user) return;
    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, user }))) return;

    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!isValidFcmToken(token)) {
        return sendError(res, { status: 400, code: 'invalid_token', message: 'Invalid push token', requestId });
    }

    try {
        const status = await registerPushToken(getFirestoreDb(), {
            uid: user.uid,
            token,
            userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : ''
        });
        return sendOk(res, { status });
    } catch (error) {
        if (error.code === 'push_token_bound_elsewhere') {
            // Audit B7: the device token belongs to another account — the
            // previous owner must unsubscribe it before it can follow this one.
            return sendError(res, { status: 409, code: error.code, message: 'This browser already follows another account. Turn notifications off on that account first.', requestId });
        }
        console.error('[push/subscribe] failed:', error.message);
        return sendError(res, { status: 500, code: 'push_subscribe_failed', message: 'Could not register push token', requestId });
    }
}
