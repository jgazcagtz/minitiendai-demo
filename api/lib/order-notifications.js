// Shared post-order notification bundle: Telegram + web push to the store
// owner and a confirmation email to the buyer.
//
// create-order fires it for cash/WhatsApp orders right after the buyer
// response. The payments side (webhook/reconcile) fires it once when an
// integrated payment is captured, because the checkout handler returns before
// the money has cleared and the capture reconciliation is the first moment
// the paid order exists. Every channel catches its own failures and records
// them in notification_failures so a missed alert stays observable instead of
// silently disappearing.
import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { formatNewOrderMessage, sendTelegramMessage } from './telegram.js';
import { sendOrderPushToOwner } from './push.js';
import { formatMoneyFor, localeForLang } from './money-format.js';
import { checkRateLimit, escapeHtml, sanitizePrompt } from './auth-middleware.js';
import { emailProviderConfigured, sendEmail } from './email-sender.js';
import { sendOwnerOrderAlert } from './owner-order-email.js';
import { isPremiumStore } from './premium-plan.js';

function cleanField(value, maxLength = 500) {
    if (typeof value !== 'string') return '';
    // Light sanitization appropriate for customer-entered text (not prompts).
    return sanitizePrompt(value, { maxLength });
}

function safeEmailText(value, maxLength = 500) {
    return escapeHtml(cleanField(value, maxLength));
}

export async function recordNotificationFailure(db, payload) {
    try {
        await db.collection('notification_failures').add({
            ...payload,
            createdAt: FieldValue.serverTimestamp()
        });
    } catch (logError) {
        console.warn('[order-notifications] failed to log notification failure:', logError?.message);
    }
}

// Audit B6: the customer-email relay must not scale with order volume —
// send-once per (storeId,email) per 10 minutes and a hard hourly cap per
// store, far below the order limits. The limiter normally writes its 429 to
// the response; here the order already succeeded, so denials land on a sink
// and simply suppress the email. Fail-closed: no limiter, no email.
// `emailRequest` may be null (cron reconcile has no request) — a stub
// request substitutes: the limiter identity is store+email scoped, never
// request-derived, so paid buyers get their confirmation either way
// (2026-11 retention audit).
async function orderEmailAllowed(emailRequest, storeId, email) {
    const request = emailRequest || { url: '/api/payments/reconcile', headers: {} };
    const sink = {
        setHeader() {},
        status() {
            return this;
        },
        json() {}
    };
    const emailKey = `hash:${crypto.createHash('sha256').update(`${storeId}:${String(email).toLowerCase()}`).digest('hex').slice(0, 40)}`;
    try {
        const cooldown = await checkRateLimit(request, sink, {
            identity: emailKey,
            scope: 'order-email-once',
            maxRequests: 1,
            windowMs: 10 * 60_000,
            useFirestore: true,
            failClosed: true
        });
        if (!cooldown) return false;
        return await checkRateLimit(request, sink, {
            identity: `store:${storeId}`,
            scope: 'order-email-hour',
            maxRequests: 20,
            windowMs: 60 * 60_000,
            useFirestore: true,
            failClosed: true
        });
    } catch (err) {
        console.warn('[order-notifications] email relay limiter failed:', err?.message);
        return false;
    }
}

