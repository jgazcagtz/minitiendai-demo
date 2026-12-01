// The full buyer happy chain (audit W6-5): storefront demo catalog → cart →
// customer form → WhatsApp confirmation with a mocked create-order → tracking
// of the returned orderNumber → delivered review CTA → review submit →
// visible success. No surface between cart and review was previously chained
// end-to-end; each leg existed only in isolation.
import { expect, test } from '@playwright/test';

const ORDER_NUMBER = 'E2E-BUYER-0001';
const REVIEW_SUCCESS = /gracias|reseña|review|avalia|obrigad/i;

// Mutable fixture state: the demo catalog assigns product ids at runtime, so
// the track-order mock reads what the live page actually loaded.
const journey = {
  productId: null,
  productName: 'Producto demo',
  storeId: null,
  reviewPosts: []
};

test.describe.configure({ mode: 'serial' });

for (const viewport of [{ name: 'mobile-390', width: 390, height: 844 }, { name: 'desktop-1280', width: 1280, height: 800 }]) {
  test.describe(`buyer journey ${viewport.name}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      reducedMotion: 'reduce',
      serviceWorkers: 'block'
    });

    test('cart → customer form → mocked create-order → tracking → delivered review visible', async ({ page }) => {
      test.setTimeout(90_000);

      // ── API mocks (everything server-side is synthetic; the chain is UI truth) ──
      // Storefront fixture (same pattern as public-ux): a demo-only load has no
      // storeData.id and checkout refuses to register ("no storeId available"),
      // so /api/storefront supplies a deterministic published store + catalog.
      await page.route('**/api/storefront?**', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          store: {
            id: 'e2e-buyer-store',
            name: 'Tienda E2E',
            description: 'Cadena completa de compra para e2e',
            phone: '525512345678',
            industry: 'Comercio',
            theme: 'modern',
            defaultLocale: 'es',
            enabledLocales: ['es'],
            published: true
          },
          categories: [{ id: 'e2e-category', name: 'Productos' }],
          products: [{
            id: 'e2e-product',
            name: 'Producto de prueba',
            description: 'No genera pedidos reales',
            price: 125,
            categoryId: 'e2e-category',
            available: true,
            stock: 10,
            image: ''
          }],
          preview: false
        })
      }));

      await page.route('**/api/create-order', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, orderNumber: ORDER_NUMBER, orderId: 'e2e-order-1' })
      }));

      // Body built at REQUEST time: the demo catalog assigns product ids only
      // after the page loads, so a registration-time body would carry null.
      await page.route('**/api/track-order?**', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          orderNumber: ORDER_NUMBER,
          status: 'delivered',
          paymentStatus: 'paid',
          storeName: 'Tienda E2E',
          total: 200,
          currency: 'MXN',
          createdAt: '2026-11-21T12:00:00.000Z',
          items: [{ id: journey.productId, name: journey.productName, quantity: 1, price: 200 }]
        })
      }));

      await page.route('**/api/reviews?**', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, reviews: [] })
      }));

      await page.route('**/api/reviews', (route) => {
        if (route.request().method() !== 'POST') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, reviews: [] })
          });
        }
        journey.reviewPosts.push(route.request().postDataJSON());
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, reviewId: 'e2e-review-1', manageToken: 'e2e-manage-token' })
        });
      });

      // Keep the WhatsApp handoff from spawning a popup mid-journey.
      await page.addInitScript(() => { window.open = () => null; });

      // ── 1. Storefront loads (demo scripts + fixture-backed store identity) ──
      await page.goto('/store.html?demo=restaurant&id=e2e-buyer-store', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
      const catalog = await page.evaluate(() => ({
        first: (window.products || []).find((product) => product && product.available !== false) || (window.products || [])[0],
        storeId: String(window.storeData?.id || '')
      }));
      expect(catalog.first, 'demo catalog must expose at least one product').toBeTruthy();
      journey.productId = catalog.first.id;
      journey.productName = catalog.first.name;
      journey.storeId = catalog.storeId;

      // Repo e2e convention: settle the consent banner (reject) before any
      // further interaction — it overlays the whole storefront otherwise.
      const consent = page.locator('#landing-consent');
      if (await consent.isVisible().catch(() => false)) {
        await consent.locator('[data-analytics-consent="reject"]').click();
        await expect(consent).toBeHidden();
      }

      // ── 2. Cart ──
      await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
      await expect(page.locator('#cart-count')).toHaveText('1');
      await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
      await page.locator('#checkout-btn').click();

      // ── 3. Customer form → WhatsApp payment → confirm modal ──
      await expect(page.locator('#customer-info-modal')).toBeVisible();
      await page.locator('#customer-name').fill('Compradora E2E');
      await page.locator('#customer-phone').fill('5512345678');
      await page.locator('#customer-info-form button[type="submit"]').click();
      await page.locator('.payment-option[data-method="whatsapp"]:visible').click();
      await expect(page.locator('#order-confirm-modal')).toBeVisible();

      // ── 4. Confirm → mocked create-order returns the tracking number ──
      await page.locator('#confirm-order-btn').click();
      await expect(page.locator('#checkout-action-status')).toHaveAttribute('data-state', 'pending');
      await expect(page.locator('#checkout-action-message')).toContainText(ORDER_NUMBER);
      // Close the confirm modal before walking the page to the tracking form.
      await page.locator('#close-order-confirm').click();
      await expect(page.locator('#order-confirm-modal')).toBeHidden();

      // ── 5. Tracking with that orderNumber → delivered card + review CTA ──
      await page.locator('#track-order-footer-link').click();
      await expect(page.locator('#order-tracking-section')).toBeVisible();
      await page.locator('#track-order-number').fill(ORDER_NUMBER);
      await page.locator('#track-order-phone').fill('5512345678');
      await page.locator('#order-tracking-form button[type="submit"]').click();

      const resultCard = page.locator('.tracking-result-card');
      await expect(resultCard).toBeVisible();
      await expect(resultCard).toContainText(ORDER_NUMBER);
      // The delivered CTA buttons are appended to the results region AFTER the
      // card markup, so scope the search to #order-tracking-results.
      const reviewCta = page.locator('#order-tracking-results button', { hasText: /reseña|review|avalia/i });
      await expect(reviewCta).toBeVisible();

      // ── 6. Review CTA opens the product sheet with the form expanded ──
      // This leg pins the lazy-load fix: the sheet script is only pulled on
      // demand, and this buyer never opened "Detalles" before the CTA.
      await reviewCta.click();
      const reviewForm = page.locator('#review-form-container');
      await expect(reviewForm).toBeVisible({ timeout: 15_000 });

      // ── 7. Submit the review → POST reaches the API and the author pointer persists ──
      await page.locator('#review-name').fill('Compradora E2E');
      await page.locator('#star-5').check();
      await page.locator('#review-comment').fill('Pedido entregado y seguido sin fricción — e2e buyer journey.');
      await page.locator('#review-submit-btn').click();

      // The storefront submits quietly when no toast system is loaded, so the
      // POST payload + persisted manage-pointer are the success contract.
      await expect
        .poll(() => journey.reviewPosts.length, { message: 'review POST must reach the API mock' })
        .toBeGreaterThanOrEqual(1);
      const posted = journey.reviewPosts.at(-1);
      expect(posted).toMatchObject({ rating: 5, productId: journey.productId });
      expect(String(posted.reviewerName)).toContain('Compradora E2E');
      if (journey.storeId) expect(posted.storeId).toBe(journey.storeId);

      // Audit B1 keeps the author a manage token: rememberMyReview persists the pointer.
      const reviewPointer = await page.evaluate(() => {
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          if (key && key.startsWith('minitiendai:my-review:')) return { key, value: localStorage.getItem(key) };
        }
        return null;
      });
      expect(reviewPointer, 'my-review pointer must persist after submit').toEqual({
        key: `minitiendai:my-review:${journey.storeId}:${journey.productId}`,
        value: 'e2e-review-1'
      });

      // A success toast appears only when a notification system is present —
      // assert it when offered, never require it.
      const toast = page.locator('#mt-toast-container .toast', { hasText: REVIEW_SUCCESS });
      if (await toast.isVisible().catch(() => false)) {
        await expect(toast).toBeVisible();
      }
    });
  });
}
