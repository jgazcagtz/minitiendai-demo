import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { E2E_ORIGIN } from './helpers/origin.js';

test.use({ trace: 'off', video: 'off' });

const viewports = [
  { name: '320x568', width: 320, height: 568 },
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '844x390', width: 844, height: 390 },
  { name: '1280x720', width: 1280, height: 720 }
];

const landingLocales = [
  { code: 'es', route: '/', browserLocale: 'es-MX', htmlLang: /es/ },
  { code: 'en', route: '/en/', browserLocale: 'en-US', htmlLang: /en/ },
  { code: 'pt', route: '/pt/', browserLocale: 'pt-BR', htmlLang: /pt-BR/ }
];

const localizedDemoJourneys = [
  {
    type: 'restaurant',
    expected: {
      es: {
        storeDescription: 'Deliciosos platillos mexicanos preparados con ingredientes frescos',
        category: 'Comidas',
        productDescription: 'Tortillas de maíz con carne de cerdo marinada, cebolla, cilantro y piña'
      },
      en: {
        storeDescription: 'Mexican favorites prepared with fresh ingredients',
        category: 'Main Dishes',
        productDescription: 'Corn tortillas with marinated pork, onion, cilantro, and pineapple'
      },
      pt: {
        storeDescription: 'Pratos mexicanos preparados com ingredientes frescos',
        category: 'Pratos principais',
        productDescription: 'Tortilhas de milho com carne suína marinada, cebola, coentro e abacaxi'
      }
    }
  },
  {
    type: 'boutique',
    expected: {
      es: {
        storeDescription: 'Ropa y accesorios para la mujer moderna',
        category: 'Vestidos',
        productDescription: 'Vestido ligero con estampado floral, perfecto para primavera'
      },
      en: {
        storeDescription: 'Clothing and accessories for the modern woman',
        category: 'Dresses',
        productDescription: 'Lightweight floral-print dress, perfect for spring'
      },
      pt: {
        storeDescription: 'Roupas e acessórios para a mulher moderna',
        category: 'Vestidos',
        productDescription: 'Vestido leve com estampa floral, perfeito para a primavera'
      }
    }
  },
  {
    type: 'tech',
    expected: {
      es: {
        storeDescription: 'Todo lo que necesitas en tecnología y gadgets',
        category: 'Celulares',
        productDescription: 'El último iPhone con cámara profesional y procesador A17 Pro'
      },
      en: {
        storeDescription: 'Everything you need in technology and gadgets',
        category: 'Phones',
        productDescription: 'The latest iPhone with a pro camera system and A17 Pro chip'
      },
      pt: {
        storeDescription: 'Tudo o que você precisa em tecnologia e gadgets',
        category: 'Celulares',
        productDescription: 'O iPhone mais recente com sistema de câmera profissional e chip A17 Pro'
      }
    }
  }
];

const localizedDemoUi = {
  es: {
    featured: 'Destacado', details: 'Detalles', categories: 'Categorías de productos',
    search: 'Buscar en el catálogo', controls: 'Controles del catálogo', openCart: 'Abrir carrito de compras',
    shareStore: 'Compartir tienda', home: 'Inicio', addToCart: 'Agregar al carrito', whatsappOrder: 'Preguntar por WhatsApp',
    whatsappInterest: '¡Hola! Me interesa hacer un pedido.', productOrderStart: '¡Hola! Me interesa ordenar:',
    theme: 'Cambiar al modo oscuro', languageSelector: 'Selector de idioma', poweredBy: 'Creado con',
    chatOpen: 'Abrir chat de ayuda', chatTitle: 'Asistente IA', chatClose: 'Cerrar chat',
    chatPlaceholder: 'Escribe tu pregunta...', chatSend: 'Enviar',
    chatGreeting: '¡Hola! Soy el asistente de esta tienda. ¿En qué puedo ayudarte?',
    chatContext: '[Contexto de tienda]', chatQuestion: '[Pregunta del cliente]',
    reviewTitle: 'Reseñas', reviewEmpty: 'Aún no hay reseñas para este producto. Sé el primero.',
    writeReview: 'Escribir una reseña', reviewNamePlaceholder: 'Ej.: María G.', reviewStars: '5 estrellas'
  },
  en: {
    featured: 'Featured', details: 'Details', categories: 'Product categories',
    search: 'Search the catalog', controls: 'Catalog controls', openCart: 'Open shopping cart',
    shareStore: 'Share store', home: 'Home', addToCart: 'Add to cart', whatsappOrder: 'Ask on WhatsApp',
    whatsappInterest: 'Hello! I am interested in placing an order.', productOrderStart: 'Hello! I am interested in ordering:',
    theme: 'Switch to dark mode', languageSelector: 'Language selector', poweredBy: 'Powered by',
    chatOpen: 'Open help chat', chatTitle: 'AI Assistant', chatClose: 'Close chat',
    chatPlaceholder: 'Type your question...', chatSend: 'Send',
    chatGreeting: "Hello! I am this store's assistant. How can I help?",
    chatContext: '[Store context]', chatQuestion: '[Customer question]',
    reviewTitle: 'Reviews', reviewEmpty: 'There are no reviews for this product yet. Be the first.',
    writeReview: 'Write a review', reviewNamePlaceholder: 'Example: Maria G.', reviewStars: '5 stars'
  },
  pt: {
    featured: 'Destaque', details: 'Detalhes', categories: 'Categorias de produtos',
    search: 'Pesquisar no catálogo', controls: 'Controles do catálogo', openCart: 'Abrir carrinho de compras',
    shareStore: 'Compartilhar loja', home: 'Início', addToCart: 'Adicionar ao carrinho', whatsappOrder: 'Perguntar no WhatsApp',
    whatsappInterest: 'Olá! Tenho interesse em fazer um pedido.', productOrderStart: 'Olá! Tenho interesse em pedir:',
    theme: 'Mudar para o modo escuro', languageSelector: 'Seletor de idioma', poweredBy: 'Criado com',
    chatOpen: 'Abrir chat de ajuda', chatTitle: 'Assistente de IA', chatClose: 'Fechar chat',
    chatPlaceholder: 'Digite sua pergunta...', chatSend: 'Enviar',
    chatGreeting: 'Olá! Sou o assistente desta loja. Como posso ajudar?',
    chatContext: '[Contexto da loja]', chatQuestion: '[Pergunta do cliente]',
    reviewTitle: 'Avaliações', reviewEmpty: 'Ainda não há avaliações para este produto. Seja o primeiro.',
    writeReview: 'Escrever uma avaliação', reviewNamePlaceholder: 'Ex.: Maria S.', reviewStars: '5 estrelas'
  }
};

