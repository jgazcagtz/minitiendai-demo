import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

// Server-shaped generated package: one unconfirmed price, one free item, an
// operational trust badge and an invented-discount announcement that the
// server finalizer must filter before the dashboard ever sees them.
function generatedPackage() {
  return {
    store: {
      name: 'Ferretería Luna',
      description: 'Todo para tu proyecto',
      industry: 'Ferretería',
      theme: 'red',
      designPreset: 'essentials',
      designVersion: 3,
      keywords: ['tornillos', 'herramientas'],
      merchandising: {
        heroHeadline: 'Herramientas para cada proyecto',
        heroSubheadline: 'Calidad y asesoría',
        announcement: '20% de descuento hoy',
        trustBadges: ['Entrega rápida', 'Asesoría experta'],
        featuredProductNames: ['Taladro percutor']
      }
    },
    categories: [
      { name: 'Herramientas', description: 'Manual y eléctrica' }
    ],
    products: [
      { name: 'Martillo 16 oz', description: 'Mango de fibra', price: 165, categoryIndex: 0, priceStatus: 'ai_suggested' },
      { name: 'Caja de tornillos 100p', description: 'Acero inoxidable', price: null, priceStatus: 'unconfirmed', categoryIndex: 0 },
      { name: 'Taladro percutor', description: '650W', price: 899, categoryIndex: 0, priceStatus: 'ai_suggested' },
      { name: 'Cinta métrica 5m', description: 'Con freno', price: 0, categoryIndex: 0, priceStatus: 'ai_suggested' },
      { name: 'Llave ajustable', description: '10 pulgadas', price: 120, categoryIndex: 0, priceStatus: 'ai_suggested' }
    ],
    storeType: 'store',
    sourceLocale: 'es',
    currency: 'MXN',
    review: { required: true, reasons: ['ai_catalog', 'ai_prices', 'ai_merchandising'], catalogIllustrative: true, unconfirmedPrices: 1 }
  };
}

test('quick generation review edits survive refresh and the preview reloads the same package', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const telemetry = await installSyntheticDashboard(page, {});
  const refinementCalls = [];
  await page.route('**/api/generate-store', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: generatedPackage() }) });
  });
  await page.route('**/api/ai-products', async route => {
    refinementCalls.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { description: 'Martillo de acero forjado con mango antideslizante.' } }) });
  });
  await openSyntheticDashboard(page);
  await page.evaluate(() => window.showSection('ai-assistant'));
  await page.locator('#ai-prompt-input-embedded').fill('Ferretería con herramientas manuales y eléctricas');
  await page.locator('#ai-generate-btn-embedded').click();

  const preview = page.locator('[data-section="preview"].ai-modal-section:not(.hidden), .ai-modal-section:not(.hidden)[data-section="preview"]');
  await expect(preview.first()).toBeVisible({ timeout: 20000 });

  // Suggested/missing price provenance is visible beside every price.
  await expect(page.locator('#ai-preview-content-embedded')).toContainText('Precio sugerido');
  await expect(page.locator('#ai-preview-content-embedded')).toContainText('Falta precio');
  await expect(page.locator('#ai-preview-content-embedded')).toContainText('$165.00');

  // The review editor exposes catalog facts for editing.
  await page.locator('#ai-review-edit-btn-embedded').click();
  const priceInputs = page.locator('[data-ai-review-edit="product.price"]');
  await expect(priceInputs).toHaveCount(5);

  // Selective refinement proposes a change without applying it silently.
  await page.locator('[data-ai-review-refine="0"]').click();
  await expect(page.locator('[data-ai-review-proposal="0"]')).toContainText('Usar propuesta');
  const descriptionBefore = await page.evaluate(() => window.generatedStoreData.products[0].description);
  await page.locator('[data-ai-review-discard-proposal="0"]').click();
  await expect(page.locator('[data-ai-review-proposal="0"]')).toBeHidden();
  expect(await page.evaluate(() => window.generatedStoreData.products[0].description)).toBe(descriptionBefore);
  await page.locator('[data-ai-review-refine="0"]').click();
  await page.locator('[data-ai-review-apply-proposal="0"]').click();
  await expect.poll(() => page.evaluate(() => window.generatedStoreData.products[0].description))
    .toContain('mango antideslizante');
  // Refinement never touches prices or inventory facts.
  expect(await page.evaluate(() => window.generatedStoreData.products[0].price)).toBe(165);
  expect(refinementCalls[0]).toMatchObject({ productName: 'Martillo 16 oz', mode: 'enhance' });
  await priceInputs.nth(1).fill('89.9');
  await priceInputs.nth(1).blur();
  await expect(page.locator('[data-ai-review-index="1"] .ai-review-price-status')).toContainText('Precio revisado');

  // Draft recovery: a refresh restores the reviewed package, not a blank state.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.currentStore?.id === 'store-1');
  await page.evaluate(() => window.showSection('ai-assistant'));
  await page.waitForFunction(() => window.generatedStoreData?.products?.[1]?.price === 89.9);
  expect(await page.evaluate(() => window.generatedStoreData.products[1].priceStatus)).toBe('merchant_set');

  // The preview tab renders the merchant's package and survives its own reload.
  const [previewPage] = await Promise.all([
    page.context().waitForEvent('page', { timeout: 10000 }),
    page.evaluate(() => window.StoreCraftAI.preview())
  ]);
  await previewPage.waitForLoadState('domcontentloaded');
  await expect(previewPage.locator('.store-name, h1').first()).toContainText('Ferretería Luna', { timeout: 15000 });
  await previewPage.reload({ waitUntil: 'domcontentloaded' });
  await expect(previewPage.locator('.store-name, h1').first()).toContainText('Ferretería Luna', { timeout: 15000 });
  await previewPage.close();

  // Nothing was persisted: no store was created during a pure review session.
  expect(telemetry.storeCreateRequests).toHaveLength(0);
});

