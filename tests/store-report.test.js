import { describe, expect, it } from 'vitest';
import { collectStoreReport, normalizeReportRange, summarizeStoreOrders } from '../api/lib/store-report.js';

describe('merchant reporting periods', () => {
  it('uses Mexico City local dates and excludes the next local day', () => {
    const range = normalizeReportRange({ start: '2026-08-01', end: '2026-08-31', timeZone: 'America/Mexico_City' });
    expect(range.from.toISOString()).toBe('2026-08-01T06:00:00.000Z');
    expect(range.to.toISOString()).toBe('2026-09-01T06:00:00.000Z');
  });
  it('handles a DST spring-forward day and rejects invalid periods/zones', () => {
    const range = normalizeReportRange({ start: '2026-03-08', end: '2026-03-08', timeZone: 'America/New_York' });
    expect(range.to - range.from).toBe(23 * 3600000);
    for (const input of [{ start: '2026-02-30', end: '2026-03-01' }, { start: '2025-01-01', end: '2026-09-01' }, { timeZone: 'Invalid/Zone' }]) {
      expect(() => normalizeReportRange(input)).toThrow();
    }
  });
  it('separates cancelled/completed values and never calls order totals paid revenue', () => {
    const range = normalizeReportRange({ start: '2026-08-01', end: '2026-08-31', timeZone: 'America/Mexico_City' });
    const report = summarizeStoreOrders([
      { createdAt: new Date('2026-08-02T03:00:00Z'), status: 'completed', total: 20, items: [{ id: 'a', name: 'A', price: 10, quantity: 2 }] },
      { createdAt: new Date('2026-08-02T07:00:00Z'), status: 'cancelled', total: 100, orderLifecycleStatus: 'archived', items: [{ id: 'b', price: 100, quantity: 1 }] }
    ], range);
    expect(report.totalOrders).toBe(2);
    expect(report.completedOrderValue).toBe(20);
    expect(report.paidRevenue).toBeNull();
    expect(report.statuses.cancelled).toBe(1);
    expect(report.archivedCount).toBe(1);
    expect(report.dailyOrders.slice(0, 2).map(day => day.orders)).toEqual([1, 1]);
    expect(report.topProducts).toEqual([{ name: 'A', quantity: 2, orderValue: 20 }]);
  });
});

function reportDb(count = 600, ledgerRows = []) {
  const all = Array.from({ length: count }, (_, i) => ({ id: `o${i}`, createdAt: new Date('2026-08-15T12:00:00Z'), status: i % 2 ? 'completed' : 'cancelled', total: 10, items: [] }));
  let reads = 0;
  function query(offset = 0, limit = count, dated = false) {
    return { where(field) { return query(offset, limit, dated || field === 'createdAt'); }, orderBy() { return this; }, select() { return this; },
      limit(max) { return query(offset, max, dated); }, startAfter(doc) { return query(Number(doc.id.slice(1)) + 1, limit, dated); },
      count() { return { get: async () => ({ data: () => ({ count: count + (dated ? 0 : 3) }) }) }; },
      async get() { reads++; const docs = all.slice(offset, offset + limit).map(value => ({ id: value.id, data: () => value })); return { docs, size: docs.length }; } };
  }
  // paymentLedger fake: same chained-query shape over its own row set.
  function ledgerQuery(offset = 0, limit = ledgerRows.length) {
    return { where() { return this; }, orderBy() { return this; }, select() { return this; },
      limit(max) { return ledgerQuery(offset, max); }, startAfter(doc) { return ledgerQuery(Number(String(doc).slice(1)) + 1, limit); },
      async get() { const docs = ledgerRows.slice(offset, offset + limit).map(value => ({ id: value.id, data: () => value })); return { docs, size: docs.length }; } };
  }
  const daily = { where() { return this; }, select() { return this; }, limit() { return this; }, get: async () => ({ docs: [] }) };
  return { get reads() { return reads; }, collection: name => name === 'orders' ? query() : name === 'paymentLedger' ? ledgerQuery() : ({ doc: () => ({
    get: async () => ({ exists: true, data: () => ({ userId: 'owner', views: 999 }) }), collection: () => daily
  }) }) };
}
describe('complete server-side merchant report', () => {
  it('reads every page beyond 25 orders and reports unknown historical coverage', async () => {
    const db = reportDb();
    const report = await collectStoreReport(db, { uid: 'owner' }, { storeId: 'shop', start: '2026-08-01', end: '2026-08-31' });
    expect(db.reads).toBe(3);
    expect(report.totalOrders).toBe(600);
    expect(report.completedOrderValue).toBe(3000);
    expect(report.coverage.ordersWithoutComparableDate).toBe(3);
    expect(report.views).toMatchObject({ count: 0, coverage: 'unknown', historicalCumulativeCount: 999, timeZone: 'UTC' });
  });
  it('never reads another owner’s order collection', async () => {
    const db = reportDb(60);
    await expect(collectStoreReport(db, { uid: 'other' }, { storeId: 'shop' })).rejects.toMatchObject({ code: 'store_forbidden' });
    expect(db.reads).toBe(0);
  });
  it('refuses to label an oversized result as complete', async () => {
    await expect(collectStoreReport(reportDb(20001), { uid: 'owner' }, {
      storeId: 'shop', start: '2026-08-01', end: '2026-08-31'
    })).rejects.toMatchObject({ status: 413, code: 'report_range_too_large' });
  });
});

