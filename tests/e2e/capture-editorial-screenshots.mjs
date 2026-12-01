// Manual editorial capture against an already-running local dist server.
// This script never builds, starts a server, signs in, or submits an order.
import { chromium, expect } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E_ORIGIN } from './helpers/origin.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const origin = E2E_ORIGIN;
const guideRoutes = {
  es: '/blog/productos-para-vender-por-internet/',
  en: '/en/blog/choose-products-to-sell-online/',
  pt: '/pt/blog/produtos-para-vender-pela-internet/'
};
const health = await fetch(origin + guideRoutes.en);
if (!health.ok) throw new Error('The existing local dist server must be running before capture.');
const destination = path.join(root, 'assets/images/guides');
await mkdir(destination, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const captured = [];
try {
  for (const locale of ['es', 'en', 'pt']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block', locale: { es: 'es-MX', en: 'en-US', pt: 'pt-BR' }[locale] });
    await context.addInitScript(() => localStorage.setItem('minitiendai_cookies_accepted', 'false'));
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`${origin}/store.html?demo=restaurant&lang=${locale}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#products-grid .product-card').first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.lang.slice(0, 2))).toBe(locale);
    const heading = await page.locator('#store-name').innerText();
    if (!heading.trim()) throw new Error('Restaurant demonstration has no visible identity.');
    const heroImage = page.locator('.store-hero-product-media img');
    if (await heroImage.count()) {
      await expect.poll(() => heroImage.evaluate(image => image.complete && image.naturalWidth > 0), { timeout: 20_000 }).toBe(true);
    }
    const restaurant = path.join(destination, `restaurant-${locale}.png`);
    await page.screenshot({ path: restaurant, animations: 'disabled', timeout: 30_000 });
    captured.push({ locale, kind: 'restaurant', path: restaurant, heading });

    await page.goto(origin + guideRoutes[locale], { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => document.documentElement.lang.slice(0, 2))).toBe(locale);
    const worksheet = page.locator('[data-margin-worksheet]');
    await expect(worksheet).toBeVisible();
    await expect(worksheet.locator('[data-margin-contribution]')).toContainText('37');
    const worksheetPath = path.join(destination, `product-selection-${locale}.png`);
    await worksheet.screenshot({ path: worksheetPath, animations: 'disabled', timeout: 30_000 });
    const bytes = await readFile(worksheetPath);
    captured.push({ locale, kind: 'worksheet', path: worksheetPath, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
    console.log(JSON.stringify(captured.slice(-2)));
    await context.close();
  }
} finally {
  await browser.close();
}
