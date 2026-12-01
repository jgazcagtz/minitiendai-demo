import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.use({ trace: 'off', video: 'off' });

async function openStore(page, locale = 'es') {
  await page.addInitScript(() => localStorage.setItem('minitiendai_cookies_accepted', 'false'));
  await page.route('https://images.unsplash.com/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#dbeafe"/></svg>'
  }));
  await page.goto(`/store.html?demo=restaurant&lang=${locale}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await page.locator('.product-card:visible').first().click({ position: { x: 12, y: 12 } });
  await expect(page.locator('#product-detail-sheet')).toHaveClass(/active/);
}

async function showOptions(page, { required = false, long = false } = {}) {
  await page.evaluate(({ required, long }) => {
    window.openProductSheet({
      ...window.products[0], id: 'fixture-variant', stock: 5,
      name: long ? 'Producto de una tienda con un nombre largo '.repeat(6) : 'Producto de prueba',
      description: long ? 'Descripción detallada para comparar todas las opciones. '.repeat(12) : '',
      image: '', imageUrl: '',
      variants: [{
        name: long ? 'Presentación de edición especial '.repeat(4) : 'Presentación',
        required,
        options: ['Normal', long ? 'Opción'.repeat(30) : 'Grande']
      }]
    });
  }, { required, long });
}

test('optional options can be skipped while required options keep an explained disabled state', async ({ page }) => {
  await openStore(page);
  await showOptions(page);
  await expect(page.locator('#sheet-add-btn')).toBeEnabled();
  await expect(page.locator('#sheet-variant-hint')).toBeHidden();
  await page.locator('#sheet-add-btn').click();
  await expect(page.locator('#cart-count')).toHaveText('1');

  await showOptions(page, { required: true });
  await expect(page.locator('#sheet-add-btn')).toBeDisabled();
  await expect(page.locator('#sheet-variant-hint')).toBeVisible();
  await expect(page.locator('#sheet-add-btn')).toHaveAttribute('aria-describedby', 'sheet-variant-hint');
  await page.locator('[data-variant-option]').first().focus();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-variant-option]').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sheet-add-btn')).toBeEnabled();
  await page.locator('#sheet-add-btn').click();
  await expect(page.locator('#cart-count')).toHaveText('2');
  const variants = await page.evaluate(() => window.getCartItems().map(item => item.selectedVariants || null));
  expect(variants).toEqual([null, { Presentación: 'Normal' }]);
});

test('a delayed add runs once and dismissal or another product cancels the pending add', async ({ page }) => {
  await openStore(page);
  await showOptions(page);
  const results = await page.evaluate(async () => {
    await window.ensureStoreCart();
    window.clearCart();
    const ensure = window.ensureStoreCart;
    let release;
    window.ensureStoreCart = () => new Promise(resolve => { release = resolve; });
    const first = window.addFromSheet();
    const duplicate = window.addFromSheet();
    const busy = {
      disabled: document.querySelector('#sheet-add-btn').disabled,
      ariaBusy: document.querySelector('#sheet-add-btn').getAttribute('aria-busy'),
      optionDisabled: document.querySelector('[data-variant-option]').disabled
    };
    release();
    await Promise.all([first, duplicate]);
    const added = window.getCartItems().reduce((total, item) => total + item.quantity, 0);

    window.openProductSheet(window.products[0]);
    const dismissed = window.addFromSheet();
    window.closeProductSheet();
    release();
    await dismissed;
    const afterDismiss = window.getCartItems().reduce((total, item) => total + item.quantity, 0);

    window.openProductSheet(window.products[0]);
    const replaced = window.addFromSheet();
    window.openProductSheet(window.products[1]);
    release();
    await replaced;
    const afterReplace = window.getCartItems().reduce((total, item) => total + item.quantity, 0);
    const activeProduct = document.querySelector('#sheet-name').textContent;
    const expectedProduct = window.products[1].name;
    window.ensureStoreCart = ensure;
    return { busy, added, afterDismiss, afterReplace, activeProduct, expectedProduct };
  });
  expect(results.busy).toEqual({ disabled: true, ariaBusy: 'true', optionDisabled: true });
  expect(results.added).toBe(1);
  expect(results.afterDismiss).toBe(1);
  expect(results.afterReplace).toBe(1);
  expect(results.activeProduct).toBe(results.expectedProduct);
  await expect(page.locator('#sheet-add-btn')).toBeEnabled();
});

test('a failed cart load preserves options and quantity for one successful retry', async ({ page }) => {
  await openStore(page);
  await showOptions(page, { required: true });
  await page.locator('[data-variant-option]').last().click();
  const result = await page.evaluate(async () => {
    const ensure = window.ensureStoreCart;
    window.updateSheetQty(1);
    window.ensureStoreCart = () => Promise.reject(new Error('Fixture cart unavailable'));
    await window.addFromSheet();
    const retained = {
      active: document.querySelector('#product-detail-sheet').classList.contains('active'),
      quantity: document.querySelector('#sheet-qty').textContent,
      selected: document.querySelector('[aria-pressed="true"][data-variant-option]').dataset.variantOption,
      disabled: document.querySelector('#sheet-add-btn').disabled,
      busy: document.querySelector('#sheet-add-btn').getAttribute('aria-busy')
    };
    window.ensureStoreCart = ensure;
    await window.addFromSheet();
    return { retained, items: window.getCartItems().map(item => ({ quantity: item.quantity, selected: item.selectedVariants })) };
  });
  expect(result.retained).toEqual({ active: true, quantity: '2', selected: 'Grande', disabled: false, busy: 'false' });
  expect(result.items).toEqual([{ quantity: 2, selected: { Presentación: 'Grande' } }]);
});

test('long options fit every target width and remain accessible in supported locales and light/dark', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const runtimeErrors = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  const viewports = [
    { width: 320, height: 568 }, { width: 375, height: 667 },
    { width: 390, height: 844 }, { width: 430, height: 932 },
    { width: 768, height: 1024 }, { width: 1024, height: 768 },
    { width: 1440, height: 900 }, { width: 844, height: 390 }
  ];
  for (const locale of ['es', 'en', 'pt']) {
    await openStore(page, locale);
    for (const scheme of ['light', 'dark']) {
      await page.evaluate(scheme => document.documentElement.setAttribute('data-theme', scheme), scheme);
      await showOptions(page, { required: true, long: true });
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await page.locator('#sheet-add-btn').scrollIntoViewIfNeeded();
        const dimensions = await page.evaluate(() => {
          const sheet = document.querySelector('.sheet-content');
          return {
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            sheetOverflow: sheet.scrollWidth - sheet.clientWidth,
            buttons: [...document.querySelectorAll('[data-variant-option]')].map(button => {
              const box = button.getBoundingClientRect();
              return { width: box.width, height: box.height, overflow: button.scrollWidth - button.clientWidth };
            })
          };
        });
        expect(dimensions.pageOverflow).toBeLessThanOrEqual(1);
        expect(dimensions.sheetOverflow, `${locale} ${scheme} ${viewport.width}`).toBeLessThanOrEqual(1);
        expect(dimensions.buttons.every(button => button.width >= 44 && button.height >= 44 && button.overflow <= 1)).toBe(true);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-variant-option]').last().click();
      await expect(page.locator('#sheet-add-btn')).toBeEnabled();
      const accessibility = await new AxeBuilder({ page }).include('#sheet-variants').analyze();
      expect(accessibility.violations.filter(violation => ['critical', 'serious'].includes(violation.impact))).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`options-${locale}-${scheme}.png`) });
    }
  }
  expect(runtimeErrors).toEqual([]);
});
