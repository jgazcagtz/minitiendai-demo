import { test, expect } from '@playwright/test';
import { BLOG_POSTS, blogPostPath } from '../../api/lib/blog-content.js';
import { installSyntheticDashboard } from './fixtures/synthetic-dashboard.js';
import { createStorefrontDto } from '../../api/lib/storefront-dto.js';

async function completeSyntheticCustomerOrder(merchantPage, locale, width) {
  const snapshot = await merchantPage.evaluate(() => {
    const records = window.__syntheticDashboard.records;
    const storeId = window.currentStore.id;
    const entries = name => [...records[name]].filter(([, value]) => value.storeId === storeId)
      .map(([id, value]) => ({ id, ...value }));
    return JSON.parse(JSON.stringify({ storeId, store: records.stores.get(storeId),
      products: entries('products'), categories: entries('categories') }));
  });
  expect(snapshot.store.publicationStatus).toBe('published');
  const dto = createStorefrontDto(snapshot);
  expect(dto.store).not.toHaveProperty('userId');
  const origin = new URL(merchantPage.url()).origin;
  // A separate context has no merchant authentication or dashboard fixture.
  const customerContext = await merchantPage.context().browser().newContext({
    viewport: { width, height: 900 }, locale: { es: 'es-MX', en: 'en-US', pt: 'pt-BR' }[locale]
  });
  const customer = await customerContext.newPage();
  const orderRequests = [];
  const orderId = `growth-customer-${locale}-${width}`;
  const orderNumber = `GROWTH-${locale.toUpperCase()}-${width}`;
  try {
    await customer.addInitScript(() => {
      localStorage.setItem('minitiendai_cookies_accepted', 'false');
      window.__growthProviderAttempts = [];
      window.open = url => { window.__growthProviderAttempts.push(String(url)); return null; };
    });
    await customer.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort('blockedbyclient');
      if (url.pathname === '/api/storefront') {
        expect(url.searchParams.get('id')).toBe(snapshot.storeId);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...dto, preview: false }) });
      }
      if (url.pathname === '/api/store-view') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, recorded: true }) });
      }
      if (url.pathname === '/api/create-order') {
        const request = route.request().postDataJSON();
        orderRequests.push(request);
        expect(request.storeId).toBe(snapshot.storeId);
        expect(request.locale).toBe(locale);
        expect(request.paymentMethod).toBe('whatsapp');
        expect(request.items).toHaveLength(1);
        const items = request.items.map(line => {
          const product = dto.products.find(product => product.id === line.id);
          expect(product).toBeTruthy();
          expect(line.quantity).toBe(1);
          return { id: product.id, name: product.name, quantity: line.quantity, price: product.price };
        });
        const total = items.reduce((sum, line) => sum + line.price * line.quantity, 0);
        // This is the established browser-test stub boundary: persist a pending
        // fixture record, not a payment or an inventory transaction. The actual
        // create-order handler and stock contention run in the emulator suite.
        await merchantPage.evaluate(order => {
          const created = new Date().toISOString();
          window.__syntheticDashboard.records.orders.set(order.id, { ...order,
            createdAt: { toDate: () => new Date(created), toMillis: () => Date.parse(created) } });
        }, { id: orderId, storeId: snapshot.storeId, ownerId: snapshot.store.userId,
          orderNumber, status: 'pending', creationSource: 'checkout', items, total });
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, orderId, orderNumber, total, items }) });
      }
      if (url.pathname.startsWith('/api/')) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'synthetic_no_network' }) });
      }
      return route.continue();
    });
    await customer.goto(`${origin}/store.html?id=${encodeURIComponent(snapshot.storeId)}`, { waitUntil: 'domcontentloaded' });
    await customer.waitForFunction(() => !document.body.classList.contains('store-pending'));
    await expect(customer.locator('#store-name')).toBeVisible();
    await expect(customer.locator('#store-name')).toHaveText(snapshot.store.name);
    await expect(customer.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}(?:-|$)`));
    await expect(customer.locator('.product-card')).toHaveCount(dto.products.length);
    await customer.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
    await expect(customer.locator('#cart-count')).toHaveText('1');
    await customer.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
    await customer.locator('#checkout-btn').click();
    await customer.locator('#customer-name').fill('Synthetic customer');
    await customer.locator('#customer-phone').fill('5512345678');
    await customer.locator('#customer-info-form button[type="submit"]').click();
    await customer.locator('.payment-option[data-method="whatsapp"]:visible').click();
    await expect(customer.locator('#order-confirm-modal')).toBeVisible();
    await customer.locator('#confirm-order-btn').click();
    await expect(customer.locator('#checkout-action-status')).toHaveAttribute('data-state', 'pending');
    await expect(customer.locator('#checkout-action-message')).toContainText(orderNumber);
    await expect(customer.locator('#cart-count')).toHaveText('1');
    expect(orderRequests).toHaveLength(1);
    expect(orderRequests[0].idempotencyKey).toEqual(expect.any(String));
    expect(orderRequests[0].idempotencyKey.length).toBeGreaterThan(20);
    expect(await customer.evaluate(() => window.__growthProviderAttempts)).toEqual([]);
    const stored = await merchantPage.evaluate(id => {
      const order = window.__syntheticDashboard.records.orders.get(id);
      return { status: order.status, storeId: order.storeId, items: order.items, paid: order.paymentStatus || null };
    }, orderId);
    expect(stored).toMatchObject({ status: 'pending', storeId: snapshot.storeId, paid: null });
    expect(stored.items[0].id).toBe(orderRequests[0].items[0].id);
    expect(await customer.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } finally {
    await customerContext.close();
  }
}

// This checks the real generated UI with synthetic authentication and isolated
// persistence. Provider and concurrent transaction behavior is covered separately
// by the API and emulator suites; this does not claim a production customer sale.
for (const locale of ['es', 'en', 'pt']) {
  for (const width of [1280, 390]) {
    test(`${locale} ${width}px guide carries grocery intent through publication and a customer order`, async ({ page }) => {
      test.setTimeout(180000);
      await page.setViewportSize({ width, height: 900 });
      const telemetry = await installSyntheticDashboard(page, { emptyStores: true, storeCreateApi: true, landingAuthRuntime: true });
      await page.addInitScript(code => {
        localStorage.setItem('minitiendai_language', code);
        localStorage.setItem('minitiendai_cookies_accepted', 'false');
      }, locale);
      const grocery = BLOG_POSTS.find(post => post.topic === 'grocery' || post.id.includes('grocery'));
      await page.goto(blogPostPath(grocery, locale), { waitUntil: 'domcontentloaded' });
      await page.locator('[data-growth-cta][data-template="grocery"]').first().click();
      await expect(page).toHaveURL(/topic=grocery|\/dashboard\.html$/);
      const continuation = await page.evaluate(() => window.MiniTiendGrowth?.getContext?.() || JSON.parse(sessionStorage.getItem('postAuthIntent')));
      expect(continuation).toMatchObject({ topic: 'grocery', templateId: 'grocery', method: 'template', locale, storeType: 'store' });
      // Auth can legitimately resume an already signed-in visitor before a
      // click. Otherwise exercise the real CTA with normal actionability checks.
      const homeCreator = page.locator('#ai-create-store-btn');
      if (await homeCreator.isVisible()) {
        try { await homeCreator.click({ timeout: 5000 }); }
        catch (error) {
          if (!/\/dashboard\.html$/.test(page.url())) throw error;
        }
      }
      await expect(page).toHaveURL(/\/dashboard\.html$/);
      const modal = page.locator('#business-creation-modal');
      await expect(modal).toHaveClass(/\bshow\b/);
      await expect(page.locator('#business-source-locale')).toHaveValue(locale);
      await expect(page.locator('input[name="creation-method"][value="template"]')).toBeChecked();
      await expect(page.locator('.template-option.selected')).toHaveAttribute('data-template-id', 'grocery');
      await page.locator('#business-name').fill(`Grocery QA ${locale}`);
      await page.locator('#business-phone').fill('+525555000001');
      const next = page.locator('#store-studio-next');
      for (const step of ['2', '3', '4']) {
        await next.click();
        await expect(modal).toHaveAttribute('data-studio-step', step);
      }
      await page.locator('#business-creation-submit').click();
      await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
      const payload = telemetry.storeCreateRequests[0];
      expect(payload.store.defaultLocale).toBe(locale);
      expect(payload.store.templateId).toBe('grocery');
      expect(payload.products.length).toBeGreaterThan(3);
      expect(payload.acquisition).toBeUndefined();
      await expect(modal).toHaveClass(/\bhidden\b/);
      await page.locator('.creation-success-panel [data-success-action="publish-checklist"]').click();
      await expect(page.locator('.creation-success-panel')).toHaveCount(0);
      await expect(page.locator('#deploy-section')).toHaveClass(/\bactive\b/);
      await expect(page.locator('#deploy-btn')).toBeEnabled();
      await page.locator('#deploy-btn').click();
      await expect.poll(() => page.evaluate(() => window.currentStore?.publicationStatus)).toBe('published');
      const state = await page.evaluate(() => {
        const store = window.__syntheticDashboard.records.stores.get(window.currentStore.id);
        return { firstPublishedAt: Boolean(store.firstPublishedAt), status: store.firstPublicationStatus, locale: store.defaultLocale };
      });
      expect(state).toEqual({ firstPublishedAt: true, status: 'observed', locale });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await completeSyntheticCustomerOrder(page, locale, width);
    });
  }
}
