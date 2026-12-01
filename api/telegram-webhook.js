/**
 * POST /api/telegram-webhook
 *
 * Telegram bot update receiver. Redeems the one-time deep-link tokens issued
 * by /api/telegram-bind-start: a merchant opening t.me/<bot>?start=<token>
 * and pressing Start delivers a /start <token> message here, and this
 * endpoint writes stores.telegramChatId server-side. The manual numeric path
 * (/api/telegram-bind) stays as fallback.
 *
 * W14 (premium): the same bot also hosts the buyer agent. A buyer opening
 * t.me/<bot>?start=st-<storeId> starts an agent session for that store, and
 * every later message in that chat is answered by api/lib/agent-runtime.js.
 * Chats WITHOUT a live agent session keep the exact notification-bot
 * behavior: only /start is answered, everything else stays silent.
 *
 * W13 (premium): an owner bound to the bot opens a support ticket with
 * /soporte <texto>; the admin chat (ADMIN_TELEGRAM_CHAT_ID) answers with
 * /responder <ticket> <texto>.
 *
 * Security: Telegram calls this with the secret token header set at
 * setWebhook time; requests without a constant-time match fail closed (403).
 * Auth middleware is intentionally not used — the caller is the Telegram
 * backend, not a browser session. All update processing is idempotent and
 * one-time: a token burns on first redeem, expiry is enforced, agent and
 * support updates are claimed once by update_id, and unknown updates are
 * acknowledged (200) so Telegram never retries in a loop.
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, ADMIN_TELEGRAM_CHAT_ID.
 */

import { timingSafeEqual } from 'node:crypto';
import { getFirestoreDb, sanitizePrompt } from './lib/auth-middleware.js';
import { sendTelegramMessage } from './lib/telegram.js';
import { isValidBindToken } from './telegram-bind-start.js';
import {
    buildAgentGreeting, getActiveAgentSession, runAgentTurn, startAgentSession
} from './lib/agent-runtime.js';
import { isPremiumStore } from './lib/premium-plan.js';
import { timestampMillis } from './lib/timestamp.js';
import { claimWebhookEvent } from './lib/webhook-claim.js';

const BIND_TOKEN_COLLECTION = 'telegram_bind_tokens';
const SECRET_HEADER = 'x-telegram-bot-api-secret-token';
// W14 buyer-agent entry prefix: t.me/<bot>?start=st-<storeId>. Checked BEFORE
// the bind-token path so a long slug can never be mistaken for a bind token.
const AGENT_ENTRY_PATTERN = /^\/start\s+st-([a-zA-Z0-9_-]{1,80})$/;

// A merchant opening the bot directly and pressing Start (no deep link) used
// to get total silence — the bot felt dead. Guide them to the one-click bind.
const BARE_START_GUIDANCE = '👋 Este bot te avisa cuando tu tienda de MiniTiendAI recibe un pedido.\n\nPara vincularlo: entra a tu panel → Configuración → Telegram → «Vincular con un clic» y abre el enlace que se genera.\n\nMiniTiendAI';
const DEAD_TOKEN_GUIDANCE = '⚠️ Ese enlace de vinculación ya no es válido (ya se usó o expiró).\n\nGenera uno nuevo: panel → Configuración → Telegram → «Vincular con un clic».\n\nMiniTiendAI';
const AGENT_UNAVAILABLE_GUIDANCE = '🤖 Esta tienda todavía no tiene su agente activo. Pregunta al negocio por su enlace de agente.\n\nMiniTiendAI';

export function secretMatches(provided, expected = process.env.TELEGRAM_WEBHOOK_SECRET) {
    if (!provided || !expected) return false;
    const a = Buffer.from(String(provided));
    const b = Buffer.from(String(expected));
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
}

