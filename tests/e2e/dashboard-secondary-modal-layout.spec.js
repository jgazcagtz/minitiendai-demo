import { expect, test } from '@playwright/test';
import { installSyntheticDashboard, openSyntheticDashboard } from './fixtures/synthetic-dashboard.js';

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 640, height: 400 },
  { width: 844, height: 390 },
  { width: 1280, height: 400 }
];

for (const viewport of VIEWPORTS) {
  test(`import actions stay reachable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installSyntheticDashboard(page);
    await openSyntheticDashboard(page);
    await page.evaluate(async () => {
      window.showSection('import', { updateHistory: false });
      await window.DashboardFeatures.load('import');
    });
    await page.locator('#open-import-modal-btn').click();
    const modal = page.locator('#import-modal');
    await expect(modal).toBeVisible();

    const geometry = await modal.evaluate(element => {
      const panel = element.querySelector('.modal-content').getBoundingClientRect();
      const step = element.querySelector('.import-step.active');
      const actions = element.querySelector('.import-actions').getBoundingClientRect();
      const close = element.querySelector('.close-modal').getBoundingClientRect();
      const title = element.querySelector('.import-title').getBoundingClientRect();
      const button = element.querySelector('.import-next-step').getBoundingClientRect();
      return {
        panelTop: panel.top,
        panelBottom: panel.bottom,
        panelRight: panel.right,
        actionsBottom: actions.bottom,
        buttonTop: button.top,
        buttonBottom: button.bottom,
        stepHeight: step.clientHeight,
        canScroll: step.scrollHeight > step.clientHeight,
        titleRight: title.right,
        closeLeft: close.left,
        viewportHeight: innerHeight,
        viewportWidth: innerWidth
      };
    });
    expect(geometry.panelTop).toBeGreaterThanOrEqual(0);
    expect(geometry.panelBottom).toBeLessThanOrEqual(geometry.viewportHeight);
    expect(geometry.panelRight).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.actionsBottom).toBeLessThanOrEqual(geometry.panelBottom);
    expect(geometry.buttonTop).toBeGreaterThanOrEqual(geometry.panelTop);
    expect(geometry.buttonBottom).toBeLessThanOrEqual(geometry.panelBottom);
    expect(geometry.stepHeight).toBeGreaterThan(48);
    expect(geometry.titleRight).toBeLessThanOrEqual(geometry.closeLeft);

    const activeStep = modal.locator('.import-step.active');
    await activeStep.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(modal.locator('#download-template-btn')).toBeInViewport();
    await expect(modal.locator('.import-next-step')).toBeInViewport();
    await modal.locator('.import-next-step').click();
    await expect(modal.locator('.import-step[data-step="2"]')).toHaveClass(/active/);
    await modal.locator('.import-prev-step').click();
    await expect(modal.locator('.import-step[data-step="1"]')).toHaveClass(/active/);
    await modal.locator('#close-import-modal').click();
    await expect(modal).toBeHidden();
  });
}
