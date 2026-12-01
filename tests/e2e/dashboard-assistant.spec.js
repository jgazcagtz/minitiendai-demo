import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

test.describe('MiniTiendAI dashboard assistant', () => {
  test('streams a grounded plain-text answer with trusted citations and zero store writes', async ({ page }) => {
    const telemetry = await installSyntheticDashboard(page, { dashboardAssistant: true, publishedStore: true });
    await openSyntheticDashboard(page);
    const writesBefore = await page.evaluate(() => window.__syntheticDashboard.writes.length);

    await page.locator('#dashboard-assistant-launcher').click();
    const dialog = page.locator('#dashboard-assistant-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#dashboard-assistant-input')).toBeFocused();
    await page.locator('#dashboard-assistant-input').fill('¿Cómo conecto mi dominio?');
    await page.locator('#dashboard-assistant-send').click();

    const assistantReply = page.locator('.dashboard-assistant-message--assistant').last();
    await expect(assistantReply).toContainText('Publica tu tienda primero');
    await expect(assistantReply).toContainText('<img src=x onerror=alert(1)>');
    await expect(assistantReply.locator('img')).toHaveCount(0);
    await expect(assistantReply.locator('.dashboard-assistant-sources a')).toHaveAttribute('href', '/kb.html#help-publishing-and-domains');
    await expect(assistantReply.locator('.dashboard-assistant-actions button')).toContainText('Publicar');

    expect(telemetry.dashboardAssistantRequests).toHaveLength(1);
    expect(telemetry.dashboardAssistantRequests[0]).toMatchObject({
      authorization: 'Bearer synthetic-token',
      requestedWith: 'XMLHttpRequest',
      payload: {
        message: '¿Cómo conecto mi dominio?',
        language: 'es',
        storeId: 'store-1',
        activeSection: 'overview',
        history: []
      }
    });
    expect(await page.evaluate(() => window.__syntheticDashboard.writes.length)).toBe(writesBefore);

    const accessibility = await new AxeBuilder({ page }).include('#dashboard-assistant-dialog').analyze();
    expect(accessibility.violations.filter(item => ['serious', 'critical'].includes(item.impact))).toEqual([]);

    await assistantReply.locator('.dashboard-assistant-actions button').click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#deploy-section')).toHaveClass(/active/);
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 568 }
  ]) {
    test(`opens from Más, survives a provider fallback, and restores focus at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await installSyntheticDashboard(page, {
        dashboardAssistant: true,
        dashboardAssistantFallback: true,
        dashboardAssistantAnswer: 'Respuesta de respaldo basada en la guía de publicación y dominios.',
        publishedStore: true
      });
      await openSyntheticDashboard(page);

      await page.locator('#mobile-more-nav').click();
      await page.locator('[data-dashboard-assistant-open]').filter({ hasText: 'Asistente' }).click();
      const dialog = page.locator('#dashboard-assistant-dialog');
      await expect(dialog).toBeVisible();
      await expect(page.locator('#dashboard-assistant-input')).toBeFocused();

      const panelBox = await page.locator('.dashboard-assistant-dialog__panel').boundingBox();
      expect(panelBox.x).toBeGreaterThanOrEqual(0);
      expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(viewport.height + 1);
      expect((await page.locator('[data-dashboard-assistant-close]').boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect((await page.locator('#dashboard-assistant-send').boundingBox()).height).toBeGreaterThanOrEqual(44);

      await page.locator('[data-assistant-prompt="domain"]').click();
      await expect(page.locator('.dashboard-assistant-message--assistant').last()).toContainText('Respuesta de respaldo');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.locator('#mobile-more-nav')).toBeFocused();
    });
  }

  test('localizes the assistant shell in Spanish, English, and Portuguese', async ({ page }) => {
    await installSyntheticDashboard(page, { dashboardAssistant: true, publishedStore: true });
    await openSyntheticDashboard(page);
    const expectations = {
      es: 'Pregunta cómo usar MiniTiendAI…',
      en: 'Ask how to use MiniTiendAI…',
      pt: 'Pergunte como usar a MiniTiendAI…'
    };

    for (const [locale, placeholder] of Object.entries(expectations)) {
      await page.evaluate(language => window.I18N.setLanguage(language), locale);
      await page.locator('#dashboard-assistant-launcher').click();
      await expect(page.locator('#dashboard-assistant-input')).toHaveAttribute('placeholder', placeholder);
      await page.locator('[data-dashboard-assistant-close]').click();
    }
  });
});