export async function sendOrderNotifications(db, params) {
    const {
        store,
        orderId,
        storeId,
        orderNumber,
        items,
        total,
        currency,
        customerName,
        customerPhone,
        customerEmail,
        customerAddress,
        customerNotes,
        paymentMethod,
        deliveryType,
        locale,
        storeName,
        emailRequest = null,
        captured = false
    } = params;

    // Telegram notification to the store owner (with failure logging).
    // Bot token comes from env; chatId from the store document.
    const telegramChatId = typeof store.telegramChatId === 'string' ? store.telegramChatId.trim() : '';
    const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN;
    if (telegramBotToken && telegramChatId) {
        const telegramText = formatNewOrderMessage({
            orderNumber,
            customerName,
            customerPhone,
            items,
            total,
            storeName,
            paymentMethod,
            deliveryType,
            customerAddress,
            customerNotes,
            locale,
            currency: currency || store.currency || 'MXN',
            captured
        });
        try {
            // sendTelegramMessage never throws: it reports failures as
            // { ok: false }. Check the result so a dead/rotated token or a
            // bot blocked by the merchant still lands in
            // notification_failures instead of failing silently.
            const result = await sendTelegramMessage({
                botToken: telegramBotToken,
                chatId: telegramChatId,
                text: telegramText
            });
            if (!result?.ok) throw new Error(result?.description || 'telegram_send_failed');
        } catch (err) {
            console.warn('[order-notifications] telegram error:', err?.message);
            await recordNotificationFailure(db, {
                orderId,
                storeId,
                type: 'telegram',
                error: cleanField(err?.message || 'Unknown error', 300)
            });
        }
    }

    // Web push notification to the store owner's registered devices.
    // Never blocks the response. The route is guaranteed for every plan; for
    // PREMIUM stores a "no registered tokens" outcome is actionable health
    // data (W7) and lands in notification_failures so the merchant can see
    // exactly why an instant push did not arrive. Free stores keep the
    // existing silent behavior — premium never removes, it adds.
    let pushResult;
    try {
        pushResult = await sendOrderPushToOwner(db, {
            store,
            order: {
                locale,
                orderNumber,
                storeName,
                items,
                total,
                currency: currency || (typeof store.currency === 'string' ? store.currency : 'MXN'),
                orderId,
                storeId
            }
        });
        if (pushResult.removed > 0) {
            console.info(`[order-notifications] pruned ${pushResult.removed} stale push token(s)`);
        }
        if (pushResult.skipped === 'no_tokens' && isPremiumStore(store)) {
            await recordNotificationFailure(db, {
                orderId,
                storeId,
                type: 'push',
                kind: 'push_no_tokens',
                error: 'no_registered_tokens'
            });
        }
    } catch (err) {
        console.warn('[order-notifications] push error:', err?.message);
        await recordNotificationFailure(db, {
            orderId,
            storeId,
            type: 'push',
            error: cleanField(err?.message || 'Unknown error', 300)
        });
    }

    // Owner "Nuevo pedido" alert email (retention: without it, merchants
    // without the dashboard open are blind to orders — push has a dozen
    // devices, Telegram ~2 of 238 stores). Rate-limited per owner and
    // recorded in notification_failures on any miss, like every channel.
    try {
        const ownerAlert = await sendOwnerOrderAlert(db, {
            store,
            orderId,
            storeId,
            orderNumber,
            items,
            total,
            currency,
            locale,
            storeName,
            customerName,
            customerPhone,
            paymentMethod,
            emailRequest
        });
        if (ownerAlert.status === 'sent') console.info('[order-notifications] owner alert emailed');
    } catch (err) {
        console.warn('[order-notifications] owner email error:', err?.message);
        await recordNotificationFailure(db, {
            orderId,
            storeId,
            type: 'email',
            kind: 'owner_order',
            error: cleanField(err?.message || 'Unknown error', 300)
        });
    }

    // Customer confirmation email (fire-and-forget).
    const emailProviderReady = Boolean(emailProviderConfigured());
    if (emailProviderReady && customerEmail && (await orderEmailAllowed(emailRequest, storeId, customerEmail))) {
        const emailLocale = localeForLang(locale);
        const emailMoney = value => formatMoneyFor(value, { currency: currency || 'MXN', locale: emailLocale });
        const emailCopy = locale === 'en'
            ? {
                title: 'Order confirmed', greeting: 'Hello', received: 'Your order has been received.',
                product: 'Product', quantity: 'Qty.', subtotal: 'Subtotal', total: 'Total:', store: 'Store:',
                footer: 'Automated email from MiniTiendAI', subject: `Order ${orderNumber} confirmed`,
                ctaTrack: 'Track my order', ctaStore: 'Back to the store',
                reviewNote: 'When your order arrives, a review from you helps this business a lot.'
            }
            : locale === 'pt'
            ? {
                title: 'Pedido confirmado', greeting: 'Olá', received: 'Seu pedido foi recebido.',
                product: 'Produto', quantity: 'Qtd.', subtotal: 'Subtotal', total: 'Total:', store: 'Loja:',
                footer: 'E-mail automático do MiniTiendAI', subject: `Pedido ${orderNumber} confirmado`,
                ctaTrack: 'Acompanhar meu pedido', ctaStore: 'Voltar à loja',
                reviewNote: 'Quando seu pedido chegar, sua avaliação ajuda muito esta loja.'
            }
            : {
                title: 'Pedido confirmado', greeting: 'Hola', received: 'Tu pedido ha sido recibido.',
                product: 'Producto', quantity: 'Cant.', subtotal: 'Subtotal', total: 'Total:', store: 'Tienda:',
                footer: 'Correo automático de MiniTiendAI', subject: `Pedido ${orderNumber} confirmado`,
                ctaTrack: 'Consultar mi pedido', ctaStore: 'Volver a la tienda',
                reviewNote: 'Cuando llegue tu pedido, una reseña tuya ayuda muchísimo a este negocio.'
            };
        const itemRows = items
            .map(i => `<tr><td style="padding:8px 12px;border-bottom:1px solid #eee;">${safeEmailText(i.name, 100)}</td><td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${i.quantity}</td><td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;">${emailMoney(i.price * i.quantity)}</td></tr>`)
            .join('');
        const emailHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;font-family:'Segoe UI',sans-serif;background:#f4f4f4;"><table style="width:100%;border-collapse:collapse;"><tr><td align="center" style="padding:40px 0;"><table style="width:600px;max-width:100%;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.1);"><tr><td style="background:linear-gradient(135deg,#ff3131,#ff6b6b);padding:24px 40px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:24px;">Pedido Confirmado</h1></td></tr><tr><td style="padding:32px 40px;"><p style="color:#333;font-size:16px;margin:0 0 8px;">Hola <strong>${safeEmailText(customerName, 60)}</strong>,</p><p style="color:#666;font-size:15px;margin:0 0 24px;">Tu pedido <strong>${orderNumber}</strong> ha sido recibido.</p><table style="width:100%;border-collapse:collapse;margin:0 0 24px;"><tr style="background:#f8f9fa;"><th style="padding:10px 12px;text-align:left;font-size:14px;color:#666;">Producto</th><th style="padding:10px 12px;text-align:center;font-size:14px;color:#666;">Cant.</th><th style="padding:10px 12px;text-align:right;font-size:14px;color:#666;">Subtotal</th></tr>${itemRows}<tr><td colspan="2" style="padding:12px;text-align:right;font-weight:700;">Total:</td><td style="padding:12px;text-align:right;font-weight:700;font-size:18px;color:#ff3131;">${emailMoney(total)}</td></tr></table><p style="color:#666;font-size:14px;margin:0;">Tienda: <strong>${safeEmailText(storeName, 100)}</strong></p></td></tr><tr><td style="background:#f8f9fa;padding:16px 40px;text-align:center;border-top:1px solid #eee;"><p style="color:#999;font-size:12px;margin:0;">Correo automático de MiniTiendAI</p></td></tr></table></td></tr></table></body></html>`;

        const localizedEmailHtml = locale === 'en'
            ? emailHtml
                .replace(/(<h1[^>]*>).*?(<\/h1>)/, `$1${emailCopy.title}$2`)
                .replace(/Hola (?=<strong>)/, `${emailCopy.greeting} `)
                .replace(/Tu pedido <strong>.*?<\/strong> ha sido recibido\./, `Your order <strong>${orderNumber}</strong> has been received.`)
                .replace('>Producto<', `>${emailCopy.product}<`)
                .replace('>Cant.<', `>${emailCopy.quantity}<`)
                .replace('>Tienda: <', `>${emailCopy.store} <`)
                .replace(/Correo autom[^<]*MiniTiendAI/, emailCopy.footer)
            : locale === 'pt'
            ? emailHtml
                .replace(/(<h1[^>]*>).*?(<\/h1>)/, `$1${emailCopy.title}$2`)
                .replace(/Hola (?=<strong>)/, `${emailCopy.greeting} `)
                .replace(/Tu pedido <strong>.*?<\/strong> ha sido recibido\./, `Seu pedido <strong>${orderNumber}</strong> foi recebido.`)
                .replace('>Producto<', `>${emailCopy.product}<`)
                .replace('>Cant.<', `>${emailCopy.quantity}<`)
                .replace('>Tienda: <', `>${emailCopy.store} <`)
                .replace(/Correo autom[^<]*MiniTiendAI/, emailCopy.footer)
            : emailHtml;

        // A captured payment means the money cleared — say so, per locale.
        const capturedHtml = captured ? localizedEmailHtml
            .replace(/ha sido recibido\./, 'fue recibido y el pago quedó confirmado.')
            .replace(/has been received\./, 'was received and the payment was confirmed.')
            .replace(/foi recebido\./, 'foi recebido e o pagamento foi confirmado.')
            : localizedEmailHtml;

        // Retention (2026-11 audit): the confirmation used to contain zero
        // links — a buyer had no way back. Add the store link and a
        // prefilled tracking deep link (?track=1 opens the storefront's
        // tracking card with this order already loaded). The platform URL
        // 308s to the store's custom domain when one is active.
        const siteOrigin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '');
        const storeUrl = `${siteOrigin}/tienda/${encodeURIComponent(storeId)}`;
        const trackUrl = `${storeUrl}?track=1&orderNumber=${encodeURIComponent(orderNumber)}`
            + (customerPhone ? `&phone=${encodeURIComponent(customerPhone)}` : '')
            + (customerEmail ? `&email=${encodeURIComponent(customerEmail)}` : '');
        const ctaHtml = `<div style="text-align:center;margin:20px 0 4px;"><a href="${trackUrl}" style="display:inline-block;background:#ff3131;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 26px;border-radius:10px;">${emailCopy.ctaTrack}</a>&nbsp;<a href="${storeUrl}" style="display:inline-block;border:2px solid #ff3131;color:#ff3131;text-decoration:none;font-weight:600;font-size:15px;padding:10px 24px;border-radius:10px;">${emailCopy.ctaStore}</a></div><p style="color:#999;font-size:12px;line-height:1.6;margin:10px 0 0;text-align:center;">${emailCopy.reviewNote}</p>`;
        const linkedHtml = capturedHtml.replace(
            '<tr><td style="background:#f8f9fa;padding:16px 40px;',
            `${ctaHtml}<tr><td style="background:#f8f9fa;padding:16px 40px;`
        );
        const subject = captured ? `Pago confirmado — ${emailCopy.subject}` : emailCopy.subject;

        try {
            const emailResult = await sendEmail({ to: customerEmail, subject, html: linkedHtml });
            if (!emailResult.ok) {
                throw new Error(emailResult.error);
            }
        } catch (err) {
            console.warn('[order-notifications] customer email failed:', err?.message);
            await recordNotificationFailure(db, {
                orderId,
                storeId,
                type: 'email',
                error: cleanField(err?.message || 'Unknown error', 300)
            });
        }
    } else if (!emailProviderReady && customerEmail) {
        // Honesty: while email is unconfigured the buyer confirmation is
        // dropped — record it like telegram/push failures instead of letting
        // it vanish (the /api/health emailConfigured flag shows the cause).
        console.warn('[order-notifications] customer email skipped: no email provider configured');
        await recordNotificationFailure(db, {
            orderId,
            storeId,
            type: 'email',
            error: 'email_provider_missing'
        });
    }
}

