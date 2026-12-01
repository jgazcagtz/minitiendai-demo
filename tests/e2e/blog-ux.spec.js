import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { BLOG_POSTS, GROCERY_ROUTES, HARDWARE_ROUTES, HELP_ROUTES } from '../../api/lib/blog-content.js';

test.use({ trace: 'off', video: 'off' });

const blogLocales = [
  { code: 'es', route: '/blog/', articlePrefix: '/blog/', htmlLang: 'es-MX' },
  { code: 'en', route: '/en/blog/', articlePrefix: '/en/blog/', htmlLang: 'en' },
  { code: 'pt', route: '/pt/blog/', articlePrefix: '/pt/blog/', htmlLang: 'pt-BR' }
];

async function expectNoHorizontalOverflow(page) {
  const geometry = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth
  }));
  expect(geometry.page).toBeLessThanOrEqual(geometry.viewport + 1);
}

for (const locale of blogLocales) {
  test(`${locale.code} blog hub and article expose complete localized content`, async ({ page }) => {
    await page.goto(locale.route, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);
    await expect(page.locator('.blog-card')).toHaveCount(BLOG_POSTS.length);
    await expect(page.locator(`link[rel="canonical"]`)).toHaveAttribute('href', new RegExp(`${locale.route}$`));
    await expect(page.locator('link[rel="alternate"]')).toHaveCount(4);
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', { es: 'es_MX', en: 'en_US', pt: 'pt_BR' }[locale.code]);

    const firstArticle = page.locator('.blog-card h2 a').first();
    const articlePath = await firstArticle.getAttribute('href');
    expect(articlePath).toMatch(new RegExp(`^${locale.articlePrefix}`));
    await firstArticle.click();

    await expect(page).toHaveURL(new RegExp(`${articlePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(page.locator('h1')).toHaveCount(1);
    expect(await page.locator('.blog-article-section').count()).toBeGreaterThanOrEqual(6);
    expect(await page.locator('.blog-faq details').count()).toBeGreaterThanOrEqual(3);
    await expect(page.locator('.blog-related-grid article')).toHaveCount(2);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
    await expectNoHorizontalOverflow(page);

    if (locale.code === 'en') {
      const results = await new AxeBuilder({ page }).include('main').analyze();
      const serious = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
      expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
    }
  });
}

for (const locale of blogLocales) {
  test(`${locale.code} hardware solution links to its localized guide and creation template`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(HARDWARE_ROUTES[locale.code]);
    await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://minitiendai.com${HARDWARE_ROUTES[locale.code]}`);
    await expect(page.locator('link[rel="alternate"]')).toHaveCount(4);
    await expect(page.locator('[data-growth-cta]').first()).toHaveAttribute('href', /topic=hardware.*template=hardware.*method=template/);
    await expectNoHorizontalOverflow(page);
    const guide = page.locator(`a[href^="${locale.articlePrefix}"]`).first();
    await guide.click();
    await expect(page.locator('.blog-article-section').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
}

test('localized blog hubs and articles remain usable on a narrow phone', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 568 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block'
  });
  try {
    const page = await context.newPage();
    for (const locale of blogLocales) {
      await page.goto(locale.route, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.blog-card')).toHaveCount(BLOG_POSTS.length);
      await expectNoHorizontalOverflow(page);
      await page.locator('.blog-card h2 a').first().click();
      await expect(page.locator('.blog-article-section').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  } finally {
    await context.close();
  }
});

for (const locale of blogLocales) {
  test(`${locale.code} grocery solution and help are crawlable and contextual`, async ({ page }) => {
    await page.goto(GROCERY_ROUTES[locale.code]);
    await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://minitiendai.com${GROCERY_ROUTES[locale.code]}`);
    const cta = page.locator('[data-growth-cta]').first();
    await expect(cta).toHaveAttribute('data-template', 'grocery');
    await expect(cta).toHaveAttribute('href', /topic=grocery.*template=grocery/);
    await page.locator('[data-margin-field="price"]').fill('200');
    await expect(page.locator('[data-margin-contribution]')).toHaveText(locale.code === 'en' ? '134.00' : '134,00');
    await page.locator('[data-margin-field="price"]').fill('');
    await expect(page.locator('[data-margin-error]')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.goto(HELP_ROUTES[locale.code]);
    await expect(page.locator('html')).toHaveAttribute('lang', locale.htmlLang);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://minitiendai.com${HELP_ROUTES[locale.code]}`);
    await expect(page.locator('link[rel="alternate"]')).toHaveCount(4);
  });
}
