import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

test.describe('merchant edits survive asynchronous operations in generated dashboard', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('settings keep later edits visible and unsaved across save completion and realtime refresh', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await page.evaluate(() => window.showSection('store', { updateHistory: false }));
    // Renames go through /api/stores/rename before the direct settings write
    // (transactional duplicate-name guard). Mirror the server effect into the
    // synthetic store record so the saved-name assertion keeps its meaning.
    await page.route('**/api/stores/rename', async route => {
      const body = route.request().postDataJSON() || {};
      await page.evaluate(name => {
        window.__syntheticDashboard.records.stores.get('store-1').name = name;
      }, String(body.name || ''));
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, storeId: body.storeId, name: body.name }) });
    });
    await page.locator('#store-name').fill('Submitted store name');
    // Settings persist through /api/stores/settings (server-mediated); the
    // route mirrors the write into the synthetic store record and holds the
    // response until the test releases it, replacing the old direct-write
    // patch.
    await page.evaluate(() => {
      window.__settingsGate = new Promise(resolve => { window.__finishSettingsWrite = resolve; });
    });
    await page.route('**/api/stores/settings', async route => {
      const body = route.request().postDataJSON() || {};
      await page.evaluate(settings => {
        window.__settingsWriteAttempts = (window.__settingsWriteAttempts || 0) + 1;
        const record = window.__syntheticDashboard.records.stores.get('store-1');
        window.__syntheticDashboard.records.stores.set('store-1', { ...record, ...settings });
      }, body.settings || {});
      await page.evaluate(() => window.__settingsGate || Promise.resolve());
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, storeId: body.storeId, updatedFields: Object.keys(body.settings || {}) }) });
    });
    await page.evaluate(() => {
      const form = document.getElementById('store-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await expect(page.locator('#store-form')).toHaveAttribute('aria-busy', 'true');
    await page.locator('#store-name').fill('Newer unsaved store name');
    await page.evaluate(() => window.__finishSettingsWrite());
    await expect(page.locator('#store-form')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('#store-name')).toHaveValue('Newer unsaved store name');
    await expect(page.locator('#store-form')).toHaveAttribute('data-dirty', 'true');
    await expect(page.locator('#settings-save-bar')).toBeVisible();
    // Re-selecting the current business reattaches its existing realtime
    // listener and invokes the same population path as a store snapshot.
    await page.evaluate(() => window.selectBusiness('store-1', { notify: false }));
    await expect(page.locator('#store-name')).toHaveValue('Newer unsaved store name');
    expect(await page.evaluate(() => ({
      attempts: window.__settingsWriteAttempts,
      savedName: window.__syntheticDashboard.records.stores.get('store-1').name
    }))).toEqual({ attempts: 1, savedName: 'Submitted store name' });
    await page.screenshot({ path: 'output/playwright/dashboard-edit-settings-preserved.png', fullPage: true });
    expect(errors).toEqual([]);
  });

  test('coupon write failure preserves the dialog and retry cannot close or submit twice while pending', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await page.evaluate(() => {
      const ref = window.firebase.firestore().collection('stores').doc('store-1').collection('coupons');
      const prototype = Object.getPrototypeOf(ref);
      const originalAdd = prototype.add;
      prototype.add = async function (data) {
        if (this.path === 'stores/store-1/coupons') {
          window.__couponWriteAttempts = (window.__couponWriteAttempts || 0) + 1;
          if (window.__couponWriteAttempts === 1) throw new Error('Synthetic offline failure');
          await new Promise(resolve => { window.__finishCouponWrite = resolve; });
        }
        return originalAdd.call(this, data);
      };
      window.showCouponModal();
    });
    await page.locator('#coupon-code').fill('SAVE10');
    await page.locator('#coupon-discount-value').fill('10');
    await page.locator('#coupon-submit-btn').click();
    await expect(page.locator('#coupon-modal')).toHaveAttribute('data-operation-state', 'failed');
    await expect(page.locator('#coupon-modal')).toBeVisible();
    await expect(page.locator('#coupon-code')).toHaveValue('SAVE10');
    await expect(page.locator('#coupon-submit-btn')).toBeEnabled();
    await page.evaluate(() => {
      const form = document.getElementById('coupon-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await expect(page.locator('#coupon-modal')).toHaveAttribute('data-operation-state', 'saving');
    await page.keyboard.press('Escape');
    await expect(page.locator('#coupon-modal')).toBeVisible();
    expect(await page.evaluate(() => window.__couponWriteAttempts)).toBe(2);
    await page.evaluate(() => window.__finishCouponWrite());
    await expect(page.locator('#coupon-modal')).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__syntheticDashboard.records['stores/store-1/coupons']?.size)).toBe(1);
    expect(errors).toEqual([]);
  });

  for (const feature of ['product', 'seo']) {
    test(`${feature} AI keeps newer text after one delayed request`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await installSyntheticDashboard(page);
      let finish;
      const responseReady = new Promise(resolve => { finish = resolve; });
      const requests = [];
      await page.route(`**/api/ai-${feature === 'product' ? 'products' : 'seo'}`, async route => {
        requests.push(route.request().postDataJSON());
        await responseReady;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, success: true,
          data: feature === 'product'
            ? { description: 'Generated description', seoKeywords: [] }
            : { metaTitle: 'Generated title', keywords: [] }
        }) });
      });
      await openSyntheticDashboard(page);
      if (feature === 'product') {
        await page.evaluate(async () => {
          window.showSection('products', { updateHistory: false });
          await window.DashboardFeatures.load('products');
        });
        await page.locator('#add-product-btn').click();
        await page.locator('#product-name').fill('Coffee');
        await page.locator('#product-description').fill('Original merchant copy');
        await page.locator('#product-ai-enhance').click();
        await page.evaluate(() => { void window.generateProductWithAI('enhance'); });
      } else {
        await page.evaluate(() => window.showSection('store', { updateHistory: false }));
        await page.locator('[data-settings-target="settings-panel-seo"]').click();
        await page.locator('#store-seo-title').fill('Original merchant copy');
        await page.locator('#store-seo-generate').click();
        await page.evaluate(() => document.getElementById('store-seo-generate').dispatchEvent(new MouseEvent('click', { bubbles: true })));
      }
      await expect.poll(() => requests.length).toBe(1);
      const field = page.locator(feature === 'product' ? '#product-description' : '#store-seo-title');
      await field.fill('Newer merchant copy');
      finish();
      const status = page.locator(feature === 'product' ? '#product-ai-status' : '#store-seo-status');
      await expect(status).toContainText('Conservamos tus cambios');
      await expect(field).toHaveValue('Newer merchant copy');
      expect(requests).toHaveLength(1);

      // A valid partial response may omit keywords. Applying useful copy must
      // preserve existing merchant keywords rather than treating [] as an edit.
      const keywordId = feature === 'product' ? 'product-seo-keywords' : 'store-keywords';
      await page.evaluate(id => {
        const input = document.getElementById(id);
        input.value = 'merchant, coffee';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, keywordId);
      await page.locator(feature === 'product' ? '#product-ai-enhance' : '#store-seo-generate').click();
      await expect(status).toContainText(feature === 'product' ? 'Sugerencias aplicadas' : 'SEO generado');
      await expect(field).toHaveValue(feature === 'product' ? 'Generated description' : 'Generated title');
      await expect(page.locator(`#${keywordId}`)).toHaveValue('merchant, coffee');
      expect(requests).toHaveLength(2);
      expect(errors).toEqual([]);
    });
  }
});