// Money states that owe the merchant/buyer a notifications round. A capture
// that first appears as partial_refunded/refunded/disputed (refund/chargeback
// landed before any observer saw 'paid') still gets its one alert — waiting
// for a 'paid' that will never come again burned the alert forever (W2-5).
const NOTIFIABLE_PAYMENT_STATUSES = new Set(['paid', 'partial_refunded', 'refunded', 'disputed']);

// Notify the merchant and buyer exactly once when an integrated payment is
// captured. The exactly-once claim happens INSIDE a transaction: the webhook
// and the reconcile cron can observe the same capture concurrently, and a
// plain read-then-write let both pass the claim check and double-send
// Telegram/push (2026-11 state-machine audit). The claim writes
// notificationsAttemptedAt; notificationsSentAt lands only after the send
// resolves, so a crash between claim and send stays detectable
// (reconcileNotificationClaims records it as 'notification_claim_lost').
export async function notifyPaidOrder(db, orderId, { emailRequest = null } = {}) {
    const orderRef = db.collection('orders').doc(orderId);
    const claimedOrder = await db.runTransaction(async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists) return null;
        const order = orderSnap.data();
        if (!NOTIFIABLE_PAYMENT_STATUSES.has(order.paymentStatus)) return null;
        if (order.notificationsSentAt || order.notificationsAttemptedAt) return null;
        transaction.update(orderRef, { notificationsAttemptedAt: FieldValue.serverTimestamp() });
        return order;
    });
    if (!claimedOrder) return false;
    const order = claimedOrder;
    const storeSnap = await db.collection('stores').doc(order.storeId).get();
    if (!storeSnap.exists) return false;
    await sendOrderNotifications(db, {
        store: storeSnap.data(),
        orderId,
        storeId: order.storeId,
        orderNumber: order.orderNumber,
        items: order.items,
        total: order.total,
        currency: order.currency || (typeof storeSnap.data().currency === 'string' ? storeSnap.data().currency : 'MXN'),
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        customerEmail: order.customerEmail,
        customerAddress: order.customerAddress,
        customerNotes: order.customerNotes,
        paymentMethod: order.paymentMethod,
        deliveryType: order.deliveryType,
        locale: order.locale,
        storeName: order.storeName,
        emailRequest,
        captured: true
    });
    // Sent-marker only after the send resolved: attempted-without-sent is the
    // claim-lost signal the payment reconcile cron reports.
    await orderRef.update({ notificationsSentAt: FieldValue.serverTimestamp() }).catch(() => {});
    return true;
}

