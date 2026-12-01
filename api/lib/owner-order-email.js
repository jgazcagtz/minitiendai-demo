// Owner-facing "Nuevo pedido" transactional alert.
//
// Retention gap this closes (2026-11 audit): merchants learned about orders
// ONLY if the dashboard happened to be open — push has a dozen registered
// devices, Telegram is bound by ~2 of 238 stores, and the buyer confirmation
// email reaches the customer, never the store. This alert rides the same
// sendOrderNotifications path (cash/WhatsApp orders + captured payments), is
// rate-limited per owner, respects the owner email opt-out, and records its
// failures in notification_failures like every other channel.
import { checkRateLimit, escapeHtml } from './auth-middleware.js';
import { emailProviderConfigured, sendEmail } from './email-sender.js';
import { getFirebaseAuth } from './firebase-admin.js';
import { formatMoneyFor, localeForLang } from './money-format.js';
import { buildUnsubscribeUrl, emailShell } from './engagement-emails.js';

const OWNER_ALERT_HOUR_LIMIT = 30;

// Deep link straight to the orders panel. Query params sit before the hash so
// analytics still sees them; utm tags every owner-email CTA (retention P2).
export function ownerOrdersUrl(locale = 'es') {
  const origin = String(process.env.PUBLIC_APP_ORIGIN || 'https://app.minitiendai.com').replace(/\/$/, '');
  return `${origin}/dashboard.html?utm_source=email&utm_medium=transactional&utm_campaign=owner_order_alert&utm_content=${encodeURIComponent(locale)}#orders`;
}

// Store contact email wins; otherwise fall back to the owner's Firebase Auth
// account email. Shared with api/crons/engagement.js so both owners-facing
// senders resolve recipients identically.
export async function resolveOwnerEmail(auth, store) {
  const storeEmail = typeof store?.email === 'string' ? store.email.trim() : '';
  if (storeEmail.includes('@')) return storeEmail;
  try {
    const owner = await auth.getUser(store.userId);
    return typeof owner.email === 'string' && owner.email.includes('@') ? owner.email : '';
  } catch (_) {
    return '';
  }
}

const COPY = {
  es: {
    subject: (n, store) => `Nuevo pedido ${n} — ${store}`,
    heading: 'Nuevo pedido recibido',
    intro: (name) => (name ? `${name} acaba de hacer un pedido en tu tienda:` : 'Recibiste un nuevo pedido en tu tienda:'),
    product: 'Producto', qty: 'Cant.', total: 'Total:',
    customer: 'Cliente', phone: 'Teléfono', payment: 'Pago',
    cta: 'Ver el pedido',
    hint: 'Al abrir el panel puedes marcar el pedido como atendido en un toque.',
    unsubscribe: 'Dejar de recibir estos correos',
    items: (n) => (n === 1 ? '1 artículo' : `${n} artículos`)
  },
  en: {
    subject: (n, store) => `New order ${n} — ${store}`,
    heading: 'New order received',
    intro: (name) => (name ? `${name} just placed an order in your store:` : 'You received a new order in your store:'),
    product: 'Product', qty: 'Qty.', total: 'Total:',
    customer: 'Customer', phone: 'Phone', payment: 'Payment',
    cta: 'View the order',
    hint: 'Open the dashboard to mark the order as handled in one tap.',
    unsubscribe: 'Stop receiving these emails',
    items: (n) => (n === 1 ? '1 item' : `${n} items`)
  },
  pt: {
    subject: (n, store) => `Novo pedido ${n} — ${store}`,
    heading: 'Novo pedido recebido',
    intro: (name) => (name ? `${name} acabou de fazer um pedido na sua loja:` : 'Você recebeu um novo pedido na sua loja:'),
    product: 'Produto', qty: 'Qtd.', total: 'Total:',
    customer: 'Cliente', phone: 'Telefone', payment: 'Pagamento',
    cta: 'Ver o pedido',
    hint: 'Ao abrir o painel você pode marcar o pedido como atendido em um toque.',
    unsubscribe: 'Parar de receber esses e-mails',
    items: (n) => (n === 1 ? '1 artigo' : `${n} artigos`)
  }
};

function copyFor(locale) {
  const normalized = String(locale || '').toLowerCase();
  if (normalized.startsWith('en')) return COPY.en;
  if (normalized.startsWith('pt')) return COPY.pt;
  return COPY.es;
}

function safeText(value, maxLength = 100) {
  return escapeHtml(String(value ?? '').slice(0, maxLength));
}

