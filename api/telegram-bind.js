/**
 * POST /api/telegram-bind
 *
 * Server-side binding of a store's Telegram chat (audit A3).
 *
 * stores.telegramChatId is deny-listed in firestore.rules: the browser must
 * not be able to point order notifications at arbitrary chat IDs. This
 * endpoint owns the write and only persists a chat the bot can actually
 * deliver to — Telegram's getChat succeeds solely for chats the bot has
 * already seen (the merchant pressed Start). An empty chatId clears the
 * binding; that path needs no bot round-trip.
 */

import { handleCors, checkCsrf, verifyAuth, checkRateLimit, getFirestoreDb, getRequestId, sendError, sendOk } from './lib/auth-middleware.js';
import { getTelegramChat } from './lib/telegram.js';

// Telegram chat IDs are signed integers; private chats are positive, groups
// and channels carry the -100 prefix. Bound the length so no novel payload
// rides along.
const CHAT_ID_PATTERN = /^-?\d{4,16}$/;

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

    const { storeId, chatId } = req.body || {};

    if (!storeId || typeof storeId !== 'string') {
        return sendError(res, { status: 400, code: 'bad_request', message: 'storeId is required', requestId });
    }

    const trimmedChatId = typeof chatId === 'string' ? chatId.trim() : '';
    if (trimmedChatId === '') {
        // Clearing the binding is always safe — nothing to validate.
    } else if (!CHAT_ID_PATTERN.test(trimmedChatId)) {
        return sendError(res, {
            status: 400,
            code: 'telegram_chat_invalid_format',
            message: 'Chat ID must be a numeric Telegram chat ID (for example -1001234567890).',
            requestId
        });
    }

    const db = getFirestoreDb();
    let storeSnap;
    try {
        storeSnap = await db.collection('stores').doc(storeId).get();
    } catch (err) {
        console.error('[telegram-bind] store fetch error:', err.message);
        return sendError(res, { status: 500, code: 'store_lookup_failed', message: 'Could not verify store', requestId });
    }

    if (!storeSnap.exists) {
        return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }

    const store = storeSnap.data() || {};
    if (store.userId !== user.uid) {
        return sendError(res, { status: 403, code: 'forbidden', message: 'You do not own this store', requestId });
    }

    if (trimmedChatId !== '') {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        // Fail closed: without a bot token the chat cannot be validated, so it
        // must not be bound (notifications could never be delivered anyway).
        if (!botToken) {
            return sendError(res, {
                status: 503,
                code: 'telegram_not_configured',
                message: 'Telegram notifications are not configured on the server yet.',
                requestId
            });
        }

        const check = await getTelegramChat({ botToken, chatId: trimmedChatId });
        if (!check.ok) {
            return sendError(res, {
                status: 400,
                code: 'telegram_chat_not_reachable',
                message: `Telegram could not verify this chat (${check.description || 'chat not found'}). Open a conversation with the bot and press Start, then try again.`,
                requestId
            });
        }
    }

    try {
        await db.collection('stores').doc(storeId).update({
            telegramChatId: trimmedChatId,
            updatedAt: new Date()
        });
    } catch (err) {
        console.error('[telegram-bind] store update error:', err.message);
        return sendError(res, { status: 500, code: 'bind_failed', message: 'Could not save the Telegram chat', requestId });
    }

    return sendOk(res, {
        status: trimmedChatId === '' ? 'cleared' : 'bound',
        chatId: trimmedChatId
    });
}
