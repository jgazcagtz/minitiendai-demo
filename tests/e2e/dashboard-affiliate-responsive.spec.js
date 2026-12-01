import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

async function expectControlExposed(locator) {
  await locator.scrollIntoViewIfNeeded();
  await expect.poll(() => locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return rect.width >= 44 && rect.height >= 44 && element.contains(hit);
  })).toBe(true);
}

test.describe('dashboard affiliate responsive placement', () => {
  test('preserves usable navigation in expanded and collapsed laptop sidebars', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 700 });
    await installSyntheticDashboard(page, { customDomainApi: true, publishedStore: true });
    await openSyntheticDashboard(page);
    await expect(page.locator('body')).toHaveAttribute('data-sidebar-state', 'collapsed');
    await expect(page.locator('#sidebar [data-dashboard-affiliate-card]')).toHaveCount(0);

    for (const viewport of [
      { width: 1100, height: 700 },
      { width: 1280, height: 720 },
      { width: 1366, height: 768 }
    ]) {
      await page.setViewportSize(viewport);
      for (const state of ['collapsed', 'expanded']) {
        if (await page.locator('body').getAttribute('data-sidebar-state') !== state) {
          await page.locator('#sidebar-rail-toggle').click();
        }
        await expect(page.locator('body')).toHaveAttribute('data-sidebar-state', state);
        await expect.poll(() => page.locator('.sidebar-nav').evaluate(element => element.clientHeight))
          .toBeGreaterThan(viewport.height * (state === 'collapsed' ? 0.75 : 0.45));
        await expectControlExposed(page.locator('#sidebar [data-section="overview"]'));
        await expectControlExposed(page.locator('#sidebar [data-section="support"]'));
      }
    }

    // No commercial promotion is exposed before actual affiliate approval.
    await page.locator('#sidebar [data-section="deploy"]').click();
    // The Domain Center launcher dispatches through data-action (resolved
    // against the domains feature adapter since the perf-audit lazy split).
    await page.locator('#deploy-section [data-action="showDomainCenter"]').click();
    await expect(page.locator('#domain-affiliate-card')).toBeHidden();
    await expect(page.locator('#hostinger-affiliate-link')).not.toHaveAttribute('href');
  });

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 }
  ]) {
    test(`uses the full mobile menu width at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await installSyntheticDashboard(page, { publishedStore: true });
      await openSyntheticDashboard(page);
      await page.locator('#mobile-more-nav').click();
      const card = page.locator('.dashboard-affiliate-card--mobile');
      for (const locale of ['es', 'en', 'pt']) {
        await page.evaluate(language => window.I18N.setLanguage(language), locale);
        await expect(card).toBeHidden();
        await expect(card.locator('[data-dashboard-affiliate-link]')).not.toHaveAttribute('href');
        await expect(page.locator('#mobile-section-switcher')).toBeVisible();
      }
    });
  }
});