export function buildOwnerOrderAlertEmail({ storeId = '', ownerId = '', storeName = '', orderNumber = '', items = [], total = 0, currency = 'MXN', locale = 'es', customerName = '', customerPhone = '', paymentMethod = '' } = {}) {
  const copy = copyFor(locale);
  const localeCode = String(locale || 'es').toLowerCase().startsWith('en') ? 'en' : String(locale || 'es').toLowerCase().startsWith('pt') ? 'pt' : 'es';
  const moneyLocale = localeForLang(String(locale || '').startsWith('en') ? 'en' : String(locale || '').startsWith('pt') ? 'pt' : 'es');
  const money = (value) => formatMoneyFor(value, { currency, locale: moneyLocale });
  const safeStore = safeText(storeName, 80) || 'MiniTiendAI';
  const itemCount = Array.isArray(items) ? items.length : 0;
  const rows = (Array.isArray(items) ? items : [])
    .map((item) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #eee;">${safeText(item.name, 100)}</td><td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${Number(item.quantity) || 0}</td><td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:right;">${money((Number(item.price) || 0) * (Number(item.quantity) || 0))}</td></tr>`)
    .join('');
  const detailRows = [
    customerName ? `<p style="color:#666;font-size:14px;margin:0 0 4px;">${copy.customer}: <strong>${safeText(customerName, 60)}</strong></p>` : '',
    customerPhone ? `<p style="color:#666;font-size:14px;margin:0 0 4px;">${copy.phone}: <strong>${safeText(customerPhone, 30)}</strong></p>` : '',
    paymentMethod ? `<p style="color:#666;font-size:14px;margin:0;">${copy.payment}: <strong>${safeText(paymentMethod, 30)}</strong></p>` : ''
  ].filter(Boolean).join('');
  return {
    subject: copy.subject(orderNumber, safeStore),
    html: emailShell({
      heading: copy.heading,
      headingGradient: 'linear-gradient(135deg, #10b981, #059669)',
      introHtml: `
                            <p style="color:#333;font-size:16px;line-height:1.6;margin:0 0 16px;">
                                ${copy.intro(customerName ? safeText(customerName, 60) : '')}
                                <strong>${safeText(orderNumber, 40)}</strong> · ${copy.items(itemCount)} · <strong style="color:#059669;">${money(total)} ${String(currency || 'MXN').toUpperCase()}</strong>
                            </p>
                            <table style="width:100%;border-collapse:collapse;margin:0 0 16px;">
                                <tr style="background:#f8f9fa;"><th style="padding:10px 12px;text-align:left;font-size:14px;color:#666;">${copy.product}</th><th style="padding:10px 12px;text-align:center;font-size:14px;color:#666;">${copy.qty}</th></tr>
                                ${rows}
                            </table>
                            ${detailRows}`,
      ctaLabel: copy.cta,
      ctaUrl: ownerOrdersUrl(localeCode),
      footerNote: copy.hint,
      unsubscribeUrl: buildUnsubscribeUrl(storeId, ownerId, localeCode),
      unsubscribeLabel: copy.unsubscribe
    })
  };
}

async function recordOwnerAlertFailure(db, { orderId, storeId, error }) {
  try {
    const { FieldValue } = await import('./firebase-admin.js');
    await db.collection('notification_failures').add({
      orderId: orderId || null,
      storeId: storeId || null,
      type: 'email',
      kind: 'owner_order',
      error: String(error || 'Unknown error').slice(0, 300),
      createdAt: FieldValue.serverTimestamp()
    });
  } catch (logError) {
    console.warn('[owner-order-email] failed to log failure:', logError?.message);
  }
}

// Per-owner hourly cap: the alert is transactional, but a runaway order loop
// must not flood any mailbox. Same Firestore limiter + fail-closed posture as
// the buyer email relay. `emailRequest` may be null (cron reconcile) — the
// identity is owner-scoped, so a stub request is enough.
async function ownerAlertAllowed(emailRequest, ownerId) {
  const request = emailRequest || { url: '/api/create-order', headers: {} };
  const sink = { setHeader() {}, status() { return this; }, json() {} };
  try {
    return await checkRateLimit(request, sink, {
      identity: `owner:${ownerId}`,
      scope: 'owner-order-email-hour',
      maxRequests: OWNER_ALERT_HOUR_LIMIT,
      windowMs: 60 * 60_000,
      useFirestore: true,
      failClosed: true
    });
  } catch (err) {
    console.warn('[owner-order-email] limiter failed:', err?.message);
    return false;
  }
}

// Returns { status } — 'sent' | 'skipped' | 'suppressed' | 'unavailable' |
// 'failed'. Never throws: failures land in notification_failures.
export async function sendOwnerOrderAlert(db, params, { auth = null } = {}) {
  const { store, orderId, storeId, orderNumber, items, total, currency, locale, storeName,
    customerName, customerPhone, paymentMethod, emailRequest = null } = params;
  const ownerId = store?.userId || store?.ownerId || '';
  if (!ownerId) return { status: 'skipped', reason: 'no_owner' };
  // Owner opt-out (unsubscribe footer, retention P2) is honored everywhere.
  if (store?.ownerEmailOptOut === true) return { status: 'skipped', reason: 'owner_opted_out' };

  let ownerAuth = auth;
  if (!ownerAuth) {
    try { ownerAuth = getFirebaseAuth(); } catch { ownerAuth = null; }
  }
  if (!ownerAuth) {
    await recordOwnerAlertFailure(db, { orderId, storeId, error: 'firebase_auth_unavailable' });
    return { status: 'failed', reason: 'firebase_auth_unavailable' };
  }
  const email = await resolveOwnerEmail(ownerAuth, store);
  if (!email) {
    // No reachable address is not a send failure — the dashboard/push still
    // alert this owner. Recorded so the gap stays observable.
    await recordOwnerAlertFailure(db, { orderId, storeId, error: 'owner_email_unresolvable' });
    return { status: 'skipped', reason: 'owner_email_unresolvable' };
  }

  if (!(await ownerAlertAllowed(emailRequest, ownerId))) {
    return { status: 'suppressed', reason: 'rate_limited' };
  }
  if (!emailProviderConfigured()) {
    await recordOwnerAlertFailure(db, { orderId, storeId, error: 'email_provider_missing' });
    return { status: 'unavailable', reason: 'email_provider_missing' };
  }

  const { subject, html } = buildOwnerOrderAlertEmail({
    storeId,
    ownerId,
    storeName: storeName || store?.name,
    orderNumber, items, total,
    currency: currency || (typeof store?.currency === 'string' ? store.currency : 'MXN'),
    locale, customerName, customerPhone, paymentMethod
  });
  const result = await sendEmail({ to: email, subject, html });
  if (!result.ok) {
    await recordOwnerAlertFailure(db, { orderId, storeId, error: result.error });
    return { status: 'failed', reason: result.error };
  }
  return { status: 'sent' };
}