// paidRevenue truth (2026-11 growth sprint): only webhook-verified
// paymentLedger rows produce it — never order status, never WhatsApp.
describe('paidRevenue from verified ledgers', () => {
  const range = normalizeReportRange({ start: '2026-08-01', end: '2026-08-31', timeZone: 'America/Mexico_City' });

  it('stays null with payment_confirmation_unavailable when no ledgers exist', () => {
    const report = summarizeStoreOrders([
      { createdAt: new Date('2026-08-02T12:00:00Z'), status: 'completed', total: 500, items: [] }
    ], range, []);
    expect(report.paidRevenue).toBeNull();
    expect(report.paidRevenueStatus).toBe('payment_confirmation_unavailable');
  });

  it('sums net captured money and excludes failed, expired and disputed rows', () => {
    const report = summarizeStoreOrders([
      { createdAt: new Date('2026-08-02T12:00:00Z'), status: 'pending', total: 999, currency: 'MXN', items: [] }
    ], range, [
      { id: 'l1', status: 'paid', amountMinor: 10000, refundedMinor: 0, currency: 'MXN' },
      { id: 'l2', status: 'partially_refunded', amountMinor: 5000, refundedMinor: 1000, currency: 'MXN' },
      { id: 'l3', status: 'refunded', amountMinor: 2000, refundedMinor: 2000, currency: 'MXN' },
      { id: 'l4', status: 'failed', amountMinor: 7000, refundedMinor: 0, currency: 'MXN' },
      { id: 'l5', status: 'expired', amountMinor: 8000, refundedMinor: 0, currency: 'MXN' },
      { id: 'l6', status: 'disputed', amountMinor: 9000, refundedMinor: 0, currency: 'MXN' }
    ]);
    // 100 + (50-10) + (20-20) = 140; failed/expired/disputed never count.
    expect(report.paidRevenue).toBe(140);
    expect(report.paidRevenueStatus).toBe('verified_ledgers');
    expect(report.paidRevenueOrderCount).toBe(3);
    expect(report.paidRevenueCurrency).toBe('MXN');
    expect(report.paidRevenueByCurrency).toEqual({ MXN: 140 });
  });

  it('keeps a per-currency breakdown instead of inventing an exchange rate', () => {
    const report = summarizeStoreOrders([
      { createdAt: new Date('2026-08-02T12:00:00Z'), status: 'completed', total: 100, currency: 'MXN', items: [] }
    ], range, [
      { id: 'l1', status: 'paid', amountMinor: 10000, refundedMinor: 0, currency: 'MXN' },
      { id: 'l2', status: 'paid', amountMinor: 2500, refundedMinor: 0, currency: 'USD' }
    ]);
    expect(report.paidRevenue).toBe(100);
    expect(report.paidRevenueByCurrency).toEqual({ MXN: 100, USD: 25 });
  });

  it('flows through the full report query on the paymentLedger collection', async () => {
    const db = reportDb(30, [
      { id: 'l1', status: 'paid', amountMinor: 15000, refundedMinor: 0, currency: 'MXN' }
    ]);
    const report = await collectStoreReport(db, { uid: 'owner' }, { storeId: 'shop', start: '2026-08-01', end: '2026-08-31' });
    expect(report.paidRevenue).toBe(150);
    expect(report.paidRevenueStatus).toBe('verified_ledgers');
  });
});
