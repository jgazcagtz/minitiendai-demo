/**
 * Shared Telegram helpers used by /api/telegram-notify (authenticated test/status
 * messages) and /api/create-order (unauthenticated new-order notifications).
 *
 * Bot token is env-only; chatId comes from the store document or env fallback.
 */

import { formatMoneyFor, localeForLang } from './money-format.js';

// Telegram HTML mode only supports &, <, > — intentionally narrower than web escaping.
function escapeTelegramHtml(value) {
    if (value === undefined || value === null) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

const PAYMENT_METHOD_LABELS = {
    stripe_checkout: { es: 'Tarjeta (Stripe)', en: 'Card (Stripe)', pt: 'Cartão (Stripe)' },
    mercadopago_checkout: { es: 'Mercado Pago', en: 'Mercado Pago', pt: 'Mercado Pago' },
    paypal_checkout: { es: 'PayPal', en: 'PayPal', pt: 'PayPal' },
    whatsapp: { es: 'WhatsApp', en: 'WhatsApp', pt: 'WhatsApp' },
    paypal: { es: 'PayPal', en: 'PayPal', pt: 'PayPal' },
    paypal_link: { es: 'PayPal (link)', en: 'PayPal (link)', pt: 'PayPal (link)' },
    mercadopago_link: { es: 'Mercado Pago (link)', en: 'Mercado Pago (link)', pt: 'Mercado Pago (link)' },
    mercadolibre: { es: 'Mercado Libre', en: 'Mercado Libre', pt: 'Mercado Livre' }
};

export function formatNewOrderMessage(data) {
    const {
        orderNumber = 'N/A',
        customerName = 'Cliente',
        customerPhone = '',
        items = [],
        total = 0,
        storeName = 'Tu Tienda',
        paymentMethod = 'WhatsApp',
        deliveryType = 'pickup',
        customerAddress = '',
        customerNotes = '',
        locale = 'es',
        currency = 'MXN',
        captured = false
    } = data;

    const moneyLocale = localeForLang(locale);
    const money = value => formatMoneyFor(value, { currency, locale: moneyLocale });

    const copy = locale === 'en'
        ? {
            title: captured ? '💰 PAYMENT CONFIRMED — NEW ORDER!' : 'NEW ORDER!', order: 'Order', customer: 'Customer', products: 'Products',
            payment: 'Payment', delivery: 'Home delivery', pickup: 'Store pickup', phone: 'Phone',
            address: 'Address', notes: 'Notes', date: 'Date', defaultCustomer: 'Customer'
        }
        : locale === 'pt'
        ? {
            title: captured ? '💰 PAGAMENTO CONFIRMADO — NOVO PEDIDO!' : 'NOVO PEDIDO!', order: 'Pedido', customer: 'Cliente', products: 'Produtos',
            payment: 'Pagamento', delivery: 'Entrega em domicílio', pickup: 'Retirada na loja', phone: 'Tel',
            address: 'Endereço', notes: 'Observações', date: 'Data', defaultCustomer: 'Cliente'
        }
        : {
            title: captured ? '💰 PAGO CONFIRMADO — ¡NUEVO PEDIDO!' : '¡NUEVO PEDIDO!', order: 'Pedido', customer: 'Cliente', products: 'Productos',
            payment: 'Pago', delivery: 'A Domicilio', pickup: 'Recoger en Local', phone: 'Tel',
            address: 'Dirección', notes: 'Notas', date: 'Fecha', defaultCustomer: 'Cliente'
        };
    const paymentLabel = PAYMENT_METHOD_LABELS[paymentMethod]?.[locale] || PAYMENT_METHOD_LABELS[paymentMethod]?.es || paymentMethod;

    const itemsList = items.map(item => {
        const name = escapeTelegramHtml(item?.name);
        const qty = Number(item?.quantity) || 0;
        const price = Number(item?.price) || 0;
        const variantStr = item?.selectedVariants
            ? ' (' + Object.values(item.selectedVariants).map(v => escapeTelegramHtml(String(v))).join(' / ') + ')'
            : '';
        return `  • ${name}${variantStr} x${qty} — ${money(price * qty)}`;
    }).join('\n');

    const deliveryLabel = deliveryType === 'delivery' ? copy.delivery : copy.pickup;
    const phoneText = customerPhone ? `\n${copy.phone}: ${escapeTelegramHtml(customerPhone)}` : '';
    const addressText = (deliveryType === 'delivery' && customerAddress)
        ? `\n${copy.address}: ${escapeTelegramHtml(customerAddress)}`
        : '';
    const notesText = customerNotes ? `\n${copy.notes}: ${escapeTelegramHtml(customerNotes)}` : '';
    const totalNum = Number(total) || 0;

    return `<b>${copy.title}</b>

<b>${escapeTelegramHtml(storeName)}</b>
${copy.order}: <b>#${escapeTelegramHtml(orderNumber)}</b>

${copy.customer}: <b>${escapeTelegramHtml(customerName || copy.defaultCustomer)}</b>${phoneText}

<b>${copy.products}:</b>
${itemsList}

<b>Total: ${money(totalNum)} ${String(currency || 'MXN').toUpperCase()}</b>
${copy.payment}: ${escapeTelegramHtml(paymentLabel)}${captured ? ' ✅' : ''}
${deliveryLabel}${addressText}${notesText}

${copy.date}: ${new Date().toLocaleString(moneyLocale, { timeZone: 'America/Mexico_City' })}`;
}

export function formatOrderStatusMessage(data) {
    const {
        orderNumber = 'N/A',
        customerName = 'Cliente',
        oldStatus = '',
        newStatus = '',
        storeName = 'Tu Tienda'
    } = data;

    const statusLabels = {
        'pending': 'Pendiente',
        'processing': 'En Proceso',
        'completed': 'Completado',
        'cancelled': 'Cancelado'
    };

    const newStatusLabel = statusLabels[newStatus] || escapeTelegramHtml(newStatus);
    const oldStatusLabel = statusLabels[oldStatus] || escapeTelegramHtml(oldStatus);

    return `<b>Actualización de Pedido</b>

${escapeTelegramHtml(storeName)}
Pedido: <b>#${escapeTelegramHtml(orderNumber)}</b>
Cliente: ${escapeTelegramHtml(customerName)}

Estado: ${oldStatusLabel} → ${newStatusLabel}

Fecha: ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}`;
}

export function formatTestMessage(data) {
    const { storeName = 'Tu Tienda' } = data;
    return `<b>¡Notificación de prueba exitosa!</b>

${escapeTelegramHtml(storeName)}

Las notificaciones de Telegram están configuradas correctamente.
Recibirás alertas cada vez que llegue un nuevo pedido.

MiniTiendAI`;
}

/**
 * Verify the bot can reach a chat before it is bound to a store. getChat
 * succeeds only for chats the bot has already seen (the merchant opened the
 * bot and pressed Start), which is exactly the precondition for delivering
 * order notifications. Returns {ok, description?} matching Telegram API shape;
 * never throws on network errors.
 */
export async function getTelegramChat({ botToken, chatId }) {
    if (!botToken || !chatId) {
        return { ok: false, description: 'Missing botToken/chatId' };
    }
    try {
        const resp = await fetch(
            `https://api.telegram.org/bot${botToken}/getChat?chat_id=${encodeURIComponent(chatId)}`,
            { method: 'POST', signal: globalThis.AbortSignal.timeout(10_000) }
        );
        const json = await resp.json().catch(() => ({}));
        if (!json.ok) {
            return { ok: false, description: json.description || `HTTP ${resp.status}` };
        }
        return { ok: true, chat: json.result };
    } catch (err) {
        console.warn('[telegram] getChat network error:', err.message);
        return { ok: false, description: err.message };
    }
}

/**
 * Send a message to Telegram. Returns {ok, description?} matching Telegram API
 * shape. Does not throw on network errors — logs and returns {ok:false}.
 */
export async function sendTelegramMessage({ botToken, chatId, text }) {
    if (!botToken || !chatId || !text) {
        return { ok: false, description: 'Missing botToken/chatId/text' };
    }
    try {
        const resp = await fetch(
            `https://api.telegram.org/bot${botToken}/sendMessage`,
            {
                method: 'POST',
                // Bounded so a hung Telegram API cannot stall a checkout or a
                // settings test call until the function deadline.
                signal: globalThis.AbortSignal.timeout(10_000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_id: chatId,
                    text,
                    parse_mode: 'HTML',
                    disable_web_page_preview: true
                })
            }
        );
        const json = await resp.json().catch(() => ({}));
        if (!json.ok) {
            console.warn('[telegram] sendMessage failed:', json.description || resp.status);
            return { ok: false, description: json.description || `HTTP ${resp.status}` };
        }
        return { ok: true };
    } catch (err) {
        console.warn('[telegram] network error:', err.message);
        return { ok: false, description: err.message };
    }
}
