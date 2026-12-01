import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  expectGeneratedDashboardBundle,
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 }
];
const GENERIC_ERROR = /Algo salió mal|Recarga la página si el problema persiste/i;

const MODALS = [
  {
    name: 'product',
    id: 'product-modal',
    feature: 'products',
    section: 'products',
    trigger: '#add-product-btn',
    unrelated: [
      { selector: '#category-name', value: 'category-sentinel' },
      { selector: '#business-name', value: 'business-sentinel' }
    ]
  },
  {
    name: 'category',
    id: 'category-modal',
    feature: 'categories',
    section: 'categories',
    trigger: '#categories-section .section-header button',
    unrelated: [
      { selector: '#product-name', value: 'product-sentinel' },
      { selector: '#business-name', value: 'business-sentinel' }
    ]
  },
  {
    name: 'business',
    id: 'business-creation-modal',
    section: 'overview',
    trigger: '#create-business-btn',
    unrelated: [
      { selector: '#product-name', value: 'product-sentinel' },
      { selector: '#category-name', value: 'category-sentinel' }
    ]
  }
];
const REFLOW_VIEWPORTS = [
  { name: '844x390 landscape', width: 844, height: 390, modal: MODALS[0] },
  { name: '640x400 reflow equivalent', width: 640, height: 400, modal: MODALS[2] }
];

const CLOSE_ACTIONS = [
  {
    name: 'X',
    close: async (page, modal) => modal.locator('.modal-header [data-modal-close]').click()
  },
  {
    name: 'Cancel',
    close: async (page, modal) => modal.locator('.modal-footer [data-modal-close]').click()
  },
  {
    name: 'Escape',
    close: async page => page.keyboard.press('Escape')
  },
  {
    name: 'backdrop',
    close: async (page, modal) => {
      await modal.evaluate(element => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
    }
  }
];

async function loadFeatureAndSection(page, definition) {
  await page.evaluate(async ({ feature, section }) => {
    window.showSection(section, { updateHistory: false });
    if (feature) await window.DashboardFeatures.load(feature);
  }, definition);
  if (definition.feature) {
    await expect.poll(() => page.evaluate(feature => (
      window.DashboardFeatures.getState(feature).status
    ), definition.feature)).toBe('loaded');
  }
}

async function openModalFromTrigger(page, definition) {
  await loadFeatureAndSection(page, definition);
  const trigger = page.locator(definition.trigger).first();
  await expect(trigger).toBeVisible();
  await trigger.click();
  const modal = page.locator(`#${definition.id}`);
  await expect(modal).toHaveClass(/\bshow\b/);
  await expect(modal).not.toHaveClass(/\bhidden\b/);
  await expect(modal).toHaveAttribute('aria-hidden', 'false');
  await expect(modal).not.toHaveAttribute('inert', '');
  await expect(page.locator('body')).toHaveClass(/\bmodal-open\b/);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await expect.poll(() => modal.evaluate(element => element.contains(document.activeElement))).toBe(true);
  if (definition.id === 'business-creation-modal') {
    await expect(page.locator('#business-name')).toBeFocused();
  }
  return { modal, trigger };
}

async function expectMobileContainment(page, modal) {
  const containment = await modal.evaluate(element => {
    const content = element.querySelector('.modal-content');
    const rect = content.getBoundingClientRect();
    return {
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      left: rect.left,
      right: rect.right,
      width: rect.width
    };
  });
  expect(containment.documentWidth).toBeLessThanOrEqual(containment.viewportWidth);
  expect(containment.left).toBeGreaterThanOrEqual(-1);
  expect(containment.right).toBeLessThanOrEqual(containment.viewportWidth + 1);
  expect(containment.width).toBeLessThanOrEqual(containment.viewportWidth + 1);
}

async function seedUnrelatedForms(page, fields) {
  await page.evaluate(entries => {
    entries.forEach(({ selector, value }) => {
      document.querySelector(selector).value = value;
    });
  }, fields);
}

async function expectUnrelatedFormsUnchanged(page, fields) {
  for (const field of fields) {
    await expect(page.locator(field.selector)).toHaveValue(field.value);
  }
}

async function expectClosedContract(page, modal, trigger) {
  await expect(modal).toHaveClass(/\bhidden\b/);
  await expect(modal).not.toHaveClass(/\bshow\b/);
  await expect(modal).toHaveAttribute('aria-hidden', 'true');
  await expect(modal).toHaveAttribute('inert', '');
  await expect(page.locator('body')).not.toHaveClass(/\bmodal-open\b/);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('');
  await expect.poll(() => trigger.evaluate(element => document.activeElement === element)).toBe(true);
}

for (const viewport of VIEWPORTS) {
  test.describe(`generated dashboard modal lifecycle at ${viewport.name}`, () => {
    test.use({ viewport });

    test('X, Cancel, Escape, and backdrop stay targeted, accessible, and error-free', async ({ page }) => {
      test.setTimeout(180_000);
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await installSyntheticDashboard(page);
      await openSyntheticDashboard(page);
      await expectGeneratedDashboardBundle(page, expect);

      for (const definition of MODALS) {
        for (const action of CLOSE_ACTIONS) {
          await test.step(`${definition.name}: ${action.name}`, async () => {
            const { modal, trigger } = await openModalFromTrigger(page, definition);
            await expectMobileContainment(page, modal);
            await seedUnrelatedForms(page, definition.unrelated);
            await action.close(page, modal);
            await expectClosedContract(page, modal, trigger);
            await expectUnrelatedFormsUnchanged(page, definition.unrelated);
            expect(pageErrors).toEqual([]);
            await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);
          });
        }
      }
    });
  });
}

