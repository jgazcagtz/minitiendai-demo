import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { E2E_ORIGIN } from './helpers/origin.js';

test.describe.configure({ mode: 'serial' });
test.use({
  trace: 'off', video: 'off',
  // These scenarios exercise storefront controls after a necessary-only choice.
  // Explicit storage resets below still exercise the real renewed prompt.
  storageState: {
    cookies: [],
    origins: [{ origin: E2E_ORIGIN, localStorage: [{ name: 'minitiendai_cookies_accepted', value: 'false' }] }]
  }
});

const layouts = ['market', 'editorial', 'menu', 'catalog', 'showcase'];
const viewports = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 844, height: 390 }
];

const PRODUCT_IMAGE_STUB = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#dbeafe"/></svg>';

async function stubRemoteProductMedia(page) {
  await page.route('https://images.unsplash.com/**', route => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: PRODUCT_IMAGE_STUB
  }));
}

function createFixture(layoutId) {
  return {
    store: {
      name: `Estudio ${layoutId}`,
      description: 'Una tienda de prueba para validar el sistema visual v3.',
      address: 'Ciudad de México',
      businessHours: '10:00 - 19:00',
      industry: 'Moda y accesorios',
      theme: 'modern',
      designPreset: 'essentials',
      designVersion: 3,
      currency: 'MXN',
      defaultLocale: 'es',
      enabledLocales: ['es'],
      testimonials: [{ quote: 'Una experiencia excelente.', name: 'Cliente MiniTienda' }],
      designSettings: {
        layoutId,
        reviewsEnabled: false,
        hiddenSections: [],
        sectionOrder: ['announcement', 'hero', 'categories', 'featured', 'catalog', 'trust', 'testimonials', 'footer']
      }
    },
    categories: [
      { id: 'ropa', name: 'Ropa' },
      { id: 'accesorios', name: 'Accesorios' }
    ],
    products: [
      {
        id: 'camisa',
        name: 'Camisa Atelier',
        description: 'Algodón suave con corte contemporáneo.',
        price: 849,
        categoryId: 'ropa',
        image: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=800&h=800&fit=crop',
        stock: 12,
        available: true
      },
      {
        id: 'bolso',
        name: 'Bolso Diario',
        description: 'Diseño ligero para todos los días.',
        price: 1299,
        categoryId: 'accesorios',
        image: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=800&h=800&fit=crop',
        stock: 7,
        available: true
      },
      {
        id: 'chaqueta',
        name: 'Chaqueta Urbana',
        description: 'Capa versátil con acabados resistentes.',
        price: 1799,
        categoryId: 'ropa',
        image: 'https://images.unsplash.com/photo-1551028719-00167b16eac5?w=800&h=800&fit=crop',
        stock: 4,
        available: true
      }
    ]
  };
}

async function openGeneratedStore(page, layoutId) {
  await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
  await page.evaluate((fixture) => {
    localStorage.clear();
    sessionStorage.setItem('aiGeneratedStore', JSON.stringify(fixture));
  }, createFixture(layoutId));
  await page.goto('/store.html?demo=ai-generated', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await expect(page.locator('.product-card')).toHaveCount(3);
}

async function expectNoBlockingAxeViolations(page, { forcedColors = false } = {}) {
  let axe = new AxeBuilder({ page });
  // Chromium exposes forced system colors to screenshots correctly, while Axe's
  // contrast rule evaluates the pre-mapped RGB values and reports false lows.
  if (forcedColors) axe = axe.disableRules(['color-contrast']);
  const results = await axe.analyze();
  const blocking = results.violations.filter(({ impact }) => ['critical', 'serious'].includes(impact));
  expect(blocking, blocking.map(({ id, help }) => `${id}: ${help}`).join('\n')).toEqual([]);
}

test('all five v3 layouts render responsively without horizontal overflow', async ({ page }) => {
  test.setTimeout(120_000);
  await stubRemoteProductMedia(page);
  const runtimeErrors = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') runtimeErrors.push(message.text());
  });

  for (const layoutId of layouts) {
    await openGeneratedStore(page, layoutId);
    await expect(page.locator('body')).toHaveClass(new RegExp(`\\blayout-${layoutId}\\b`));
    await expect(page.locator('#store-name')).toHaveText(`Estudio ${layoutId}`);

    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await expect.poll(() => page.evaluate(() => (
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      ))).toBeLessThanOrEqual(1);

      const controlSizes = await page.locator('.product-card .btn:visible, #cart-icon:visible').evaluateAll(elements => (
        elements.map(element => {
          const rect = element.getBoundingClientRect();
          return {
            selector: element.id ? `#${element.id}` : `.${[...element.classList].join('.')}`,
            label: element.getAttribute('aria-label') || element.textContent.trim(),
            width: rect.width,
            height: rect.height
          };
        })
      ));
      expect(controlSizes.length).toBeGreaterThan(0);
      const undersized = controlSizes.filter(({ width, height }) => width < 44 || height < 44);
      expect(undersized, `${layoutId} ${viewport.width}x${viewport.height}: ${JSON.stringify(undersized)}`).toEqual([]);
    }

    const images = await page.locator('.product-image img').evaluateAll(elements => elements.map(image => ({
      width: image.getAttribute('width'),
      height: image.getAttribute('height'),
      srcset: image.getAttribute('srcset'),
      decoding: image.getAttribute('decoding')
    })));
    expect(images.every(image => image.width && image.height && image.srcset && image.decoding === 'async')).toBe(true);
  }

  expect(runtimeErrors).toEqual([]);
});