test('saving an AI catalog is blocked from publishing until the merchant confirms the facts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const telemetry = await installSyntheticDashboard(page, { storeCreateApi: true, storeReviewApi: true });
  await page.route('**/api/generate-store', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: generatedPackage() }) });
  });
  await openSyntheticDashboard(page);
  await page.evaluate(() => window.showSection('ai-assistant'));
  await page.locator('#ai-prompt-input-embedded').fill('Ferretería con herramientas manuales y eléctricas');
  await page.locator('#ai-whatsapp-input-embedded').fill('+525500000001');
  await page.locator('#ai-generate-btn-embedded').click();

  // Give every product a real price in the review editor before saving.
  await expect(page.locator('.ai-modal-section:not(.hidden)[data-section="preview"]')).toBeVisible({ timeout: 20000 });
  await page.locator('#ai-review-edit-btn-embedded').click();
  await page.locator('[data-ai-review-edit="product.price"]').nth(1).fill('89.9');
  await page.locator('[data-ai-review-edit="product.price"]').nth(1).blur();

  // Keep the session on this page: the real flow redirects to the dashboard
  // two seconds after a successful save, which would destroy the evaluation
  // context before the server-gate assertions complete.
  await page.evaluate(() => {
    const originalSetTimeout = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 2000 && typeof fn === 'function' && String(fn).includes('location.href')) return 0;
      return originalSetTimeout(fn, ms, ...args);
    };
  });
  await page.locator('#ai-save-store-embedded').click();
  await page.waitForFunction(() => window.__syntheticDashboard.records.stores.size > 1, null, { timeout: 20000 });
  const createdStoreId = await page.evaluate(() => [...window.__syntheticDashboard.records.stores.keys()].find(id => id.startsWith('store-api-')));

  // The saved store carries the unconfirmed server-owned review state.
  const savedStore = await page.evaluate(id => window.__syntheticDashboard.records.stores.get(id), createdStoreId);
  expect(savedStore.aiReview).toMatchObject({ required: true, factsConfirmed: false });

  // Publication readiness reports the review blocker through the real gate.
  const readiness = await page.evaluate(async id => {
    const response = await fetch(`/api/stores/publish?storeId=${id}`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    return response.json();
  }, createdStoreId);
  expect(readiness.ready).toBe(false);
  expect(readiness.aiReview).toMatchObject({ required: true, factsConfirmed: false });

  // The real publish endpoint refuses to publish an unreviewed AI catalog.
  const blocked = await page.evaluate(async id => {
    const response = await fetch('/api/stores/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ storeId: id, published: true })
    });
    return { status: response.status, body: await response.json() };
  }, createdStoreId);
  expect(blocked.status).toBe(409);

  // Confirming through the review endpoint (server re-verifies every price)
  // unlocks publication, and publishing succeeds end to end.
  const confirmed = await page.evaluate(async id => {
    const response = await fetch('/api/stores/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ storeId: id, action: 'confirm' })
    });
    return response.json();
  }, createdStoreId);
  expect(confirmed.factsConfirmed).toBe(true);

  const published = await page.evaluate(async id => {
    const response = await fetch('/api/stores/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ storeId: id, published: true })
    });
    return response.json();
  }, createdStoreId);
  expect(published.publicationStatus).toBe('published');
  expect(telemetry.storeCreateRequests).toHaveLength(1);
});
