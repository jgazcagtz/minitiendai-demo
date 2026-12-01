import { expect, test } from '@playwright/test';
import {
  installSyntheticDashboard,
  openSyntheticDashboard
} from './fixtures/synthetic-dashboard.js';
import { E2E_ORIGIN } from './helpers/origin.js';

const OUTPUT_DIR = 'output/sprint-personalization';

async function shot(page, name) {
  await page.screenshot({ path: `${OUTPUT_DIR}/${name}.png`, fullPage: false });
}

test.describe('personalization sprint: public template gallery', () => {
  for (const viewport of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 480, height: 900 }]) {
    test(`gallery renders the full catalog with a template deep-link CTA (${viewport.name})`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      // Keep the run hermetic: block cross-origin traffic, count AI endpoints.
      const aiRequests = [];
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== E2E_ORIGIN) return route.abort('blockedbyclient');
        if (/\/api\/(chatbot|ai-)/.test(url.pathname)) aiRequests.push(url.pathname);
        return route.continue();
      });

      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#template-gallery-title')).toBeVisible();

      // Lazy build triggers when the section approaches the viewport. Only
      // the initial slice renders first; hidden cards are not in the DOM.
      await page.locator('#templates').scrollIntoViewIfNeeded();
      await expect(page.locator('#template-gallery-grid .template-gallery-card')).toHaveCount(8, { timeout: 20000 });
      await expect(page.locator('#template-gallery-grid')).toHaveAttribute('aria-busy', 'false');
      const expand = page.locator('.template-gallery-expand');
      await expect(expand).toHaveAttribute('aria-expanded', 'false');
      await expand.click();
      await expect(page.locator('#template-gallery-grid .template-gallery-card')).toHaveCount(26, { timeout: 20000 });
      await expect(expand).toHaveAttribute('aria-expanded', 'true');

      // Real storefront thumbnails mount into the shared lazy queue.
      await expect(page.locator('#template-gallery-grid iframe[data-design-thumbnail]').first()).toBeAttached();

      // Every card carries the deep-link contract for the creation modal.
      const cta = page.locator('.template-gallery-cta').first();
      await expect(cta).toHaveAttribute('data-method', 'template');
      const templateId = await cta.getAttribute('data-template-id');
      expect(templateId).toBeTruthy();
      await expect(cta).toHaveAttribute('data-post-auth-intent', 'open-ai-assistant');

      // The intent survives the click for the post-auth continuation.
      await cta.click();
      const intent = await page.evaluate(() => JSON.parse(sessionStorage.getItem('postAuthIntent') || 'null'));
      expect(intent).toMatchObject({ method: 'template', templateId, storeType: 'store' });

      await shot(page, `gallery-${viewport.name}`);
      expect(aiRequests).toEqual([]);
    });
  }

  test('gallery headers and CTAs localize on the static locale routes', async ({ page }) => {
    await page.goto('/en/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#template-gallery-title')).toContainText('Pick a template');
    await page.locator('#templates').scrollIntoViewIfNeeded();
    await expect(page.locator('#template-gallery-grid .template-gallery-card').first()).toBeAttached();
    await expect(page.locator('.template-gallery-cta').first()).toContainText('Start with this template');

    await page.goto('/pt/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#template-gallery-title')).toContainText('Escolha um modelo');
  });
});

