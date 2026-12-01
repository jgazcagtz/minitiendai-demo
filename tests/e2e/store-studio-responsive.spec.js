import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

const viewports = [
  { width: 320, height: 568, locale: 'es' },
  { width: 768, height: 1024, locale: 'en' },
  { width: 844, height: 390, locale: 'pt' },
  { width: 1440, height: 900, locale: 'en', theme: 'dark' }
];

for (const { width, height, locale, theme = 'light' } of viewports) {
  test(`Store Studio keeps steps, design choices and device previews usable at ${width}x${height} (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem('minitiendai_language', locale);
      localStorage.setItem('minitiendai-theme', theme);
    }, { locale, theme });
    const telemetry = await installSyntheticDashboard(page, { storeCreateApi: true });
    await openSyntheticDashboard(page);
    await page.screenshot({ path: `output/playwright/dashboard-${width}x${height}-${theme}.png`, fullPage: true });
    await page.locator('#create-business-btn').click();
    await expect(page.locator('.dashboard-assistant-launcher')).toBeHidden();
    await page.locator('#business-name').fill('Casa Magnolia');
    await page.locator('#business-description').fill('Ropa y accesorios artesanales');
    await page.locator('#store-studio-next').click();

    // Contact fields must leave the layout along with the other business fields.
    await expect(page.locator('#business-phone')).toBeHidden();
    await expect(page.locator('#business-source-locale')).toBeHidden();
    await page.locator('.creation-method-option').filter({
      has: page.locator('input[value="manual"]')
    }).click();
    await page.locator('#store-studio-next').click();
    await expect(page.locator('#business-phone')).toBeHidden();

    const labelsFit = await page.locator('.store-studio-progress button > span:not([aria-hidden])').evaluateAll(labels => (
      labels.every(label => label.scrollWidth <= label.clientWidth + 1)
    ));
    expect(labelsFit).toBe(true);
    const footer = await page.locator('#business-creation-modal .modal-footer').boundingBox();
    expect(footer.y + footer.height).toBeLessThanOrEqual(height + 1);
    expect(footer.height).toBeLessThan(130);

    await page.locator('#store-studio-surprise-btn').click();
    const suggestedDirection = page.locator('.store-studio-direction').first();
    await suggestedDirection.click();
    await expect(suggestedDirection).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.theme-swatch[data-theme="purple"]').click();
    await expect(suggestedDirection).toHaveAttribute('aria-pressed', 'false');
    const boutique = page.locator('.store-design-choice-card').filter({
      has: page.locator('.design-preset-choice[data-preset="boutique"]')
    });
    await boutique.click({ position: { x: 20, y: 20 } });
    await expect(boutique.locator('button')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#business-design-preset')).toHaveValue('boutique');

    const frame = page.locator('#store-studio-preview');
    await expect.poll(() => frame.evaluate(element => element.contentWindow.innerWidth)).toBe(390);
    await page.locator('[data-studio-step-button="1"]').click();
    await page.locator('#business-description').fill('');
    await page.locator('[data-studio-step-button="3"]').click();
    await expect(page.frameLocator('#store-studio-preview').locator('#store-description')).toHaveText('');
    await page.locator('[data-preview-viewport="desktop"]').click();
    await expect.poll(() => frame.evaluate(element => element.contentWindow.innerWidth)).toBe(1280);
    const preview = await page.locator('#store-studio-preview-frame').boundingBox();
    expect(preview.x).toBeGreaterThanOrEqual(0);
    expect(preview.x + preview.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: `output/playwright/studio-design-${width}x${height}-${locale}.png` });

    await page.locator('#store-studio-next').click();
    await expect(page.locator('#store-studio-review')).toBeVisible();
    await expect(page.locator('#business-phone')).toBeHidden();
    await page.locator('#business-creation-submit').click();
    await expect.poll(() => telemetry.storeCreateRequests.length).toBe(1);
    expect(telemetry.storeCreateRequests[0]).toMatchObject({
      source: 'manual',
      store: { name: 'Casa Magnolia', theme: 'purple', designPreset: 'boutique' }
    });
  });
}
