// POST /api/push/unsubscribe
//
// Removes FCM web-push tokens for the authenticated user.
// Body: { token: string } removes one device, { all: true } removes every
// device registered for the user (used when notifications are turned off).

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
import { isValidFcmToken, removePushTokens } from '../lib/push.js';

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

    const body = req.body || {};
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const removeAll = body.all === true;
    if (!removeAll && !isValidFcmToken(token)) {
        return sendError(res, { status: 400, code: 'invalid_token', message: 'Invalid push token', requestId });
    }

    try {
        const removed = await removePushTokens(getFirestoreDb(), removeAll ? { uid: user.uid } : { token, uid: user.uid });
        return sendOk(res, { removed });
    } catch (error) {
        if (error.code === 'push_token_not_owned') {
            // Audit B7: one account cannot unsubscribe another account's device.
            return sendError(res, { status: 403, code: error.code, message: 'This device belongs to another account.', requestId });
        }
        console.error('[push/unsubscribe] failed:', error.message);
        return sendError(res, { status: 500, code: 'push_unsubscribe_failed', message: 'Could not remove push token', requestId });
    }
}
