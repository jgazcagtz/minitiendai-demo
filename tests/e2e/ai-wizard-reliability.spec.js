import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

for (const width of [390, 1440]) {
  test(`guided AI retries the merchant brief and discards canceled responses at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installSyntheticDashboard(page, { publishedStore: true });
    const requests = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let release;
    await page.route('**/api/ai-wizard', async route => {
      const payload = route.request().postDataJSON();
      requests.push(payload);
      const index = requests.length;
      if (index === 4) await new Promise(resolve => { release = resolve; });
      await route.fulfill({ status: index === 2 ? 502 : 200, contentType: 'application/json',
        body: JSON.stringify(index === 2
          ? { success: false, error: { message: 'Synthetic provider unavailable' } }
          : { success: true, type: 'conversation', nextStep: Math.min(payload.step + 1, 4),
            message: index === 4 ? 'Late response must be discarded' : `Guided response ${index}`,
            conversationHistory: [...payload.conversationHistory, { role: 'assistant', content: `Guided response ${index}` }], suggestions: [] })
      }).catch(error => { if (index !== 4) throw error; });
    });
    await openSyntheticDashboard(page);
    await page.evaluate(() => window.showSection('ai-assistant'));
    await page.locator('#ai-mode-toggle [data-mode="wizard"]').click();
    await page.locator('.wizard-type-card').first().click();
    await expect(page.locator('#wizard-chat')).toContainText('Guided response 1');
    const input = page.locator('#wizard-input');
    await input.fill('Ferretería: tornillos por caja de 100 piezas');
    await page.locator('#wizard-send-btn').click();
    await expect(page.locator('#wizard-chat')).toContainText('Synthetic provider unavailable');
    await page.locator('.wizard-chip[data-action-id="retry"]').click();
    await expect(page.locator('#wizard-chat')).toContainText('Guided response 3');
    expect(requests[2].userInput).toBe(requests[1].userInput);
    expect(requests[2].step).toBe(requests[1].step);

    await input.fill('Agregar herramientas manuales');
    await page.locator('#wizard-send-btn').click();
    await expect.poll(() => requests.length).toBe(4);
    await expect(input).toBeDisabled();
    await page.evaluate(() => window.sendWizardMessage('duplicate request'));
    expect(requests).toHaveLength(4);
    await page.locator('#ai-mode-toggle [data-mode="quick"]').click();
    release();
    await expect(page.locator('#wizard-mode-container')).toBeHidden();
    await expect(input).toBeEnabled();
    await page.locator('#ai-mode-toggle [data-mode="wizard"]').click();
    await expect(page.locator('#wizard-chat')).not.toContainText('Late response must be discarded');
    expect(errors).toEqual([]);
  });
}
