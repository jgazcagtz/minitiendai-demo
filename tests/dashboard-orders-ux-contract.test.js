import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dashboardHtml = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
const ordersSource = readFileSync(new URL('../js/dashboard-orders.js', import.meta.url), 'utf8');
const ordersCss = readFileSync(new URL('../css/dashboard/orders.css', import.meta.url), 'utf8');
const statsCss = readFileSync(new URL('../css/dashboard/stats.css', import.meta.url), 'utf8');
const i18nSource = readFileSync(new URL('../js/i18n.js', import.meta.url), 'utf8');

const ordersSection = dashboardHtml.slice(
  dashboardHtml.indexOf('id="orders-section"'),
  dashboardHtml.indexOf('id="customers-section"')
);

describe('dashboard orders hierarchy and truthfulness', () => {
  it('compresses the five metric cards into one summary strip without fake trends', () => {
    expect(ordersSection).toContain('orders-summary');
    expect(ordersSection).not.toContain('stat-trend');
    expect(ordersSection).not.toContain('fa-arrow-up');
    // The summary keeps the ids the stats updater writes to.
    for (const id of ['pending-orders-count', 'processing-orders-count', 'completed-orders-count', 'total-orders-count', 'total-revenue']) {
      expect(ordersSection).toContain(`id="${id}"`);
    }
  });

  it('removes the permanently bilingual order heading in favor of i18n', () => {
    expect(ordersSection).not.toContain('Gestión de Pedidos / Order Management');
    expect(ordersSection).toMatch(/data-i18n="orders-title"/);
  });

  it('gives the order search a proper localized label', () => {
    expect(ordersSection).toMatch(/<label class="visually-hidden" for="order-search" data-i18n="orders-search-label"/);
    expect(ordersSection).toMatch(/id="order-search" data-i18n-placeholder="orders-search"/);
  });

  it('routes toolbar, bulk and pagination copy through data-i18n', () => {
    expect(ordersSection).toMatch(/data-i18n="orders-lifecycle-active"/);
    expect(ordersSection).toMatch(/data-i18n="orders-all-status"/);
    expect(ordersSection).toMatch(/data-i18n="orders-newest"/);
    expect(ordersSection).toMatch(/data-i18n="orders-all-time"/);
    expect(ordersSection).toMatch(/data-i18n-aria-label="orders-view-label"/);
    expect(ordersSection).toMatch(/data-i18n="orders-bulk-archive"/);
    expect(ordersSection).toMatch(/data-i18n="orders-previous"/);
    expect(ordersSection).toMatch(/data-i18n="orders-next"/);
    expect(ordersSection).toMatch(/data-i18n="orders-empty"/);
  });

  it('shows a localized empty-revenue state instead of a fake $0.00', () => {
    expect(ordersSource).toContain("ordersT('orders-revenue-empty'");
    expect(ordersSource).toContain('revenueByCurrency.size === 0');
  });

  it('bounds the order grid by available width and stops inline grid styling', () => {
    expect(ordersCss).toContain('minmax(min(100%, 300px), 1fr)');
    // The inline minmax(300px, 1fr) overrode responsive CSS and cropped cards
    // on 320px screens (~278px of content width).
    expect(ordersSource).not.toContain('ordersList.style.gridTemplateColumns');
    expect(ordersSource).not.toContain("ordersList.style.display = 'grid'");
  });

  it('re-renders dynamic order copy when the dashboard language changes', () => {
    expect(ordersSource).toContain("addEventListener?.('languageChanged'");
    expect(ordersSource).toContain('function orderStatusLabels()');
    expect(ordersSource).toContain('function dashboardDateLocale()');
    expect(ordersSource).not.toMatch(/toLocaleDateString\('es-MX'/);
    expect(ordersSource).not.toMatch(/toLocaleString\('es-MX'/);
  });

  it('compacts dashboard metric cards instead of decorative gradients', () => {
    expect(statsCss).not.toContain('.stat-card::before');
    expect(statsCss).not.toContain('.stat-card::after');
    expect(statsCss).not.toContain('rotate(6deg)');
    expect(statsCss).not.toContain('--gradient-aurora');
  });

  it('surfaces pending orders on the mobile nav badge (2026-11 growth sprint)', () => {
    expect(ordersSource).toContain("document.getElementById('mobile-orders-badge')");
    expect(ordersSource).toContain("classList.remove('hidden')");
    const dashboardHtml = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
    expect(dashboardHtml).toContain('id="mobile-orders-badge"');
    const mobileNavCss = readFileSync(new URL('../css/dashboard/mobile-nav.css', import.meta.url), 'utf8');
    expect(mobileNavCss).toContain('.mobile-nav-item .nav-cart-badge');
  });

  it('makes the oldest pending order the overview first card with one-tap customer contact', () => {
    const dashboardSource = readFileSync(new URL('../js/dashboard.js', import.meta.url), 'utf8');
    expect(dashboardSource).toContain('function renderPendingOrdersAttention');
    // Oldest-first, non-archived pending only; card disappears when none left.
    expect(dashboardSource).toContain("order.orderLifecycleStatus !== 'archived'");
    // Deep links to the customer reuse the existing delegated actions.
    expect(dashboardSource).toContain('data-action="contactOrderCustomer"');
    expect(dashboardSource).toContain('data-action="navigateToSection"');
    // mailto only for a validated email (inline pattern — the card may render
    // before the lazy orders feature loads).
    expect(dashboardSource).toContain('[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}');
    // Refreshes with the stats pipeline.
    expect(ordersSource).toContain('window.renderPendingOrdersAttention');
    // Trilingual copy exists for every attention key.
    for (const key of ['pending-attention-title', 'pending-attention-oldest', 'pending-attention-whatsapp', 'pending-attention-email', 'pending-attention-mail-subject', 'pending-attention-view']) {
      expect((i18nSource.match(new RegExp(`'${key}':`, 'g')) || []).length, key).toBe(3);
    }
  });

  it('defines every orders i18n key in all three locales', () => {
    const key = /'([a-z-]+)': '/g;
    const esBlock = i18nSource.slice(i18nSource.indexOf('es: {'), i18nSource.indexOf('en: {'));
    const enBlock = i18nSource.slice(i18nSource.indexOf('en: {'), i18nSource.indexOf('pt: {'));
    const ptBlock = i18nSource.slice(i18nSource.indexOf('pt: {'));
    const keysOf = block => [...block.matchAll(key)].map(match => match[1]);
    const es = new Set(keysOf(esBlock));
    const en = new Set(keysOf(enBlock));
    const pt = new Set(keysOf(ptBlock));
    const missing = [...es].filter(name => name.startsWith('orders-') && (!en.has(name) || !pt.has(name)));
    expect(missing).toEqual([]);
  });
});
