// Owner-facing weekly digest (W6, premium-only).
//
// One email per premium store per week: orders, revenue, top product, new
// reviews and a small preview line for the week ahead. Email goes through the
// shared transport (SMTP hola@minitiendai.com, Resend optional) with the
// owner unsubscribe HMAC footer — the same contract as every lifecycle mail.
// Stores with a bound Telegram chat also get a compact Telegram summary.
//
// Honesty rules:
//   - premium-only: isPremiumStore gate on every candidate
//   - anti-spam: the store's digest.lastSentAt marker enforces ≥6.5 days
//     between sends, so a re-run or manual trigger cannot spam merchants
//   - silent fallback: a store with zero orders AND zero new reviews produces
//     no send (a weekly "you sold nothing" mail would be noise)
//   - revenue truth: totals come from the orders themselves (cancelled orders
//     excluded); no inference from order state or WhatsApp
import { FieldValue, getFirebaseAuth } from './firebase-admin.js';
import { escapeHtml } from './auth-middleware.js';
import { emailProviderConfigured, sendEmail } from './email-sender.js';
import { emailShell, buildUnsubscribeUrl } from './engagement-emails.js';
import { resolveOwnerEmail } from './owner-order-email.js';
import { isPremiumStore } from './premium-plan.js';
import { sendTelegramMessage } from './telegram.js';
import { formatMoneyFor, localeForLang } from './money-format.js';
import { timestampMillis } from './timestamp.js';
import { safeEmailSubject } from './order-export.js';

export const DIGEST_WINDOW_DAYS = 7;
export const DIGEST_MIN_SPACING_MS = 6.5 * 24 * 60 * 60 * 1000;
// Newest first on the EXISTING composite index (storeId ASC, createdAt DESC):
// the window always covers a store's latest orders. A week holds far fewer
// than this; a store exceeding it gets its newest orders, not an arbitrary set.
export const DIGEST_ORDERS_SCAN_LIMIT = 500;
// One page of the premium scan at a time.
const PREMIUM_PAGE_SIZE = 100;

function money(value, currency, locale) {
    // Shared Intl path: symbol and precision follow the currency and the
    // store language (zero-decimal currencies keep their own convention).
    return formatMoneyFor(value, { currency: String(currency || 'MXN'), locale: localeForLang(locale) });
}

function storeLanguage(locale) {
    const lang = String(locale || 'es').toLowerCase().slice(0, 2);
    return ['es', 'en', 'pt'].includes(lang) ? lang : 'es';
}

// Telegram's HTML mode accepts only &amp; &lt; &gt; &quot; — an entity like
// &#39; makes the whole message fail to parse. Dynamic text is escaped here,
// in every language.
function telegramText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function digestWindow({ now = Date.now(), days = DIGEST_WINDOW_DAYS } = {}) {
    const end = now;
    const start = now - days * 24 * 60 * 60 * 1000;
    return { start, end };
}

export function digestEligible(store, now = Date.now()) {
    if (!isPremiumStore(store, now)) return false;
    const last = timestampMillis(store?.digest?.lastSentAt);
    return !last || now - last >= DIGEST_MIN_SPACING_MS;
}

export function computeWeeklyDigestStats({ orders = [], reviews = [], now = Date.now() } = {}) {
    const { start } = digestWindow({ now });
    const inWindow = (value) => {
        const created = timestampMillis(value);
        return created >= start && created <= now;
    };
    const weekOrders = orders.filter((order) => inWindow(order.createdAt) && order.status !== 'cancelled');
    const revenue = weekOrders.reduce((sum, order) => sum + (Number(order.total) || 0), 0);
    const productTotals = new Map();
    for (const order of weekOrders) {
        for (const item of Array.isArray(order.items) ? order.items : []) {
            const name = String(item?.name || '').trim();
            if (!name) continue;
            productTotals.set(name, (productTotals.get(name) || 0) + (Number(item?.quantity) || 0));
        }
    }
    const topProduct = [...productTotals.entries()]
        .sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    const weekReviews = reviews.filter((review) => inWindow(review.createdAt));
    return {
        orders: weekOrders.length,
        revenue,
        topProduct,
        completed: weekOrders.filter((order) => ['completed', 'delivered'].includes(order.status)).length,
        reviews: weekReviews.length,
        currency: String(weekOrders[0]?.currency || 'MXN')
    };
}