test('lazy storefront features preserve search, product, cart, checkout, and focus behavior', async ({ page }) => {
  test.setTimeout(90_000);
  await stubRemoteProductMedia(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  const consent = page.locator('#landing-consent');
  await expect(consent).toBeVisible();
  await consent.locator('[data-analytics-consent="reject"]').click();
  await expect(consent).toBeHidden();

  expect(await page.evaluate(() => typeof window.addToCart)).toBe('undefined');
  await page.locator('.add-to-cart-btn:not([disabled]):visible').first().click();
  await expect(page.locator('#cart-count')).toHaveText('1');
  expect(await page.evaluate(() => typeof window.addToCart)).toBe('function');

  await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
  await expect(page.locator('#cart-modal')).toBeVisible();
  await page.locator('#checkout-btn').click();
  await expect(page.locator('#customer-info-modal')).toBeVisible();
  await expect(page.locator('#customer-name')).toBeFocused();
  await page.locator('#close-customer-info').click();

  await page.locator('.view-product-btn:visible').first().click();
  await expect(page.locator('#product-detail-sheet')).toHaveClass(/active/);
  await expect(page.locator('#product-detail-sheet')).toHaveAttribute('aria-hidden', 'false');
  await page.keyboard.press('Escape');

  const search = page.locator('#product-search');
  await search.fill('Horchata');
  await expect(page.locator('.product-card:visible')).toHaveCount(1);
  expect(await page.evaluate(() => typeof window.initPremiumFeatures)).toBe('function');
  await search.fill('');

  const tabs = page.locator('[role="tab"]:visible');
  await tabs.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

  await search.fill('missing-product-for-filter-reset');
  await page.locator('#empty-state-reset').click();
  await expect(search).toBeFocused();
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.first()).toHaveAttribute('tabindex', '0');
  await expect(tabs.nth(1)).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('#products-grid')).toHaveAttribute('aria-labelledby', 'tab-all');

  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await expect(consent).toBeVisible();
  await consent.locator('[data-analytics-consent="reject"]').click();
  await expect(consent).toBeHidden();
  await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
  const continueShopping = page.locator('[data-empty-cart-focus]');
  await expect(continueShopping).toBeVisible();
  await expect(continueShopping).toBeFocused();
  await expect(page.locator('#clear-cart')).toBeHidden();
  await expect(page.locator('#checkout-btn')).toBeHidden();
  await expectNoBlockingAxeViolations(page);
});

test('customer list view overrides every store layout at phone and laptop widths', async ({ page }) => {
  test.setTimeout(120_000);
  await stubRemoteProductMedia(page);
  for (const layoutId of layouts) {
    await openGeneratedStore(page, layoutId);
    const consent = page.locator('[data-analytics-consent="reject"]');
    if (await consent.isVisible()) await consent.click();
    await page.locator('[data-view="list"]').click();
    await expect(page.locator('[data-view="list"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-view="grid"]')).toHaveAttribute('aria-pressed', 'false');
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1024, height: 720 }]) {
      await page.setViewportSize(viewport);
      const geometry = await page.locator('.product-card').first().evaluate(card => {
        const image = card.querySelector('.product-image').getBoundingClientRect();
        const info = card.querySelector('.product-info').getBoundingClientRect();
        return {
          horizontal: info.left >= image.right - 1,
          aligned: Math.abs(info.top - image.top) <= 1,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
        };
      });
      expect(geometry, `${layoutId}: ${viewport.width}px`).toMatchObject({ horizontal: true, aligned: true });
      expect(geometry.overflow).toBeLessThanOrEqual(1);
    }
    await page.locator('[data-view="grid"]').click();
    await expect(page.locator('#products-grid')).not.toHaveClass(/list-view/);
    await expect(page.locator('[data-view="grid"]')).toHaveAttribute('aria-pressed', 'true');
  }
});

