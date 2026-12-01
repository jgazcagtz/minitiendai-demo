import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

test.use({ trace: 'retain-on-failure', video: 'off', reducedMotion: 'reduce' });

for (const scenario of [
  { locale: 'es', width: 390, height: 844, unknown: 'No informado', feeRequired: 'Acepta la comisión' },
  { locale: 'en', width: 1280, height: 720, unknown: 'Not reported', feeRequired: 'Accept the fee' },
  { locale: 'pt', width: 320, height: 568, unknown: 'Não informado', feeRequired: 'Aceite a comissão' }
]) {
  test(`payment center gates onboarding, reports unknown settlement, and refunds in ${scenario.locale}`, async ({ page }) => {
    await page.setViewportSize(scenario);
    await installSyntheticDashboard(page, { publishedStore: true });
    const writes = [];
    let refundedMinor = 0;
    await page.route('**/api/payments/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      expect(request.headers().authorization).toContain('Bearer ');
      let body;
      if (path === '/api/payments/connections') body = {
        ok: true, feeBps: 100, agreementVersion: '2026-09-12-v1', providers: [
          { provider: 'stripe', available: false, onboardingAvailable: true, checkoutAvailable: false, accountReady: false, enabled: false, status: 'not_connected', country: 'MX', mode: 'test' },
          { provider: 'mercadopago', available: true, onboardingAvailable: false, checkoutAvailable: false, enabled: false, status: 'not_connected', country: 'MX', mode: 'test', reason: 'provider_onboarding_disabled' },
          { provider: 'paypal', available: false, enabled: false, status: 'not_connected', country: 'MX', mode: 'test', reason: 'provider_approval_required' }
        ]
      };
      if (path === '/api/payments/status') body = { ok: true, feeBps: 100, payments: [{
        orderId: 'payment-order', orderNumber: 'PED-PAYMENTS-001', provider: 'stripe', currency: 'MXN',
        amountMinor: 12500, feeMinor: 125, refundedMinor, providerFeeMinor: null,
        settlementStatus: 'unverified', status: refundedMinor ? 'partially_refunded' : 'paid'
      }] };
      if (path === '/api/payments/refund') {
        const payload = request.postDataJSON(); writes.push(payload); refundedMinor = payload.amountMinor;
        body = { ok: true, status: 'refund_pending' };
      }
      if (path === '/api/payments/connect') {
        writes.push(request.postDataJSON());
        return route.fulfill({ status: 503, json: { ok: false, error: { code: 'provider_unavailable' } } });
      }
      return route.fulfill({ json: body || { ok: true } });
    });
    await openSyntheticDashboard(page);
    await page.evaluate(language => window.I18N.setLanguage(language), scenario.locale);
    await page.evaluate(() => window.showDashboardPayments());
    const modal = page.locator('#payments-center-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('#payments-center-intro')).toContainText('1%');
    await expect(modal.locator('.payments-provider-card')).toHaveCount(3);
    await expect(modal.locator('#payments-test-notice')).toBeVisible();
    await expect(modal.locator('.payments-mode-badge')).toHaveCount(3);
    await expect(modal.locator('.payments-provider-card').nth(1).locator('button')).toBeDisabled();
    await expect(modal.locator('.payments-provider-card').nth(2).locator('button')).toBeDisabled();
    await expect(modal.locator('.payments-report-values')).toContainText(scenario.unknown);
    const connect = modal.locator('.payments-provider-card').first().locator('button');
    await connect.click();
    await expect(modal.locator('#payments-center-status')).toContainText(scenario.feeRequired);
    await expect(modal.locator('#payments-fee-agreement')).toBeFocused();
    expect(writes).toEqual([]);
    await modal.locator('.payments-refund-form input').fill('12.50');
    await modal.locator('.payments-refund-form button').click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({ orderId: 'payment-order', amountMinor: 1250 });
    expect(writes[0].operationKey).toMatch(/^[\w-]+$/);
    await modal.locator('#payments-fee-agreement').check();
    await connect.click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1]).toEqual({ storeId: 'store-1', provider: 'stripe', acceptAgreement: true, country: 'MX' });
    const geometry = await modal.locator('.payments-center').evaluate(node => ({
      width: node.getBoundingClientRect().width, scrollWidth: node.scrollWidth,
      height: node.getBoundingClientRect().height, viewport: innerHeight
    }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 2);
    expect(geometry.height).toBeLessThanOrEqual(geometry.viewport);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });
}

test('a history outage preserves verified connection controls and explains the missing history', async ({ page }) => {
  await installSyntheticDashboard(page, { publishedStore: true });
  await page.route('**/api/payments/**', async route => {
    if (new URL(route.request().url()).pathname === '/api/payments/status') {
      return route.fulfill({ status: 503, json: { ok: false, error: { code: 'payments_unavailable' } } });
    }
    return route.fulfill({ json: { ok: true, feeBps: 100, agreementVersion: '2026-09-12-v1', providers: [
      { provider: 'stripe', available: false, onboardingAvailable: false, checkoutAvailable: true, accountReady: true, enabled: true, status: 'ready', country: 'MX', mode: 'test' },
      { provider: 'mercadopago', available: false, status: 'not_connected', reason: 'provider_disabled', mode: 'test' },
      { provider: 'paypal', available: false, status: 'not_connected', reason: 'provider_approval_required', mode: 'test' }
    ] } });
  });
  await openSyntheticDashboard(page);
  await page.evaluate(() => { window.I18N.setLanguage('en'); return window.showDashboardPayments(); });
  const modal = page.locator('#payments-center-modal');
  await expect(modal.locator('[data-provider="stripe"]')).toContainText('Ready for test payments');
  await expect(modal.locator('#payments-connect-stripe')).toBeDisabled();
  await expect(modal.locator('#payments-history')).toContainText('Payment history could not be loaded');
  await expect(modal.locator('[data-provider="paypal"]')).toContainText('Provider approval pending');
  await expect(modal.locator('#payments-connect-paypal')).toBeDisabled();
});