function absoluteUrl(testInfo, path) {
  return new URL(path, testInfo.project.use.baseURL || E2E_ORIGIN).toString();
}

async function preparePreference(page, locale, theme) {
  await page.addInitScript(
    ({ selectedLocale, selectedTheme }) => {
      localStorage.setItem('minitiendai_language', selectedLocale);
      localStorage.setItem('minitiendai-theme', selectedTheme);
    },
    { selectedLocale: locale, selectedTheme: theme }
  );
}

async function waitForLanding(page) {
  await page.waitForSelector('#main-content');
  await page.waitForFunction(() => !document.documentElement.classList.contains('locale-pending'));
}

async function expectNoSeriousAxeViolations(page) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter((violation) => ['critical', 'serious'].includes(violation.impact));
  expect(blocking, blocking.map((item) => `${item.id}: ${item.help}`).join('\n')).toEqual([]);
}

function shouldRunLandingAxe(viewport, locale, theme) {
  return (
    (viewport.name === '320x568' && locale.code === 'es' && theme === 'light') ||
    (viewport.name === '1024x768' && locale.code === 'en' && theme === 'dark') ||
    (viewport.name === '390x844' && locale.code === 'pt' && theme === 'light')
  );
}

async function reachWhatsAppConfirmation(page) {
  await page.route('**/api/storefront?**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        store: {
          id: 'e2e-demo-store',
          name: 'Tienda E2E',
          description: 'Fixture aislada para validar checkout',
          phone: '525512345678',
          industry: 'Comercio',
          theme: 'modern',
          defaultLocale: 'es',
          enabledLocales: ['es'],
          published: true
        },
        categories: [{ id: 'e2e-category', name: 'Productos' }],
        products: [{
          id: 'e2e-product',
          name: 'Producto de prueba',
          description: 'No genera pedidos reales',
          price: 125,
          categoryId: 'e2e-category',
          available: true,
          stock: 10,
          image: ''
        }],
        preview: false
      })
    });
  });
  await page.goto('/store.html?demo=restaurant&id=e2e-demo-store', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
  await page.locator('#cart-icon').click();
  await page.locator('#checkout-btn').click();
  await page.locator('#customer-name').fill('Cliente de prueba');
  await page.locator('#customer-phone').fill('5512345678');
  await page.locator('#customer-info-form button[type="submit"]').click();
  await page.locator('.payment-option[data-method="whatsapp"]:visible').click();
  await expect(page.locator('#order-confirm-modal')).toBeVisible();
}

test.describe.configure({ mode: 'parallel' });

