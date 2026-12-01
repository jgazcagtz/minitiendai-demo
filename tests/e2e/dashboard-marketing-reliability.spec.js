import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

for (const width of [390, 1440]) {
  test(`marketing retains prior copy and rejects duplicate or stale results at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installSyntheticDashboard(page, { publishedStore: true });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const requests = [];
    let mode = 'success';
    let release;
    await page.route('**/api/ai-marketing', async route => {
      requests.push(route.request().postDataJSON());
      if (mode === 'pending') await new Promise(resolve => { release = resolve; });
      await route.fulfill({
        status: mode === 'failure' ? 502 : 200,
        contentType: 'application/json',
        body: JSON.stringify(mode === 'failure'
          ? { ok: false, error: { message: 'Synthetic provider unavailable' } }
          : { ok: true, success: true, content: [{ label: 'Story', text: requests.length === 1 ? 'Original useful copy' : 'New generated copy' }] })
      });
    });
    await openSyntheticDashboard(page);
    await page.evaluate(async () => {
      window.currentStore.defaultLocale = 'en';
      await window.showSection('marketing');
    });
    await expect(page.locator('#marketing-section')).toHaveClass(/active/);
    const story = page.locator('.marketing-type-card').nth(3);
    await story.click();
    await expect(page.locator('#marketing-results-list')).toContainText('Original useful copy');
    expect(requests[0]).toMatchObject({ storeId: 'store-1', language: 'en', contentType: 'story' });

    mode = 'failure';
    await page.locator('#marketing-regenerate-btn').click();
    await expect(page.locator('#marketing-loading')).toBeHidden();
    await expect(page.locator('#marketing-results')).toBeVisible();
    await expect(page.locator('#marketing-results-list')).toContainText('Original useful copy');

    mode = 'pending';
    await story.click();
    await expect.poll(() => requests.length).toBe(3);
    await expect(story).toBeDisabled();
    await expect(page.locator('#marketing-regenerate-btn')).toBeDisabled();
    await expect(page.locator('#marketing-loading-text')).toHaveText('Generating marketing content...');
    await page.evaluate(() => { window.generateMarketingContent('story'); });
    expect(requests).toHaveLength(3);
    await page.locator('#marketing-context-input').fill('Newer merchant offer terms');
    release();
    await expect(page.locator('#marketing-loading')).toBeHidden();
    await expect(page.locator('#marketing-results-list')).toContainText('Original useful copy');
    await expect(page.locator('#marketing-results-list')).not.toContainText('New generated copy');

    await page.screenshot({ path: testInfo.outputPath(`marketing-preserved-${width}.png`), fullPage: true });

    await story.click();
    await expect.poll(() => requests.length).toBe(4);
    await page.evaluate(() => { window.currentStore = { ...window.currentStore, id: 'different-store' }; });
    release();
    await expect(page.locator('#marketing-loading')).toBeHidden();
    await expect(page.locator('#marketing-results')).toBeHidden();
    await expect(page.locator('#marketing-results-list')).toBeEmpty();
    expect(pageErrors).toEqual([]);
    expect(await page.evaluate(() => window.__syntheticDashboard.writes.length)).toBe(0);
  });
}
