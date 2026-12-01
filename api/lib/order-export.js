// Weekly orders export (W8, premium-only): a CSV of the last 7 days' orders
// emailed to the owner as an attachment.
//
// CSV opens directly in Excel (UTF-8 BOM + RFC 4180 quoting). The export
// rides the Monday engagement run (same segment family as the weekly digest)
// and shares its anti-spam contract: a store-level marker (export.lastSentAt)
// enforces ≥6.5 days between sends, and the marker lands even when no channel
// could send so a re-run cannot double-send. Zero orders in the window = no
// send and no marker burn (an empty spreadsheet is noise).
//
// Revenue truth: rows come from the orders themselves, cancelled excluded.
import { FieldValue } from './firebase-admin.js';
import { getFirebaseAuth } from './firebase-admin.js';
import { emailProviderConfigured, sendEmail } from './email-sender.js';
import { resolveOwnerEmail } from './owner-order-email.js';
import { isPremiumStore } from './premium-plan.js';
import { timestampMillis } from './timestamp.js';

export const EXPORT_WINDOW_DAYS = 7;
export const EXPORT_MIN_SPACING_MS = 6.5 * 24 * 60 * 60 * 1000;
// Newest first on the EXISTING composite index (storeId ASC, createdAt DESC),
// so the window always covers a store's latest orders. Without the ordering
// Firestore returns documents by id: a store with more lifetime orders than
// the limit would get an arbitrary subset and a silently incomplete export.
export const EXPORT_ORDERS_SCAN_LIMIT = 500;
export const EXPORT_MAX_ROWS = 1000;

// CSV-injection guard (OWASP): Excel evaluates a cell whose first character
// is = + - @ (or a tab/CR) as a formula — and RFC 4180 quotes do NOT stop it,
// `"=1+1,2"` still runs. So the neutralizing apostrophe goes on FIRST, then
// the quoting. Customer-typed fields (name, notes, product names) flow here.
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

