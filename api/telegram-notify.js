/**
 * Telegram notification API for authenticated dashboard actions
 * (test message and order status change).
 *
 * New-order notifications are emitted server-side by /api/create-order using the
 * same shared helpers — this endpoint is NOT used by the customer checkout flow
 * and therefore still requires authentication.
 */

import { handleCors, checkCsrf, checkRateLimit, verifyAuth, getFirestoreDb, getRequestId, sendError, sendOk } from './lib/auth-middleware.js';
import {
    formatNewOrderMessage,
    formatOrderStatusMessage,
    formatTestMessage,
    sendTelegramMessage
} from './lib/telegram.js';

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

    const { type, data, storeId } = req.body || {};

    if (!type || !data) {
        return sendError(res, { status: 400, code: 'bad_request', message: 'Missing required fields: type, data', requestId });
    }

    if (!storeId || typeof storeId !== 'string') {
        return sendError(res, { status: 400, code: 'bad_request', message: 'storeId is required', requestId });
    }

    const db = getFirestoreDb();
    let storeSnap;
    try {
        storeSnap = await db.collection('stores').doc(storeId).get();
    } catch (err) {
        console.error('[telegram-notify] store fetch error:', err.message);
        return sendError(res, { status: 500, code: 'store_lookup_failed', message: 'Could not verify store', requestId });
    }

    if (!storeSnap.exists) {
        return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }

    const store = storeSnap.data() || {};
    if (store.userId !== user.uid) {
        return sendError(res, { status: 403, code: 'forbidden', message: 'You do not own this store', requestId });
    }

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = typeof store.telegramChatId === 'string' ? store.telegramChatId.trim() : '';

    if (!botToken || !chatId) {
        return sendOk(res, { status: 'skipped', message: 'Telegram not configured for this store' });
    }

    let message;
    switch (type) {
        case 'new_order':
            message = formatNewOrderMessage(data);
            break;
        case 'order_status_change':
            message = formatOrderStatusMessage(data);
            break;
        case 'test':
            message = formatTestMessage(data);
            break;
        default:
            return sendError(res, { status: 400, code: 'invalid_type', message: 'Invalid notification type', requestId });
    }

    const result = await sendTelegramMessage({ botToken, chatId, text: message });
    if (!result.ok) {
        return sendError(res, { status: 502, code: 'telegram_error', message: result.description || 'Failed to send Telegram message', requestId });
    }

    return sendOk(res, { status: 'success', message: 'Telegram notification sent' });
}