test.describe('personalization sprint: settings design editor', () => {
  test('new-look row applies exactly three fields, undo restores, hero upload stages locally', async ({ page }) => {
    const chatbotRequests = [];
    await installSyntheticDashboard(page, { publishedStore: true });
    await page.route('**/api/chatbot**', async route => {
      chatbotRequests.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });
    await openSyntheticDashboard(page);
    await page.locator('a.nav-link[data-section="store"]').click();
    await expect(page.locator('#store-section')).toBeVisible();
    // The design editor lives inside collapsible settings panels.
    await page.evaluate(() => document.querySelectorAll('details.settings-panel').forEach(panel => { panel.open = true; }));
    await expect(page.locator('#store-settings-new-look .store-new-look-apply')).toHaveCount(3);
    await expect(page.locator('.store-new-look-current')).toHaveCount(1);
    await shot(page, 'settings-new-look-row');

    // Accept the explicit confirm dialog.
    page.on('dialog', dialog => dialog.accept());

    const before = {
      theme: await page.locator('#store-theme').inputValue(),
      preset: await page.locator('#store-design-preset').inputValue(),
      layout: await page.locator('#store-layout').inputValue(),
      heroStyle: await page.locator('#store-hero-style').inputValue(),
      density: await page.locator('#store-density').inputValue()
    };
    await page.locator('.store-new-look-apply').nth(1).click();
    const after = {
      theme: await page.locator('#store-theme').inputValue(),
      preset: await page.locator('#store-design-preset').inputValue(),
      layout: await page.locator('#store-layout').inputValue()
    };
    expect([after.theme, after.preset, after.layout]).not.toEqual([before.theme, before.preset, before.layout]);
    // Only the three top-level selects changed; the design fields keep theirs.
    expect(await page.locator('#store-hero-style').inputValue()).toBe(before.heroStyle);
    expect(await page.locator('#store-density').inputValue()).toBe(before.density);
    await expect(page.locator('#store-new-look-undo')).toBeVisible();

    await page.locator('#store-new-look-undo').click();
    expect({
      theme: await page.locator('#store-theme').inputValue(),
      preset: await page.locator('#store-design-preset').inputValue(),
      layout: await page.locator('#store-layout').inputValue(),
      heroStyle: await page.locator('#store-hero-style').inputValue(),
      density: await page.locator('#store-density').inputValue()
    }).toEqual(before);
    await expect(page.locator('#store-new-look-undo')).toBeHidden();

    // Hero upload: staging is local (FileReader), no network, thumbnail + remove.
    await page.locator('#store-hero-upload-btn').click();
    await page.locator('#store-hero-media-file').setInputFiles({
      name: 'hero.png', mimeType: 'image/png', buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    });
    await expect(page.locator('#store-hero-thumb')).toBeVisible();
    await expect(page.locator('#store-hero-media-remove')).toBeVisible();
    await shot(page, 'settings-hero-staged');
    await page.locator('#store-hero-media-remove').click();
    await expect(page.locator('#store-hero-thumb')).toBeHidden();
    await expect(page.locator('#store-hero-media-url')).toHaveValue('');

    // Persona: avatar picker + quick questions + local test chat (no network).
    await page.locator('.assistant-avatar-choice').first().click();
    await page.locator('#assistant-quick-1').fill('¿Tienen entrega hoy?');
    await page.locator('#assistant-quick-2').fill('¿Cuál es el horario?');
    await page.locator('#assistant-test-chat-btn').click();
    await expect(page.locator('#assistant-test-chat .assistant-test-bubble-assistant').first()).toBeVisible();
    await expect(page.locator('#assistant-test-quick .assistant-test-chip')).toHaveCount(2);
    await page.locator('#assistant-test-quick .assistant-test-chip').first().click();
    await expect(page.locator('#assistant-test-chat .assistant-test-bubble-user')).toContainText('¿Tienen entrega hoy?');
    await expect(page.locator('#assistant-test-note')).toContainText('Vista, no respuestas reales');
    await shot(page, 'settings-assistant-test-chat');
    expect(chatbotRequests).toEqual([]);

    // Save persists the persona in one store update.
    const writesBefore = await page.evaluate(() => window.__syntheticDashboard.writes.length);
    await page.locator('#store-section button[type="submit"]').click();
    await page.waitForTimeout(600);
    const storeWrites = await page.evaluate(before => window.__syntheticDashboard.writes.slice(before)
      .filter(write => write.collection === 'stores'), writesBefore);
    expect(storeWrites.length).toBeGreaterThan(0);
    const personaWrite = storeWrites.find(write => write.data?.assistant?.quickQuestions?.length === 2);
    expect(personaWrite?.data?.assistant?.avatar?.length).toBeGreaterThan(0);
    expect(personaWrite.data.assistant.quickQuestions).toEqual(['¿Tienen entrega hoy?', '¿Cuál es el horario?']);
  });

  test('storefront preview iframe makes zero AI requests', async ({ page }) => {
    const frameRequests = [];
    await installSyntheticDashboard(page, { publishedStore: true });
    page.on('request', request => {
      if (request.url().includes('preview=1') || request.frame()?.url().includes('preview=1')) {
        frameRequests.push(new URL(request.url()).pathname);
      }
    });
    await openSyntheticDashboard(page);
    await page.locator('a.nav-link[data-section="store"]').click();
    await expect(page.locator('#storefront-preview-frame')).toBeAttached();
    await page.waitForTimeout(2500);
    const aiCalls = frameRequests.filter(pathname => /\/api\/(chatbot|ai-|assistant-draft|generate-store)/.test(pathname));
    expect(aiCalls).toEqual([]);
  });
});

