// Owner-facing activation/retention email.
//
// api/lib/order-notifications.js owns transactional buyer email (order
// confirmations); this module owns lifecycle messaging:
//   - welcome email, fired from /api/notify at the signup moment
//   - unpublished-store nudge, fired daily by /api/crons/engagement
//
// Transport lives in api/lib/email-sender.js (SMTP via hola@minitiendai.com,
// Resend optional). While no provider is configured every send no-ops with a
// recorded notification_failures doc — the same honesty contract as the
// telegram and push channels, so the gap stays observable.
import { FieldValue, getFirestoreDb } from './firebase-admin.js';
import { escapeHtml } from './auth-middleware.js';
import { createHmac } from 'node:crypto';
import { emailProviderConfigured, sendEmail } from './email-sender.js';

const LOGIN_URL_BASE = 'https://minitiendai.com/?mode=login';
// The b9d67f5 campaign deep link: opens the login tab with the email
// prefilled, so one click lands the merchant in their dashboard.

// Nudge window: a store becomes nudge-eligible 48h after creation and stops
// being eligible after 14 days (older dormant accounts are out of scope).
export const NUDGE_DELAY_MS = 48 * 60 * 60 * 1000;
export const NUDGE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
// Cadence (retention 2026-11): day-2 publish nudge, then a day-7 reminder
// with different copy. At least a day between any two sends.
export const NUDGE_STAGE2_DELAY_MS = 7 * 24 * 60 * 60 * 1000;
export const NUDGE_SPACING_MS = 24 * 60 * 60 * 1000;
// Share nudge: published ≥3 days with zero orders → sharing how-to.
export const SHARE_NUDGE_DELAY_MS = 3 * 24 * 60 * 60 * 1000;
// Pending-order nudge: a pending order older than 24h that the merchant has
// not touched. "Untouched" is verifiable server-side (any order mutation
// rewrites updatedAt); a live "owner opened the dashboard" signal does not
// exist, so untouched-order age is the honest proxy (2026-11 growth sprint).
export const PENDING_ORDER_NUDGE_DELAY_MS = 24 * 60 * 60 * 1000;
// createdAt≈updatedAt inside this grace window means the order was never
// edited after creation (serverTimestamp pair on the same transaction).
export const PENDING_ORDER_UNTOUCHED_GRACE_MS = 5 * 60 * 1000;

function loginUrl(email, campaign = 'welcome') {
    return `${LOGIN_URL_BASE}&email=${encodeURIComponent(String(email || ''))}` +
        `&utm_source=email&utm_medium=lifecycle&utm_campaign=${encodeURIComponent(campaign)}`;
}

function appDashboardUrl(campaign, hash = '#deploy') {
    const origin = String(process.env.PUBLIC_APP_ORIGIN || 'https://app.minitiendai.com').replace(/\/$/, '');
    return `${origin}/dashboard.html?utm_source=email&utm_medium=lifecycle&utm_campaign=${encodeURIComponent(campaign)}${hash}`;
}

// One-click owner opt-out. The HMAC token authenticates the click (email
// clients carry no session); the endpoint flips ownerEmailOptOut, which every
// owner-facing sender respects.
function unsubscribeSecret() {
    return process.env.OWNER_EMAIL_SECRET || process.env.CRON_SECRET || '';
}

export function buildUnsubscribeToken(storeId, uid) {
    const secret = unsubscribeSecret();
    if (!storeId || !uid || !secret) return '';
    return createHmac('sha256', secret).update(`${storeId}:${uid}`).digest('hex');
}

export function buildUnsubscribeUrl(storeId, uid, locale = 'es') {
    const token = buildUnsubscribeToken(storeId, uid);
    if (!token) return '';
    const origin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '');
    const label = { es: 'es', en: 'en', pt: 'pt' }[String(locale).toLowerCase().slice(0, 2)] || 'es';
    return `${origin}/api/owner/unsubscribe?s=${encodeURIComponent(storeId)}&t=${token}&lang=${label}`;
}

const UNSUBSCRIBE_LABELS = {
    es: 'Dejar de recibir estos correos',
    en: 'Stop receiving these emails',
    pt: 'Parar de receber esses e-mails'
};