test('product purchase and close actions stay reachable while details scroll', async ({ page }) => {
  await stubRemoteProductMedia(page);
  await openGeneratedStore(page, 'market');
  const consent = page.locator('[data-analytics-consent="reject"]');
  if (await consent.isVisible()) await consent.click();
  await page.locator('.view-product-btn').first().click();
  await expect(page.locator('#product-detail-sheet')).toHaveClass(/active/);
  await expect(page.locator('[data-quantity-change="decrease"]')).toBeDisabled();
  await page.locator('[data-quantity-change="increase"]').click();
  await expect(page.locator('#sheet-qty')).toHaveText('2');
  await expect(page.locator('[data-quantity-change="decrease"]')).toBeEnabled();
  for (const viewport of [...viewports, { width: 1024, height: 720 }]) {
    await page.setViewportSize(viewport);
    for (const scrollToEnd of [false, true]) {
      await page.locator('.sheet-scroll-body').evaluate((element, end) => {
        element.scrollTop = end ? element.scrollHeight : 0;
      }, scrollToEnd);
      await expect.poll(() => page.locator('#sheet-add-btn, .sheet-close-btn').evaluateAll(buttons => buttons.every(button => {
        const rect = button.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
          && rect.width >= 44 && rect.height >= 44 && button.contains(target);
      }))).toBe(true);
    }
  }
  await page.locator('#sheet-add-btn').click();
  await expect(page.locator('#product-detail-sheet')).not.toHaveClass(/active/);
  await expect(page.locator('#cart-count')).toHaveText('2');
});

test('store identity stays readable and inert when the optional sanitizer CDN is unavailable', async ({ page }) => {
  await stubRemoteProductMedia(page);
  await page.route('**/dompurify/**', route => route.abort());
  const fixture = createFixture('editorial');
  fixture.store.industry = '<img id="merchant-markup-injected" src=x onerror="alert(1)">';
  fixture.store.phone = '525512345678';
  fixture.store.businessHours = '10:00 – 19:00';
  await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
  await page.evaluate(value => sessionStorage.setItem('aiGeneratedStore', JSON.stringify(value)), fixture);
  await page.goto('/store.html?demo=ai-generated', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await expect(page.locator('.business-details .business-info')).toHaveCount(2);
  await expect(page.locator('.business-hours span')).toHaveText(fixture.store.businessHours);
  await expect(page.locator('.business-info:not(.business-hours) span')).toHaveText(fixture.store.industry);
  await expect(page.locator('#merchant-markup-injected')).toHaveCount(0);
  // AI demo previews deliberately discard contact details. Restore this
  // fixture's phone locally to also exercise the optional payment badges.
  await page.evaluate(phone => {
    window.storeData.phone = phone;
    window.renderStore();
  }, fixture.store.phone);
  await expect(page.locator('.store-integrations .integration-badge')).toHaveCount(2);
  await page.evaluate(() => {
    window.storeData.industry = '';
    window.storeData.businessHours = '';
    window.storeData.phone = '';
    window.renderStore();
  });
  await expect(page.locator('.business-details, .store-integrations')).toHaveCount(0);
});

test('stalled product media keeps a useful fallback without blocking post-render features', async ({ page }) => {
  const stalledImageRoutes = [];
  await page.addInitScript(() => {
    localStorage.setItem('ministore:cart:demo:restaurant', JSON.stringify([{
      id: 'demo-tacos',
      name: 'Tacos al Pastor',
      price: 89,
      quantity: 2
    }]));
  });
  await page.route('https://images.unsplash.com/**', (route) => {
    stalledImageRoutes.push(route);
  });

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('store-pending'));

    const heroFallback = page.locator('.store-hero-product-media [data-product-media-fallback]');
    await expect(heroFallback).toBeVisible();
    await expect(heroFallback).toContainText('Tacos al Pastor');
    await expect(page.locator('.store-hero-product-media img[data-store-product-photo]'))
      .toHaveAttribute('aria-hidden', 'true');

    await expect.poll(() => page.evaluate(() => (
      [...document.styleSheets]
        .map((sheet) => sheet.href ? new URL(sheet.href).pathname : '')
        .filter((href) => /css\/store\/(enhancements|footer|chatbot)\.css$/.test(href))
        .length
      ))).toBe(3);

    await page.locator('#mobile-chat-nav').click();
    await expect(page.locator('.chatbot-panel')).toHaveClass(/open/);
    await expect(page.locator('.chatbot-input input')).toBeFocused();
    await page.locator('.chatbot-close').click();

    await page.locator('.product-card:visible').first().click({ position: { x: 12, y: 12 } });
    await expect(page.locator('#product-detail-sheet')).toHaveClass(/active/);
    await expect(page.locator('#product-detail-sheet')).toHaveAttribute('aria-hidden', 'false');
    await page.keyboard.press('Escape');

    await expect.poll(() => page.evaluate(() => typeof window.openCart)).toBe('function');
    await expect(page.locator('#cart-count')).toHaveText('2');
    await page.locator('#cart-icon:visible, #sticky-cart-bar:visible, [data-nav="cart"]:visible').first().click();
    await expect(page.locator('#cart-modal')).toBeVisible();
    await expect(page.locator('#cart-items')).toContainText('Tacos al Pastor');
  } finally {
    await Promise.allSettled(stalledImageRoutes.map((route) => route.abort()));
  }
});

