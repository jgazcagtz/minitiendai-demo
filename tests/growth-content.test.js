import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOG_POSTS, HARDWARE_ROUTES, blogPostPath, safeContentUrl, validateBlogPost } from '../api/lib/blog-content.js';
import { calculateContribution } from '../js/content-tools.js';
import { hardwareSolutionData, renderContentLinks, renderMarginWorksheet, renderSolutionLinks, renderStarterCta } from '../scripts/lib/render-growth-content.mjs';
import { renderLandingPage, renderStorePage } from '../api/lib/seo-content.js';

describe('editorial actions and safe content', () => {
  it('keeps contextual creation intent in ordinary links without JavaScript', () => {
    const html = renderStarterCta('pt', 'Criar', { topic: 'grocery', templateId: 'grocery', method: 'template' });
    expect(html).toContain('/pt/?topic=grocery&amp;template=grocery&amp;method=template&amp;storeType=store#main-content');
    expect(html).toContain('data-locale="pt"');
    expect(renderContentLinks([{ href: '/blog/', label: '<script>bad</script>' }])).not.toContain('<script>');
  });
  it('rejects executable URLs, remote images and truncated locale content', () => {
    for (const href of ['javascript:alert(1)', '//evil.example', 'data:text/html,bad', '/\\evil.example']) expect(() => safeContentUrl(href)).toThrow();
    expect(() => safeContentUrl('https://example.com/image.png', { image: true })).toThrow();
    const post = structuredClone(BLOG_POSTS[0]);
    post.translations.en.sections[0].links = [{ label: 'Bad', href: 'javascript:alert(1)' }];
    expect(() => validateBlogPost(post)).toThrow();
  });
  it('ships complete topic actions, bylines, sources and deliberate related guides in every locale', () => {
    expect(BLOG_POSTS.map((post) => post.id)).toEqual(expect.arrayContaining(['product-selection', 'grocery-online-orders']));
    for (const post of BLOG_POSTS) {
      expect(post.reviewedAt).toBeTruthy();
      expect(post.author.name).toBe('MiniTiendAI');
      expect(post.relatedIds).toHaveLength(2);
      for (const locale of ['es', 'en', 'pt']) {
        expect(post.translations[locale].answer).toBeTruthy();
        expect(post.translations[locale].sources.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('hardware acquisition journey', () => {
  it.each(['es', 'en', 'pt'])('connects the %s homepage, solution, guide and template without JavaScript', (locale) => {
    const post = BLOG_POSTS.find((article) => article.id === 'hardware-store-catalog');
    const solution = hardwareSolutionData(locale, blogPostPath(post, locale));
    const landing = renderLandingPage(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), locale);
    expect(landing).toContain(`href="${HARDWARE_ROUTES[locale]}"`);
    expect(renderSolutionLinks(locale)).toContain(`href="${HARDWARE_ROUTES[locale]}"`);
    expect(solution.canonicalPath).toBe(HARDWARE_ROUTES[locale]);
    expect(solution.schema.data.url).toBe(`https://minitiendai.com${HARDWARE_ROUTES[locale]}`);
    expect(solution.alternates.match(/hreflang=/g)).toHaveLength(4);
    for (const route of Object.values(HARDWARE_ROUTES)) expect(solution.alternates).toContain(`https://minitiendai.com${route}`);
    expect(solution.body.match(/<h1>/g)).toHaveLength(1);
    expect(solution.body).toContain(`href="${blogPostPath(post, locale)}"`);
    expect(solution.body).not.toContain('demo=hardware');
    expect(solution.body).toContain('topic=hardware&amp;template=hardware&amp;method=template');
    expect(post.translations[locale].sections.flatMap((section) => section.links || [])).toContainEqual(expect.objectContaining({ href: HARDWARE_ROUTES[locale] }));
  });
});

describe('order contribution worksheet', () => {
  const values = { price: 100, cost: 45, packaging: 5, delivery: 10, fee: 3 };
  it('subtracts all specified costs and distinguishes margin from markup', () => {
    expect(calculateContribution(values)).toEqual({ contribution: 37, marginPercent: 37 });
    const loss = calculateContribution({ ...values, cost: 110 });
    expect(loss.contribution).toBe(-28);
    expect(loss.marginPercent).toBeCloseTo(-28);
    expect(renderMarginWorksheet('en')).toContain('<noscript>');
  });
  it('rejects incomplete, zero-price, negative and non-finite values without hiding losses', () => {
    for (const patch of [{ price: '' }, { price: 0 }, { cost: -1 }, { fee: 101 }, { fee: NaN }, { price: Infinity }]) expect(calculateContribution({ ...values, ...patch })).toBeNull();
    expect(calculateContribution({ ...values, fee: 0 }).contribution).toBe(40);
  });
});

describe('public storefront HTML', () => {
  const template = readFileSync(new URL('../store.html', import.meta.url), 'utf8');
  const context = { storeId: 'shop', locale: 'pt', storeData: { publicationStatus: 'published', name: 'Base', defaultLocale: 'es', enabledLocales: ['es', 'pt'], translations: { pt: { name: 'Mercearia', description: 'Catálogo de bairro' } } }, products: [{ id: 'rice', name: 'Arroz', price: 20, stock: 0, translations: { pt: { name: 'Arroz integral' } } }] };
  it('renders localized product content and canonical before JavaScript, with one H1 and one schema', () => {
    const html = renderStorePage(template, context);
    expect(html).toContain('id="store-name">Mercearia</h1>');
    expect(html).toContain('Arroz integral');
    expect(html).toContain('href="https://minitiendai.com/tienda/shop?lang=pt"');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html.match(/type="application\/ld\+json"/g)).toHaveLength(1);
    expect(html).toContain('https://schema.org/OutOfStock');
    expect(html).not.toContain('<body class="store-pending">');
  });
  it.each([['es', 'Despensa', 'Categorías de productos'], ['en', 'Pantry', 'Product categories'], ['pt', 'Alimentos', 'Categorias de produtos']])('renders useful and safe %s category navigation before JavaScript', (locale, label, ariaLabel) => {
    const html = renderStorePage(template, {
      ...context, locale,
      storeData: { ...context.storeData, enabledLocales: ['es', 'en', 'pt'], translations: { ...context.storeData.translations, en: { name: 'Grocery' } } },
      products: context.products.map((product) => ({ ...product, categoryId: 'pantry' })),
      categories: [
        { id: 'pantry', name: 'Despensa', translations: { en: { name: 'Pantry' }, pt: { name: 'Alimentos' } }, pendingTranslations: { en: { name: 'private-category-marker' } } },
        { id: 'empty', name: '<img src=x onerror=alert(1)>' }
      ]
    });
    const nav = html.match(/<nav\b[^>]*id="categories-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0];
    expect(nav).toContain(`aria-label="${ariaLabel}"`);
    expect(nav).toContain(`href="#product-rice">${label}</a>`);
    expect(html).toContain('id="product-rice"');
    expect(html).toContain(`<p class="product-category">${label}</p>`);
    expect(nav).toContain('<span class="category-label" data-store-ssr-category>&lt;img');
    expect(nav).not.toContain('<button');
    expect(nav).not.toContain('role="tablist"');
    expect(nav).not.toContain('<img src=x');
    expect(html).not.toContain('private-category-marker');
    expect(html).toMatch(/id="products-grid" role="region" aria-label="[^"]+"/);
  });
  it('does not expose draft body data and escapes malicious public text', () => {
    const draft = renderStorePage(template, { ...context, storeData: { ...context.storeData, publicationStatus: 'draft' } });
    expect(draft).not.toContain('Arroz integral');
    expect(draft).toContain('noindex, nofollow');
    const html = renderStorePage(template, { ...context, products: [{ id: 'unsafe', name: '</script><script>alert(1)</script>', price: 0 }] });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('omits private metadata and refuses pending or unsupported locale content', () => {
    const privateFields = {
      acquisition: { topic: 'private-acquisition-marker' },
      pendingTranslations: { en: { name: 'private-pending-marker' } },
      translationSourceHashes: { name: 'private-hash-marker' },
      firstPublication: { actor: 'private-publisher-marker' }
    };
    const html = renderStorePage(template, {
      ...context,
      locale: 'en',
      storeData: { ...context.storeData, ...privateFields, enabledLocales: ['es', 'pt', 'en'] },
      products: context.products.map((product) => ({ ...product, ...privateFields }))
    });
    for (const marker of ['private-acquisition-marker', 'private-pending-marker', 'private-hash-marker', 'private-publisher-marker']) expect(html).not.toContain(marker);
    expect(html).toContain('id="store-name">Base</h1>');
    expect(html).toContain('rel="canonical" href="https://minitiendai.com/tienda/shop"');
    expect(html).not.toContain('hreflang="en"');
    expect(html).not.toContain('&lang=en');
  });
});