export function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (FORMULA_TRIGGER.test(text)) text = `'${text}`;
    // RFC 4180: quote when the cell contains quote/comma/CR/LF; quotes double.
    if (/["\r\n,]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
}

// A subject line is a mail header: a merchant-editable store name must never
// inject CR/LF or an unbounded length into it.
export function safeEmailSubject(value, fallback = '') {
    // The control-character class IS the feature here: strip CRLF/tabs and
    // other C0 controls so a store name cannot smuggle a second header line.
    // eslint-disable-next-line no-control-regex
    const text = String(value ?? '').replace(/[\r\n\t\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    return text || fallback;
}

export function buildOrdersCsv(rows) {
    const header = [
        'orderNumber', 'createdAt', 'status', 'paymentMethod', 'deliveryType',
        'customerName', 'customerPhone', 'customerEmail', 'items', 'total', 'currency'
    ];
    const lines = [header.join(',')];
    for (const row of Array.isArray(rows) ? rows.slice(0, EXPORT_MAX_ROWS) : []) {
        lines.push([
            row.orderNumber,
            row.createdAt ? new Date(timestampMillis(row.createdAt)).toISOString() : '',
            row.status,
            row.paymentMethod,
            row.deliveryType,
            row.customerName,
            row.customerPhone,
            row.customerEmail,
            (Array.isArray(row.items) ? row.items : [])
                .map(item => `${item?.name || ''} x${Number(item?.quantity) || 0}`)
                .join('; '),
            Number(row.total) || 0,
            row.currency || 'MXN'
        ].map(csvCell).join(','));
    }
    return `\uFEFF${lines.join('\r\n')}`;
}

export function exportEligible(store, now = Date.now()) {
    if (!isPremiumStore(store, now)) return false;
    const last = timestampMillis(store?.export?.lastSentAt);
    return !last || now - last >= EXPORT_MIN_SPACING_MS;
}

function recordExportFailure(db, { storeId, error }) {
    return db.collection('notification_failures').add({
        type: 'email',
        kind: 'orders_export',
        error: String(error || 'Unknown error').slice(0, 300),
        storeId,
        createdAt: FieldValue.serverTimestamp()
    }).catch(() => {});
}

export async function sendWeeklyOrdersExport(db, store, { storeId, now = Date.now() } = {}) {
    const id = storeId || store?.id;
    if (!id) return { sent: false, reason: 'no_store_id' };
    if (!exportEligible(store, now)) return { sent: false, reason: 'not_eligible' };

    const start = now - EXPORT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    // Newest first (existing composite index), then the window filter: a
    // week holds far fewer orders than the scan limit.
    const scan = await db.collection('orders').where('storeId', '==', id)
        .orderBy('createdAt', 'desc').limit(EXPORT_ORDERS_SCAN_LIMIT).get();
    const weekOrders = scan.docs
        .map(doc => ({ ...doc.data(), id: doc.id }))
        .filter(order => {
            const created = timestampMillis(order.createdAt);
            return created >= start && created <= now && order.status !== 'cancelled';
        })
        .sort((a, b) => timestampMillis(a.createdAt) - timestampMillis(b.createdAt));

    // Silent fallback: an empty week ships no spreadsheet.
    if (weekOrders.length === 0) return { sent: false, reason: 'no_data' };

    const csv = buildOrdersCsv(weekOrders);
    const filename = `pedidos-${new Date(now).toISOString().slice(0, 10)}.csv`;
    const locale = String(store.defaultLocale || 'es');
    const lang = locale.toLowerCase().slice(0, 2);
    const copy = {
        es: {
            subject: (name) => `Exportación semanal de pedidos — ${name}`,
            heading: 'Tus pedidos de la semana',
            intro: (n) => `Adjuntamos ${n} pedido${n === 1 ? '' : 's'} de los últimos 7 días en CSV (se abre en Excel).`
        },
        en: {
            subject: (name) => `Weekly orders export — ${name}`,
            heading: 'This week\'s orders',
            intro: (n) => `Attached: ${n} order${n === 1 ? '' : 's'} from the last 7 days as CSV (opens in Excel).`
        },
        pt: {
            subject: (name) => `Exportação semanal de pedidos — ${name}`,
            heading: 'Seus pedidos da semana',
            intro: (n) => `Anexamos ${n} pedido${n === 1 ? '' : 's'} dos últimos 7 dias em CSV (abre no Excel).`
        }
    }[lang] || {};

    let ownerEmail;
    try {
        ownerEmail = await resolveOwnerEmail(getFirebaseAuth(), store);
    } catch (_) { ownerEmail = ''; }
    const recipient = String(ownerEmail || store.email || '').trim();

    const results = { email: 'skipped' };
    if (recipient.includes('@') && emailProviderConfigured()) {
        const send = await sendEmail({
            to: recipient,
            subject: copy.subject ? copy.subject(safeEmailSubject(store.name, 'Tu negocio')) : 'Weekly orders export',
            html: `<p>${copy.intro ? copy.intro(weekOrders.length) : `${weekOrders.length} orders attached`}</p>`,
            attachments: [{
                filename,
                content: Buffer.from(csv, 'utf8'),
                contentType: 'text/csv; charset=utf-8'
            }]
        });
        results.email = send.ok ? 'sent' : 'failed';
        if (!send.ok) await recordExportFailure(db, { storeId: id, error: send.error });
    } else if (recipient.includes('@')) {
        results.email = 'unavailable';
        await recordExportFailure(db, { storeId: id, error: 'email_provider_missing' });
    }

    // Marker lands even when the send failed: a re-run cannot double-send.
    await db.collection('stores').doc(id).update({
        export: { lastSentAt: new Date(now) },
        updatedAt: FieldValue.serverTimestamp()
    }).catch(async () => {
        await recordExportFailure(db, { storeId: id, error: 'marker_failed' });
    });
    return { sent: results.email === 'sent', results, rows: weekOrders.length };
}