for (const asset of [
  { name: 'stylesheet', path: 'css/store/chatbot.css', selector: 'link[href*="css/store/chatbot.css"]' },
  { name: 'script', path: 'js/store-chatbot.js', selector: 'script[src*="js/store-chatbot.js"]' }
]) {
  test(`mobile Help retries after a transient chatbot ${asset.name} failure`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      window.requestIdleCallback = callback => window.setTimeout(callback, 60_000);
    });
    await stubRemoteProductMedia(page);
    let attempts = 0;
    await page.route(url => url.pathname === `/${asset.path}`, async route => {
      attempts += 1;
      if (attempts === 1) await route.abort('failed');
      else await route.continue();
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.body.classList.contains('store-pending'));

    await page.locator('#mobile-chat-nav').click();
    await expect.poll(() => attempts).toBe(1);
    await expect(page.locator(asset.selector)).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector('.chatbot-panel')?.classList.contains('open') || false)).toBe(false);

    await page.locator('#mobile-chat-nav').click();
    await expect.poll(() => attempts).toBe(2);
    await expect(page.locator('.chatbot-panel')).toHaveClass(/open/);
    await expect(page.locator('.chatbot-input input')).toBeFocused();
  });
}

test('mobile catalog controls stay sticky, readable, and clear of floating actions', async ({ page }) => {
  await stubRemoteProductMedia(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await expect(page.locator('#mobile-chat-nav')).toBeVisible();

  const toolbar = await page.locator('#view-toggle-container').boundingBox();
  const catalogControls = await page.locator('.catalog-controls').boundingBox();
  const sort = await page.locator('#product-sort').boundingBox();
  const stock = await page.locator('.stock-filter').boundingBox();
  expect(toolbar).toBeTruthy();
  expect(catalogControls).toBeTruthy();
  expect(sort.width).toBeGreaterThanOrEqual(140);
  expect(toolbar.height).toBeLessThanOrEqual(140);
  expect(Math.abs(sort.y - stock.y)).toBeLessThanOrEqual(1);
  expect(catalogControls.x).toBeGreaterThanOrEqual(toolbar.x - 1);
  expect(catalogControls.x + catalogControls.width).toBeLessThanOrEqual(toolbar.x + toolbar.width + 1);

  const computedLayout = await page.evaluate(() => ({
    htmlOverflow: getComputedStyle(document.documentElement).overflowX,
    bodyOverflow: getComputedStyle(document.body).overflowX,
    searchPosition: getComputedStyle(document.querySelector('#search-container')).position
  }));
  expect(computedLayout).toEqual({
    htmlOverflow: 'clip',
    bodyOverflow: 'clip',
    searchPosition: 'static'
  });

  await page.evaluate(() => window.scrollTo(0, 1100));
  await page.waitForTimeout(100);
  const geometry = await page.evaluate(() => {
    const rect = selector => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    };
    const chatTrigger = document.querySelector('#mobile-chat-nav');
    const mobileNav = document.querySelector('#mobile-bottom-nav');
    const triggerBox = chatTrigger.getBoundingClientRect();
    const navBox = mobileNav.getBoundingClientRect();
    return {
      categories: rect('#categories-section'),
      theme: rect('#store-theme-toggle'),
      language: rect('#store-language-toggle'),
      chatInNav: chatTrigger.parentElement === mobileNav &&
        triggerBox.left >= navBox.left && triggerBox.right <= navBox.right &&
        triggerBox.top >= navBox.top && triggerBox.bottom <= navBox.bottom,
      navLabelsFit: [...mobileNav.querySelectorAll('.mobile-nav-item > span:not(.nav-cart-badge)')]
        .every(label => label.scrollWidth <= label.clientWidth + 1)
    };
  });
  expect(geometry.categories.top).toBeGreaterThanOrEqual(0);
  expect(geometry.categories.top).toBeLessThanOrEqual(12);
  expect(geometry.theme.bottom).toBeLessThanOrEqual(0);
  expect(geometry.language.bottom).toBeLessThanOrEqual(0);
  expect(geometry.chatInNav).toBe(true);
  expect(geometry.navLabelsFit).toBe(true);

  await page.locator('#mobile-chat-nav').click();
  await expect(page.locator('.chatbot-panel')).toHaveClass(/open/);
  await expect(page.locator('.chatbot-panel')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('.chatbot-fab')).toHaveCSS('display', 'none');
  await expect(page.locator('.chatbot-input input')).toBeFocused();
  await page.locator('.chatbot-close').click();

  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/store.html?demo=restaurant&lang=pt', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  const narrowControls = await page.evaluate(() => {
    const box = selector => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return { width: rect.width, height: rect.height, y: rect.y };
    };
    return {
      controls: box('.catalog-controls'),
      sort: box('#product-sort'),
      stock: box('.stock-filter'),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      navLabelsFit: [...document.querySelectorAll('#mobile-bottom-nav .mobile-nav-item > span:not(.nav-cart-badge)')]
        .every(label => label.scrollWidth <= label.clientWidth + 1)
    };
  });
  expect(narrowControls.sort.width).toBeGreaterThanOrEqual(narrowControls.controls.width - 1);
  expect(narrowControls.stock.y).toBeGreaterThanOrEqual(narrowControls.sort.y + narrowControls.sort.height);
  expect(narrowControls.overflow).toBeLessThanOrEqual(1);
  expect(narrowControls.navLabelsFit).toBe(true);
});