function timestampMillis(value) {
    if (value instanceof Date) return value.getTime();
    if (value && typeof value.toMillis === 'function') return value.toMillis(); // Firestore Timestamp
    const numeric = Number(value);
    const parsed = Number.isFinite(numeric) ? numeric : Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

// A claimed notification round whose send never resolved for over 10 minutes
// is a lost owner/buyer alert. The payment reconcile cron sweeps the orders it
// already inspected and records each loss once in notification_failures
// ('notification_claim_lost') — the marker notificationsClaimLostAt keeps the
// record one-shot per order.
export const NOTIFICATION_CLAIM_LOST_AFTER_MS = 10 * 60 * 1000;

export async function reconcileNotificationClaims(db, orderIds, now = Date.now()) {
    const seen = new Set();
    let recorded = 0;
    for (const orderId of Array.isArray(orderIds) ? orderIds : []) {
        const id = String(orderId || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        try {
            const orderRef = db.collection('orders').doc(id);
            const orderSnap = await orderRef.get();
            if (!orderSnap.exists) continue;
            const order = orderSnap.data() || {};
            const attemptedAt = timestampMillis(order.notificationsAttemptedAt);
            if (!attemptedAt || order.notificationsSentAt || order.notificationsClaimLostAt) continue;
            if (now - attemptedAt <= NOTIFICATION_CLAIM_LOST_AFTER_MS) continue;
            // Record before marking: a lost marker can duplicate a record on
            // the next sweep, but a premature marker would erase the evidence.
            await recordNotificationFailure(db, {
                orderId: id,
                storeId: order.storeId || null,
                type: 'notification_claim_lost',
                error: 'attempted_without_send_over_10m'
            });
            await orderRef.update({ notificationsClaimLostAt: FieldValue.serverTimestamp() }).catch(() => {});
            recorded++;
        } catch {
            // One unreadable order must never stop the rest of the sweep.
        }
    }
    return recorded;
}
