import { expect, test } from '@playwright/test';
import {
  expectGeneratedDashboardBundle,
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

const GENERIC_ERROR = /Algo salió mal|Recarga la página si el problema persiste/i;

async function activateSection(page, section, feature = '') {
  await page.evaluate(async ({ sectionName, featureName }) => {
    window.showSection(sectionName, { updateHistory: false });
    if (featureName) await window.DashboardFeatures.load(featureName);
  }, { sectionName: section, featureName: feature });
  if (feature) {
    await expect.poll(() => page.evaluate(featureName => (
      window.DashboardFeatures.getState(featureName).status
    ), feature)).toBe('loaded');
  }
}

async function expectContained(page, modal) {
  const box = await modal.locator('.modal-content').boundingBox();
  expect(box).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual((await page.evaluate(() => innerWidth)) + 1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.y + box.height).toBeLessThanOrEqual((await page.evaluate(() => innerHeight)) + 1);
  const footer = modal.locator('.modal-footer, .import-actions, .tutorial-actions').last();
  if (await footer.isVisible()) {
    const footerBox = await footer.boundingBox();
    expect(footerBox.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(box.y + box.height + 1);
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function expectOpen(page, id) {
  const modal = page.locator(`#${id}`);
  await expect(modal).toHaveClass(/\bshow\b/);
  await expect(modal).not.toHaveClass(/\bhidden\b/);
  await expect(modal).toHaveAttribute('aria-hidden', 'false');
  await expect(modal).not.toHaveAttribute('inert', '');
  await expect(page.locator('body')).toHaveClass(/\bmodal-open\b/);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await expect.poll(() => modal.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await expectContained(page, modal);
  return modal;
}

async function expectClosed(page, modal, returnFocus) {
  await expect(modal).toHaveClass(/\bhidden\b/);
  await expect(modal).not.toHaveClass(/\bshow\b/);
  await expect(modal).toHaveAttribute('aria-hidden', 'true');
  await expect(modal).toHaveAttribute('inert', '');
  await expect(page.locator('body')).not.toHaveClass(/\bmodal-open\b/);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('');
  if (returnFocus) {
    await expect.poll(() => returnFocus.evaluate(element => document.activeElement === element)).toBe(true);
  }
}

test.describe('generated dashboard secondary dialog smoke', () => {
  test.use({ viewport: { width: 640, height: 400 }, reducedMotion: 'reduce' });

  test('import, QR, lifecycle, tutorial, and coupon use the shared close contract', async ({ page }) => {
    test.setTimeout(180_000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);

    await test.step('import', async () => {
      await activateSection(page, 'import', 'import');
      const trigger = page.locator('#open-import-modal-btn');
      await trigger.click();
      const modal = await expectOpen(page, 'import-modal');
      await modal.locator('#close-import-modal').click();
      await expectClosed(page, modal, trigger);
    });

    await test.step('QR', async () => {
      await activateSection(page, 'deploy', 'qr');
      await page.evaluate(() => {
        document.getElementById('store-url-container').style.display = 'block';
      });
      const trigger = page.locator('#qr-code-btn');
      await trigger.click();
      const modal = await expectOpen(page, 'qr-code-modal');
      await modal.locator('.modal-header .close-modal').click();
      await expectClosed(page, modal, trigger);
    });

    await test.step('store lifecycle', async () => {
      await activateSection(page, 'store');
      const trigger = page.locator('#store-name');
      await trigger.focus();
      await page.evaluate(() => window.openStoreLifecycleModal('archive'));
      const modal = await expectOpen(page, 'store-lifecycle-modal');
      await modal.locator('#store-lifecycle-cancel-btn').click();
      await expectClosed(page, modal, trigger);
    });

    await test.step('tutorial', async () => {
      await activateSection(page, 'overview', 'tutorial');
      const trigger = page.locator('#create-business-btn');
      await trigger.focus();
      await page.evaluate(() => window.showTutorial());
      const modal = await expectOpen(page, 'tutorial-modal');
      await modal.locator('#skip-tutorial').click();
      await expectClosed(page, modal, trigger);
    });

    await test.step('coupon', async () => {
      await activateSection(page, 'store');
      const trigger = page.locator('#store-name');
      await trigger.focus();
      await page.evaluate(() => window.showCouponModal());
      const modal = await expectOpen(page, 'coupon-modal');
      await modal.locator('.modal-header .close-modal').click();
      await expectClosed(page, modal, trigger);
    });

    expect(pageErrors).toEqual([]);
    await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);
  });

  test('create order preserves its stacked add-item dialog and focus restoration', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await activateSection(page, 'orders', 'orders');

    const createTrigger = page.locator('#create-order-btn');
    await createTrigger.click();
    const createModal = await expectOpen(page, 'create-order-modal');
    const addTrigger = page.locator('#add-order-item-btn');
    await addTrigger.click();
    const addModal = await expectOpen(page, 'add-order-item-modal');

    await expect(createModal).toHaveClass(/\bshow\b/);
    await expect(createModal).toHaveAttribute('aria-hidden', 'true');
    await expect(createModal).toHaveAttribute('inert', '');
    await addModal.locator('.modal-header [data-modal-close]').click();
    await expect(addModal).toHaveClass(/\bhidden\b/);
    await expect(createModal).toHaveClass(/\bshow\b/);
    await expect(createModal).toHaveAttribute('aria-hidden', 'false');
    await expect(createModal).not.toHaveAttribute('inert', '');
    await expect(page.locator('body')).toHaveClass(/\bmodal-open\b/);
    await expect.poll(() => addTrigger.evaluate(element => document.activeElement === element)).toBe(true);

    await createModal.locator('.modal-header [data-modal-close]').click();
    await expectClosed(page, createModal, createTrigger);
    expect(pageErrors).toEqual([]);
    await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);
  });
});
