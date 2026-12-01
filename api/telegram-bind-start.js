/**
 * POST /api/telegram-bind-start
 *
 * Issues a one-time deep-link token so a merchant can bind their Telegram
 * chat without hunting for a numeric chat ID (2/238 stores bound = dead
 * channel). The dashboard renders t.me/<bot>?start=<token>; the bot webhook
 * (api/telegram-webhook.js) redeems the token and writes
 * stores.telegramChatId server-side. The browser never gains a write path to
 * telegramChatId (deny-listed in firestore.rules, same contract as
 * /api/telegram-bind).
 *
 * Env: TELEGRAM_BOT_TOKEN + TELEGRAM_BOT_USERNAME (without @) must be set;
 * without them the endpoint fails closed — a link cannot be built.
 */

import { randomBytes } from 'node:crypto';
import { handleCors, checkCsrf, verifyAuth, checkRateLimit, getFirestoreDb, getRequestId, sendError, sendOk } from './lib/auth-middleware.js';

const BIND_TOKEN_COLLECTION = 'telegram_bind_tokens';
export const BIND_TOKEN_TTL_MS = 15 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

export function isValidBindToken(value) {
    return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

export function botUsernameFromEnv(value = process.env.TELEGRAM_BOT_USERNAME) {
    const clean = String(value || '').trim().replace(/^@/, '').toLowerCase();
    return /^[a-z0-9_]{4,32}$/.test(clean) ? clean : '';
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

    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, user }))) return;

    const { storeId } = req.body || {};
    if (!storeId || typeof storeId !== 'string') {
        return sendError(res, { status: 400, code: 'bad_request', message: 'storeId is required', requestId });
    }

    // Fail closed: without a bot token the redeemed chat could never be
    // validated, and without the username no t.me link can be rendered.
    if (!process.env.TELEGRAM_BOT_TOKEN || !botUsernameFromEnv()) {
        return sendError(res, {
            status: 503,
            code: 'telegram_not_configured',
            message: 'Telegram notifications are not configured on the server yet.',
            requestId
        });
    }

    const db = getFirestoreDb();
    let storeSnap;
    try {
        storeSnap = await db.collection('stores').doc(storeId).get();
    } catch (err) {
        console.error('[telegram-bind-start] store fetch error:', err.message);
        return sendError(res, { status: 500, code: 'store_lookup_failed', message: 'Could not verify store', requestId });
    }

    if (!storeSnap.exists) {
        return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }

    const store = storeSnap.data() || {};
    if (store.userId !== user.uid) {
        return sendError(res, { status: 403, code: 'forbidden', message: 'You do not own this store', requestId });
    }

    const now = new Date();
    const token = randomBytes(32).toString('base64url');

    try {
        // One live token per store: purge previous unredeemed tokens so a
        // re-issued link is the only valid one and the collection stays small.
        const previous = await db.collection(BIND_TOKEN_COLLECTION).where('storeId', '==', storeId).get();
        const removals = [];
        previous.forEach((doc) => {
            if (doc.id !== token) removals.push(doc.ref.delete());
        });
        await Promise.all(removals);

        await db.collection(BIND_TOKEN_COLLECTION).doc(token).set({
            storeId,
            ownerId: user.uid,
            createdAt: now,
            expiresAt: new Date(now.getTime() + BIND_TOKEN_TTL_MS),
            redeemedAt: null,
            redeemedChatId: ''
        });
    } catch (err) {
        console.error('[telegram-bind-start] token write error:', err.message);
        return sendError(res, { status: 500, code: 'bind_start_failed', message: 'Could not create the Telegram link', requestId });
    }

    return sendOk(res, {
        status: 'issued',
        token,
        link: `https://t.me/${botUsernameFromEnv()}?start=${token}`,
        expiresInMs: BIND_TOKEN_TTL_MS
    });
}