for (const viewport of viewports) {
  for (const locale of landingLocales) {
    for (const theme of ['light', 'dark']) {
      test(`landing responsive ${viewport.name}, ${locale.code}, ${theme}`, async ({ browser }, testInfo) => {
        test.setTimeout(75_000);
        const context = await browser.newContext({
          viewport,
          colorScheme: theme,
          locale: locale.browserLocale,
          reducedMotion: 'reduce',
          serviceWorkers: 'block',
          baseURL: testInfo.project.use.baseURL
        });
        try {
          const page = await context.newPage();
          await preparePreference(page, locale.code, theme);
          await page.goto(absoluteUrl(testInfo, locale.route), { waitUntil: 'domcontentloaded' });
          await waitForLanding(page);

          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);
          const layout = await page.evaluate(() => {
            const fits = (element) => {
              if (!element) return false;
              const rect = element.getBoundingClientRect();
              return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.width > 0 && rect.height > 0;
            };
            return {
              clientWidth: document.documentElement.clientWidth,
              scrollWidth: document.documentElement.scrollWidth,
              pageHeight: document.documentElement.scrollHeight,
              logoFits: fits(document.querySelector('.landing-logo')),
              ctaFits: fits(document.querySelector('#ai-create-store-btn')),
              headerBottom: Math.ceil(document.querySelector('.header')?.getBoundingClientRect().bottom || 0),
              primaryBottom: Math.ceil(document.querySelector('#ai-create-store-btn')?.getBoundingClientRect().bottom || 0),
              consentTop: document.querySelector('#landing-consent:not([hidden])')?.getBoundingClientRect().top ?? innerHeight,
              secondaryBottom: Math.ceil(document.querySelector('#hero-demo-link')?.getBoundingClientRect().bottom || 0),
              reassuranceBottom: Math.ceil(document.querySelector('.hero-reassurance')?.getBoundingClientRect().bottom || 0),
              proofTop: Math.ceil(document.querySelector('#demo')?.getBoundingClientRect().top || 0),
              controlsFit: [...document.querySelectorAll('.header-top-right button')]
                .filter((element) => getComputedStyle(element).display !== 'none')
                .every(fits)
            };
          });
          expect(layout.scrollWidth - layout.clientWidth).toBeLessThanOrEqual(1);
          expect(layout.logoFits).toBe(true);
          expect(layout.ctaFits).toBe(true);
          expect(layout.controlsFit).toBe(true);
          expect(layout.pageHeight).toBeLessThanOrEqual(9_000);
          if (viewport.name === '320x568') {
            expect(layout.headerBottom).toBeLessThanOrEqual(viewport.height);
            expect(layout.primaryBottom).toBeLessThanOrEqual(viewport.height);
          }
          if (viewport.name === '390x844') {
            expect(layout.primaryBottom).toBeLessThanOrEqual(viewport.height);
            expect(layout.primaryBottom).toBeLessThanOrEqual(layout.consentTop);
            expect(layout.secondaryBottom).toBeLessThanOrEqual(viewport.height);
            expect(layout.reassuranceBottom).toBeLessThanOrEqual(viewport.height);
            expect(layout.proofTop).toBeLessThanOrEqual(viewport.height * 1.5);
          }

          const primaryControls = page.locator('.btn-primary:visible, .dark-mode-toggle:visible, .lang-btn:visible');
          for (let index = 0; index < (await primaryControls.count()); index += 1) {
            const box = await primaryControls.nth(index).boundingBox();
            expect(box?.width || 0).toBeGreaterThanOrEqual(44);
            expect(box?.height || 0).toBeGreaterThanOrEqual(44);
          }

          if (shouldRunLandingAxe(viewport, locale, theme)) {
            await expectNoSeriousAxeViolations(page);
          }
          if (process.env.PLAYWRIGHT_GALLERY === '1') {
            await page.screenshot({
              path: `output/playwright/gallery/landing-${viewport.name}-${locale.code}-${theme}-viewport.png`,
              animations: 'disabled'
            });
            await page.screenshot({
              path: `output/playwright/gallery/landing-${viewport.name}-${locale.code}-${theme}.png`,
              fullPage: true,
              animations: 'disabled'
            });
          }
        } finally {
          await context.close();
        }
      });
    }
  }
}

