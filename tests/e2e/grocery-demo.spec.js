import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

test.use({ viewport: { width: 1280, height: 900 }, trace: 'off', video: 'off', reducedMotion: 'reduce' });
for (const locale of ['es', 'en', 'pt']) {
  test(`grocery demo ${locale} shows localized products and can supply editorial screenshot`, async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('minitiendai_cookies_accepted', 'false'));
    await page.goto(`/store.html?demo=grocery&lang=${locale}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#products-grid .product-card').first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang.slice(0, 2))).toBe(locale);
    await expect(page.locator('#store-name')).not.toBeEmpty();
    const destination = process.env.UPDATE_GUIDE_SCREENSHOTS === '1'
      ? path.resolve(`assets/images/guides/grocery-${locale}.png`)
      : testInfo.outputPath(`grocery-${locale}.png`);
    await mkdir(path.dirname(destination), { recursive: true });
    await page.screenshot({ path: destination, animations: 'disabled' });
  });
}
