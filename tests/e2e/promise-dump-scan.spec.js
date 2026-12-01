// Regression: the feature-loader facade over StoreDesignThumbnails used to
// print "[object Promise]" inside every design choice card until the design
// feature happened to load and a re-render replaced the text. Walk every
// dashboard section, the creation modal steps and locale switches, and assert
// no object-dump text nodes ever render.
import { expect, test } from '@playwright/test';
import {
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

async function scan(page, label, hits) {
  const found = await page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent || '';
      if (/\[object\s+(Promise|Object|Array)\]/i.test(text)) {
        out.push({
          text: text.trim().slice(0, 160),
          parent: walker.currentNode.parentElement?.className || walker.currentNode.parentElement?.tagName
        });
      }
    }
    return out;
  });
  found.forEach(item => hits.push({ label, ...item }));
}

test('dashboard never renders [object Promise] dumps', async ({ page }) => {
  test.setTimeout(120000);
  const hits = [];
  const consoleErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await installSyntheticDashboard(page, { publishedStore: true, seedProduct: true });
  await openSyntheticDashboard(page);
  await page.waitForTimeout(1500);
  await scan(page, 'boot', hits);

  for (const section of ['overview', 'orders', 'products', 'categories', 'store', 'ai-assistant', 'marketing', 'reviews', 'coupons', 'analytics', 'import']) {
    await page.evaluate(name => window.showSection?.(name), section);
    await page.waitForTimeout(700);
    await scan(page, `section:${section}`, hits);
  }

  await page.evaluate(() => window.showBusinessCreationModal?.());
  await page.waitForTimeout(900);
  await scan(page, 'creation-modal:step1', hits);
  await page.evaluate(() => window.showStoreStudioStep?.(2));
  await page.waitForTimeout(500);
  await scan(page, 'creation-modal:step2', hits);
  await page.evaluate(() => window.showStoreStudioStep?.(3));
  await page.waitForTimeout(900);
  await scan(page, 'creation-modal:step3', hits);
  await page.evaluate(() => window.showStoreStudioStep?.(4));
  await page.waitForTimeout(700);
  await scan(page, 'creation-modal:step4', hits);
  await page.keyboard.press('Escape');

  // Language switch re-render path.
  for (const locale of ['en', 'pt', 'es']) {
    await page.evaluate(lang => window.I18N?.setLanguage?.(lang), locale);
    await page.waitForTimeout(500);
    await scan(page, `locale:${locale}`, hits);
  }

  expect(hits, JSON.stringify(hits, null, 1)).toEqual([]);
});
