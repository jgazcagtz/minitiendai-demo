import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => readFileSync(path.join(repoRoot, relativePath), 'utf8');

describe('dashboard catalog modernization contract', () => {
  const html = read('dashboard.html');
  const products = read('js/dashboard-products.js');
  const productCss = read('css/dashboard/products.css');

  it('paginates the merchant catalog at 20 by default with an explicit 50-item option', () => {
    expect(products).toContain('Object.freeze([20, 50])');
    expect(products).toContain('pageSize: DASHBOARD_PRODUCT_PAGE_SIZES[0]');
    expect(products).toContain('filteredProducts.slice(startIndex, startIndex + dashboardProductCatalogState.pageSize)');
    expect(html).toContain('id="products-page-size"');
    expect(html).toContain('<option value="20">20</option>');
    expect(html).toContain('<option value="50">50</option>');
  });

  it('provides searchable, keyboard-named catalog actions and an announced result count', () => {
    expect(html).toContain('id="products-search"');
    expect(html).toContain('id="products-results-status" role="status" aria-live="polite"');
    expect(products).toContain('normalizeDashboardProductSearch');
    expect(products).toContain('aria-label="${getDashboardProductCopy(\'edit\')} ${name}"');
    expect(products).toContain('aria-label="${getDashboardProductCopy(\'remove\')} ${name}"');
  });

  it('adds a quick Hide/Show action using the existing availability flag', () => {
    expect(products).toContain('function toggleProductAvailability');
    expect(products).toContain('available,');
    expect(products).toContain("data-action=\"toggleProductAvailability\" data-arg1=\"${product.id}\"");
    expect(products).toContain("window.toggleProductAvailability = toggleProductAvailability");
  });

  it('uses compact mobile product cards instead of rendering full desktop cards in one long column', () => {
    expect(productCss).toContain('@media (max-width: 700px)');
    expect(productCss).toContain('grid-template-columns: 104px minmax(0, 1fr)');
    expect(productCss).toContain('.products-grid[data-view="list"]');
  });
});

describe('dashboard settings and navigation modernization contract', () => {
  const dashboard = read('js/dashboard.js');
  const html = read('dashboard.html');
  const tokens = read('css/tokens.css');
  const layoutCss = read('css/dashboard/layout.css');
  const responsiveCss = read('css/dashboard/responsive.css');
  const business = read('js/dashboard-business.js');
  const settingsCss = read('css/dashboard/settings.css');
  const darkCss = read('css/dashboard/dark-mode.css');

  it('keeps legacy settings panel ids while exposing all seven requested areas', () => {
    for (const id of [
      'settings-panel-general',
      'settings-panel-brand',
      'settings-panel-merchandising',
      'settings-panel-sales',
      'settings-panel-seo',
      'settings-panel-integrations',
      'settings-panel-danger'
    ]) {
      expect(business).toContain(id);
    }
    for (const title of ['Identidad', 'Diseño', 'Entrega', 'Pagos', 'Marketing y SEO', 'Integraciones', 'Zona de riesgo']) {
      expect(business).toContain(title);
    }
  });

  it('only reveals the sticky settings save bar when the serialized form differs from its baseline', () => {
    expect(business).toContain('function getSettingsFormSnapshot');
    expect(business).toContain('getSettingsFormSnapshot(form) !== form.dataset.settingsBaseline');
    expect(business).toContain("saveBar.hidden = !isDirty");
    expect(settingsCss).toContain('.settings-save-bar[hidden]');
  });

  it('moves commercial promotions out of operational sections and into Grow', () => {
    expect(dashboard).toContain(".content-section:not(#marketing-section) .upgrade-cta-section");
    expect(dashboard).toContain("document.getElementById('growth-promotions')");
  });

  it('keeps SPA navigation and the business selector keyboard-observable', () => {
    expect(dashboard).toContain("activeLink.setAttribute('aria-current', 'page')");
    expect(dashboard).toContain("businessList.addEventListener('keydown'");
    expect(dashboard).toContain("['ArrowDown', 'ArrowUp', 'Home', 'End']");
  });

  it('adds an explicit persisted desktop sidebar rail without replacing the mobile drawer', () => {
    expect(html).toContain('id="sidebar-rail-toggle"');
    expect(html).toContain('data-i18n-aria-label="dashboard-sidebar-collapse"');
    expect(tokens).toContain('--sidebar-rail-width: 72px');
    expect(layoutCss).toContain('body[data-sidebar-state="collapsed"] .sidebar');
    expect(layoutCss).toContain('margin-left: var(--sidebar-rail-width)');
    expect(dashboard).toContain("const SIDEBAR_STATE_STORAGE_KEY = 'minitiendai_sidebar_state'");
    expect(dashboard).toContain('function setupSidebarRail');
    expect(dashboard).toContain("link.setAttribute('aria-label', label)");
    expect(responsiveCss).toContain('@media (max-width: 900px)');
    expect(responsiveCss).toContain('body[data-sidebar-state="collapsed"] .main-content');
  });

  it('localizes high-traffic mobile and embedded StoreCraft dashboard controls', () => {
    for (const hook of [
      'data-i18n="mobile-sections-title"',
      'data-i18n="mobile-store-design"',
      'data-i18n="ai-subtitle"',
      'data-i18n-placeholder="ai-prompt-placeholder"',
      'data-i18n-data-prompt="ai-example-fashion-prompt"',
      'data-lang="pt"'
    ]) {
      expect(html).toContain(hook);
    }
  });

  it('covers the embedded StoreCraft surface in dashboard dark mode', () => {
    expect(darkCss).toContain('[data-theme="dark"] .storecraft-workspace');
    expect(darkCss).toContain('[data-theme="dark"] .ai-wizard-container');
    expect(darkCss).toContain('[data-theme="dark"] #ai-assistant-embedded');
  });
});
