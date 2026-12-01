import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { staticCsp } from '../../api/lib/csp.js';

test.use({ trace: 'off', video: 'off' });

test('fresh storefront checkout bypasses stale unversioned assets under an existing service worker', async ({ browser }) => {
  const dist = resolve(import.meta.dirname, '../../dist');
  const oldWorker = (await readFile(resolve(import.meta.dirname, '../../sw.js'), 'utf8'))
    .replace(/const CACHE_VERSION = '[^']+';/, "const CACHE_VERSION = 'compat-test-old';")
    .replace(/const PRECACHE = \[[\s\S]*?\];/, 'const PRECACHE = [];');
  const fixture = {
    store: {
      id: 'cache-regression', name: 'Cache regression store', published: true, phone: '525512345678',
      theme: 'modern', designVersion: 3, designSettings: { layoutId: 'market' }, currency: 'MXN'
    },
    categories: [{ id: 'products', name: 'Productos' }],
    products: [{ id: 'item', name: 'Producto de prueba', categoryId: 'products', price: 125, stock: 10, available: true }],
    preview: false
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/sw.js') {
      response.setHeader('Content-Type', 'application/javascript');
      response.end(oldWorker);
      return;
    }
    if (url.pathname === '/cache-setup.html') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html><title>Cache setup</title><body>Cache setup</body></html>');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(url.pathname === '/api/storefront' ? fixture : { ok: true }));
      return;
    }
    const file = resolve(dist, `.${url.pathname}`);
    if (!file.startsWith(`${dist}${sep}`)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' }[extname(file)] || 'application/octet-stream';
      response.setHeader('Content-Type', type);
      // Real strict CSP on HTML responses mirrors production (Phase 1b).
      if (type === 'text/html') response.setHeader('Content-Security-Policy', staticCsp());
      response.end(await readFile(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 420 }, reducedMotion: 'reduce' });
  try {
    await context.route('https://**/*', route => route.abort());
    const page = await context.newPage();
    await page.goto(`${origin}/cache-setup.html`);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise(resolveControl => navigator.serviceWorker.addEventListener('controllerchange', resolveControl, { once: true }));
      const cache = await caches.open('mta-static-compat-test-old');
      await cache.put('/css/store/checkout.css', new Response('.checkout-footer { display: none !important; }', { headers: { 'Content-Type': 'text/css' } }));
      await cache.put('/js/cart-checkout.js', new Response('window.__staleCheckoutScript = true;', { headers: { 'Content-Type': 'application/javascript' } }));
      localStorage.setItem('minitiendai_cookies_accepted', 'false');
    });

    await page.goto(`${origin}/store.html?id=cache-regression`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
    const version = await page.locator('meta[name="storefront-asset-version"]').getAttribute('content');
    expect(version).toMatch(/^[a-f0-9]{16}$/);
    await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
    await expect(page.locator('#cart-count')).toHaveText('1');
    await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
    await page.locator('#checkout-btn').click();
    await expect(page.locator('#customer-info-modal')).toBeVisible();
    await expect(page.locator('#continue-to-payment')).toBeInViewport();
    expect(await page.evaluate(() => window.__staleCheckoutScript)).toBeUndefined();
    await expect(page.locator(`script[src="/js/cart-checkout.js?asset-version=${version}"]`)).toHaveCount(1);
    await expect(page.locator(`link[href="/css/store/checkout.css?asset-version=${version}"]`)).toHaveCount(1);
    await page.locator('#customer-name').fill('Cliente de prueba');
    await page.locator('#customer-phone').fill('5512345678');
    await page.locator('#continue-to-payment').click();
    await expect(page.locator('#payment-modal')).toBeVisible();

    // Retain both keys: freshness came from the requested release identity,
    // without clearing another tab's cache or forcing a worker takeover.
    expect(await page.evaluate(async currentVersion => {
      const cache = await caches.open('mta-static-compat-test-old');
      const oldScript = await cache.match('/js/cart-checkout.js');
      const freshScript = await cache.match(`/js/cart-checkout.js?asset-version=${currentVersion}`);
      return Boolean(oldScript && freshScript && (await oldScript.text()).includes('__staleCheckoutScript'));
    }, version)).toBe(true);
  } finally {
    await context.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});
