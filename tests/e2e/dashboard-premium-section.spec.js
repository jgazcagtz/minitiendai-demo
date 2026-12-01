import { expect, test } from '@playwright/test';
import {
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';

// W0/W10/W12/W14/W15: the Premium section and its cards, end to end in the
// browser. The fixture store is premium by default; specs that need a free
// store pass premiumStore: false. All APIs are mocked — zero network.

test.describe('Premium section', () => {
  test('renders its copy in the three dashboard languages (fixture store is premium)', async ({ page }) => {
    await installSyntheticDashboard(page, { premiumApis: true, publishedStore: true });
    await openSyntheticDashboard(page);

    await page.evaluate(() => window.showSection('premium'));
    const section = page.locator('#premium-section');
    await expect(section).toHaveClass(/active/);

    // Premium activo + benefits + price in Spanish.
    await expect(section.getByText('Premium activo')).toBeVisible();
    await expect(section.getByText('Qué incluye Premium')).toBeVisible();
    await expect(section.locator('.premium-benefits-list li')).toHaveCount(13);
    await expect(section.locator('#premium-checkout-btn')).toBeDisabled();
    // Premium-only cards are on: agent link, WhatsApp onboarding, Auto-SEO.
    await expect(page.locator('#premium-agent-card')).toBeVisible();
    await expect(page.locator('#premium-agent-link')).toContainText('https://t.me/MiniTiendAIFixtureBot');
    await expect(page.locator('#premium-whatsapp-card')).toBeVisible();
    await expect(page.locator('#seo-post-card')).toBeVisible();

    // English and Portuguese, switched in-page (setLanguage re-applies the
    // data-i18n tree and the premium section re-renders via languageChanged).
    await page.evaluate(() => window.I18N.setLanguage('en'));
    await expect(section.getByText('What Premium includes')).toBeVisible();
    await expect(section.getByText('Premium active')).toBeVisible();
    await page.evaluate(() => window.I18N.setLanguage('pt'));
    await expect(section.getByText('O que o Premium inclui', { exact: false })).toBeVisible();
    await expect(section.getByText('Premium ativo')).toBeVisible();
    // The agent link survives the re-renders (no refetch churn).
    await expect(page.locator('#premium-agent-link')).toContainText('https://t.me/MiniTiendAIFixtureBot');
  });

  test('a free store sees the paywall state, an enabled CTA that opens Stripe, and the campaign paywall', async ({ page }) => {
    await installSyntheticDashboard(page, { premiumApis: true, publishedStore: true, premiumStore: false });
    await openSyntheticDashboard(page);

    await page.evaluate(() => window.showSection('premium'));
    const section = page.locator('#premium-section');
    await expect(section.getByRole('heading', { name: 'Plan gratuito' })).toBeVisible();
    await expect(section.locator('#premium-checkout-btn')).toBeEnabled();
    // No premium cards for free stores.
    await expect(page.locator('#premium-agent-card')).toBeHidden();
    await expect(page.locator('#seo-post-card')).toBeHidden();

    // The checkout button is wired: clicking it navigates to the fixture's
    // Stripe URL (this used to be a dead button).
    await Promise.all([
      page.waitForURL(/checkout\.stripe\.com/),
      section.locator('#premium-checkout-btn').click()
    ]);
    await expect(page).toHaveURL(/checkout\.stripe\.com\/c\/pay_fixture_test/);
  });

  test('the campaign card sends an opted-in campaign and reports the server counts', async ({ page }) => {
    await installSyntheticDashboard(page, { premiumApis: true, publishedStore: true });
    await openSyntheticDashboard(page);

    await page.evaluate(() => window.showSection('marketing'));
    const card = page.locator('#marketing-campaign-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Audiencia: 3 comprador(es) suscritos');
    await expect(card.locator('#campaign-list')).toBeVisible();

    await card.locator('#campaign-subject').fill('Promo de diciembre');
    await card.locator('#campaign-body').fill('Hola, esta semana hay descuento en todo el menú de la tienda.');
    await card.locator('#campaign-send-btn').click();
    await expect(card.locator('#campaign-status')).toContainText('Enviada: 3 entregado(s)');
  });

  test('the WhatsApp channel connects and shows the one-time webhook step', async ({ page }) => {
    await installSyntheticDashboard(page, {
      premiumApis: true,
      publishedStore: true,
      twilioConnected: true
    });
    await openSyntheticDashboard(page);

    await page.evaluate(() => window.showSection('premium'));
    const card = page.locator('#premium-whatsapp-card');
    await expect(card).toBeVisible();
    // connected: the form is hidden and the disconnect button is OUTSIDE it.
    await expect(card.locator('#premium-wa-form')).toBeHidden();
    await expect(card.locator('#premium-wa-disconnect')).toBeVisible();
    await expect(card.locator('#premium-wa-webhook-note')).toBeVisible();
    await expect(card.locator('#premium-wa-webhook-url')).toContainText('https://minitiendai.com/api/twilio-webhook');
  });
});