for (const scenario of REFLOW_VIEWPORTS) {
  test.describe(`generated dashboard containment at ${scenario.name}`, () => {
    test.use({
      viewport: { width: scenario.width, height: scenario.height },
      reducedMotion: 'reduce'
    });

    test('opens and closes without horizontal overflow', async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await installSyntheticDashboard(page);
      await openSyntheticDashboard(page);
      await expectGeneratedDashboardBundle(page, expect);
      const { modal, trigger } = await openModalFromTrigger(page, scenario.modal);
      await expectMobileContainment(page, modal);
      await modal.locator('.modal-header [data-modal-close]').click();
      await expectClosedContract(page, modal, trigger);
      expect(pageErrors).toEqual([]);
    });
  });
}

test.describe('generated dashboard modal accessibility context', () => {
  test.use({ viewport: VIEWPORTS[1] });

  test('product and business dialogs have no serious Axe violations in dark English mode', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await page.locator('.dark-mode-toggle').click();
    await page.locator('.lang-btn[data-lang="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    for (const definition of [MODALS[0], MODALS[2]]) {
      await test.step(definition.name, async () => {
        const { modal, trigger } = await openModalFromTrigger(page, definition);
        await expectMobileContainment(page, modal);
        const results = await new AxeBuilder({ page })
          .include(`#${definition.id}`)
          .withTags(['wcag2a', 'wcag2aa'])
          .analyze();
        const severe = results.violations.filter(violation => (
          violation.impact === 'serious' || violation.impact === 'critical'
        ));
        expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);
        await modal.locator('.modal-header [data-modal-close]').click();
        await expectClosedContract(page, modal, trigger);
      });
    }
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Store Studio generated-design parity', () => {
  test.use({ viewport: VIEWPORTS[1] });

  test('resolves Auto before AI handoff and refreshes stale template preview content', async ({ page }) => {
    test.setTimeout(90_000);
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);
    const { modal } = await openModalFromTrigger(page, MODALS[2]);

    await page.locator('#business-name').fill('Cocina Aurora');
    await page.locator('#business-industry').selectOption('Gastronomía');
    await page.evaluate(() => window.bootstrapStoreStudioPreview());
    await expect(page.locator('#store-studio-preview')).not.toHaveAttribute('src', 'about:blank');

    await page.evaluate(() => {
      document.querySelector('#business-type-menu').click();
      document.querySelector('#business-theme').value = '';
      document.querySelector('#business-design-preset').value = '';
      document.querySelector('#business-layout').value = '';
    });

    await page.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function capturePreviewFixture(key, value) {
        if (key === 'aiGeneratedStore') window.__lastStoreStudioPreviewFixture = JSON.parse(value);
        return originalSetItem.call(this, key, value);
      };
      document.querySelector('input[name="creation-method"][value="template"]').click();
    });
    await expect.poll(() => page.locator('.template-option').count()).toBeGreaterThan(0);
    await page.locator('.template-option').first().evaluate(option => option.click());
    const templateProductNames = await page.evaluate(() => (
      window.__lastStoreStudioPreviewFixture?.products?.map(product => product.name) || []
    ));
    expect(templateProductNames.length).toBeGreaterThan(0);
    expect(templateProductNames).not.toContain('Favorito de la casa');

    await page.evaluate(() => document.querySelector('input[name="creation-method"][value="manual"]').click());
    await expect.poll(() => page.evaluate(() => (
      window.__lastStoreStudioPreviewFixture?.products?.[0]?.name || ''
    ))).toBe('Favorito de la casa');
    await expect(modal).toHaveClass(/\bshow\b/);

    const expectedOperationKey = await page.evaluate(() => {
      const select = (id, value) => {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      };
      document.querySelector('input[name="creation-method"][value="ai"]').click();
      document.querySelector('#business-type-menu').click();
      document.querySelector('#business-name').value = 'Cocina Aurora';
      document.querySelector('#business-description').value = 'Comida mexicana contemporánea';
      document.querySelector('#business-phone').value = '+525500000001';
      select('business-industry', 'Gastronomía');
      select('business-source-locale', 'pt');
      select('business-theme', '');
      select('business-design-preset', '');
      select('business-layout', '');
      window.__capturedStoreCraftContext = null;
      window.StoreCraftAI.open = context => {
        window.__capturedStoreCraftContext = { ...context };
      };
      window.canCreateStore = async () => ({ canCreate: true });
      window.showStoreStudioStep(4, { focus: false });
      return document.querySelector('#business-creation-form').dataset.operationKey;
    });

    await page.locator('#business-creation-submit').click();
    await expect.poll(() => page.evaluate(() => window.__capturedStoreCraftContext)).not.toBeNull();
    await expect(modal).toHaveClass(/\bhidden\b/);
    const aiContext = await page.evaluate(() => window.__capturedStoreCraftContext);
    expect(aiContext).toMatchObject({
      storeType: 'menu',
      storeName: 'Cocina Aurora',
      storeDescription: 'Comida mexicana contemporánea',
      whatsappNumber: '+525500000001',
      sourceLocale: 'pt',
      industry: 'Gastronomía',
      theme: 'orange',
      designPreset: 'fresh',
      layoutId: 'menu',
      operationKey: expectedOperationKey
    });
    expect(aiContext.operationKey).not.toBe('');
  });

  test('preserves explicit Store Studio choices through the real AI submit and modal reset', async ({ page }) => {
    test.setTimeout(90_000);
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);
    const { modal } = await openModalFromTrigger(page, MODALS[2]);

    const expectedOperationKey = await page.evaluate(() => {
      const select = (id, value) => {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      };
      document.querySelector('#business-type-menu').click();
      document.querySelector('input[name="creation-method"][value="ai"]').click();
      document.querySelector('#business-name').value = 'Atelier Roxo';
      document.querySelector('#business-description').value = 'Menú de autor con una presentación editorial';
      document.querySelector('#business-phone').value = '+5511999999999';
      select('business-industry', 'Gastronomía');
      select('business-source-locale', 'pt');
      select('business-theme', 'purple');
      select('business-design-preset', 'premium');
      select('business-layout', 'showcase');
      window.__capturedStoreCraftContext = null;
      window.StoreCraftAI.open = context => {
        window.__capturedStoreCraftContext = { ...context };
      };
      window.canCreateStore = async () => ({ canCreate: true });
      window.showStoreStudioStep(4, { focus: false });
      return document.querySelector('#business-creation-form').dataset.operationKey;
    });

    await page.locator('#business-creation-submit').click();
    await expect.poll(() => page.evaluate(() => window.__capturedStoreCraftContext)).not.toBeNull();
    await expect(modal).toHaveClass(/\bhidden\b/);
    const context = await page.evaluate(() => window.__capturedStoreCraftContext);
    expect(context).toMatchObject({
      storeType: 'menu',
      storeName: 'Atelier Roxo',
      storeDescription: 'Menú de autor con una presentación editorial',
      whatsappNumber: '+5511999999999',
      sourceLocale: 'pt',
      industry: 'Gastronomía',
      theme: 'purple',
      designPreset: 'premium',
      layoutId: 'showcase',
      operationKey: expectedOperationKey
    });
    expect(context.operationKey).not.toBe('');
  });
});

