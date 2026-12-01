import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { renderStorePage } from '../../api/lib/seo-content.js';
import { staticCsp } from '../../api/lib/csp.js';

test.use({ video: 'off', reducedMotion: 'reduce' });

const storeId = 'canonical-assets';
const orderNumber = 'PED-CANONICAL-001';
const fixture = {
  ok: true,
  store: { id: storeId, name: 'Canonical checkout test', published: true, publicationStatus: 'published',
    phone: '525512345678', currency: 'MXN', theme: 'modern', designVersion: 3, designSettings: { layoutId: 'market' } },
  categories: [{ id: 'products', name: 'Productos' }],
  products: [{ id: 'next-item', name: 'Compra posterior', categoryId: 'products', price: 125, stock: 10, available: true }],
  preview: false
};

for (const scenario of [
  { path: `/tienda/${storeId}`, width: 1280, height: 720 },
  { path: `/tienda/${storeId}/?lang=es`, width: 390, height: 844 }
]) {
  test(`canonical lazy assets support catalog, cart, and a new order after partial refund at ${scenario.width}px`, async ({ page }) => {
    await page.setViewportSize(scenario);
    const template = await readFile(new URL('../../dist/store.html', import.meta.url), 'utf8');
    const html = renderStorePage(template, { storeId, storeData: fixture.store, products: fixture.products, categories: fixture.categories });
    const localAssetFailures = [];
    const nestedAssets = [];
    const pageErrors = [];
    const trackingRequests = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/tienda/') && /\.(?:css|js)$/.test(path)) nestedAssets.push(path);
    });
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname === '127.0.0.1' && /\.(?:css|js)$/.test(url.pathname) && response.status() >= 400) localAssetFailures.push(url.pathname);
    });
    await page.addInitScript(({ storeId, orderNumber }) => {
      localStorage.setItem('minitiendai_cookies_accepted', 'false');
      const idempotencyKey = 'previous-canonical-attempt';
      // Durable order state lives in LOCALSTORAGE since the payment-resume
      // hardening (C5, js/cart.js readOrderState): the attempt must survive
      // the browser discarding the tab session while the buyer sits on the
      // provider's page. This spec used to seed/assert sessionStorage.
      localStorage.setItem(`ministore:order-key:${storeId}`, idempotencyKey);
      localStorage.setItem(`ministore:payment-attempt:${storeId}`, JSON.stringify({ version: 1, payload: {
        storeId, idempotencyKey, paymentMethod: 'stripe_checkout', items: [{ id: 'previous-item', quantity: 1 }]
      } }));
      localStorage.setItem(`ministore:last-order:${storeId}`, JSON.stringify({ orderNumber, idempotencyKey, contact: '5512345678' }));
    }, { storeId, orderNumber });
    await page.route('https://**/*', route => route.abort());
    // Serve the storefront with the REAL strict CSP header so any inline
    // handler regression breaks this suite instead of production
    // (ui-audit 2026-10-17 Phase 1b — the old fulfill had no CSP at all).
    await page.route(/\/tienda\/canonical-assets\/?(?:\?|$)/, route => route.fulfill({
      contentType: 'text/html',
      headers: { 'content-security-policy': staticCsp() },
      body: html
    }));
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/storefront') return route.fulfill({ json: fixture });
      if (url.pathname === '/api/track-order') {
        trackingRequests.push({ orderNumber: url.searchParams.get('orderNumber'), email: url.searchParams.get('email'), phone: url.searchParams.get('phone') });
        return route.fulfill({ json: { ok: true, orderNumber, status: 'completed', paymentStatus: 'partially_refunded',
          items: [{ name: 'Compra anterior', quantity: 1 }], total: 100, storeName: fixture.store.name } });
      }
      return route.fulfill({ json: { ok: true, providers: [] } });
    });

    await page.goto(scenario.path, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#store-name')).toHaveText(fixture.store.name);
    await page.locator('#product-search').focus();
    await expect(page.locator('#products-total')).toHaveText('1');
    await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
    await expect(page.locator('#cart-count')).toHaveText('1');
    // Lazy-checkpoint (moved 2026-11-16): cart-checkout.js must not load
    // until the FIRST cart interaction — openCart() legitimately pre-warms
    // the bundle for the user-gesture popup window (8c7aa17), so this can
    // only be asserted before the cart opens, never after.
    await expect(page.locator('script[src*="/js/cart-checkout.js"]')).toHaveCount(0);
    await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
    await expect(page.locator('#cart-modal')).toBeVisible();
    await expect(page.locator('#cart-modal')).toContainText('Compra posterior');
    await page.locator('#close-cart').click();

    await page.locator('#track-order-footer-link').click();
    await page.locator('#track-order-number').fill(orderNumber);
    await page.locator('#track-order-email').fill('buyer@example.com');
    await page.locator('#track-order-phone').fill('5512345678');
    await page.locator('#track-order-btn').click();
    await expect(page.locator('#order-tracking-results')).toContainText('Reembolso parcial');
    // Dashboard vocabulary (status: completed) must label — it used to
    // fall back to "Pendiente" (ui-audit 2026-10-17 P2).
    await expect(page.locator('#order-tracking-results .tracking-status-banner')).toHaveText(/Completado/);
    expect(trackingRequests).toEqual([{ orderNumber, email: 'buyer@example.com', phone: '5512345678' }]);
    await expect(page.locator('#saved-payment-new-order')).toBeHidden();
    await page.locator('#order-tracking-results').getByRole('button', { name: 'Iniciar otro pedido', exact: true }).click();
    await expect(page.locator('#customer-info-modal')).toBeVisible();
    expect(await page.evaluate(id => ({ key: localStorage.getItem(`ministore:order-key:${id}`),
      attempt: localStorage.getItem(`ministore:payment-attempt:${id}`), items: window.getCartItems().map(item => item.id) }), storeId))
      .toEqual({ key: null, attempt: null, items: ['next-item'] });
    await page.locator('#customer-name').fill('Cliente de prueba');
    await page.locator('#customer-phone').fill('5512345678');
    await page.locator('#continue-to-payment').click();
    await expect(page.locator('#payment-modal')).toBeVisible();

    const version = await page.locator('meta[name="storefront-asset-version"]').getAttribute('content');
    await expect(page.locator(`script[src="/js/store-search.js?asset-version=${version}"]`)).toHaveCount(1);
    await expect(page.locator(`script[src="/js/cart-checkout.js?asset-version=${version}"]`)).toHaveCount(1);
    await expect(page.locator(`link[href="/css/store/checkout.css?asset-version=${version}"]`)).toHaveCount(1);
    expect(nestedAssets).toEqual([]);
    expect(localAssetFailures).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}