for (const locale of landingLocales) {
  test(`landing no-JavaScript fallback stays useful in ${locale.code}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      javaScriptEnabled: false,
      locale: locale.browserLocale,
      viewport: { width: 320, height: 568 }
    });
    try {
      const page = await context.newPage();
      await page.goto(absoluteUrl(testInfo, locale.route), { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);
      await expect(page.locator('#landing-navigation')).toBeVisible();
      await expect(page.locator('.proof-tabs')).toBeHidden();
      await expect(page.locator('#proof-panel-boutique')).toBeVisible();
      await expect(page.locator('#proof-panel-restaurant')).toBeVisible();
      await expect(page.locator('[data-demo-id="boutique"]')).toHaveAttribute('href', `/store.html?demo=boutique&lang=${locale.code}`);
      await expect(page.locator('[data-demo-id="restaurant"]')).toHaveAttribute('href', `/store.html?demo=restaurant&lang=${locale.code}`);
      const width = await page.evaluate(() => ({
        client: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth
      }));
      expect(width.scroll - width.client).toBeLessThanOrEqual(1);
    } finally {
      await context.close();
    }
  });
}

test('first-time analytics choice is explicit, denied by default, and non-blocking', async ({ page }) => {
  const analyticsRequests = [];
  page.on('request', request => {
    if (request.url().includes('googletagmanager.com/gtag/js')) analyticsRequests.push(request.url());
  });
  await page.goto('/en/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);
  await expect(page.locator('#landing-consent')).toBeVisible();
  const placement = await page.locator('#landing-consent').evaluate(element => ({
    top: element.getBoundingClientRect().top,
    bottom: element.getBoundingClientRect().bottom,
    viewport: innerHeight
  }));
  // The consent sheet is fixed to the bottom of the viewport: fully on-screen,
  // never a top overlay, and the page gains bottom padding so content stays
  // reachable behind it.
  expect(placement.top).toBeGreaterThanOrEqual(0);
  expect(placement.bottom).toBeGreaterThan(placement.viewport * 0.8);
  expect(await page.evaluate(() => document.body.classList.contains('landing-consent-visible'))).toBe(true);
  // Consent Mode v2 + dev-hostname hygiene (34b5096): the GA4 tag only loads
  // on production hostnames, so on the 127.0.0.1 e2e server ZERO gtag
  // requests must fire — this page must never send /g/collect with a
  // localhost page_location. The explicit-choice/denied-default/non-blocking
  // coverage lives in the assertions below.
  expect(analyticsRequests).toHaveLength(0);
  await page.locator('[data-analytics-consent="reject"]').click();
  await expect(page.locator('#landing-consent')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('minitiendai_cookies_accepted'))).toBe('false');
  expect(analyticsRequests).toHaveLength(0);
  expect((await page.context().cookies()).filter(cookie => cookie.name.startsWith('_ga'))).toHaveLength(0);
});

test('localized auth loader failure retries once without duplicate initialization', async ({ page }) => {
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 1;
  });
  let failedOnce = false;
  await page.route('**/js/firebase-auth.js', async route => {
    if (!failedOnce) {
      failedOnce = true;
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
  await page.goto('/pt/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);
  // Value-first: the primary CTA opens the AI creator; the auth runtime and
  // its recovery UX belong to the login entry point now.
  await page.locator('#login-btn').click();
  await expect(page.locator('#landing-runtime-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#landing-runtime-status [data-runtime-message]')).toHaveText('Não foi possível carregar o acesso seguro. Tente novamente.');
  await page.unroute('**/js/firebase-auth.js');
  // Let the failed attempt fully settle so the retry starts a fresh runtime
  // attempt instead of re-entering the still-caching rejection.
  await page.waitForTimeout(250);
  await page.locator('#landing-runtime-status [data-runtime-retry]').click();
  await expect(page.locator('#register-modal')).toBeVisible({ timeout: 20_000 });
  await page.locator('#show-register').click();
  await expect(page.locator('#register-form')).toBeVisible();
  await expect(page.locator('#auth-modal-title')).toHaveText('Crie sua conta grátis');
  await expect(page.locator('script[data-landing-lazy-src="/js/auth.js"]')).toHaveCount(1);
});

test('post-download auth initializer validation retries without a refresh or script reload', async ({ page }) => {
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 1;
  });
  let firebaseAuthRequests = 0;
  await page.route('**/js/firebase-auth.js', async route => {
    firebaseAuthRequests += 1;
    const response = await route.fetch();
    const source = await response.text();
    const instrumented = source.replace(
      /function initializeLandingFirebaseAuth\(\)\s*\{/,
      `$&root.__authInitializerValidationAttempts =
      (root.__authInitializerValidationAttempts || 0) + 1;
    if (root.__authInitializerValidationAttempts < 3) {
      root.__firebaseAuthInitialized = false;
      return null;
    }
`
    );
    expect(instrumented).not.toBe(source);
    await route.fulfill({ response, body: instrumented, contentType: 'application/javascript' });
  });

  await page.goto('/pt/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);
  // Value-first: the primary CTA opens the AI creator; the auth runtime and
  // its recovery UX belong to the login entry point now.
  await page.locator('#login-btn').click();
  await expect(page.locator('#landing-runtime-status')).toHaveAttribute('data-state', 'error');
  await expect.poll(() => page.evaluate(() => window.__authInitializerValidationAttempts)).toBe(2);
  expect(firebaseAuthRequests).toBe(1);

  // Let the failed attempt fully settle so the retry starts a fresh runtime
  // attempt instead of re-entering the still-caching rejection.
  await page.waitForTimeout(250);
  await page.locator('#landing-runtime-status [data-runtime-retry]').click();
  await expect(page.locator('#register-modal')).toBeVisible({ timeout: 20_000 });
  await page.locator('#show-register').click();
  await expect(page.locator('#register-form')).toBeVisible();
  await expect(page.locator('#auth-modal-title')).toHaveText('Crie sua conta grátis');
  expect(await page.evaluate(() => window.__authInitializerValidationAttempts)).toBe(3);
  expect(firebaseAuthRequests).toBe(1);
  await expect(page.locator('script[data-landing-lazy-src="/js/firebase-auth.js"]')).toHaveCount(1);
  await expect(page.locator('script[data-landing-lazy-src="/js/auth.js"]')).toHaveCount(1);
});

test('auth UI initializer validation recovers through the ready-core fast path exactly once', async ({ page }) => {
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 1;
    const addEventListener = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function instrumentAuthListeners(type, listener, options) {
      if (type === 'submit' && this?.id === 'register-form') {
        window.__authEventListenerSetups = (window.__authEventListenerSetups || 0) + 1;
      }
      return addEventListener.call(this, type, listener, options);
    };
  });
  let authScriptRequests = 0;
  await page.route('**/js/auth.js', async route => {
    authScriptRequests += 1;
    const response = await route.fetch();
    const source = await response.text();
    const guarded = source.replace(
      /function initializeAuth\(\)\s*\{/,
      `$&window.__authUiInitializerValidationAttempts =
    (window.__authUiInitializerValidationAttempts || 0) + 1;
  if (window.__authUiInitializerValidationAttempts < 3) return false;
`
    );
    const observed = guarded.replace(
      'firebase.auth().onAuthStateChanged',
      `(window.__authStateObserverRegistrations =
        (window.__authStateObserverRegistrations || 0) + 1,
      firebase.auth().onAuthStateChanged.bind(firebase.auth()))`
    );
    const instrumented = observed;
    expect(instrumented).not.toBe(source);
    await route.fulfill({ response, body: instrumented, contentType: 'application/javascript' });
  });

  await page.goto('/en/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);
  // Value-first: the primary CTA opens the AI creator; the auth runtime and
  // its recovery UX belong to the login entry point now.
  await page.locator('#login-btn').click();
  await expect(page.locator('#landing-runtime-status')).toHaveAttribute('data-state', 'error');
  expect(await page.evaluate(() => window.__firebaseAuthInitialized)).toBe(true);
  expect(await page.evaluate(() => window.__authUiInitializerValidationAttempts)).toBe(2);
  expect(authScriptRequests).toBe(1);

  // Let the failed attempt fully settle so the retry starts a fresh runtime
  // attempt instead of re-entering the still-caching rejection.
  await page.waitForTimeout(250);
  await page.locator('#landing-runtime-status [data-runtime-retry]').click();
  await expect(page.locator('#register-modal')).toBeVisible({ timeout: 20_000 });
  await page.locator('#show-register').click();
  await expect(page.locator('#register-form')).toBeVisible();
  await expect(page.locator('#auth-modal-title')).toHaveText('Create your free account');
  expect(await page.evaluate(() => window.__authUiInitializerValidationAttempts)).toBe(3);
  expect(await page.evaluate(() => window.__authStateObserverRegistrations)).toBe(1);
  expect(await page.evaluate(() => window.__authEventListenerSetups)).toBe(1);
  expect(authScriptRequests).toBe(1);
  await expect(page.locator('script[data-landing-lazy-src="/js/firebase-auth.js"]')).toHaveCount(1);
  await expect(page.locator('script[data-landing-lazy-src="/js/auth.js"]')).toHaveCount(1);
});

test('partial auth listener setup rolls back before initializer retry', async ({ page }) => {
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 1;
    window.__activeRegisterSubmitListeners = new Set();
    window.__authBindingFailures = 0;

    const addEventListener = EventTarget.prototype.addEventListener;
    const removeEventListener = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function failDuringAuthBinding(type, listener, options) {
      if (type === 'submit' && this?.id === 'register-form') {
        window.__activeRegisterSubmitListeners.add(listener);
      }
      const result = addEventListener.call(this, type, listener, options);
      if (type === 'submit' && this?.id === 'login-form' && window.__authBindingFailures < 2) {
        window.__authBindingFailures += 1;
        throw new Error('Injected partial auth binding failure');
      }
      return result;
    };
    EventTarget.prototype.removeEventListener = function trackAuthBindingCleanup(type, listener, options) {
      if (type === 'submit' && this?.id === 'register-form') {
        window.__activeRegisterSubmitListeners.delete(listener);
      }
      return removeEventListener.call(this, type, listener, options);
    };
  });

  let authScriptRequests = 0;
  await page.route('**/js/auth.js', async route => {
    authScriptRequests += 1;
    const response = await route.fetch();
    const source = await response.text();
    const registerObserved = source.replace(
      /function showRegisterModal\(trigger\)\s*\{/,
      `$&window.__showRegisterModalCalls = (window.__showRegisterModalCalls || 0) + 1;`
    );
    const instrumented = registerObserved.replace(
      /function showLoginModal\(trigger\)\s*\{/,
      `$&window.__showLoginModalCalls = (window.__showLoginModalCalls || 0) + 1;`
    );
    expect(instrumented).not.toBe(source);
    await route.fulfill({ response, body: instrumented, contentType: 'application/javascript' });
  });

  await page.goto('/en/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);
  // Value-first: the primary CTA opens the AI creator; the auth runtime and
  // its recovery UX belong to the login entry point now.
  await page.locator('#login-btn').click();
  await expect(page.locator('#landing-runtime-status')).toHaveAttribute('data-state', 'error');
  expect(await page.evaluate(() => window.__authBindingFailures)).toBe(2);
  expect(await page.evaluate(() => window.__activeRegisterSubmitListeners.size)).toBe(0);
  await expect(page.locator('#mt-toast-container .mt-toast')).toHaveCount(0);
  expect(authScriptRequests).toBe(1);

  // Let the failed attempt fully settle so the retry starts a fresh runtime
  // attempt instead of re-entering the still-caching rejection.
  await page.waitForTimeout(250);
  await page.locator('#landing-runtime-status [data-runtime-retry]').click();
  await expect(page.locator('#register-modal')).toBeVisible({ timeout: 20_000 });
  await page.locator('#show-register').click();
  await expect(page.locator('#register-form')).toBeVisible();
  await expect(page.locator('#auth-modal-title')).toHaveText('Create your free account');
  expect(await page.evaluate(() => window.__activeRegisterSubmitListeners.size)).toBe(1);
  expect(authScriptRequests).toBe(1);
  await expect(page.locator('script[data-landing-lazy-src="/js/auth.js"]')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(page.locator('#register-modal')).toBeHidden();
  await page.evaluate(() => {
    window.__showLoginModalCalls = 0;
    window.__showRegisterModalCalls = 0;
  });

  await page.locator('#login-btn').click();
  await expect(page.locator('#register-modal')).toBeVisible();
  await expect(page.locator('#register-modal')).toHaveClass(/login-mode/);
  expect(await page.evaluate(() => window.__showLoginModalCalls)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#register-modal')).toBeHidden();

  // Value-first: the final CTA opens the AI creator directly; the register
  // modal is reserved for the generate-step handoff and the login entry.
  await page.locator('#cta-create-store').click();
  await expect(page.locator('#ai-assistant-modal')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.__showRegisterModalCalls)).toBe(0);
});

test('post-download Firestore and AI validation retries reuse their loaded scripts', async ({ page }) => {
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 1;
  });
  let firebaseClientRequests = 0;
  let aiRuntimeRequests = 0;

  await page.route('**/js/firebase.js', async route => {
    firebaseClientRequests += 1;
    const response = await route.fetch();
    const source = await response.text();
    const instrumented = source.replace(
      /function initializeFirebaseClient\(\)\s*\{/,
      `$&window.__firestoreInitializerValidationAttempts =
    (window.__firestoreInitializerValidationAttempts || 0) + 1;
  if (window.__firestoreInitializerValidationAttempts < 3) {
    window.__firebaseClientInitialized = false;
    window.db = null;
    return null;
  }
`
    );
    expect(instrumented).not.toBe(source);
    await route.fulfill({ response, body: instrumented, contentType: 'application/javascript' });
  });

  await page.route('**/js/ai-assistant.js', async route => {
    aiRuntimeRequests += 1;
    const response = await route.fetch();
    const source = await response.text();
    const instrumented = source.replace(
      /function initializeStoreCraftAIRuntime\(\)\s*\{/,
      `$&window.__aiInitializerValidationAttempts =
    (window.__aiInitializerValidationAttempts || 0) + 1;
  if (window.__aiInitializerValidationAttempts < 3) {
    window.StoreCraftAI = null;
    return null;
  }
`
    );
    expect(instrumented).not.toBe(source);
    await route.fulfill({ response, body: instrumented, contentType: 'application/javascript' });
  });

  await page.goto('/en/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);

  const firstFirestoreAttempt = await page.evaluate(async () => {
    try {
      await window.LandingRuntime.ensureFirestoreRuntime({ silent: true });
      return 'resolved';
    } catch (error) {
      return error.message;
    }
  });
  expect(firstFirestoreAttempt).toBe('Firestore runtime did not initialize');
  expect(await page.evaluate(() => window.__firestoreInitializerValidationAttempts)).toBe(2);
  await expect(page.locator('script[data-landing-lazy-src="/js/firebase.js"]')).toHaveCount(1);

  await expect.poll(() => page.evaluate(async () => {
    try {
      await window.LandingRuntime.ensureFirestoreRuntime({ silent: true });
      return Boolean(window.db && window.__firebaseClientInitialized);
    } catch (_) {
      return false;
    }
  })).toBe(true);
  expect(await page.evaluate(() => window.__firestoreInitializerValidationAttempts)).toBe(3);
  expect(firebaseClientRequests).toBe(1);

  const firstAiAttempt = await page.evaluate(async () => {
    try {
      await window.LandingRuntime.ensureAiRuntime({ silent: true });
      return 'resolved';
    } catch (error) {
      return error.message;
    }
  });
  expect(firstAiAttempt).toBe('StoreCraft AI did not initialize');
  expect(await page.evaluate(() => window.__aiInitializerValidationAttempts)).toBe(2);
  await expect(page.locator('script[data-landing-lazy-src="/js/ai-assistant.js"]')).toHaveCount(1);

  await expect.poll(() => page.evaluate(async () => {
    try {
      const runtime = await window.LandingRuntime.ensureAiRuntime({ silent: true });
      return typeof runtime?.open === 'function';
    } catch (_) {
      return false;
    }
  })).toBe(true);
  expect(await page.evaluate(() => window.__aiInitializerValidationAttempts)).toBe(3);
  expect(aiRuntimeRequests).toBe(1);
});

test('signed-in creator modal uses the shared inert and focus lifecycle', async ({ page }) => {
  await page.goto('/en/', { waitUntil: 'domcontentloaded' });
  await waitForLanding(page);
  await page.evaluate(async () => {
    await window.LandingRuntime.ensureAuthRuntime();
    await window.LandingRuntime.ensureAiRuntime();
    const trigger = document.getElementById('ai-create-store-btn');
    trigger.focus();
    window.StoreCraftAI.initialize({ locale: 'en' });
    window.StoreCraftAI.open({ restoreFocus: trigger, locale: 'en' });
  });
  const modal = page.locator('#ai-assistant-modal');
  await expect(modal).toBeVisible();
  await expect(modal).not.toHaveAttribute('inert', '');
  await expect(page.locator('#ai-prompt-input')).toBeFocused();
  await expect(page.locator('#ai-prompt-input')).toHaveAttribute('placeholder', /casual clothing boutique/i);
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(modal).toHaveAttribute('inert', '');
  await expect(page.locator('#ai-create-store-btn')).toBeFocused();
});

for (const locale of landingLocales) {
  for (const demo of localizedDemoJourneys.filter(({ type }) => type !== 'tech')) {
    test(`localized demo journey ${locale.code} -> ${demo.type}`, async ({ page }) => {
      await preparePreference(page, locale.code, 'light');
      await page.goto(locale.route, { waitUntil: 'domcontentloaded' });
      await waitForLanding(page);

      if (demo.type === 'restaurant') {
        await page.locator('#proof-tab-restaurant').click();
      }

      await Promise.all([
        page.waitForURL((url) => (
          url.pathname === '/store.html' &&
          url.searchParams.get('demo') === demo.type &&
          url.searchParams.get('lang') === locale.code
        )),
        page.locator(`[data-landing-demo][data-demo-id="${demo.type}"]`).click()
      ]);
      await page.waitForFunction(() => !document.body.classList.contains('store-pending'));

      const url = new URL(page.url());
      expect(url.pathname).toBe('/store.html');
      expect(url.pathname).not.toBe('/en/store.html');
      expect(url.pathname).not.toBe('/pt/store.html');
      expect(url.searchParams.get('demo')).toBe(demo.type);
      expect(url.searchParams.get('lang')).toBe(locale.code);
      await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);

      const expected = demo.expected[locale.code];
      await expect(page.locator('#store-description')).toHaveText(expected.storeDescription);
      await expect(page.locator('.category-btn:not(#tab-all) span').first()).toHaveText(expected.category);
      await expect(page.locator('.product-description').first()).toHaveText(expected.productDescription);
      await expect(page.locator('.store-hero-product-copy span')).toHaveText(localizedDemoUi[locale.code].featured);
      await expect(page.locator('#categories-section')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].categories);
      await expect(page.locator('#search-container')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].search);
      await expect(page.locator('#view-toggle-container')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].controls);
      await expect(page.locator('#cart-icon')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].openCart);
      await expect(page.locator('#share-store-btn')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].shareStore);
      await expect(page.locator('[data-nav="home"]')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].home);
      await expect(page.locator('.quick-add-btn').first()).toHaveAttribute('aria-label', localizedDemoUi[locale.code].addToCart);
      await expect(page.locator('.whatsapp-order-btn').first()).toHaveAttribute('aria-label', localizedDemoUi[locale.code].whatsappOrder);
      await expect(page.locator('#store-theme-toggle')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].theme);
      await expect(page.locator('#store-theme-toggle')).toHaveAttribute('title', localizedDemoUi[locale.code].theme);
      await expect(page.locator('#store-language-toggle')).toHaveAttribute('aria-label', localizedDemoUi[locale.code].languageSelector);
      await expect(page.locator('.store-footer p')).toContainText(localizedDemoUi[locale.code].poweredBy);
      for (const selector of ['#whatsapp-link', '#mobile-whatsapp-nav']) {
        const href = await page.locator(selector).getAttribute('href');
        expect(new URL(href).searchParams.get('text')).toBe(localizedDemoUi[locale.code].whatsappInterest);
      }
      const productOrderUrl = await page.evaluate(() => {
        let openedUrl = '';
        window.open = (urlToOpen) => { openedUrl = String(urlToOpen); };
        window.orderViaWhatsApp(window.products[0]);
        return openedUrl;
      });
      expect(new URL(productOrderUrl).searchParams.get('text')).toContain(localizedDemoUi[locale.code].productOrderStart);
      const detailsOverlay = await page.locator('.product-card .product-image').first().evaluate((element) => (
        getComputedStyle(element, '::after').content
      ));
      expect(detailsOverlay).toContain(localizedDemoUi[locale.code].details);
      await expect.poll(() => page.evaluate(() => window.StoreLocale?.getLocale())).toBe(locale.code);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('demoData'))).toBeNull();
    });
  }
}

for (const locale of landingLocales.filter(({ code }) => code !== 'es')) {
  test(`store chatbot stays localized and sends ${locale.code} to the API`, async ({ page }) => {
    const copy = localizedDemoUi[locale.code];
    let chatbotRequest;
    await page.route('**/api/chatbot', async (route) => {
      chatbotRequest = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ response: `${locale.code}-reply`, sessionId: `${locale.code}-session` })
      });
    });
    await preparePreference(page, locale.code, 'light');
    await page.goto(`/store.html?demo=restaurant&lang=${locale.code}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('store-pending'));

    const fab = page.locator('.chatbot-fab');
    await expect(fab).toHaveAttribute('aria-label', copy.chatOpen, { timeout: 10_000 });
    await fab.click();
    await expect(page.locator('.chatbot-title')).toContainText(copy.chatTitle);
    await expect(page.locator('.chatbot-close')).toHaveAttribute('aria-label', copy.chatClose);
    await expect(page.locator('.chatbot-input input')).toHaveAttribute('placeholder', copy.chatPlaceholder);
    await expect(page.locator('.chatbot-input button')).toHaveAttribute('aria-label', copy.chatSend);
    await expect(page.locator('.chatbot-msg-assistant')).toHaveText(copy.chatGreeting);

    await page.locator('.chatbot-input input').fill('Test question');
    await page.locator('.chatbot-input button').click();
    await expect.poll(() => chatbotRequest).toBeTruthy();
    expect(chatbotRequest.language).toBe(locale.code);
    expect(chatbotRequest.message).toBe('Test question');
    // Commerce-aware bot (2737d7e): context is always an object, empty when
    // the cart is empty and no product sheet is open — never cart leakage.
    expect(chatbotRequest.context).toEqual({});
    await expect(page.locator('.chatbot-msg-assistant').last()).toHaveText(`${locale.code}-reply`);
  });

  test(`product reviews stay localized in the ${locale.code} demo`, async ({ page }) => {
    const copy = localizedDemoUi[locale.code];
    await page.route('**/api/reviews?**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, reviews: [] })
      });
    });
    await preparePreference(page, locale.code, 'light');
    await page.goto(`/store.html?demo=restaurant&lang=${locale.code}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
    await page.locator('.product-card').first().click();

    const reviews = page.locator('#sheet-reviews-section');
    await expect(reviews.locator('h3')).toContainText(copy.reviewTitle, { timeout: 10_000 });
    await expect(reviews.locator('.reviews-empty')).toContainText(copy.reviewEmpty);
    await expect(reviews.locator('#review-form-toggle')).toContainText(copy.writeReview);
    await reviews.locator('#review-form-toggle').click();
    await expect(reviews.locator('#review-name')).toHaveAttribute('placeholder', copy.reviewNamePlaceholder);
    await expect(reviews.locator('label[for="star-5"]')).toHaveAttribute('title', copy.reviewStars);
  });
}

test('authentication dialog traps focus, closes with Escape, and restores the trigger', async ({ browser }, testInfo) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
    baseURL: testInfo.project.use.baseURL
  });
  let page;
  try {
    page = await context.newPage();
    await page.goto(absoluteUrl(testInfo, '/'), { waitUntil: 'domcontentloaded' });
    await waitForLanding(page);
    const trigger = page.locator('#login-btn');
    await trigger.focus();
    await trigger.click();
    const dialog = page.locator('#register-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-hidden', 'false');
    await expect.poll(() => page.evaluate(() => document.querySelector('#register-modal')?.contains(document.activeElement))).toBe(true);
    await page.locator('#show-register').click();
    await expect(page.locator('#register-email')).toBeFocused();
    await page.locator('#show-login').click();
    await expect(page.locator('#login-email')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

  } finally {
    await page?.close({ runBeforeUnload: false });
    await context.close();
  }
});

test('representative 200% zoom, reduced motion, and forced colors remain operable', async ({ browser }, testInfo) => {
  // A 640 CSS-pixel viewport is the reflow equivalent of a 1280px viewport at 200% browser zoom.
  const reducedContext = await browser.newContext({
    viewport: { width: 640, height: 400 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    baseURL: testInfo.project.use.baseURL
  });
  try {
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto(absoluteUrl(testInfo, '/'), { waitUntil: 'domcontentloaded' });
    await waitForLanding(reducedPage);
    const zoomedCta = reducedPage.locator('#ai-create-store-btn');
    await expect(zoomedCta).toBeVisible();
    await zoomedCta.scrollIntoViewIfNeeded();
    await expect(zoomedCta).toBeInViewport();
    await expect.poll(() => reducedPage.evaluate(() => (
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ))).toBeLessThanOrEqual(1);
  } finally {
    await reducedContext.close();
  }

  const forcedContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    forcedColors: 'active',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    baseURL: testInfo.project.use.baseURL
  });
  try {
    const forcedPage = await forcedContext.newPage();
    await forcedPage.goto(absoluteUrl(testInfo, '/'), { waitUntil: 'domcontentloaded' });
    await waitForLanding(forcedPage);
    await expectNoSeriousAxeViolations(forcedPage);
    await expect(forcedPage.locator('#ai-create-store-btn')).toBeVisible();
  } finally {
    await forcedContext.close();
  }
});

for (const viewport of [viewports[0], viewports[1], viewports[6]]) {
  test(`storefront fixed actions never overlap at ${viewport.name}`, async ({ browser }, testInfo) => {
    test.setTimeout(75_000);
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', serviceWorkers: 'block', baseURL: testInfo.project.use.baseURL });
    try {
      const page = await context.newPage();
      await page.goto(absoluteUrl(testInfo, '/store.html?demo=restaurant'), { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
      // Complete the real optional-analytics choice before checking app actions.
      const consent = page.locator('#landing-consent');
      await expect(consent).toBeVisible();
      await consent.locator('[data-analytics-consent="reject"]').click();
      await expect(consent).toBeHidden();
      if (viewport.width <= 768) {
        await expect(page.locator('#mobile-whatsapp-nav')).toBeInViewport();
      } else {
        await expect(page.locator('#mobile-bottom-nav')).toBeHidden();
      }

      const addButton = page.locator('.add-to-cart-btn:not([disabled]):visible').first();
      // 2026-11 growth sprint: on mobile the order CTA bar is on screen even
      // before the first item, as a "browse products" action (no count, no
      // total). Desktop keeps the slide-in-on-first-item behavior.
      if (viewport.width <= 768) {
        const emptyBar = page.locator('#sticky-cart-bar');
        await expect(emptyBar).toBeVisible();
        await expect(emptyBar).toHaveAttribute('data-empty', 'true');
        await expect(emptyBar.locator('.cart-bar-total')).toBeHidden();
        await expect(emptyBar.locator('.cart-bar-count')).toBeHidden();
      } else {
        await expect(page.locator('#sticky-cart-bar')).not.toHaveClass(/visible/);
      }
      await addButton.click();
      await expect(page.locator('#sticky-cart-bar')).toBeVisible();
      await expect(page.locator('#sticky-cart-bar')).toHaveAttribute('data-empty', 'false');

      const geometry = await page.evaluate(() => {
        const visible = (selector) => {
          const element = document.querySelector(selector);
          if (!element || getComputedStyle(element).display === 'none' || element.hidden) return null;
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
        };
        const overlaps = (first, second) => Boolean(
          first && second && first.left < second.right && first.right > second.left && first.top < second.bottom && first.bottom > second.top
        );
        const nav = visible('#mobile-bottom-nav');
        const cart = visible('#sticky-cart-bar');
        const chat = visible('.chatbot-fab');
        return {
          nav,
          cart,
          chat,
          navCartOverlap: overlaps(nav, cart),
          navChatOverlap: overlaps(nav, chat),
          cartChatOverlap: overlaps(cart, chat),
          itemsFit: [...document.querySelectorAll('#mobile-bottom-nav .mobile-nav-item')].every((item) => {
            const rect = item.getBoundingClientRect();
            return rect.left >= -1 && rect.right <= innerWidth + 1;
          })
        };
      });
      expect(geometry.itemsFit).toBe(true);
      expect(geometry.navCartOverlap).toBe(false);
      expect(geometry.navChatOverlap).toBe(false);
      expect(geometry.cartChatOverlap).toBe(false);
      if (viewport.name === '375x667') {
        await expectNoSeriousAxeViolations(page);
      }
    } finally {
      await context.close();
    }
  });
}

test('checkout preserves cart and customer data when order registration fails', async ({ page }) => {
  await page.route('**/api/create-order', route => route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: { code: 'server_error', message: 'Synthetic failure' } })
  }));
  await reachWhatsAppConfirmation(page);
  await page.locator('#confirm-order-btn').click();

  await expect(page.locator('#checkout-action-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#checkout-action-title')).toHaveText(/Pedido no registrado/i);
  await expect(page.locator('#confirm-order-btn')).toContainText(/Reintentar/i);
  await expect(page.locator('#continue-whatsapp-unregistered')).toBeVisible();
  await expect(page.locator('#cart-count')).toHaveText('1');
  await expect(page.locator('#customer-name')).toHaveValue('Cliente de prueba');
  await expect(page.locator('#customer-phone')).toHaveValue('5512345678');
  await expectNoSeriousAxeViolations(page);
});

test('checkout registers pending first and reports a blocked provider popup without clearing cart', async ({ page }) => {
  await page.route('**/api/create-order', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, orderNumber: 'E2E-PENDING-001' })
  }));
  await page.addInitScript(() => { window.open = () => null; });
  await reachWhatsAppConfirmation(page);

  await page.locator('#confirm-order-btn').click();
  await expect(page.locator('#checkout-action-status')).toHaveAttribute('data-state', 'pending');
  await expect(page.locator('#checkout-action-title')).toHaveText(/Pedido registrado/i);
  await expect(page.locator('#checkout-action-message')).toContainText('E2E-PENDING-001');
  await expect(page.locator('#cart-count')).toHaveText('1');

  await page.locator('#confirm-order-btn').click();
  await expect(page.locator('#checkout-action-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#checkout-action-title')).toHaveText(/No se pudo abrir/i);
  await expect(page.locator('#cart-count')).toHaveText('1');
});