// Returns Telegram's { ok, description? } so callers can report delivery
// honestly (sendTelegramMessage reports failures, it never throws).
async function reply(botToken, chatId, text) {
    if (!botToken || !chatId) return { ok: false, description: 'missing_bot_token_or_chat' };
    try {
        return await sendTelegramMessage({ botToken, chatId, text });
    } catch (err) {
        console.error('[telegram-webhook] send failed:', err.message);
        return { ok: false, description: err.message };
    }
}

function startTokenFromText(text) {
    const parts = String(text || '').trim().split(/\s+/);
    if (parts[0] !== '/start') return '';
    const token = parts[1] || '';
    return isValidBindToken(token) ? token : '';
}

function agentStoreIdFromText(text) {
    const match = AGENT_ENTRY_PATTERN.exec(String(text || '').trim());
    return match ? match[1] : '';
}

// Telegram outbound uses parse_mode=HTML — escape every dynamic text.
function escapeTelegramText(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ─── Once-only delivery ──────────────────────────────────────────────────────
// Telegram redelivers an update whose delivery timed out, and an agent turn
// can legitimately outlast that timeout (AI call, order creation). Without a
// claim, the redelivery of a "confirmar" turn would run the checkout twice.

// Thrown when the claim could not be written: the handler answers 503 so
// Telegram redelivers instead of dropping the buyer's message.
const RETRY_LATER = Symbol('telegram-update-claim-unavailable');

async function skipIfAlreadyDelivered(db, update) {
    const updateId = String(update?.update_id ?? '');
    if (!/^-?\d{1,30}$/.test(updateId)) return false;
    try {
        return !(await claimWebhookEvent(db, `tg-${updateId}`));
    } catch (err) {
        console.error('[telegram-webhook] update claim failed:', err?.message);
        throw RETRY_LATER;
    }
}

// ─── W14: buyer agent ────────────────────────────────────────────────────────

async function storeExists(db, storeId) {
    const snapshot = await db.collection('stores').doc(storeId).get();
    return snapshot.exists ? { store: snapshot.data() || {} } : null;
}

async function handleAgentEntry(db, botToken, chatId, storeId) {
    const found = await storeExists(db, storeId);
    if (!found) return { storeFound: false };
    // Premium gate on the entry too: a free store never starts a session.
    if (!isPremiumStore(found.store)) {
        await reply(botToken, chatId, AGENT_UNAVAILABLE_GUIDANCE);
        return { storeFound: true };
    }
    await startAgentSession(db, { channel: 'telegram', chatKey: chatId, storeId, now: Date.now() });
    await reply(botToken, chatId, escapeTelegramText(buildAgentGreeting(found.store, found.store.defaultLocale)));
    return { storeFound: true };
}

async function handleAgentTurn(db, botToken, chatId, text, session) {
    const found = await storeExists(db, String(session.storeId));
    if (!found) return;
    await runAgentTurn(db, {
        store: found.store,
        storeId: String(session.storeId),
        channel: 'telegram',
        chatKey: chatId,
        text,
        session,
        sendMessage: (agentText) => reply(botToken, chatId, escapeTelegramText(agentText))
    });
}

// ─── W13: premium support over the bot ──────────────────────────────────────
// The owner binds the bot (existing one-click flow) and sends /soporte <texto>
// from the bound chat; the ticket lands in support_premium with a 24h SLA
// badge and the admin chat gets a notice. Unbound or non-premium chats never
// create tickets — the notification-bot contract for unknown chats is intact.

const SUPPORT_SLA_MS = 24 * 60 * 60 * 1000;
const SUPPORT_TICKET_COLLECTION = 'support_premium';
const SUPPORT_MAX_RECENT_TICKETS = 3;
const SUPPORT_RECENT_WINDOW_MS = 10 * 60 * 1000;
const SUPPORT_MESSAGE_MAX_CHARS = 2000;

function adminChatId() {
    return String(process.env.ADMIN_TELEGRAM_CHAT_ID || '').trim();
}

async function boundStore(db, chatId) {
    const bound = await db.collection('stores').where('telegramChatId', '==', chatId).limit(5).get();
    // One chat may be bound to both of an owner's businesses: the first
    // premium store owns the support thread.
    const premium = (bound.docs || []).find((doc) => isPremiumStore(doc.data() || {}));
    const storeDoc = premium || (bound.docs || [])[0];
    return storeDoc ? { storeDoc, premium: Boolean(premium) } : null;
}

async function handlePremiumSupportRequest(db, botToken, chatId, bound, message) {
    const cleanMessage = sanitizePrompt(message, { maxLength: SUPPORT_MESSAGE_MAX_CHARS });
    if (cleanMessage.length < 3) {
        await reply(botToken, chatId, '💬 Escribe: /soporte <tu mensaje> — te responderemos en menos de 24 horas.\n\nMiniTiendAI');
        return;
    }
    if (!bound.premium) {
        // An owner on the free plan gets an honest answer, never silence.
        await reply(botToken, chatId, '💬 El soporte prioritario por Telegram es parte de MiniTiendAI Premium. Mientras tanto, el Centro de Soporte del panel y el WhatsApp de soporte te atienden.\n\nMiniTiendAI');
        return;
    }
    const store = bound.storeDoc.data() || {};

    // Anti-spam: a chat cannot flood the admin inbox with tickets.
    const recent = await db.collection(SUPPORT_TICKET_COLLECTION).where('chatId', '==', chatId).limit(20).get();
    const now = Date.now();
    const recentCount = (recent.docs || [])
        .map((doc) => doc.data() || {})
        .filter((ticket) => ticket.channel === 'telegram' && now - timestampMillis(ticket.createdAt) < SUPPORT_RECENT_WINDOW_MS).length;
    if (recentCount >= SUPPORT_MAX_RECENT_TICKETS) {
        await reply(botToken, chatId, '💬 Ya recibimos tus mensajes recientes: te responderemos en este chat en menos de 24 horas.\n\nMiniTiendAI');
        return;
    }

    const ticketRef = db.collection(SUPPORT_TICKET_COLLECTION).doc();
    const ticketId = ticketRef.id;
    await ticketRef.set({
        ticketId,
        storeId: bound.storeDoc.id,
        storeName: String(store.name || '').slice(0, 120),
        ownerId: store.userId || null,
        channel: 'telegram',
        chatId,
        message: cleanMessage,
        status: 'open',
        slaDueAt: new Date(now + SUPPORT_SLA_MS),
        replies: [],
        createdAt: new Date(now),
        updatedAt: new Date(now)
    });
    const badge = ticketId.slice(0, 8);
    await reply(botToken, chatId,
        `🎫 Ticket <b>#${badge}</b> creado — badge SLA: respuesta en menos de 24 horas.\n\nGuarda este chat: la respuesta del equipo llegará aquí.\n\nMiniTiendAI`);
    // The admin cannot answer a ticket they never saw. The notice carries the
    // short id the /responder command accepts.
    const admin = adminChatId();
    if (admin && admin !== chatId) {
        const delivered = await reply(botToken, admin,
            `🎫 <b>Ticket #${badge}</b> — ${escapeTelegramText(store.name || bound.storeDoc.id)}\n\n${escapeTelegramText(cleanMessage)}\n\nResponde: /responder ${badge} &lt;tu respuesta&gt;`);
        if (!delivered?.ok) console.warn('[telegram-webhook] admin ticket notice not delivered');
    }
}

// Accepts the full Firestore id or the short badge shown to the owner.
// Firestore ids are 20 alphanumeric chars, so a prefix only resolves when it
// matches exactly one ticket.
async function resolveTicket(db, idOrPrefix) {
    const id = String(idOrPrefix || '').replace(/^#/, '');
    if (!/^[a-zA-Z0-9]{4,128}$/.test(id)) return null;
    const exact = await db.collection(SUPPORT_TICKET_COLLECTION).doc(id).get();
    if (exact.exists) return { id, ticket: exact.data() || {} };
    const matches = await db.collection(SUPPORT_TICKET_COLLECTION)
        .where('ticketId', '>=', id).where('ticketId', '<=', `${id}\uf8ff`).limit(2).get();
    const docs = matches.docs || [];
    return docs.length === 1 ? { id: docs[0].id, ticket: docs[0].data() || {} } : null;
}

async function handlePremiumSupportReply(db, botToken, chatId, rest) {
    const admin = adminChatId();
    if (!admin || chatId !== admin) {
        // Non-admin chats get silence: the command is not part of their UX.
        return;
    }
    const parts = String(rest || '').trim().split(/\s+/);
    const replyText = sanitizePrompt(parts.slice(1).join(' ').trim(), { maxLength: SUPPORT_MESSAGE_MAX_CHARS });
    if (parts.length < 2 || replyText.length < 2) {
        await reply(botToken, chatId, 'Uso: /responder &lt;ticketId&gt; &lt;texto&gt;');
        return;
    }
    const resolved = await resolveTicket(db, parts[0]);
    if (!resolved) {
        await reply(botToken, chatId, 'Ticket no encontrado.');
        return;
    }
    const { id, ticket } = resolved;
    await db.collection(SUPPORT_TICKET_COLLECTION).doc(id).update({
        replies: [...(Array.isArray(ticket.replies) ? ticket.replies : []), { text: replyText, at: new Date(), by: 'admin' }],
        status: 'answered',
        updatedAt: new Date()
    });
    const delivery = ticket.chatId
        ? await reply(botToken, String(ticket.chatId),
            `📬 <b>Respuesta a tu ticket #${String(ticket.ticketId || id).slice(0, 8)}</b>\n\n${escapeTelegramText(replyText)}\n\nMiniTiendAI`)
        : { ok: false, description: 'ticket_without_chat' };
    // Report what actually happened: a blocked bot must not read as "entregada".
    await reply(botToken, chatId, delivery?.ok
        ? '✅ Respuesta entregada al dueño.'
        : '⚠️ La respuesta quedó guardada en el ticket, pero Telegram no la entregó (el dueño puede tener el bot bloqueado).');
}

// ─── Update routing ──────────────────────────────────────────────────────────

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).end('Method Not Allowed');
    }

    const header = typeof req.headers?.get === 'function'
        ? req.headers.get(SECRET_HEADER)
        : req.headers?.[SECRET_HEADER];
    if (!secretMatches(header)) {
        return res.status(403).end('Forbidden');
    }

    // Acknowledge every well-authenticated update: processing errors are
    // logged, never surfaced as 5xx (Telegram would retry the same burnt
    // token forever; the merchant simply re-issues the link).
    try {
        await processUpdate(req.body || {});
    } catch (err) {
        if (err === RETRY_LATER) {
            // Processing without the once-only claim could run a checkout
            // twice; a 503 makes Telegram redeliver the update instead.
            return res.status(503).json({ ok: false, code: 'update_claim_unavailable' });
        }
        console.error('[telegram-webhook] update error:', err.message);
    }
    return res.status(200).json({ ok: true });
}