function digestCopy(locale = 'es') {
    if (locale === 'en') {
        return {
            subject: (name) => `Your week at ${name}`,
            heading: 'Your weekly summary',
            intro: 'Here is how your business did over the last 7 days.',
            orders: (n) => `${n} new order${n === 1 ? '' : 's'}`,
            revenue: (value) => `${value} in order total`,
            completed: (n) => `${n} completed`,
            top: (name) => `Top product: ${name}`,
            reviews: (n) => `${n} new review${n === 1 ? '' : 's'}`,
            empty: 'No orders or reviews this week — share your store link to keep selling.',
            preview: 'Next week: keep sharing your QR and WhatsApp link; answer pending orders quickly.',
            cta: 'Open my dashboard',
            storeFallback: 'your business',
            telegram: ({ orders, revenueText, topProduct }, { store }) =>
                `📊 ${store} — weekly summary: ${orders} orders, ${revenueText} total, top product: ${topProduct}`
        };
    }
    if (locale === 'pt') {
        return {
            subject: (name) => `Sua semana na ${name}`,
            heading: 'Seu resumo semanal',
            intro: 'Veja como seu negócio foi nos últimos 7 dias.',
            orders: (n) => `${n} pedido${n === 1 ? '' : 's'} novo${n === 1 ? '' : 's'}`,
            revenue: (value) => `${value} em pedidos`,
            completed: (n) => `${n} concluído${n === 1 ? '' : 's'}`,
            top: (name) => `Produto destaque: ${name}`,
            reviews: (n) => `${n} avaliaç${n === 1 ? 'ão' : 'ões'} nova${n === 1 ? '' : 's'}`,
            empty: 'Sem pedidos ou avaliações nesta semana — compartilhe o link da sua loja para continuar vendendo.',
            preview: 'Próxima semana: siga compartilhando seu QR e link de WhatsApp; responda pedidos pendentes rapidinho.',
            cta: 'Abrir meu painel',
            storeFallback: 'seu negócio',
            telegram: ({ orders, revenueText, topProduct }, { store }) =>
                `📊 ${store} — resumo semanal: ${orders} pedidos, ${revenueText} total, produto destaque: ${topProduct}`
        };
    }
    return {
        subject: (name) => `Tu semana en ${name}`,
        heading: 'Tu resumen semanal',
        intro: 'Así le fue a tu negocio en los últimos 7 días.',
        orders: (n) => `${n} pedido${n === 1 ? '' : 's'} nuevo${n === 1 ? '' : 's'}`,
        revenue: (value) => `${value} en pedidos`,
        completed: (n) => `${n} completado${n === 1 ? '' : 's'}`,
        top: (name) => `Producto estrella: ${name}`,
        reviews: (n) => `${n} reseñ${n === 1 ? 'a' : 'as'} nueva${n === 1 ? '' : 's'}`,
        empty: 'Sin pedidos ni reseñas esta semana — comparte tu enlace para seguir vendiendo.',
        preview: 'Semana siguiente: sigue compartiendo tu QR y enlace de WhatsApp; atiende los pedidos pendientes rápido.',
        cta: 'Abrir mi panel',
        storeFallback: 'tu negocio',
        telegram: ({ orders, revenueText, topProduct }, { store }) =>
            `📊 ${store} — resumen semanal: ${orders} pedidos, ${revenueText} total, producto estrella: ${topProduct}`
    };
}

export function buildWeeklyDigestEmail({ storeName, stats, locale = 'es', unsubscribeUrl = '' }) {
    const copy = digestCopy(storeLanguage(locale));
    const empty = stats.orders === 0 && stats.reviews === 0;
    const rows = empty
        ? `<li>${copy.empty}</li>`
        : [
            `<li>${copy.orders(stats.orders)}</li>`,
            `<li>${copy.revenue(money(stats.revenue, stats.currency, locale))}</li>`,
            `<li>${copy.completed(stats.completed)}</li>`,
            stats.topProduct ? `<li>${copy.top(escapeHtml(stats.topProduct))}</li>` : '',
            `<li>${copy.reviews(stats.reviews)}</li>`
        ].filter(Boolean).join('');
    const html = emailShell({
        heading: copy.heading,
        headingGradient: 'linear-gradient(135deg,#667eea,#764ba2)',
        introHtml: `<p style="margin:0 0 20px;color:#333;">${copy.intro}</p><ul style="text-align:left;padding-left:24px;line-height:1.9;">${rows}</ul><p style="margin:16px 0 0;color:#555;font-size:14px;">${copy.preview}</p>`,
        ctaLabel: copy.cta,
        ctaUrl: `${String(process.env.PUBLIC_APP_ORIGIN || 'https://app.minitiendai.com').replace(/\/$/, '')}/dashboard.html#analytics?utm_source=email&utm_medium=lifecycle&utm_campaign=weekly_digest`,
        footerNote: 'MiniTiendAI Premium',
        unsubscribeUrl,
        unsubscribeLabel: ''
    });
    return { subject: copy.subject(safeEmailSubject(storeName, copy.storeFallback)), html };
}

