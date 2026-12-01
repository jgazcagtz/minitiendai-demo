import { expect, test } from '@playwright/test';
import { expectGeneratedDashboardBundle, installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

async function openCreator(page, { legacy = false } = {}) {
  const successClose = page.locator('.creation-success-close');
  if (await successClose.isVisible()) await successClose.click();
  if (legacy) {
    await page.evaluate(() => {
      window.__MINITIENDA_FEATURE_FLAGS__ = { storeStudioV3: false };
      window.MiniTiendaFeatureFlags.refresh();
    });
  }
  await page.locator('#create-business-btn').click();
  await expect(page.locator('#business-creation-modal')).toHaveClass(/\bshow\b/);
}

async function createManually(page, name, { legacy = false } = {}) {
  await page.locator('#business-name').fill(name);
  const next = page.locator('#store-studio-next');
  if (!legacy) await next.click();
  await page.locator('.creation-method-option').filter({
    has: page.locator('input[name="creation-method"][value="manual"]')
  }).click();
  if (!legacy) {
    await next.click();
    await next.click();
  }
  await page.locator('#business-creation-submit').click();
}

test.describe('business capacity from the dashboard', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('cold Firebase startup keeps the built dashboard and new-business creation working', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const telemetry = await installSyntheticDashboard(page, { storeCreateApi: true });
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);
    expect(await page.evaluate(() => window.__syntheticDashboard.firebaseCallsBeforeInitialization)).toEqual([]);
    expect(pageErrors).toEqual([]);

    await page.locator('#business-switcher-btn').click();
    await page.locator('#create-new-business-btn').click();
    await expect(page.locator('#business-creation-modal')).toHaveClass(/\bshow\b/);
    await createManually(page, 'Negocio de arranque');
    await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
    await expect(page.locator('#business-creation-modal')).toHaveClass(/\bhidden\b/);
    await expect.poll(() => page.evaluate(() => window.currentStore?.name)).toBe('Negocio de arranque');

    await page.locator('.creation-success-close').click();
    await page.locator('#mobile-more-nav').click();
    await page.locator('[data-dashboard-assistant-open]').filter({ hasText: 'Asistente' }).click();
    await expect(page.locator('#dashboard-assistant-dialog')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  for (const legacy of [false, true]) {
    test(`creates a second online store and explains the full quota in ${legacy ? 'legacy' : 'Studio'} creator`, async ({ page }) => {
      const telemetry = await installSyntheticDashboard(page, { storeCreateApi: true });
      await openSyntheticDashboard(page);
      await page.evaluate(() => {
        const user = window.__syntheticDashboard.records.users.get('qa-user');
        user.storeCount = 99;
        user.storesCreated = 99;
      });
      await openCreator(page, { legacy });
      await expect(page.locator('#business-type-store')).toBeEnabled();
      await expect(page.locator('#business-type-store')).toBeChecked();
      await expect(page.locator('#business-plan-status')).toContainText('2 negocios activos');
      await createManually(page, 'Ferretería Segunda', { legacy });
      await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
      expect(telemetry.storeCreateRequests[0].store).toMatchObject({ name: 'Ferretería Segunda', storeType: 'store' });
      await expect(page.locator('#business-creation-modal')).toHaveClass(/\bhidden\b/);
      await expect.poll(() => page.evaluate(() => window.currentStore?.name)).toBe('Ferretería Segunda');

      await page.evaluate(() => window.showSection('overview', { updateHistory: false }));
      await openCreator(page, { legacy });
      await expect(page.locator('#business-type-store')).toBeDisabled();
      await expect(page.locator('#business-type-menu')).toBeDisabled();
      await expect(page.locator('#business-plan-status')).toContainText('Archiva uno');
      await expect(page.locator(legacy ? '#business-creation-submit' : '#store-studio-next')).toBeDisabled();
      expect(telemetry.storeCreateRequests).toHaveLength(1);
    });
  }

  test('a transient quota read can be retried without disabling business choices', async ({ page }) => {
    await installSyntheticDashboard(page, { storeCreateApi: true });
    await openSyntheticDashboard(page);
    await page.evaluate(() => {
      const original = window.canCreateStore;
      let checks = 0;
      window.canCreateStore = (...args) => ++checks === 1
        ? Promise.resolve({ canCreate: false, reason: 'error' })
        : original(...args);
    });
    await openCreator(page);
    await expect(page.locator('#business-plan-status')).toContainText('No pudimos verificar');
    await expect(page.locator('#business-type-store')).toBeEnabled();
    await expect(page.locator('#business-type-menu')).toBeEnabled();
    await page.locator('#business-plan-retry').click();
    await expect(page.locator('#business-creation-modal')).toHaveAttribute('data-plan-availability', 'available');
    await expect(page.locator('#business-plan-retry')).toBeHidden();
    await expect(page.locator('#business-type-store')).toBeChecked();
  });

  test('a second digital menu is allowed and archiving releases an active slot', async ({ page }) => {
    const telemetry = await installSyntheticDashboard(page, { storeCreateApi: true });
    await openSyntheticDashboard(page);
    await page.evaluate(() => {
      const records = window.__syntheticDashboard.records.stores;
      records.get('store-1').storeType = 'menu';
      records.set('old-store', { userId: 'qa-user', storeType: 'store', lifecycleStatus: 'archived' });
    });
    await openCreator(page);
    await page.locator('#type-option-menu').click();
    await createManually(page, 'Menú Segundo');
    await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
    expect(telemetry.storeCreateRequests[0].store.storeType).toBe('menu');
    await expect(page.locator('#business-creation-modal')).toHaveClass(/\bhidden\b/);
    await page.evaluate(() => {
      window.__syntheticDashboard.records.stores.get('store-1').lifecycleStatus = 'archived';
      window.showSection('overview', { updateHistory: false });
    });
    await openCreator(page);
    await expect(page.locator('#business-type-store')).toBeEnabled();
    await expect(page.locator('#business-type-menu')).toBeEnabled();
  });

  test('a saved business does not leave its operation key in the next draft when dashboard refresh fails', async ({ page }) => {
    const telemetry = await installSyntheticDashboard(page, { storeCreateApi: true });
    await openSyntheticDashboard(page);
    await openCreator(page);
    const savedKey = await page.locator('#business-creation-form').getAttribute('data-operation-key');
    await page.evaluate(() => {
      window.selectBusiness = () => { throw new Error('synthetic post-save refresh failure'); };
    });
    await createManually(page, 'Negocio guardado');
    await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
    await expect(page.locator('#business-creation-modal')).toHaveClass(/\bhidden\b/);
    await page.evaluate(() => {
      window.__syntheticDashboard.records.stores.get('store-1').lifecycleStatus = 'archived';
      window.showSection('overview', { updateHistory: false });
    });
    await openCreator(page);
    await expect(page.locator('#business-name')).toHaveValue('');
    expect(await page.locator('#business-creation-form').getAttribute('data-operation-key')).not.toBe(savedKey);
  });
});