async function processUpdate(update) {
    const message = update?.message;
    if (!message?.chat?.id || typeof message.text !== 'string') return;

    const chatId = String(message.chat.id);
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const rawText = String(message.text);
    const db = getFirestoreDb();

    // W14: buyer-agent entry (t.me/<bot>?start=st-<storeId>) — checked BEFORE
    // the bind-token path so a long slug can never collide with one. The
    // entry only claims the update when that store exists: a bind token that
    // happens to start with "st-" (1 in ~262k) still falls through to bind.
    const agentStoreId = agentStoreIdFromText(rawText);
    if (agentStoreId) {
        if (await skipIfAlreadyDelivered(db, update)) return;
        const entry = await handleAgentEntry(db, botToken, chatId, agentStoreId);
        if (entry.storeFound) return;
    }

    const trimmedText = rawText.trim();
    // W13: admin replies are only meaningful from the admin chat.
    if (trimmedText.startsWith('/responder')) {
        if (await skipIfAlreadyDelivered(db, update)) return;
        await handlePremiumSupportReply(db, botToken, chatId, trimmedText.slice('/responder'.length).trim());
        return;
    }
    // W13: /soporte from an owner's bound chat opens a ticket (free owners get
    // the honest Premium notice). From an unbound chat it falls through, so a
    // buyer typing it still reaches the store agent.
    if (trimmedText.startsWith('/soporte')) {
        const bound = await boundStore(db, chatId);
        if (bound) {
            if (await skipIfAlreadyDelivered(db, update)) return;
            await handlePremiumSupportRequest(db, botToken, chatId, bound, trimmedText.slice('/soporte'.length).trim());
            return;
        }
    }

    // W14: a live buyer-agent session turns this chat into a store agent.
    if (!trimmedText.startsWith('/start')) {
        const session = await getActiveAgentSession(db, { channel: 'telegram', chatKey: chatId, now: Date.now() });
        // No live session: exact notification-bot behavior — silence.
        if (!session?.storeId) return;
        if (await skipIfAlreadyDelivered(db, update)) return;
        await handleAgentTurn(db, botToken, chatId, rawText, session);
        return;
    }

    const isStart = trimmedText.split(/\s+/)[0] === '/start';
    if (!isStart) return;

    const token = startTokenFromText(rawText);
    if (!token) {
        await reply(botToken, chatId, BARE_START_GUIDANCE);
        return;
    }

    const tokenSnap = await db.collection(BIND_TOKEN_COLLECTION).doc(token).get();
    if (!tokenSnap.exists) {
        await reply(botToken, chatId, DEAD_TOKEN_GUIDANCE);
        return;
    }
    const binding = tokenSnap.data() || {};
    if (binding.redeemedAt) {
        // one-time: already used
        await reply(botToken, chatId, DEAD_TOKEN_GUIDANCE);
        return;
    }
    // Firestore returns the stored Date as a Timestamp (never `instanceof
    // Date`): parse it, or every token would read as already expired.
    const expiresAt = timestampMillis(binding.expiresAt);
    if (!expiresAt || expiresAt <= Date.now()) {
        // Expired tokens are dead weight; remove on sight.
        await tokenSnap.ref.delete().catch(() => {});
        await reply(botToken, chatId, DEAD_TOKEN_GUIDANCE);
        return;
    }

    const storeSnap = await db.collection('stores').doc(String(binding.storeId || '')).get();
    if (!storeSnap.exists) {
        await reply(botToken, chatId, DEAD_TOKEN_GUIDANCE);
        return;
    }
    const store = storeSnap.data() || {};
    // The token was issued to the owner at the time; if the store changed
    // hands the binding must be re-requested from the new owner's dashboard.
    if (!binding.ownerId || store.userId !== binding.ownerId) {
        await reply(botToken, chatId, DEAD_TOKEN_GUIDANCE);
        return;
    }

    // Burn the token FIRST: if anything after this fails the token is still
    // spent — a retry must go through a freshly issued link, never a replay.
    await tokenSnap.ref.update({
        redeemedAt: new Date(),
        redeemedChatId: chatId
    });

    const now = new Date();
    await storeSnap.ref.update({
        telegramChatId: chatId,
        telegramBoundAt: now,
        telegramBindMethod: 'deep_link',
        updatedAt: now
    });

    if (botToken) {
        await sendTelegramMessage({
            botToken,
            chatId,
            text: `✅ <b>Tienda vinculada: ${String(store.name || store.storeName || 'Tu tienda').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</b>\n\nRecibirás aquí la notificación de cada nuevo pedido.\n\nMiniTiendAI`
        });
    }
}
