// Storefront viewport quality probe: fresh-load CLS, horizontal overflow and
// sub-44px primary-action targets on saved-store-shaped fixtures, plus a
// scoped Axe pass. Run against the local dist server (see playwright.config).
import { chromium } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const BASE = process.env.STOREFRONT_BASE_URL || 'http://127.0.0.1:43127';
const TARGETS = [
  { name: 'grocery-es', path: '/store.html?demo=grocery' },
  { name: 'restaurant-es', path: '/store.html?demo=restaurant' }
];
const VIEWPORTS = [
  { width: 320, height: 568 }, { width: 360, height: 800 }, { width: 390, height: 844 },
  { width: 430, height: 932 }, { width: 568, height: 320, landscape: true },
  { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }
];
const PRIMARY_ACTION_SELECTOR = [
  '.add-to-cart-btn', '.view-product-btn', '.checkout-btn', '.cart-btn', '.store-menu-toggle',
  '.whatsapp-order-btn', 'button.product-action', '#open-cart'
].join(', ');

const browser = await chromium.launch({ channel: 'chrome' });
const results = [];

for (const target of TARGETS) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, locale: 'es-MX', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__cls = 0;
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (entry.hadRecentInput) continue;
            window.__cls += entry.value || 0;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch (_) { /* older engines */ }
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(BASE + target.path, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(1200);
    const cls = await page.evaluate(() => Math.round((window.__cls || 0) * 1000) / 1000);
    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement || document.documentElement;
      return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
    });
    const smallTargets = await page.evaluate(selector => {
      const small = [];
      document.querySelectorAll(selector).forEach(element => {
        if (!(element instanceof HTMLElement)) return;
        if (element.offsetParent === null && !element.matches('.cart-btn,#open-cart')) return;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        if (rect.width < 44 || rect.height < 44) {
          small.push({ text: (element.textContent || element.getAttribute('aria-label') || '').trim().slice(0, 30), w: Math.round(rect.width), h: Math.round(rect.height) });
        }
      });
      return small.slice(0, 8);
    }, PRIMARY_ACTION_SELECTOR);
    results.push({
      target: target.name, viewport: `${viewport.width}x${viewport.height}`,
      cls, hasHorizontalOverflow: overflow.scrollWidth > overflow.clientWidth + 1,
      scrollWidth: overflow.scrollWidth, clientWidth: overflow.clientWidth,
      smallTargets, pageErrors: errors
    });
    await context.close();
  }
}

// Scoped Axe pass (best-practice + critical violations) at the two shopper
// extremes plus a common desktop size, on one fixture.
const axeFindings = [];
for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  const context = await browser.newContext({ viewport, locale: 'es-MX', serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto(BASE + TARGETS[0].path, { waitUntil: 'load', timeout: 30000 });
  await page.waitForTimeout(800);
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'best-practice'])
    .analyze();
  axeFindings.push({
    viewport: `${viewport.width}x${viewport.height}`,
    violations: axe.violations.map(violation => ({
      id: violation.id, impact: violation.impact, nodes: violation.nodes.length,
      sample: violation.nodes[0]?.target?.join(' ')?.slice(0, 80) || ''
    }))
  });
  await context.close();
}
await browser.close();

const summary = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  results,
  axeFindings,
  overflowCount: results.filter(result => result.hasHorizontalOverflow).length,
  clsAbove005: results.filter(result => result.cls > 0.05).map(result => `${result.target}@${result.viewport}:${result.cls}`)
};
console.log(JSON.stringify(summary, null, 2));
