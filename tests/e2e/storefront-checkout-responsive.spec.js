import { test, expect } from '@playwright/test';

test.use({ trace: 'off', video: 'off', reducedMotion: 'reduce' });

async function openCheckout(page, { locale = 'es', deliveryOnly = false } = {}) {
  await page.addInitScript(() => localStorage.setItem('minitiendai_cookies_accepted', 'false'));
  await page.route('**/api/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname !== '/api/storefront') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      store: {
        id: 'checkout-responsive', name: 'Tienda de prueba', published: true,
        description: 'Pedido de prueba sin envíos ni pagos reales.', phone: '525512345678',
        theme: 'modern', designVersion: 3, designSettings: { layoutId: 'market' },
        defaultLocale: locale, enabledLocales: ['es', 'en', 'pt'], currency: 'MXN',
        shipping: { enabled: true, pickupEnabled: !deliveryOnly, flatRate: 25 }
      },
      categories: [{ id: 'products', name: 'Productos' }],
      products: Array.from({ length: 7 }, (_, index) => ({
        id: `product-${index}`, name: `Producto ${index + 1} con nombre detallado para el pedido`,
        description: '', price: 125 + index, categoryId: 'products', stock: 10, available: true, image: ''
      })), preview: false
    }) });
  });
  await page.goto(`/store.html?id=checkout-responsive&lang=${locale}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  // Exercise lazy feature loading and real product/cart click handlers.
  await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
  await expect(page.locator('#cart-count')).toHaveText('1');
  await page.evaluate(() => {
    for (const product of window.products.slice(1)) window.addToCart(product, { notify: false });
  });
  await expect(page.locator('#cart-count')).toHaveText('7');
  await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
  await page.locator('#checkout-btn').click();
  await expect(page.locator('#customer-info-modal')).toBeVisible();
}

async function expectActionInViewport(page, selector) {
  await expect.poll(() => page.locator(selector).evaluate(element => {
    const rect = element.getBoundingClientRect();
    const panel = element.closest('.modal-content').getBoundingClientRect();
    const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return rect.top >= Math.max(0, panel.top) - 1 && rect.bottom <= Math.min(innerHeight, panel.bottom) + 1
      && rect.left >= Math.max(0, panel.left) - 1 && rect.right <= Math.min(innerWidth, panel.right) + 1
      && rect.width >= 44 && rect.height >= 44 && element.contains(center);
  }), { message: `${selector} must be visibly reachable without auto-scrolling` }).toBe(true);
}

const scenarios = [
  { width: 320, height: 568, locale: 'es' },
  { width: 390, height: 844, locale: 'en' },
  { width: 390, height: 420, locale: 'pt' },
  { width: 844, height: 390, locale: 'es' },
  { width: 1024, height: 720, locale: 'pt' },
  { width: 1440, height: 900, locale: 'en' }
];

for (const scenario of scenarios) {
  test(`checkout actions stay visible through contact and confirmation at ${scenario.width}x${scenario.height} ${scenario.locale}`, async ({ page }) => {
    await page.setViewportSize({ width: scenario.width, height: scenario.height });
    await openCheckout(page, scenario);
    await expectActionInViewport(page, '#continue-to-payment');
    await expectActionInViewport(page, '#close-customer-info');
    await page.locator('#customer-name').fill('Cliente de prueba');
    await page.locator('#customer-phone').fill('5512345678');
    await expectActionInViewport(page, '#continue-to-payment');
    await page.locator('#customer-info-form .checkout-scroll-body').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expectActionInViewport(page, '#continue-to-payment');
    await page.locator('#continue-to-payment').click();
    await expect(page.locator('#payment-modal')).toBeVisible();
    await page.locator('.payment-option[data-method="whatsapp"]:visible').click();
    await expect(page.locator('#order-confirm-modal')).toBeVisible();
    await expectActionInViewport(page, '#confirm-order-btn');
    await expectActionInViewport(page, '#close-order-confirm');
    const orderDetails = page.locator('.order-confirm-section .checkout-scroll-body');
    await page.locator('#close-order-confirm').focus();
    await page.keyboard.press('Tab');
    await expect(orderDetails).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(() => orderDetails.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expectActionInViewport(page, '#confirm-order-btn');
    await expect(page.locator('#continue-whatsapp-unregistered')).toBeHidden();
    await expect(page.locator('#order-confirm-modal')).toHaveAttribute('aria-hidden', 'false');
    await page.keyboard.press('Escape');
    await expect(page.locator('#order-confirm-modal')).toBeHidden();
  });
}

test('delivery-only checkout reveals its required address, keeps validation reachable and preserves contact on back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await openCheckout(page, { deliveryOnly: true });
  await expect(page.locator('#delivery-type-delivery')).toBeChecked();
  await expect(page.locator('#address-group')).toBeVisible();
  await expect(page.locator('#customer-address')).toHaveAttribute('required', '');
  await page.locator('#customer-name').fill('Cliente Entrega');
  await page.locator('#customer-phone').fill('5512345678');
  await page.locator('#continue-to-payment').click();
  await expect(page.locator('#checkout-validation-summary')).toBeFocused();
  await expect(page.locator('#customer-address')).toHaveAttribute('aria-invalid', 'true');
  await expectActionInViewport(page, '#continue-to-payment');
  await page.locator('#checkout-validation-summary a').click();
  await expect(page.locator('#customer-address')).toBeFocused();
  await page.locator('#customer-address').fill('Calle de prueba 123, Centro, Ciudad de México');
  await page.locator('#continue-to-payment').click();
  await expect(page.locator('#payment-modal')).toBeVisible();
  await page.locator('#back-to-cart').click();
  await expect(page.locator('#customer-info-modal')).toBeVisible();
  await expect(page.locator('#customer-name')).toHaveValue('Cliente Entrega');
  await expect(page.locator('#customer-address')).toHaveValue('Calle de prueba 123, Centro, Ciudad de México');
  await expect(page.locator('#address-group')).toBeVisible();
  await expectActionInViewport(page, '#continue-to-payment');
});
