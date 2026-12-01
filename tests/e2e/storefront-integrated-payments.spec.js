import { expect, test } from '@playwright/test';

test.use({ trace: 'retain-on-failure', video: 'off', reducedMotion: 'reduce' });

const providerUrls = {
  stripe: 'https://checkout.stripe.com/c/pay/fixture',
  mercadopago: 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=fixture',
  paypal: 'https://www.paypal.com/checkoutnow?token=fixture'
};

async function setupCheckout(page, { locale, retry = false, provider = 'stripe' }) {
  const requests = [];
  let reserved = false;
  await page.addInitScript(() => {
    localStorage.setItem('minitiendai_cookies_accepted', 'false');
    window.__paymentWindows = [];
    window.open = url => { window.__paymentWindows.push(url); return { opener: {} }; };
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/payments/session') return route.fulfill({ json: {
      ok: true, feeBps: 100,
      providers: ['stripe', 'mercadopago', 'paypal'].map(name => ({ provider: name, label: name }))
    } });
    if (path === '/api/create-order') {
      requests.push(route.request().postDataJSON());
      reserved = true;
      return route.fulfill({ json: {
        ok: true, orderId: 'hosted-order', orderNumber: 'PED-HOSTED-001', total: 150,
        items: [{ id: 'last-item', name: 'Última unidad', quantity: 1, price: 125 }],
        paymentSession: retry && requests.length === 1
          ? { status: 'creation_retry', url: null }
          : { status: 'pending', url: providerUrls[provider] }
      } });
    }
    if (path !== '/api/storefront') return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: {
      store: {
        id: 'hosted-checkout', name: 'Tienda de pagos de prueba', published: true,
        description: 'Prueba local sin pagos reales.', phone: '525512345678',
        theme: 'modern', designVersion: 3, designSettings: { layoutId: 'market' },
        defaultLocale: locale, enabledLocales: ['es', 'en', 'pt'], currency: 'MXN',
        shipping: { enabled: true, pickupEnabled: false, flatRate: 25 }
      },
      categories: [{ id: 'products', name: 'Productos' }],
      products: [
        { id: 'last-item', name: 'Última unidad', price: 125, stock: reserved ? 0 : 1 },
        { id: 'later-item', name: 'Compra posterior', price: 50, stock: 10 }
      ].map(product => ({ ...product, categoryId: 'products', available: true, description: '', image: '' })),
      preview: false
    } });
  });
  await page.goto(`/store.html?id=hosted-checkout&lang=${locale}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
  await expect(page.locator('#cart-count')).toHaveText('1');
  await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
  await page.locator('#checkout-btn').click();
  await expect(page.locator('#customer-info-modal')).toBeVisible();
  await page.locator('#customer-name').fill('Ana Original');
  await page.locator('#customer-phone').fill('5512345678');
  await page.locator('#customer-email').fill('ana@example.com');
  await page.locator('#customer-address').fill('Calle Original 123');
  await page.locator('#continue-to-payment').click();
  await expect(page.locator('[data-integrated-payment]')).toHaveCount(3);
  await page.locator(`[data-method="${provider}_checkout"]`).click();
  await page.locator('#confirm-order-btn').click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator('#checkout-action-status')).toHaveAttribute('data-state', 'pending');
  return requests;
}

for (const scenario of [
  { locale: 'es', width: 390, height: 844, provider: 'stripe', pending: 'confirmado', resume: 'Retomar pago', continue: 'Continuar al pago seguro' },
  { locale: 'en', width: 1280, height: 720, provider: 'paypal', pending: 'confirmed', resume: 'Resume payment', continue: 'Continue to secure payment' }
]) {
  test(`server-ready hosted choices require an explicit handoff at ${scenario.width}px ${scenario.locale}`, async ({ page }) => {
    await page.setViewportSize(scenario);
    const requests = await setupCheckout(page, scenario);
    expect(requests[0].paymentMethod).toBe(`${scenario.provider}_checkout`);
    expect(await page.evaluate(() => window.__paymentWindows)).toEqual([]);
    await page.locator('#confirm-order-btn').click();
    expect(await page.evaluate(() => window.__paymentWindows)).toEqual([providerUrls[scenario.provider]]);
    expect(requests).toHaveLength(1);
    expect(await page.evaluate(() => window.getCartItems().map(item => item.id))).toEqual(['last-item']);
    await expect(page.locator('#checkout-action-status')).toHaveAttribute('data-state', 'opened');
  });

  test(`durable null-session receipt resumes the frozen request after last-stock reload at ${scenario.width}px ${scenario.locale}`, async ({ page }) => {
    await page.setViewportSize(scenario);
    const requests = await setupCheckout(page, { ...scenario, retry: true });
    await expect(page.locator('#checkout-action-message')).toContainText(scenario.locale === 'es' ? 'mismo pedido' : 'same order');
    expect(await page.evaluate(() => window.__paymentWindows)).toEqual([]);
    const originalRequest = structuredClone(requests[0]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
    await page.evaluate(() => window.ensureStoreCart());
    expect(await page.evaluate(() => window.getCartItems())).toEqual([]);
    await expect(page.locator('#saved-payment-attempt')).toBeVisible();
    await expect(page.locator('#resume-payment-attempt')).toHaveText(scenario.resume);
    expect(requests).toHaveLength(1);
    await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
    expect(await page.evaluate(() => window.getCartItems().map(item => item.id))).toEqual(['later-item']);
    await page.locator('#resume-payment-attempt').click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]).toEqual(originalRequest);
    await expect(page.locator('#saved-payment-result')).toContainText('PED-HOSTED-001');
    await expect(page.locator('#saved-payment-result')).toContainText(scenario.pending);
    await expect(page.locator('#resume-payment-attempt')).toHaveText(scenario.continue);
    expect(await page.evaluate(() => window.__paymentWindows)).toEqual([]);
    await page.locator('#resume-payment-attempt').click();
    expect(await page.evaluate(() => window.__paymentWindows)).toEqual([providerUrls[scenario.provider]]);
    expect(requests).toHaveLength(2);
    expect(await page.evaluate(() => window.getCartItems().map(item => item.id))).toEqual(['later-item']);
    const panel = await page.locator('#saved-payment-attempt').evaluate(node => ({ width: node.getBoundingClientRect().width, scrollWidth: node.scrollWidth }));
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.width + 2);
  });
}
