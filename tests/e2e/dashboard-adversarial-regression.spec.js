import { expect, test } from '@playwright/test';
import {
  expectGeneratedDashboardBundle,
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

const GENERIC_ERROR = /Algo salió mal|Recarga la página si el problema persiste/i;

async function activateFeature(page, section, feature) {
  await page.evaluate(async ({ sectionName, featureName }) => {
    window.showSection(sectionName, { updateHistory: false });
    await window.DashboardFeatures.load(featureName);
  }, { sectionName: section, featureName: feature });
  await expect.poll(() => page.evaluate(featureName => (
    window.DashboardFeatures.getState(featureName).status
  ), feature)).toBe('loaded');
}

async function dismissDiscardPrompt(page, closeControl) {
  const prompt = new Promise((resolve, reject) => {
    page.once('dialog', async dialog => {
      try {
        expect(dialog.type()).toBe('confirm');
        expect(dialog.message()).toMatch(/cambios sin guardar|descartar/i);
        await dialog.dismiss();
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
  await closeControl.click();
  await prompt;
}

test.describe('generated dashboard adversarial write and draft safety', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('fast business double-submit sends one StoreApi request with one immutable idempotency key', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const telemetry = await installSyntheticDashboard(page, {
      storeCreateApi: true,
      storeCreateDelayMs: 80
    });
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);

    await page.locator('#create-business-btn').click();
    const modal = page.locator('#business-creation-modal');
    const form = page.locator('#business-creation-form');
    const submit = page.locator('#business-creation-submit');
    await expect(modal).toHaveClass(/\bshow\b/);

    await page.evaluate(() => {
      const storeApi = window.StoreApi;
      window.StoreApi = Object.freeze({
        ...storeApi,
        createStore: async payload => {
          const result = await storeApi.createStore(payload);
          window.__syntheticDashboard.records.stores.set(result.storeId, {
            ...payload.store,
            userId: 'qa-user',
            ownerId: 'qa-user'
          });
          return result;
        }
      });
    });

    await page.locator('#type-option-menu').click();
    await page.locator('#business-name').fill('Menú de doble clic');
    await expect(submit).toBeHidden();
    const next = page.locator('#store-studio-next');
    await next.click();
    await expect(modal).toHaveAttribute('data-studio-step', '2');
    const manualOption = page.locator('.creation-method-option').filter({
      has: page.locator('input[name="creation-method"][value="manual"]')
    });
    await expect(manualOption).toBeVisible();
    await manualOption.click();
    await expect(page.locator('#business-type-menu')).toBeChecked();
    await expect(page.locator('input[name="creation-method"][value="manual"]')).toBeChecked();
    await next.click();
    await expect(modal).toHaveAttribute('data-studio-step', '3');
    await next.click();
    await expect(modal).toHaveAttribute('data-studio-step', '4');
    await expect(submit).toBeVisible();
    const operationKey = await form.getAttribute('data-operation-key');
    expect(operationKey).toMatch(/^studio-/);

    const immediate = await page.evaluate(() => {
      const formElement = document.getElementById('business-creation-form');
      const modalElement = document.getElementById('business-creation-modal');
      const button = document.getElementById('business-creation-submit');
      button.click();
      button.click();
      return {
        formKey: formElement.dataset.operationKey,
        modalKey: modalElement.dataset.operationKey,
        formState: formElement.dataset.operationState,
        modalState: modalElement.dataset.operationState,
        disabled: button.disabled
      };
    });
    expect(immediate).toEqual({
      formKey: operationKey,
      modalKey: operationKey,
      formState: 'saving',
      modalState: 'saving',
      disabled: true
    });

    await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
    await expect(modal).toHaveClass(/\bhidden\b/);
    expect(telemetry.storeCreateRecords.size).toBe(1);
    expect(telemetry.storeCreateRequests[0].idempotencyKey).toBe(operationKey);
    expect([...telemetry.storeCreateRecords.keys()]).toEqual([operationKey]);
    const createdStoreId = telemetry.storeCreateRecords.get(operationKey).storeId;
    const browserRecords = await page.evaluate(storeId => ({
      count: window.__syntheticDashboard.records.stores.size,
      created: window.__syntheticDashboard.records.stores.get(storeId)
    }), createdStoreId);
    expect(browserRecords.count).toBe(2);
    expect(browserRecords.created).toMatchObject({
      name: 'Menú de doble clic',
      storeType: 'menu',
      userId: 'qa-user'
    });
    expect(pageErrors).toEqual([]);
    await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);
  });

  test('saved order warns when reconciliation fails and rejects changed data on a same-key retry', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page, { seedProduct: true });
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);
    await activateFeature(page, 'orders', 'orders');

    await page.locator('#create-order-btn').click();
    const modal = page.locator('#create-order-modal');
    const form = page.locator('#create-order-form');
    await expect(modal).toHaveClass(/\bshow\b/);
    await page.locator('#order-customer-name').fill('Cliente reconciliación');
    await page.locator('#add-order-item-btn').click();
    await page.locator('#order-item-product').selectOption('product-1');
    await page.locator('button[type="submit"][form="add-order-item-form"]').click();
    await expect(page.locator('#add-order-item-modal')).toHaveClass(/\bhidden\b/);
    await expect(page.locator('#order-items-list .order-item-row')).toHaveCount(1);

    const operationKey = await form.getAttribute('data-operation-key');
    expect(operationKey).toMatch(/^order-/);
    await page.evaluate(() => {
      window.__syntheticDashboard.failNextOrderQueryGet = 1;
    });
    await page.locator('button[type="submit"][form="create-order-form"]').click();

    await expect.poll(() => page.evaluate(key => (
      [...window.__syntheticDashboard.records.orders.values()].some(order => order.clientOperationId === key)
    ), operationKey)).toBe(true);
    await expect(modal).toHaveClass(/\bhidden\b/);
    await expect(page.locator('.mt-toast__msg').filter({
      hasText: /El pedido se guardó.*Actualiza la lista/i
    })).toBeVisible();

    const retryContract = await page.evaluate(async key => {
      const state = window.__syntheticDashboard;
      const [orderId, persisted] = [...state.records.orders].find(([, order]) => order.clientOperationId === key);
      const snapshot = order => ({
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        customerEmail: order.customerEmail,
        deliveryType: order.deliveryType,
        customerAddress: order.customerAddress,
        items: JSON.parse(JSON.stringify(order.items)),
        total: order.total,
        status: order.status,
        paymentMethod: order.paymentMethod,
        customerNotes: order.customerNotes,
        orderNumber: order.orderNumber,
        clientOperationId: order.clientOperationId,
        createdAt: order.createdAt?.toMillis?.(),
        updatedAt: order.updatedAt?.toMillis?.()
      });
      const before = snapshot(persisted);
      let retryError;
      try { await window.createOrderManually('store-1', {
        ...persisted,
        customerName: 'Este reintento no debe sobrescribir',
        items: [{ name: 'Candidato conflictivo', quantity: 99, price: 999 }],
        total: 98901,
        customerNotes: 'No persistir'
      }, {
        operationKey: key,
        orderNumber: persisted.orderNumber,
        silent: true
      }); } catch (error) { retryError = { code: error.code, status: error.status }; }
      const after = snapshot(state.records.orders.get(orderId));
      return {
        before,
        after,
        retryError,
        orderId,
        recordCount: state.records.orders.size,
        recordIds: [...state.records.orders.keys()],
        writeIds: state.writes
          .filter(write => write.collection === 'orders')
          .map(write => write.id),
        clientOperationId: state.records.orders.get(orderId)?.clientOperationId
      };
    }, operationKey);
    expect(retryContract.recordCount).toBe(1);
    expect(retryContract.orderId).toMatch(/^manual-[a-f0-9]{64}$/);
    expect(retryContract.recordIds).toEqual([retryContract.orderId]);
    expect(new Set(retryContract.writeIds)).toEqual(new Set([retryContract.orderId]));
    expect(retryContract.writeIds).toHaveLength(1);
    expect(retryContract.clientOperationId).toBe(operationKey);
    expect(retryContract.retryError).toEqual({ code: 'operation_conflict', status: 409 });
    expect(retryContract.after).toEqual(retryContract.before);
    expect(retryContract.after.customerName).toBe('Cliente reconciliación');
    expect(retryContract.after.customerNotes).toBe('');
    expect(pageErrors).toEqual([]);
    await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);
  });

  test('order draft add and remove mutations stay dirty and survive a dismissed discard guard', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page, { seedProduct: true });
    await openSyntheticDashboard(page);
    await activateFeature(page, 'orders', 'orders');

    await page.locator('#create-order-btn').click();
    const modal = page.locator('#create-order-modal');
    const close = modal.locator('.modal-header [data-modal-close]');
    await page.locator('#add-order-item-btn').click();
    await page.locator('#order-item-product').selectOption('product-1');
    await page.locator('button[type="submit"][form="add-order-item-form"]').click();

    await expect(modal).toHaveAttribute('data-dirty', 'true');
    await expect(page.locator('#order-items-list .order-item-row')).toHaveCount(1);
    await dismissDiscardPrompt(page, close);
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(page.locator('#order-items-list .order-item-row')).toHaveCount(1);

    await page.evaluate(() => window.markDashboardModalClean('create-order-modal'));
    await page.locator('#order-items-list .order-item-row button').click();
    await expect(modal).toHaveAttribute('data-dirty', 'true');
    await expect(page.locator('#order-items-list .order-item-row')).toHaveCount(0);
    await dismissDiscardPrompt(page, close);
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(page.locator('#order-items-list')).toContainText('No hay productos agregados');
    expect(pageErrors).toEqual([]);
  });

  test('product AI and variant programmatic mutations stay dirty and survive dismissed discard guards', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page, {
      productAiData: {
        description: 'Descripción aplicada por IA',
        shortDescription: 'Resumen IA',
        seoKeywords: ['prueba', 'segura'],
        suggestedPrice: { min: 110, max: 140, currency: 'MXN' }
      }
    });
    await openSyntheticDashboard(page);
    await activateFeature(page, 'products', 'products');

    await page.locator('#add-product-btn').click();
    const modal = page.locator('#product-modal');
    const close = modal.locator('.modal-header [data-modal-close]');
    await page.locator('#product-name').fill('Producto programático');
    await page.evaluate(() => window.markDashboardModalClean('product-modal'));
    await page.locator('#product-ai-generate').click();
    await expect(page.locator('#product-description')).toHaveValue('Descripción aplicada por IA');
    await expect(modal).toHaveAttribute('data-dirty', 'true');
    await dismissDiscardPrompt(page, close);
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(page.locator('#product-description')).toHaveValue('Descripción aplicada por IA');

    await page.evaluate(() => {
      window.markDashboardModalClean('product-modal');
      document.getElementById('product-has-variants').checked = true;
      document.getElementById('variants-panel').style.display = 'block';
      window.addVariantGroupUI('Talla', 'S, M');
    });
    await expect(modal).toHaveAttribute('data-dirty', 'true');
    await expect(page.locator('#variant-groups-container .variant-group-row')).toHaveCount(1);
    await dismissDiscardPrompt(page, close);
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(page.locator('#variant-groups-container .variant-group-row')).toHaveCount(1);

    await page.evaluate(() => {
      window.markDashboardModalClean('product-modal');
      const button = document.querySelector('#variant-groups-container .variant-group-row button');
      window.removeVariantGroupUI(button);
    });
    await expect(modal).toHaveAttribute('data-dirty', 'true');
    await expect(page.locator('#variant-groups-container .variant-group-row')).toHaveCount(0);
    await dismissDiscardPrompt(page, close);
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(page.locator('#product-description')).toHaveValue('Descripción aplicada por IA');
    await expect(page.locator('#variant-groups-container .variant-group-row')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