test.describe('generated dashboard product write safety', () => {
  test.use({ viewport: VIEWPORTS[1] });

  test('rapid repeat and close during saving stay single-write and preserve the state contract', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await expectGeneratedDashboardBundle(page, expect);
    const definition = MODALS[0];
    const { modal } = await openModalFromTrigger(page, definition);

    await page.locator('#product-name').fill('Producto único');
    await page.locator('#product-price').fill('199.90');
    await page.locator('#product-category').selectOption('category-1');
    await expect(modal).toHaveAttribute('data-dirty', 'true');

    const submit = page.locator('button[type="submit"][form="product-form"]');
    const operationKey = await page.locator('#product-form').getAttribute('data-operation-key');
    await page.evaluate(() => {
      const original = window.setDashboardModalOperationState;
      window.__productOperationTransitions = [];
      window.setDashboardModalOperationState = function (...args) {
        const result = original.apply(this, args);
        const modalElement = document.getElementById('product-modal');
        const form = document.getElementById('product-form');
        const button = document.querySelector('button[type="submit"][form="product-form"]');
        window.__productOperationTransitions.push({
          requestedState: args[1],
          modalState: modalElement?.dataset.operationState,
          formState: form?.dataset.operationState,
          ariaBusy: form?.getAttribute('aria-busy'),
          submitState: button?.dataset.operationState,
          submitDisabled: button?.disabled === true,
          modalHidden: modalElement?.classList.contains('hidden') === true
        });
        return result;
      };
    });
    const savingContract = await page.evaluate(() => {
      const button = document.querySelector('button[type="submit"][form="product-form"]');
      button.click();
      button.click();
      document.querySelector('#product-modal .modal-header [data-modal-close]').click();
      const modalElement = document.getElementById('product-modal');
      const form = document.getElementById('product-form');
      return {
        modalState: modalElement.dataset.operationState,
        formState: form.dataset.operationState,
        ariaBusy: form.getAttribute('aria-busy'),
        disabled: button.disabled,
        stillOpen: modalElement.classList.contains('show') && !modalElement.classList.contains('hidden'),
        inlineStatus: document.getElementById('product-form-status').textContent,
        writesBeforeDelay: window.__syntheticDashboard.writes.filter(write => write.collection === 'products').length
      };
    });
    expect(savingContract).toMatchObject({
      modalState: 'saving',
      formState: 'saving',
      ariaBusy: 'true',
      disabled: true,
      stillOpen: true,
      writesBeforeDelay: 0
    });
    expect(savingContract.inlineStatus).toMatch(/Espera a que termine el guardado/i);
    await expect.poll(() => page.evaluate(() => (
      window.__syntheticDashboard.writes.filter(write => (
        write.operation === 'set' && write.collection === 'products'
      )).length
    ))).toBe(1);

    const writeContract = await page.evaluate(() => ({
      writes: window.__syntheticDashboard.writes.filter(write => write.collection === 'products'),
      productCount: window.__syntheticDashboard.records.products.size,
      transitions: window.__productOperationTransitions
    }));
    expect(writeContract.productCount).toBe(1);
    expect(writeContract.writes[0].id).toBe(operationKey);
    expect(writeContract.writes[0].data.clientOperationId).toBe(operationKey);
    expect(writeContract.transitions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        requestedState: 'saving',
        modalState: 'saving',
        formState: 'saving',
        ariaBusy: 'true',
        submitState: 'saving',
        submitDisabled: true
      }),
      expect.objectContaining({
        requestedState: 'saved',
        modalState: 'saved',
        formState: 'saved',
        ariaBusy: 'false',
        submitState: 'saved',
        submitDisabled: true
      })
    ]));
    expect(pageErrors).toEqual([]);
    await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);

    await expect(modal).toHaveClass(/\bhidden\b/);
    await expect(modal).toHaveAttribute('data-operation-state', 'idle');
    await page.locator('#add-product-btn').click();
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(modal).toHaveAttribute('data-operation-state', 'idle');
    await expect(page.locator('#product-form')).toHaveAttribute('data-dirty', 'false');
    await expect(submit).toBeEnabled();
  });

  test('dirty close keeps edits when dismissed and resets only after discard is accepted', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    const definition = MODALS[0];
    const { modal, trigger } = await openModalFromTrigger(page, definition);
    const name = page.locator('#product-name');
    const close = modal.locator('.modal-header [data-modal-close]');
    await name.fill('Borrador que debe sobrevivir');
    await expect(modal).toHaveAttribute('data-dirty', 'true');

    const dismissPrompt = new Promise((resolve, reject) => {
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
    await close.click();
    await dismissPrompt;
    await expect(modal).toHaveClass(/\bshow\b/);
    await expect(name).toHaveValue('Borrador que debe sobrevivir');
    await expect(modal).toHaveAttribute('data-dirty', 'true');

    const acceptPrompt = new Promise((resolve, reject) => {
      page.once('dialog', async dialog => {
        try {
          await dialog.accept();
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
    await close.click();
    await acceptPrompt;
    await expectClosedContract(page, modal, trigger);
    await expect(name).toHaveValue('');
    await expect(modal).toHaveAttribute('data-dirty', 'false');
    expect(pageErrors).toEqual([]);
    await expect(page.locator('.mt-toast__msg').filter({ hasText: GENERIC_ERROR })).toHaveCount(0);
  });
});
