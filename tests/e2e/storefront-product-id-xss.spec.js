import { test, expect } from '@playwright/test';

test.use({ trace: 'off', video: 'off' });

const maliciousProductId =
  'evil"><img id="product-id-xss-injected" src=x onerror="window.__productIdXss += 1"><button data-reopen="';
const normalProductId = 'normal-product-123';

const fixture = {
  store: {
    name: 'Product ID security fixture',
    description: 'Storefront fixture for document ID rendering.',
    phone: '+525512345678',
    industry: 'Retail',
    theme: 'modern',
    designPreset: 'essentials',
    designVersion: 3,
    currency: 'MXN',
    defaultLocale: 'es',
    enabledLocales: ['es'],
    designSettings: {
      layoutId: 'market',
      hiddenSections: [],
      sectionOrder: ['announcement', 'hero', 'categories', 'featured', 'catalog', 'trust', 'testimonials', 'footer']
    }
  },
  categories: [{ id: 'catalog', name: 'Catalog' }],
  products: [
    {
      id: maliciousProductId,
      name: 'Hostile document ID',
      description: 'The identifier must remain data.',
      price: 999,
      categoryId: 'catalog',
      stock: 10,
      available: true
    },
    {
      id: normalProductId,
      name: 'Normal document ID',
      description: 'Control product.',
      price: 100,
      categoryId: 'catalog',
      stock: 10,
      available: true
    }
  ]
};

async function openFixture(page) {
  await page.addInitScript(() => {
    window.__productIdXss = 0;
  });
  await page.goto('/store.html?demo=restaurant', { waitUntil: 'domcontentloaded' });
  await page.evaluate((storeFixture) => {
    localStorage.clear();
    sessionStorage.setItem('aiGeneratedStore', JSON.stringify(storeFixture));
  }, fixture);
  await page.goto('/store.html?demo=ai-generated', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.body.classList.contains('store-pending'));
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('.featured-card')).toHaveCount(2);
}

test('quote and markup product IDs remain inert in catalog and featured controls', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await openFixture(page);

  const catalogCard = page.locator('.product-card').filter({ hasText: 'Hostile document ID' });
  const catalogControls = catalogCard.locator('[data-product-id]');
  expect(await catalogControls.count()).toBeGreaterThanOrEqual(2);
  for (const control of await catalogControls.all()) {
    await expect(control).toHaveAttribute('data-product-id', maliciousProductId);
  }

  const featuredCard = page.locator('.featured-card').filter({ hasText: 'Hostile document ID' });
  await expect(featuredCard.locator('.quick-add-btn')).toHaveAttribute('data-product-id', maliciousProductId);

  await expect(page.locator('#product-id-xss-injected')).toHaveCount(0);
  await expect(
    page.locator('.product-card [onerror], .product-card [onload], .featured-card [onerror], .featured-card [onload]')
  ).toHaveCount(0);
  expect(await page.evaluate(() => window.__productIdXss)).toBe(0);
  expect(pageErrors).toEqual([]);
});

test('quote-bearing and normal product IDs remain cart-operable', async ({ page }) => {
  await openFixture(page);

  const hostileAdd = page
    .locator('.product-card')
    .filter({ hasText: 'Hostile document ID' })
    .locator('.add-to-cart-btn');
  await hostileAdd.click();
  await expect(page.locator('#cart-count')).toHaveText('1');

  const hostileFeaturedAdd = page
    .locator('.featured-card')
    .filter({ hasText: 'Hostile document ID' })
    .locator('.quick-add-btn');
  await hostileFeaturedAdd.click();
  await expect(page.locator('#cart-count')).toHaveText('2');

  const normalFeaturedAdd = page
    .locator('.featured-card')
    .filter({ hasText: 'Normal document ID' })
    .locator('.quick-add-btn');
  await expect(normalFeaturedAdd).toHaveAttribute('data-product-id', normalProductId);
  await normalFeaturedAdd.click();
  await expect(page.locator('#cart-count')).toHaveText('3');
});
