import { FieldPath } from 'firebase-admin/firestore';
import { orderError } from './order-inventory.js';

const DAY = 86400000;
const PAGE_SIZE = 250;
const MAX_ORDERS = 20000;
const money = value => Math.round(value * 100) / 100;
export function reportDate(value) {
  const parsed = value?.toDate ? value.toDate() : value?.seconds ? new Date(value.seconds * 1000) : new Date(value);
  return value && Number.isFinite(parsed.valueOf()) ? parsed : null;
}
function dayFormatter(timeZone) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { throw orderError(400, 'invalid_timezone', 'Selecciona una zona horaria válida.'); }
}
function formattedDay(formatter, date) {
  const p = Object.fromEntries(formatter.formatToParts(date).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
function validDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
// Find the first instant of the civil date. This handles 23/25-hour days and
// zones whose DST change skips midnight, without a timezone library.
export function startOfReportDay(day, timeZone) {
  const formatter = dayFormatter(timeZone);
  let low = Date.parse(day) - 2 * DAY;
  let high = Date.parse(day) + 2 * DAY;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (formattedDay(formatter, new Date(middle)) < day) low = middle + 1;
    else high = middle;
  }
  return new Date(low);
}
export function normalizeReportRange(input, now = new Date()) {
  const timeZone = input.timeZone || 'UTC';
  const formatter = dayFormatter(timeZone);
  const end = input.end || formattedDay(formatter, now);
  if (!validDay(end)) throw orderError(400, 'invalid_report_range', 'Elige una fecha final válida.');
  const start = input.start || new Date(Date.parse(end) - 29 * DAY).toISOString().slice(0, 10);
  if (!validDay(start) || !validDay(end) || start > end || Date.parse(end) - Date.parse(start) >= 366 * DAY) {
    throw orderError(400, 'invalid_report_range', 'Elige un periodo válido de hasta 366 días.');
  }
  const nextDay = new Date(Date.parse(end) + DAY).toISOString().slice(0, 10);
  return { start, end, timeZone, from: startOfReportDay(start, timeZone), to: startOfReportDay(nextDay, timeZone) };
}

export function summarizeStoreOrders(orders, range, ledgerRows = []) {
  const formatter = dayFormatter(range.timeZone);
  const statuses = { pending: 0, processing: 0, completed: 0, delivered: 0, cancelled: 0, other: 0 };
  const dayCounts = new Map();
  for (let day = Date.parse(range.start); day <= Date.parse(range.end); day += DAY) {
    dayCounts.set(new Date(day).toISOString().slice(0, 10), 0);
  }
  const products = new Map();
  // Mixed currencies: a store that changed currency has orders in both.
  // Headline numbers stay in the dominant currency; the full breakdown
  // travels as *ByCurrency maps (ui-audit 2026-10-17 P2).
  const allByCurrency = new Map();
  const completedByCurrency = new Map();
  const currencyCounts = new Map();
  let completedCount = 0;
  let archivedCount = 0;
  for (const order of orders) {
    const status = Object.hasOwn(statuses, order.status) ? order.status : 'other';
    statuses[status]++;
    if (order.orderLifecycleStatus === 'archived') archivedCount++;
    const amount = Number(order.total);
    const safeAmount = Number.isFinite(amount) ? amount : 0;
    const currency = String(order.currency || 'MXN').toUpperCase().slice(0, 8);
    currencyCounts.set(currency, (currencyCounts.get(currency) || 0) + 1);
    allByCurrency.set(currency, (allByCurrency.get(currency) || 0) + safeAmount);
    const date = reportDate(order.createdAt);
    const day = date && formattedDay(formatter, date);
    if (dayCounts.has(day)) dayCounts.set(day, dayCounts.get(day) + 1);
    if (['completed', 'delivered'].includes(status)) {
      completedCount++;
      completedByCurrency.set(currency, (completedByCurrency.get(currency) || 0) + safeAmount);
      for (const item of order.items || []) {
        const key = item.id || item.productId || item.name;
        const entry = products.get(key) || { name: String(item.name || 'Producto').slice(0, 200), quantity: 0, orderValue: 0 };
        const quantity = Number(item.quantity) || 0;
        entry.quantity += quantity;
        entry.orderValue += (Number(item.price) || 0) * quantity;
        products.set(key, entry);
      }
    }
  }
  const primaryCurrency = [...currencyCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0] || 'MXN';
  const completedOrderValue = completedByCurrency.get(primaryCurrency) || 0;
  const breakdown = map => Object.fromEntries([...map].map(([code, value]) => [code, money(value)]));
  // paidRevenue truth (2026-11 growth sprint): ONLY webhook-verified
  // paymentLedger rows count, never order status or WhatsApp delivery.
  // Captured money states are paid / partially_refunded / refunded (net of
  // refunds); 'disputed' stays excluded while the outcome is unresolved.
  // Zero ledgers in range keeps the historical null +
  // payment_confirmation_unavailable answer.
  const paidRevenueSummary = summarizePaidRevenue(ledgerRows, currencyCounts, primaryCurrency);
  return { totalOrders: orders.length, statuses, archivedCount,
    currency: primaryCurrency,
    currencies: [...allByCurrency.keys()],
    allOrderValue: money(allByCurrency.get(primaryCurrency) || 0),
    allOrderValueByCurrency: breakdown(allByCurrency),
    completedCount, completedOrderValue: money(completedOrderValue),
    completedOrderValueByCurrency: breakdown(completedByCurrency),
    averageCompletedOrderValue: completedCount ? money(completedOrderValue / completedCount) : null,
    ...paidRevenueSummary,
    dailyOrders: [...dayCounts].map(([date, orders]) => ({ date, orders })),
    topProducts: [...products.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5)
      .map(item => ({ ...item, orderValue: money(item.orderValue) })),
    recentOrders: orders.slice(0, 10).map(order => ({ id: order.id, orderNumber: order.orderNumber || '',
      status: order.status || 'unknown', total: Number(order.total) || 0,
      itemCount: (order.items || []).length, createdAt: reportDate(order.createdAt)?.toISOString() || null })) };
}

const LEDGER_CAPTURED_STATES = new Set(['paid', 'partially_refunded', 'refunded']);

function summarizePaidRevenue(ledgerRows, orderCurrencyCounts, orderPrimaryCurrency) {
  const captured = (Array.isArray(ledgerRows) ? ledgerRows : [])
    .filter(row => LEDGER_CAPTURED_STATES.has(row.status))
    .filter(row => Number.isSafeInteger(row.amountMinor) && row.amountMinor > 0);
  if (!captured.length) {
    return { paidRevenue: null, paidRevenueStatus: 'payment_confirmation_unavailable' };
  }
  const byCurrency = new Map();
  for (const row of captured) {
    const currency = String(row.currency || 'MXN').toUpperCase().slice(0, 8);
    const netMinor = row.amountMinor - Math.max(0, Number.isSafeInteger(row.refundedMinor) ? row.refundedMinor : 0);
    byCurrency.set(currency, (byCurrency.get(currency) || 0) + netMinor / 100);
  }
  const paidCurrencies = [...byCurrency.keys()];
  // A store with orders but no order-currency signal yet (empty report range
  // with ledgers in range cannot happen — ledgers only exist for orders), so
  // fall back to the ledger's dominant currency.
  let primary = orderPrimaryCurrency;
  if (!byCurrency.has(primary)) {
    primary = paidCurrencies[0] || 'MXN';
  }
  return {
    paidRevenue: money(byCurrency.get(primary) || 0),
    paidRevenueCurrency: primary,
    paidRevenueByCurrency: breakdownMoney(byCurrency),
    paidRevenueOrderCount: captured.length,
    paidRevenueStatus: 'verified_ledgers'
  };
}

function breakdownMoney(map) {
  return Object.fromEntries([...map].map(([code, value]) => [code, money(value)]));
}

export async function collectStoreReport(db, user, input, now = new Date()) {
  const storeId = input.storeId;
  if (typeof storeId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) throw orderError(400, 'invalid_store_id', 'Selecciona un negocio.');
  const range = normalizeReportRange(input, now);
  const storeRef = db.collection('stores').doc(storeId);
  const storeSnap = await storeRef.get();
  if (!storeSnap.exists) throw orderError(404, 'store_not_found', 'No encontramos ese negocio.');
  const store = storeSnap.data();
  if (user?.admin !== true && store.userId !== user?.uid) throw orderError(403, 'store_forbidden', 'No tienes permiso para ver este informe.');
  const base = db.collection('orders').where('storeId', '==', storeId);
  const period = base.where('createdAt', '>=', range.from).where('createdAt', '<', range.to)
    .orderBy('createdAt', 'desc');
  const fields = ['createdAt', 'status', 'total', 'currency', 'items', 'orderNumber', 'orderLifecycleStatus'];
  const orders = [];
  let cursor;
  while (true) {
    let query = period.select(...fields).limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    orders.push(...page.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    if (orders.length > MAX_ORDERS) throw orderError(413, 'report_range_too_large', 'Hay demasiados pedidos. Elige un periodo más corto.');
    if (page.size < PAGE_SIZE) break;
    cursor = page.docs[page.docs.length - 1];
  }
  // Webhook-verified payment ledgers created in the same range (composite
  // index paymentLedger(storeId ASC, createdAt DESC) — same shape as the
  // orders query). Only these rows may produce paidRevenue.
  const ledgerRows = [];
  const ledgerQuery = db.collection('paymentLedger')
    .where('storeId', '==', storeId)
    .where('createdAt', '>=', range.from)
    .where('createdAt', '<', range.to)
    .orderBy('createdAt', 'desc');
  let ledgerCursor;
  while (true) {
    let query = ledgerQuery.select('status', 'amountMinor', 'refundedMinor', 'currency').limit(PAGE_SIZE);
    if (ledgerCursor) query = query.startAfter(ledgerCursor);
    const page = await query.get();
    ledgerRows.push(...page.docs.map(doc => doc.data()));
    if (page.size < PAGE_SIZE) break;
    ledgerCursor = page.docs[page.docs.length - 1];
  }
  const [allCount, datedCount, daily] = await Promise.all([
    base.count().get(), base.where('createdAt', '>=', new Date('1970-01-01')).orderBy('createdAt', 'desc').count().get(),
    storeRef.collection('metricsDaily').where(FieldPath.documentId(), '>=', range.start)
      .where(FieldPath.documentId(), '<=', range.end).select('views').limit(366).get()
  ]);
  const metricsStartedAt = reportDate(store.metricsStartedAt);
  const fullUtcCoverage = metricsStartedAt && metricsStartedAt <= new Date(`${range.start}T00:00:00Z`);
  return { storeId, generatedAt: now.toISOString(), complete: true,
    range: { start: range.start, end: range.end, timeZone: range.timeZone,
      from: range.from.toISOString(), toExclusive: range.to.toISOString() },
    ...summarizeStoreOrders(orders, range, ledgerRows),
    coverage: { ordersWithoutComparableDate: Math.max(0, allCount.data().count - datedCount.data().count),
      includesArchivedOrders: true, deletedOrdersUnavailable: true,
      firstPublishedAt: reportDate(store.firstPublishedAt)?.toISOString() || null,
      firstPublicationStatus: store.firstPublicationStatus || 'unknown' },
    views: { timeZone: 'UTC', start: range.start, end: range.end,
      count: daily.docs.reduce((sum, doc) => sum + Math.max(0, Number(doc.data().views) || 0), 0),
      coverage: !metricsStartedAt ? 'unknown' : fullUtcCoverage ? 'complete' : 'partial',
      measuredSince: metricsStartedAt?.toISOString() || null,
      historicalCumulativeCount: typeof store.views === 'number' ? store.views : null } };
}