test('custom section order moves testimonials and footer in the real flex flow', async ({ page }) => {
  await stubRemoteProductMedia(page);
  const fixture = createFixture('showcase');
  fixture.store.testimonials = [{ quote: 'Una experiencia excelente.', name: 'Cliente MiniTienda', rating: 5 }];
  fixture.store.designSettings.reviewsEnabled = true;
  fixture.store.designSettings.sectionOrder = [
    'footer', 'testimonials', 'hero', 'categories', 'featured', 'catalog', 'trust', 'announcement'
  ];

  await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
  await page.evaluate((storeFixture) => {
    localStorage.clear();
    sessionStorage.setItem('aiGeneratedStore', JSON.stringify(storeFixture));
  }, fixture);
  await page.goto('/store.html?demo=ai-generated', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await expect(page.locator('#testimonials-section')).toBeVisible();
  await page.locator('#track-order-footer-link').click();
  await expect(page.locator('#order-tracking-section')).toBeVisible();

  const sectionFlow = await page.evaluate(() => {
    const container = document.querySelector('.store-container');
    const nodes = ['.store-footer', '#testimonials-section', '.store-header', '#order-tracking-section']
      .map(selector => document.querySelector(selector));
    return {
      shareParent: nodes.every(node => node?.parentElement === container),
      orders: nodes.map(node => Number(getComputedStyle(node).order)),
      tops: nodes.map(node => node.getBoundingClientRect().top)
    };
  });
  expect(sectionFlow.shareParent).toBe(true);
  expect(sectionFlow.orders).toEqual([0, 10, 20, 90]);
  expect(sectionFlow.tops[0]).toBeLessThan(sectionFlow.tops[1]);
  expect(sectionFlow.tops[1]).toBeLessThan(sectionFlow.tops[2]);
  expect(sectionFlow.tops[2]).toBeLessThan(sectionFlow.tops[3]);
});

test('representative dark, reduced-motion, forced-color, and localized storefronts stay operable', async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  for (const locale of ['es', 'en', 'pt']) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width: 390, height: 844 },
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      forcedColors: locale === 'pt' ? 'active' : 'none',
      serviceWorkers: 'block'
    });
    try {
      const page = await context.newPage();
      await stubRemoteProductMedia(page);
      await page.goto(`/store.html?demo=restaurant&lang=${locale}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
      await expect(page.locator('html')).toHaveAttribute('lang', locale === 'pt' ? /pt-BR/ : new RegExp(locale));
      await expect(page.locator('#store-name')).toBeVisible();
      await expect.poll(() => page.evaluate(() => (
        document.documentElement.scrollWidth - document.documentElement.clientWidth
      ))).toBeLessThanOrEqual(1);
      await expectNoBlockingAxeViolations(page, { forcedColors: locale === 'pt' });
    } finally {
      await context.close();
    }
  }
});
