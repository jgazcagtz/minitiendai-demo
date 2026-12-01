import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

test('historical contact strings remain inert and unpaid orders direct merchants to payment management', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installSyntheticDashboard(page, { publishedStore: true });
  await openSyntheticDashboard(page);
  await page.evaluate(async () => {
    await window.DashboardFeatures.load('orders');
    window.I18N.setLanguage('en');
    window.__syntheticDashboard.records.orders.set('unsafe-contact-order', {
      ownerId: 'qa-user', storeId: 'store-1', orderNumber: 'PED-SAFE', customerName: 'Historical buyer',
      customerEmail: 'buyer@example.com"><img src=x onerror="globalThis.__unsafeContactExecuted=true">',
      customerPhone: '5512345678" onclick="globalThis.__unsafeContactExecuted=true',
      status: 'pending', integratedPayment: true, paymentMethod: 'stripe_checkout', paymentStatus: 'pending',
      items: [], total: 120, createdAt: { toDate: () => new Date() }
    });
    await window.loadOrders(true);
    window.showSection('orders');
    await window.showOrderDetail('unsafe-contact-order');
  });
  const details = page.locator('#order-detail-content');
  await expect(details.locator('.order-payment-state')).toContainText('Awaiting confirmation');
  await expect(details.getByRole('button', { name: 'View payment and refunds' })).toBeVisible();
  await expect(details.locator('a[href^="mailto:"], a[href^="tel:"], img[src="x"]')).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Aceptar Pedido' })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Cancelar', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__unsafeContactExecuted)).toBeUndefined();
  await page.evaluate(async () => {
    window.__syntheticDashboard.records.orders.get('unsafe-contact-order').paymentStatus = 'paid';
    await window.loadOrders(true);
    await window.showOrderDetail('unsafe-contact-order');
  });
  await expect(details.locator('.order-payment-state')).toContainText('Confirmed by provider');
  await expect(details.getByRole('button', { name: 'Aceptar Pedido' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Cancelar', exact: true })).toHaveCount(0);
});