test.describe('personalization sprint: wizard direction picker', () => {
  test('picker renders with thumbnails, applies the direction, and survives a refresh', async ({ page }) => {
    await installSyntheticDashboard(page, { publishedStore: true });
    await openSyntheticDashboard(page);
    await page.locator('a.nav-link[data-section="ai-assistant"]').click();

    // The wizard UI lazy-loads with the AI feature; drive it to the design
    // step directly — the API contract is pinned in the vitest suite.
    await page.waitForFunction(() => typeof window.switchAIMode === 'function');
    await page.evaluate(() => {
      window.aiGenerationData = { storeName: 'Tacos el Güero', industry: 'Gastronomía', storeType: 'menu' };
      wizardState.step = 4;
      wizardState.storeType = 'menu';
      wizardState.language = 'es';
      // A restored draft replays its conversation; the picker mounts after it.
      wizardState.conversationHistory = [{ role: 'assistant', content: 'Tu menú está listo.' }];
      switchAIMode('wizard');
    });
    // switchAIMode replays the draft conversation, which renders the picker
    // (with real thumbnails) once the design feature bundle arrives.
    await expect(page.locator('.wizard-direction')).toHaveCount(4, { timeout: 20000 }); // auto + 3 food directions
    await expect(page.locator('.wizard-direction-auto')).toContainText('Deja que la IA elija');
    await expect(page.locator('.wizard-direction[data-direction-id="fresh-menu"]')).toContainText('Menú fresco');
    await shot(page, 'wizard-direction-picker');

    await page.locator('.wizard-direction[data-direction-id="fresh-menu"]').click();
    const context = await page.evaluate(() => getWizardCreationContext());
    expect(context).toMatchObject({ theme: 'cyan', designPreset: 'fresh', layoutId: 'menu' });

    // Draft restore across refresh: the picked direction comes back.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.StoreStudio));
    const restored = await page.evaluate(() => window.StoreStudio.read('qa-user')?.wizard?.designDirection || null);
    expect(restored).toMatchObject({ id: 'fresh-menu', theme: 'cyan', designPreset: 'fresh', layoutId: 'menu' });
  });
});

test.describe('personalization sprint: storefront persona', () => {
  const storefrontPayload = {
    store: {
      id: 'persona-store',
      name: 'Tacos el Güero',
      description: 'Comida mexicana para llevar',
      phone: '525512345678',
      industry: 'Gastronomía',
      theme: 'cyan',
      designPreset: 'fresh',
      storeType: 'menu',
      defaultLocale: 'es',
      enabledLocales: ['es'],
      publicationStatus: 'published',
      published: true,
      assistant: {
        enabled: true,
        name: 'Sofi',
        greeting: '¡Hola! Soy Sofi del Güero.',
        avatar: '🌮',
        quickQuestions: ['¿Qué tacos tienen?', '¿Hacen envíos?', '¿Cuánto cuesta el combo?']
      }
    },
    categories: [],
    products: [],
    preview: false
  };

  test('emoji avatar and custom quick questions render; empty config stays legacy', async ({ page }) => {
    const chatbotCalls = [];
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== E2E_ORIGIN) return route.abort('blockedbyclient');
      if (url.pathname === '/api/storefront') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...storefrontPayload }) });
      }
      if (url.pathname === '/api/chatbot') {
        chatbotCalls.push(route.request().postDataJSON());
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, response: 'Tenemos pastor, asada y chorizo.', sessionId: 'fixture-session' })
        });
      }
      if (url.pathname === '/api/store-view') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      return route.continue();
    });

    await page.goto('/store.html?id=persona-store', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#store-chatbot .chatbot-fab-icon')).toHaveText('🌮');
    await page.locator('.chatbot-fab').click();
    await expect(page.locator('.chatbot-title-icon')).toHaveText('🌮');
    await expect(page.locator('.chatbot-title-text')).toHaveText('Sofi');
    await expect(page.locator('.chatbot-quick button[data-quick]')).toHaveText([
      '¿Qué tacos tienen?', '¿Hacen envíos?', '¿Cuánto cuesta el combo?'
    ]);
    await shot(page, 'storefront-persona-desktop');
    await page.setViewportSize({ width: 480, height: 900 });
    await shot(page, 'storefront-persona-480');
    // The 480px sticky cart bar can overlap the chip row; dispatch directly.
    await page.locator('.chatbot-quick button').first().dispatchEvent('click');
    await expect(page.locator('.chatbot-msg-assistant').last()).toContainText('pastor, asada');
    expect(chatbotCalls[0]?.message).toBe('¿Qué tacos tienen?');
  });

  test('empty assistant config keeps the standard icons and i18n chips', async ({ page }) => {
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== E2E_ORIGIN) return route.abort('blockedbyclient');
      if (url.pathname === '/api/storefront') {
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, store: { ...storefrontPayload.store, assistant: { enabled: true } }, categories: [], products: [], preview: false })
        });
      }
      if (url.pathname === '/api/store-view') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      return route.continue();
    });
    await page.goto('/store.html?id=persona-store', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#store-chatbot .chatbot-fab-icon i.fa-comment-dots')).toBeAttached();
    await page.locator('.chatbot-fab').click();
    await expect(page.locator('.chatbot-quick button[data-quick]')).toHaveCount(4);
  });
});