// Shared by the owner-facing transactional alert (owner-order-email.js) so
// every merchant email renders the same shell.
export function emailShell({ heading, headingGradient, introHtml, ctaLabel, ctaUrl, footerNote, unsubscribeUrl = '', unsubscribeLabel = '' }) {
    const year = new Date().getFullYear();
    const unsubscribeHtml = unsubscribeUrl
        ? `<br><a href="${unsubscribeUrl}" style="color:#999;text-decoration:underline;">${escapeHtml(unsubscribeLabel || UNSUBSCRIBE_LABELS.es)}</a>`
        : '';
    return `
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;background-color:#f4f4f4;">
    <table role="presentation" style="width:100%;border-collapse:collapse;">
        <tr>
            <td align="center" style="padding:40px 0;">
                <table role="presentation" style="width:600px;max-width:100%;border-collapse:collapse;background-color:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.1);">
                    <tr>
                        <td style="background:${headingGradient};padding:30px 40px;text-align:center;">
                            <h1 style="color:#ffffff;margin:0;font-size:26px;">${escapeHtml(heading)}</h1>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:40px;">
                            ${introHtml}
                            <div style="text-align:center;margin:28px 0 8px;">
                                <a href="${ctaUrl}" style="display:inline-block;background:#ff3131;color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;padding:14px 32px;border-radius:10px;">${escapeHtml(ctaLabel)}</a>
                            </div>
                            <p style="color:#999;font-size:13px;line-height:1.6;margin:16px 0 0;text-align:center;">
                                ${escapeHtml(footerNote)}
                            </p>
                        </td>
                    </tr>
                    <tr>
                        <td style="background-color:#f8f9fa;padding:20px 40px;text-align:center;border-top:1px solid #e9ecef;">
                            <p style="color:#999;font-size:12px;margin:0;">
                                Este es un correo automático de MiniTiendAI.${unsubscribeHtml}<br>
                                © ${year} MiniTiendAI. Todos los derechos reservados.
                            </p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
}

export function buildWelcomeEmail(email, { unsubscribeUrl = '' } = {}) {
    return {
        subject: 'Bienvenido a MiniTiendAI — tu tienda te espera',
        html: emailShell({
            heading: '¡Bienvenido a MiniTiendAI!',
            headingGradient: 'linear-gradient(135deg, #ff3131, #ff6b6b)',
            introHtml: `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Tu cuenta está lista. En minutos puedes tener tu tienda online o menú digital
                                creado con IA, publicado y compartido por WhatsApp — sin costo.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                Al entrar verás la guía de <strong>Primeros pasos</strong>: agrega tu primer producto,
                                publica tu tienda, copia tu enlace y compártelo. Cuatro pasos y tu negocio
                                empieza a recibir clientes.
                            </p>`,
            ctaLabel: 'Entrar a mi panel',
            ctaUrl: loginUrl(email, 'welcome'),
            footerNote: 'El enlace abre tu sesión con este correo ya escrito.',
            unsubscribeUrl
        })
    };
}

export function buildUnpublishedNudgeEmail({ storeName, email, stage = 'day2', unsubscribeUrl = '' }) {
    // Day-7 reminder carries different copy: the blocker is rarely the button,
    // it is "published, now what?" — lead with sharing.
    if (stage === 'day7') {
        return {
            subject: `Publica y comparte «${String(storeName || 'Mi tienda').slice(0, 50)}» — 5 minutos`,
            html: emailShell({
                heading: 'Tu tienda está a un paso',
                headingGradient: 'linear-gradient(135deg, #f97316, #ea580c)',
                introHtml: `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Tu tienda <strong>${escapeHtml(String(storeName || 'Mi tienda').slice(0, 80))}</strong> sigue
                                sin publicar. Va menos de lo que crees: publica y hoy mismo comparte tu enlace.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                Al publicar tendrás tu <strong>código QR</strong> listo para imprimir y tu enlace para mandar
                                por WhatsApp — así es como la mayoría de nuestros negocios recibe su primer pedido
                                el mismo día.
                            </p>`,
                ctaLabel: 'Publicar y ver mi QR',
                ctaUrl: loginUrl(email, 'nudge_unpublished_day7'),
                footerNote: 'Si ya publicaste, ignora este correo: tu enlace ya está activo.',
                unsubscribeUrl
            })
        };
    }
    return {
        subject: `Tu tienda «${String(storeName || 'Mi tienda').slice(0, 50)}» está a un paso de recibir clientes`,
        html: emailShell({
            heading: 'Publica tu tienda hoy',
            headingGradient: 'linear-gradient(135deg, #f59e0b, #d97706)',
            introHtml: `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Tu tienda <strong>${escapeHtml(String(storeName || 'Mi tienda').slice(0, 80))}</strong> sigue
                                sin publicar. Publicar toma un minuto y es gratis: entra a tu panel, revisa la guía de
                                <strong>Primeros pasos</strong> y pulsa <strong>Publicar</strong>.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                Una vez publicada puedes copiar tu enlace, descargar tu código QR y compartirlo por
                                WhatsApp — la forma en que la mayoría de nuestros negocios recibe sus primeros pedidos.
                            </p>`,
            ctaLabel: 'Publicar mi tienda',
            ctaUrl: loginUrl(email, 'nudge_unpublished_day2'),
            footerNote: 'Si ya publicaste, ignora este correo: tu enlace ya está activo.',
            unsubscribeUrl
        })
    };
}

// Published ≥3d with zero orders: the store exists but nobody sees it. The
// nudge points straight at the share tools (QR + link) in the dashboard.
export function buildShareNudgeEmail({ storeName, unsubscribeUrl = '' }) {
    return {
        subject: `«${String(storeName || 'Mi tienda').slice(0, 50)}» ya está publicada: haz que la vean`,
        html: emailShell({
            heading: 'Tu tienda está en línea — a compartir',
            headingGradient: 'linear-gradient(135deg, #10b981, #059669)',
            introHtml: `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                <strong>${escapeHtml(String(storeName || 'Mi tienda').slice(0, 80))}</strong> lleva unos días
                                publicada y todavía sin pedidos. Casi siempre es lo mismo: falta compartirla.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                En tu panel tienes el <strong>código QR de tu tienda</strong> (imprímelo y pégalo en tu
                                mostrador) y tu enlace para mandar por WhatsApp a tus clientes. Dos acciones que
                                normalmente traen los primeros pedidos en días.
                            </p>`,
            ctaLabel: 'Ver mi código QR',
            ctaUrl: appDashboardUrl('share_nudge'),
            footerNote: 'Tu enlace público ya funciona; compártelo donde tus clientes estén.',
            unsubscribeUrl
        })
    };
}

async function recordEngagementFailure(db, { kind, error, storeId = null }) {
    try {
        await db.collection('notification_failures').add({
            type: 'email',
            kind,
            error: String(error || 'Unknown error').slice(0, 300),
            ...(storeId ? { storeId } : {}),
            createdAt: FieldValue.serverTimestamp()
        });
    } catch (logError) {
        console.warn('[engagement-emails] failed to log failure:', logError?.message);
    }
}

// Shared delivery path: unavailable (no provider) and failed sends are both
// recorded so the channel state is queryable, mirroring order notifications.
async function deliver(db, { kind, to, subject, html, storeId = null }) {
    const recipient = String(to || '').trim();
    if (!recipient || !recipient.includes('@')) return { status: 'skipped', reason: 'no_recipient' };
    if (!emailProviderConfigured()) {
        await recordEngagementFailure(db, { kind, error: 'email_provider_missing', storeId });
        return { status: 'unavailable', reason: 'email_provider_missing' };
    }
    const result = await sendEmail({ to: recipient, subject, html });
    if (!result.ok) {
        await recordEngagementFailure(db, { kind, error: result.error, storeId });
        return { status: 'failed', reason: result.error };
    }
    return { status: 'sent' };
}

export async function sendWelcomeEmail(email, { db = getFirestoreDb(), unsubscribeUrl = '' } = {}) {
    const { subject, html } = buildWelcomeEmail(email, { unsubscribeUrl });
    return deliver(db, { kind: 'welcome', to: email, subject, html });
}

export async function sendUnpublishedNudge(db, store, email, { stage = 'day2' } = {}) {
    const unsubscribeUrl = store?.id && store?.userId && store.ownerEmailOptOut !== true
        ? buildUnsubscribeUrl(store.id, store.userId) : '';
    const { subject, html } = buildUnpublishedNudgeEmail({ storeName: store?.name, email, stage, unsubscribeUrl });
    return deliver(db, {
        kind: stage === 'day7' ? 'unpublished_nudge_day7' : 'unpublished_nudge',
        to: email,
        subject,
        html,
        storeId: store?.id || null
    });
}

export async function sendShareNudge(db, store, email) {
    const unsubscribeUrl = store?.id && store?.userId
        ? buildUnsubscribeUrl(store.id, store.userId) : '';
    const { subject, html } = buildShareNudgeEmail({ storeName: store?.name, unsubscribeUrl });
    return deliver(db, {
        kind: 'share_nudge',
        to: email,
        subject,
        html,
        storeId: store?.id || null
    });
}

// Pending-order nudge email. A pending order untouched for >24h is the one
// merchant state where money is actively waiting: the copy names the order,
// how long it has been waiting, and lands directly on the orders section.
const PENDING_ORDER_NUDGE_COPY = {
    es: {
        subject: storeName => `Tienes un pedido por atender en «${String(storeName || 'Mi tienda').slice(0, 40)}»`,
        heading: 'Un pedido te está esperando',
        gradient: 'linear-gradient(135deg, #f43f5e, #be123c)',
        intro: (storeName, orderNumber, ageHours) => `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Tu tienda <strong>${escapeHtml(String(storeName || 'Mi tienda').slice(0, 80))}</strong> tiene un pedido
                                <strong>${escapeHtml(String(orderNumber || 'sin número'))}</strong> sin atender desde hace
                                <strong>${ageHours} horas</strong>.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                Los clientes que reciben respuesta rápida vuelven; un pedido sin respuesta suele ser el
                                último. Entra a tu panel, revisa el pedido y responde a tu cliente.
                            </p>`,
        cta: 'Atender mi pedido',
        footer: 'Si ya respondiste a tu cliente, ignora este correo.'
    },
    en: {
        subject: storeName => `You have an order waiting in «${String(storeName || 'My store').slice(0, 40)}»`,
        heading: 'An order is waiting for you',
        gradient: 'linear-gradient(135deg, #f43f5e, #be123c)',
        intro: (storeName, orderNumber, ageHours) => `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Your store <strong>${escapeHtml(String(storeName || 'My store').slice(0, 80))}</strong> has order
                                <strong>${escapeHtml(String(orderNumber || 'without a number'))}</strong> unattended for
                                <strong>${ageHours} hours</strong>.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                Customers who get a quick answer come back; an unanswered order is usually the last one.
                                Open your dashboard, review the order and reply to your customer.
                            </p>`,
        cta: 'Attend my order',
        footer: 'If you already replied to your customer, ignore this email.'
    },
    pt: {
        subject: storeName => `Você tem um pedido pendente em «${String(storeName || 'Minha loja').slice(0, 40)}»`,
        heading: 'Um pedido está esperando por você',
        gradient: 'linear-gradient(135deg, #f43f5e, #be123c)',
        intro: (storeName, orderNumber, ageHours) => `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Sua loja <strong>${escapeHtml(String(storeName || 'Minha loja').slice(0, 80))}</strong> tem o pedido
                                <strong>${escapeHtml(String(orderNumber || 'sem número'))}</strong> sem atendimento há
                                <strong>${ageHours} horas</strong>.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                Clientes que recebem resposta rápida voltam; um pedido sem resposta costuma ser o último.
                                Entre no seu painel, revise o pedido e responda seu cliente.
                            </p>`,
        cta: 'Atender meu pedido',
        footer: 'Se você já respondeu seu cliente, ignore este e-mail.'
    }
};

export function buildPendingOrderNudgeEmail({ storeName, orderNumber, ageHours = 24, locale = 'es', unsubscribeUrl = '' }) {    const label = String(locale).toLowerCase().slice(0, 2);
    const copy = PENDING_ORDER_NUDGE_COPY[label] || PENDING_ORDER_NUDGE_COPY.es;
    return {
        subject: copy.subject(storeName),
        html: emailShell({
            heading: copy.heading,
            headingGradient: copy.gradient,
            introHtml: copy.intro(storeName, orderNumber, Math.max(1, Math.round(Number(ageHours) || 24))),
            ctaLabel: copy.cta,
            ctaUrl: appDashboardUrl('pending_order_nudge', '#orders'),
            footerNote: copy.footer,
            unsubscribeUrl
        })
    };
}

export async function sendPendingOrderNudge(db, store, email, { order } = {}) {
    const unsubscribeUrl = store?.id && store?.userId && store.ownerEmailOptOut !== true
        ? buildUnsubscribeUrl(store.id, store.userId) : '';
    const created = createdAtMillis(order?.createdAt);
    const { subject, html } = buildPendingOrderNudgeEmail({
        storeName: store?.name,
        orderNumber: order?.orderNumber,
        ageHours: created ? Math.round((Date.now() - created) / 3600000) : 24,
        locale: store?.defaultLocale,
        unsubscribeUrl
    });
    return deliver(db, {
        kind: 'pending_order_nudge',
        to: email,
        subject,
        html,
        storeId: store?.id || null
    });
}

function createdAtMillis(createdAt) {
    if (createdAt instanceof Date) return createdAt.getTime();
    if (createdAt && typeof createdAt.toMillis === 'function') return createdAt.toMillis(); // Firestore Timestamp
    const numeric = Number(createdAt);
    // ISO strings and epoch millis both parse; NaN falls out below.
    const parsed = Number.isFinite(numeric) ? numeric : Date.parse(createdAt);
    return Number.isFinite(parsed) ? parsed : 0;
}

// How many cadence slots this store already consumed. A legacy
// engagementNudgeSentAt without a count maps to 1: the one-shot nudge era.
export function nudgeCount(store) {
    const count = Number(store?.engagementNudgeCount) || 0;
    return Math.max(count, createdAtMillis(store?.engagementNudgeSentAt) ? 1 : 0);
}

// Pure candidate filter (unit-tested): active, unpublished stores inside the
// window that are DUE for their next cadence slot (day-2, then day-7), spaced
// at least a day apart. Publication truth follows the canonical registry
// (js/store-publication.js): publicationStatus is authoritative once present;
// legacy deployed/published booleans still count.
export function selectNudgeCandidates(stores, now = Date.now()) {
    return (Array.isArray(stores) ? stores : [])
        .filter(store => store && typeof store === 'object' && store.id)
        .filter(store => !store.archivedAt && !store.cleanupBatch)
        .filter(store => store.ownerEmailOptOut !== true)
        .filter(store => {
            if (Object.prototype.hasOwnProperty.call(store, 'publicationStatus')) {
                return store.publicationStatus !== 'published';
            }
            return store.deployed !== true && store.published !== true;
        })
        .filter(store => nudgeCount(store) < 2)
        .filter(store => {
            const created = createdAtMillis(store.createdAt);
            if (!created) return false;
            const age = now - created;
            // A send failure is not a cadence slot: one recorded failure
            // (engagementNudgeFailedAt) defers the retry by a single period
            // and extends the eligibility window by the same period, so a
            // transport hiccup cannot knock the store out of cadence or age
            // it out of the window before its next slot.
            const failedAt = createdAtMillis(store.engagementNudgeFailedAt);
            const failureExtension = failedAt ? NUDGE_SPACING_MS : 0;
            if (age < NUDGE_DELAY_MS || age > NUDGE_MAX_AGE_MS + failureExtension) return false;
            if (nudgeCount(store) >= 1 && age < NUDGE_STAGE2_DELAY_MS) return false;
            const lastSent = createdAtMillis(store.engagementNudgeSentAt);
            const lastAttempt = Math.max(lastSent, failedAt);
            return !lastAttempt || now - lastAttempt >= NUDGE_SPACING_MS;
        });
}

// Pure filter (unit-tested): published ≥3 days, never share-nudged, not
// opted out. "Zero orders" is verified by the caller (one cheap Firestore
// query per candidate) — the stores collection carries no order counter.
export function selectShareCandidates(stores, now = Date.now()) {
    return (Array.isArray(stores) ? stores : [])
        .filter(store => store && typeof store === 'object' && store.id)
        .filter(store => !store.archivedAt && !store.cleanupBatch)
        .filter(store => store.ownerEmailOptOut !== true)
        .filter(store => !store.shareNudgeSentAt)
        .filter(store => {
            const status = Object.prototype.hasOwnProperty.call(store, 'publicationStatus')
                ? store.publicationStatus
                : (store.deployed === true || store.published === true ? 'published' : 'draft');
            if (status !== 'published') return false;
            const since = createdAtMillis(store.publishedAt) || createdAtMillis(store.deployedAt) || createdAtMillis(store.createdAt);
            return Boolean(since) && now - since >= SHARE_NUDGE_DELAY_MS;
        });
}

// Oldest pending order that is old enough (>24h) and verifiably untouched
// (createdAt≈updatedAt: any merchant mutation rewrites updatedAt). Archived
// orders are ignored; empty result means "nothing to nudge about".
export function pickUntouchedPendingOrder(orders, now = Date.now()) {
    const candidates = (Array.isArray(orders) ? orders : [])
        .filter(order => order && typeof order === 'object' && order.id)
        .filter(order => order.status === 'pending' && order.orderLifecycleStatus !== 'archived')
        .filter(order => {
            const created = createdAtMillis(order.createdAt);
            if (!created || now - created < PENDING_ORDER_NUDGE_DELAY_MS) return false;
            const updated = createdAtMillis(order.updatedAt) || created;
            // Untouched: never edited after the creation transaction. A status
            // change, note or tracking edit all count as attended.
            return updated - created <= PENDING_ORDER_UNTOUCHED_GRACE_MS;
        });
    if (!candidates.length) return null;
    return candidates.reduce((oldest, order) => (
        createdAtMillis(order.createdAt) < createdAtMillis(oldest.createdAt) ? order : oldest
    ));
}

// Pure candidate builder (unit-tested): for each published, non-opted-out
// store with an untouched pending order >24h, return { store, order } pairs
// that were not already nudged for that specific order, spaced ≥24h from the
// previous pending-order nudge. One nudge per order: a NEW pending order can
// legitimately trigger a fresh nudge later.
export function selectPendingOrderNudgeCandidates(stores, pendingOrdersByStore, now = Date.now()) {
    const byStore = pendingOrdersByStore && typeof pendingOrdersByStore === 'object'
        ? pendingOrdersByStore : {};
    const out = [];
    for (const store of Array.isArray(stores) ? stores : []) {
        if (!store || typeof store !== 'object' || !store.id) continue;
        if (store.archivedAt || store.cleanupBatch) continue;
        if (store.ownerEmailOptOut === true) continue;
        const status = Object.prototype.hasOwnProperty.call(store, 'publicationStatus')
            ? store.publicationStatus
            : (store.deployed === true || store.published === true ? 'published' : 'draft');
        if (status !== 'published') continue;
        const order = pickUntouchedPendingOrder(byStore[store.id], now);
        if (!order) continue;
        if (order.id === store.pendingOrderNudgeOrderId) continue;
        const lastSent = createdAtMillis(store.pendingOrderNudgeSentAt);
        if (lastSent && now - lastSent < NUDGE_SPACING_MS) continue;
        out.push({ store, order });
    }
    return out;
}

// ── Stripe pilot invitation (2026-11-16 GO) ──
// One-shot transactional notice to the stores newly added to
// PAYMENT_PILOT_STORE_IDS: their owners may not know card checkout is now
// available to them. Driven by a _notifications/stripe-pilot-invite config
// doc (storeIds + status) so the run is auditable and cannot re-fire. One
// email per store (stripePilotInviteSentAt marker), unsubscribe honored,
// existing email transport only.
const STRIPE_PILOT_INVITE_COPY = {
    es: {
        subject: storeName => `Recibe pagos con tarjeta en «${String(storeName || 'tu tienda').slice(0, 40)}» — activa tu cuenta`,
        heading: 'Pagos con tarjeta, ya disponibles',
        gradient: 'linear-gradient(135deg, #6366f1, #4338ca)',
        intro: storeName => `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Tu tienda <strong>${escapeHtml(String(storeName || 'tu tienda').slice(0, 80))}</strong> ya puede
                                recibir pagos con tarjeta. Solo falta conectar tu cuenta de Stripe: un clic desde tu panel,
                                sin costo de alta.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                La comisión de MiniTiendAI es del <strong>1%</strong> del pago capturado, más las tarifas de
                                Stripe. Tus pedidos por WhatsApp siguen funcionando exactamente igual.
                            </p>`,
        cta: 'Conectar mi cuenta de Stripe',
        footer: 'Si prefieres seguir solo con WhatsApp, ignora este correo: nada cambia.'
    },
    en: {
        subject: storeName => `Take card payments in "${String(storeName || 'your store').slice(0, 40)}" — activate your account`,
        heading: 'Card payments are now available',
        gradient: 'linear-gradient(135deg, #6366f1, #4338ca)',
        intro: storeName => `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Your store <strong>${escapeHtml(String(storeName || 'your store').slice(0, 80))}</strong> can now
                                take card payments. All that's left is connecting your Stripe account: one click from your
                                dashboard, no setup fee.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                MiniTiendAI's commission is <strong>1%</strong> of the captured payment, plus Stripe's fees.
                                Your WhatsApp orders keep working exactly as before.
                            </p>`,
        cta: 'Connect my Stripe account',
        footer: 'If you prefer to stay WhatsApp-only, ignore this email: nothing changes.'
    },
    pt: {
        subject: storeName => `Receba pagamentos com cartão em «${String(storeName || 'sua loja').slice(0, 40)}» — ative sua conta`,
        heading: 'Pagamentos com cartão já disponíveis',
        gradient: 'linear-gradient(135deg, #6366f1, #4338ca)',
        intro: storeName => `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                Sua loja <strong>${escapeHtml(String(storeName || 'sua loja').slice(0, 80))}</strong> já pode
                                receber pagamentos com cartão. Falta apenas conectar sua conta Stripe: um clique no seu
                                painel, sem custo de ativação.
                            </p>
                            <p style="color:#666;font-size:15px;line-height:1.6;margin:0;">
                                A comissão da MiniTiendAI é de <strong>1%</strong> do pagamento capturado, mais as tarifas da
                                Stripe. Seus pedidos pelo WhatsApp continuam exatamente como antes.
                            </p>`,
        cta: 'Conectar minha conta Stripe',
        footer: 'Se preferir continuar só com WhatsApp, ignore este e-mail: nada muda.'
    }
};

export function buildStripePilotInviteEmail({ storeName, locale = 'es', unsubscribeUrl = '' }) {
    const label = String(locale).toLowerCase().slice(0, 2);
    const copy = STRIPE_PILOT_INVITE_COPY[label] || STRIPE_PILOT_INVITE_COPY.es;
    return {
        subject: copy.subject(storeName),
        html: emailShell({
            heading: copy.heading,
            headingGradient: copy.gradient,
            introHtml: copy.intro(storeName),
            ctaLabel: copy.cta,
            ctaUrl: appDashboardUrl('stripe_pilot', '#payments'),
            footerNote: copy.footer,
            unsubscribeUrl
        })
    };
}

// Pure filter (unit-tested): invited = published, active, opted-in stores from
// the allowlist that were never invited before.
export function selectStripePilotInviteCandidates(stores, allowlist = []) {
    const allowed = new Set(Array.isArray(allowlist) ? allowlist.map(String) : []);
    return (Array.isArray(stores) ? stores : [])
        .filter(store => store && typeof store === 'object' && store.id && allowed.has(String(store.id)))
        .filter(store => !store.archivedAt && !store.cleanupBatch)
        .filter(store => store.ownerEmailOptOut !== true)
        .filter(store => !store.stripePilotInviteSentAt)
        .filter(store => {
            const status = Object.prototype.hasOwnProperty.call(store, 'publicationStatus')
                ? store.publicationStatus
                : (store.deployed === true || store.published === true ? 'published' : 'draft');
            return status === 'published';
        });
}

export async function sendStripePilotInvite(db, store, email) {
    const unsubscribeUrl = store?.id && store?.userId && store.ownerEmailOptOut !== true
        ? buildUnsubscribeUrl(store.id, store.userId) : '';
    const { subject, html } = buildStripePilotInviteEmail({
        storeName: store?.name,
        locale: store?.defaultLocale,
        unsubscribeUrl
    });
    return deliver(db, {
        kind: 'stripe_pilot_invite',
        to: email,
        subject,
        html,
        storeId: store?.id || null
    });
}
