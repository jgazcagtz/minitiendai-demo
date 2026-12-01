// Share-pack e2e (2026-11 growth sprint): the publish celebration must hand
// the merchant a ready-to-post package — QR canvas, a downloadable share-card
// image (QR + store name + order CTA) and a WhatsApp deep link with the public
// URL. The QRCode library ships from a CDN; these tests stub that script so
// the celebration's real code paths (feature load, reveal-on-success,
// hide-on-failure, canvas build, download) run deterministically.
import { test, expect } from '@playwright/test';
import { installSyntheticDashboard } from './fixtures/synthetic-dashboard.js';
import { E2E_PORT } from './helpers/origin.js';

const QR_STUB = `
window.QRCode = {
  toCanvas: function (data, options, callback) {
    var cb = typeof options === 'function' ? options : callback;
    var width = (options && options.width) || 180;
    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = width;
    var context = canvas.getContext('2d');
    context.fillStyle = '#1e293b';
    context.fillRect(0, 0, width, width);
    cb(null, canvas);
  }
};`;

async function openCelebration(page) {
  await page.goto('/dashboard.html', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => typeof window.showPublishCelebration)).toBe('function');
  await page.evaluate(() => {
    window.currentStore = {
      ...(window.currentStore || {}),
      id: window.currentStore?.id || 'store-1',
      name: 'Abarrotes QA',
      phone: '+525550000001',
      publicationStatus: 'published'
    };
    window.showPublishCelebration(window.currentStore);
  });
  const modal = page.locator('#publish-celebration-modal');
  await expect(modal).toHaveClass(/\bshow\b/);
  return modal;
}

test('celebration downloads a 1080x1080 share card and opens WhatsApp with the store link', async ({ page }) => {
  await installSyntheticDashboard(page);
  // The fixture stubs the CDN too, but the most recently registered route
  // wins — register ours after the install so these tests own the script.
  await page.route('**/qrcode.min.js', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: QR_STUB }));
  const modal = await openCelebration(page);

  // QR surfaces and the share-image button reveal only once a canvas exists.
  await expect(modal.locator('#publish-celebration-qr #qr-canvas')).toBeVisible();
  const shareImageButton = modal.locator('[data-cta-name="celebration_download_share_image"]');
  await expect(shareImageButton).toBeVisible();

  await page.evaluate(() => {
    window.__shareCardDownloads = [];
    HTMLAnchorElement.prototype.click = function () {
      window.__shareCardDownloads.push({ download: this.download, href: String(this.href) });
    };
    window.__whatsappOpens = [];
    window.open = url => { window.__whatsappOpens.push(String(url)); return null; };
  });

  await shareImageButton.click();
  await expect.poll(() => page.evaluate(() => window.__shareCardDownloads.length)).toBe(1);

  // The exported API resolves with the card geometry — assert the real
  // 1080x1080 output without exposing the canvas object.
  const dimensions = await page.evaluate(() => window.downloadShareCardImage(window.currentStore));
  expect(dimensions).toEqual({ width: 1080, height: 1080 });
  const captured = await page.evaluate(() => window.__shareCardDownloads[window.__shareCardDownloads.length - 1]);
  expect(captured.download).toBe('comparte-abarrotes-qa.png');
  expect(captured.href.startsWith('data:image/png;base64')).toBe(true);

  // WhatsApp share text carries the store name and the public store link.
  await modal.locator('[data-cta-name="celebration_share_whatsapp"]').click();
  await expect.poll(() => page.evaluate(() => window.__whatsappOpens.length)).toBe(1);
  const whatsappUrl = await page.evaluate(() => window.__whatsappOpens[0]);
  expect(whatsappUrl.startsWith('https://wa.me/?text=')).toBe(true);
  const message = decodeURIComponent(whatsappUrl.replace('https://wa.me/?text=', ''));
  expect(message).toContain('Abarrotes QA');
  expect(message).toMatch(new RegExp(`http://127\\.0\\.0\\.1:${E2E_PORT}/(tienda/|store\\.html\\?id=)`));
});

test('celebration hides QR and share-image surfaces when the QR library cannot load', async ({ page }) => {
  await installSyntheticDashboard(page);
  // Registered after the fixture's CDN stub so this abort actually fires.
  await page.route('**/qrcode.min.js', route => route.abort());
  const modal = await openCelebration(page);

  // Honest-UX contract: no blank QR gap, no dead share-image button — but the
  // WhatsApp action (link-only) stays available.
  await expect(modal.locator('#publish-celebration-qr')).toBeHidden();
  await expect(modal.locator('[data-cta-name="celebration_download_share_image"]')).toBeHidden();
  await expect(modal.locator('[data-cta-name="celebration_download_qr"]')).toBeHidden();
  await expect(modal.locator('[data-cta-name="celebration_share_whatsapp"]')).toBeVisible();
  await expect(modal.locator('[data-cta-name="celebration_view_store"]')).toBeVisible();
});