async function recordDigestFailure(db, { storeId, error }) {
    try {
        await db.collection('notification_failures').add({
            type: 'email',
            kind: 'weekly_digest',
            error: String(error || 'Unknown error').slice(0, 300),
            storeId,
            createdAt: FieldValue.serverTimestamp()
        });
    } catch (logError) {
        console.warn('[weekly-digest] failed to log failure:', logError?.message);
    }
}

export async function sendWeeklyDigest(db, store, { storeId, now = Date.now() } = {}) {
    const id = storeId || store?.id;
    if (!id) return { sent: false, reason: 'no_store_id' };
    if (!digestEligible(store, now)) return { sent: false, reason: 'not_eligible' };

    const { start } = digestWindow({ now });
    const [ordersSnap, reviewsSnap] = await Promise.all([
        db.collection('orders').where('storeId', '==', id)
            .orderBy('createdAt', 'desc').limit(DIGEST_ORDERS_SCAN_LIMIT).get(),
        // Range + order on the same field: the automatic single-field index.
        db.collection('stores').doc(id).collection('reviews')
            .where('createdAt', '>=', new Date(start)).where('createdAt', '<=', new Date(now))
            .orderBy('createdAt', 'desc').limit(50).get()
    ]);
    const stats = computeWeeklyDigestStats({
        orders: (ordersSnap.docs || []).map(doc => ({ ...doc.data(), id: doc.id })),
        reviews: (reviewsSnap.docs || []).map(doc => doc.data() || {}),
        now
    });

    // Silent fallback: no noisy empty digest.
    if (stats.orders === 0 && stats.reviews === 0) {
        return { sent: false, reason: 'no_data' };
    }

    const locale = String(store.defaultLocale || 'es');
    const copy = digestCopy(storeLanguage(locale));
    let ownerEmail;
    try {
        ownerEmail = await resolveOwnerEmail(getFirebaseAuth(), store);
    } catch (_) {
        ownerEmail = '';
    }
    const unsubscribeUrl = buildUnsubscribeUrl(id, store.userId, locale);
    const storeName = String(store.name || '').trim() || copy.storeFallback;
    const { subject, html } = buildWeeklyDigestEmail({ storeName, stats, locale, unsubscribeUrl });

    const results = { email: 'skipped', telegram: 'skipped' };
    const recipient = String(ownerEmail || store.email || '').trim();
    if (recipient.includes('@') && emailProviderConfigured()) {
        const send = await sendEmail({ to: recipient, subject, html });
        results.email = send.ok ? 'sent' : 'failed';
        if (!send.ok) await recordDigestFailure(db, { storeId: id, error: send.error });
    } else if (recipient.includes('@')) {
        results.email = 'unavailable';
    }

    if (store.telegramChatId && process.env.TELEGRAM_BOT_TOKEN) {
        // Every dynamic value is Telegram-escaped (in every language); the
        // pieces are short by construction, so nothing is ever cut mid-entity.
        const topProduct = telegramText(String(stats.topProduct || '—').slice(0, 100));
        const text = copy.telegram(
            { ...stats, revenueText: money(stats.revenue, stats.currency, locale), topProduct },
            { store: telegramText(storeName.slice(0, 60)) }
        );
        const sent = await sendTelegramMessage({ botToken: process.env.TELEGRAM_BOT_TOKEN, chatId: store.telegramChatId, text });
        results.telegram = sent.ok ? 'sent' : 'failed';
        if (!sent.ok) await recordDigestFailure(db, { storeId: id, error: `telegram: ${sent.description || 'send_failed'}` });
    }

    // Anti-spam marker: exactly one digest per window, recorded even when a
    // channel was unavailable so a re-run cannot double-send.
    await db.collection('stores').doc(id).update({
        digest: { lastSentAt: new Date(now) },
        updatedAt: FieldValue.serverTimestamp()
    }).catch((error) => recordDigestFailure(db, { storeId: id, error: `marker_failed: ${error?.message || error}` }));
    return { sent: results.email === 'sent' || results.telegram === 'sent', results, stats };
}

// Every premium store for the Monday run, paged by document id. A fixed
// `limit` without paging would hand back the same first page every week, and
// the stores past it would never receive a digest or an export.
// `where(plan == …) + orderBy(__name__)` needs no composite index.
export async function selectPremiumStores(db, { limit = 500 } = {}) {
    const stores = [];
    let cursor = null;
    while (stores.length < limit) {
        let query = db.collection('stores').where('plan', '==', 'premium')
            .orderBy('__name__', 'asc').limit(Math.min(PREMIUM_PAGE_SIZE, limit - stores.length));
        if (cursor) query = query.startAfter(cursor);
        const page = await query.get();
        if (!page.docs || page.docs.length === 0) break;
        // The document id wins: it is the rotation cursor's key.
        for (const doc of page.docs) stores.push({ ...(doc.data() || {}), id: doc.id });
        cursor = page.docs[page.docs.length - 1];
    }
    return stores;
}
