import { expect, test } from '@playwright/test';
import {
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

test.describe('guided custom-domain center', () => {
  test('shows fresh DNS proof and the disclosed Hostinger link without requesting account access', async ({ page }) => {
    const telemetry = await installSyntheticDashboard(page, {
      customDomainApi: true,
      publishedStore: true
    });
    await openSyntheticDashboard(page);

    await page.evaluate(() => window.showDomainCenter());
    const modal = page.locator('#domain-center-modal');
    await expect(modal).toBeVisible();
    await expect(page.locator('#domain-affiliate-card')).toBeHidden();
    await expect(page.locator('#hostinger-affiliate-link')).not.toHaveAttribute('href');
    await expect(page.locator('#hostinger-affiliate-link')).toHaveAttribute('target', '_blank');
    await expect(page.locator('#hostinger-affiliate-link')).toHaveAttribute('rel', 'sponsored noopener noreferrer');
    await expect(page.locator('.domain-affiliate-disclosure')).toContainText('comisión');

    await page.locator('#domain-registrar').selectOption('hostinger');
    await expect(page.locator('#domain-registrar-guide-title')).toContainText('hPanel');
    await expect(page.locator('#domain-registrar-guide-warning')).toContainText('nunca necesita tu token');

    await page.locator('#domain-hostname').fill('mitienda-ejemplo.mx');
    await page.locator('#domain-include-www').check();
    await page.locator('#domain-connect-submit').click();

    await expect(page.locator('#domain-status-panel')).toHaveAttribute('data-status', 'ownership_required');
    await expect(page.locator('#domain-dns-records')).toContainText('_minitienda-verification');
    await expect(page.locator('#domain-dns-records')).toContainText('minitienda-verification=fixture-proof');
    await expect(page.locator('#domain-dns-records')).toContainText('76.76.21.21');

    expect(telemetry.domainRequests.some(request => (
      request.method === 'POST' &&
      request.payload?.hostname === 'mitienda-ejemplo.mx' &&
      request.payload?.includeWww === true &&
      !Object.hasOwn(request.payload, 'registrar')
    ))).toBe(true);
  });

  test('blocks connection for an unpublished store', async ({ page }) => {
    const telemetry = await installSyntheticDashboard(page, {
      customDomainApi: true,
      publishedStore: false
    });
    await openSyntheticDashboard(page);

    await page.evaluate(() => window.showDomainCenter());
    await expect(page.locator('#domain-connect-submit')).toBeDisabled();
    await expect(page.locator('#domain-publish-gate')).toBeVisible();
    expect(telemetry.domainRequests.filter(request => request.method === 'POST')).toHaveLength(0);
  });

  test('a free store sees the premium gate instead of the domain launcher', async ({ page }) => {
    await installSyntheticDashboard(page, {
      customDomainApi: true,
      publishedStore: true,
      premiumStore: false
    });
    await openSyntheticDashboard(page);

    // The launch card stays hidden for free stores and the paywall card takes
    // its place; the CTA routes to the Premium section.
    await page.evaluate(() => window.showSection('deploy'));
    await expect(page.locator('#deploy-section')).toHaveClass(/active/);
    await expect(page.locator('[data-custom-domains-surface]').first()).toBeHidden();
    const gate = page.locator('#domain-premium-gate');
    await expect(gate).toBeVisible();
    await gate.locator('#domain-premium-gate-cta').click();
    await expect(page.locator('#premium-section')).toHaveClass(/active/);
  });
});
