import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { normalizeSuggestedPrice } from '../api/ai-products.js';
import { STORE_SCHEMA } from '../api/lib/prompts.js';
import { sanitizeStoreMerchandising } from '../api/lib/store-merchandising.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

describe('AI product and SEO dashboard contract', () => {
  it('preserves legacy SEO aliases when loading settings and saves canonical metadata only', () => {
    const dashboard = readRepoFile('js/dashboard.js');
    const business = readRepoFile('js/dashboard-business.js');
    const helpers = dashboard.slice(dashboard.indexOf('function collectStoreSeoData('), dashboard.indexOf('async function getDashboardIdToken('));
    const settingsStart = business.indexOf('const seo = currentStore.seo || {};');
    const settingsLoader = business.slice(settingsStart, business.indexOf('// Handle business hours field', settingsStart));
    for (const seo of [
      { title: 'Título anterior', description: 'Descripción anterior' },
      { seoTitle: 'Título de IA anterior', description: 'Descripción anterior' },
      { metaTitle: 'Título canónico', metaDescription: 'Descripción canónica', title: 'Anterior', description: 'Anterior' }
    ]) {
      for (const loader of ['settings', 'suggestion']) {
        const fields = new Map();
        const form = { querySelector: selector => {
          if (!fields.has(selector)) fields.set(selector, { value: '' });
          return fields.get(selector);
        } };
        const context = vm.createContext({ form, currentStore: { seo }, input: seo, window: {}, document: { getElementById: () => form } });
        vm.runInContext(helpers, context);
        vm.runInContext(loader === 'settings' ? settingsLoader : 'applyStoreSeoData(input)', context);
        const saved = vm.runInContext('collectStoreSeoData(form)', context);
        expect(saved).toMatchObject({ metaTitle: seo.metaTitle || seo.seoTitle || seo.title, metaDescription: seo.metaDescription || seo.description });
        expect(saved.title).toBeUndefined();
        expect(saved.seoTitle).toBeUndefined();
        expect(saved.description).toBeUndefined();
      }
    }
  });

  it('normalizes AI product price suggestions to a range object', () => {
    expect(normalizeSuggestedPrice(120)).toEqual({ min: 120, max: 120, currency: 'MXN' });
    expect(normalizeSuggestedPrice({ min: 180, max: 120, currency: 'mxn' })).toEqual({
      min: 120,
      max: 180,
      currency: 'MXN'
    });
    expect(normalizeSuggestedPrice({ min: -1, max: 20 })).toBeNull();
  });

  it('wires product AI controls and persistence fields into the dashboard', () => {
    const dashboard = readRepoFile('dashboard.html');
    const productsJs = readRepoFile('js/dashboard-products.js');

    expect(dashboard).toContain('id="product-ai-generate"');
    expect(dashboard).toContain('id="product-ai-enhance"');
    expect(dashboard).toContain('id="product-short-description"');
    expect(dashboard).toContain('id="product-seo-keywords"');
    expect(dashboard).toContain('id="product-ai-use-price"');
    expect(productsJs).toContain("fetch('/api/ai-products'");
    expect(productsJs).toContain('shortDescription: shortDescription');
    expect(productsJs).toContain('seoKeywords: seoKeywordsRaw');
    expect(productsJs).toContain('aiSuggestedPrice');
  });

  it('grounds StoreCraft AI generation in the merchant brief instead of platform copy', () => {
    const dashboard = readRepoFile('dashboard.html');
    const assistant = readRepoFile('js/ai-assistant.js');
    const generator = readRepoFile('api/generate-store.js');
    const business = readRepoFile('js/dashboard-business.js');
    const tutorialCss = readRepoFile('css/dashboard/tutorial.css');

    expect(dashboard).toContain('id="creation-ai-brief-card"');
    expect(dashboard).toContain('maxlength="1800"');
    expect(assistant).toContain('AI_PROMPT_UI_MAX_LENGTH = 1800');
    expect(assistant).toContain('Usa solamente la información del negocio del usuario');
    expect(assistant).toContain('context = window.aiGenerationData || {}');
    expect(assistant).toContain('generationContext, generationUser.uid');
    expect(generator).toContain('Do not answer about MiniTiendAI or the platform');
    expect(generator).toContain('No respondas sobre MiniTiendAI ni sobre la plataforma');
    expect(business).toContain('function updateCreationBriefPreview');
    expect(tutorialCss).toContain('.creation-ai-brief-card');
  });

  it('wires the store SEO optimizer into settings without replacing public description', () => {
    const dashboard = readRepoFile('dashboard.html');
    const dashboardJs = readRepoFile('js/dashboard.js');
    const businessJs = readRepoFile('js/dashboard-business.js');

    expect(dashboard).toContain('id="store-seo-generate"');
    expect(dashboard).toContain('id="store-seo-title"');
    expect(dashboard).toContain('id="store-seo-description"');
    expect(dashboardJs).toContain("fetch('/api/ai-seo'");
    expect(dashboardJs).toContain('storeData.seo = collectStoreSeoData(form)');
    expect(dashboardJs).not.toContain("form.querySelector('#store-description').value = data.metaDescription");
    expect(businessJs).toContain("const seo = currentStore.seo || {}");
  });

  it('keeps logout independent from asynchronous dashboard data loading', () => {
    const dashboard = readRepoFile('dashboard.html');
    const dashboardJs = readRepoFile('js/dashboard.js');

    // ui-audit 2026-10-17 Phase 1: delegated data-action instead of inline onclick.
    expect(dashboard).toContain('id="logout-btn" data-action="logout" data-prevent="1"');
    expect(dashboardJs).not.toContain("logoutBtn.addEventListener('click'");
    expect(dashboardJs).not.toContain("textContent.toLowerCase().includes('cerrar sesi");
  });
});

describe('generated storefront merchandising contract', () => {
  it('allows and sanitizes optional merchandising in generated stores', () => {
    const merchandisingSchema = STORE_SCHEMA.schema.properties.store.properties.merchandising;
    expect(merchandisingSchema.properties).toHaveProperty('heroHeadline');
    expect(merchandisingSchema.properties).toHaveProperty('featuredProductNames');

    expect(sanitizeStoreMerchandising({
      heroHeadline: '  Oferta especial  ',
      trustBadges: ['Pago seguro', '', 'Entrega local'],
      featuredProductNames: ['Cafe premium']
    })).toMatchObject({
      heroHeadline: 'Oferta especial',
      trustBadges: ['Pago seguro', 'Entrega local'],
      featuredProductNames: ['Cafe premium']
    });
  });

  it('renders merchandising and short descriptions on storefronts', () => {
    const storeRender = readRepoFile('js/store-render.js');
    const storeJs = readRepoFile('js/store.js');

    expect(storeRender).toContain('function renderStoreMerchandising');
    expect(storeRender).toContain("document.getElementById('announcement-section')");
    expect(storeRender).toContain('product.shortDescription || product.description');
    expect(storeRender).toContain('seo.metaDescription || window.storeData.description');
    expect(storeJs).toContain('featuredProductNames');
  });

  it('initializes storefront search as soon as products render and preserves filtered counts', () => {
    const storeJs = readRepoFile('js/store.js');
    const storeSearchJs = readRepoFile('js/store-search.js');

    expect(storeJs).toContain("window.addEventListener('products-loaded', (event) => {");
    expect(storeJs).toContain("typeof window.initPremiumFeatures === 'function'");
    expect(storeJs).toContain("typeof window.updateProductsCount === 'function'");
    expect(storeJs).toContain('window.updateProductsCount(event?.detail?.count)');
    const initBody = storeSearchJs.match(/function initPremiumFeatures\(\) \{([\s\S]*?)\n\}/)?.[1] || '';
    expect(initBody).not.toContain('updateProductsCount');
  });
});

describe('responsive dashboard and cache contract', () => {
  it('exposes a mobile More switcher for non-primary dashboard sections', () => {
    const dashboard = readRepoFile('dashboard.html');
    const dashboardJs = readRepoFile('js/dashboard.js');
    const mobileCss = readRepoFile('css/dashboard/mobile-nav.css');

    expect(dashboard).toContain('id="mobile-more-nav"');
    expect(dashboard).toContain('id="mobile-section-switcher"');
    for (const section of ['categories', 'reviews', 'store', 'import', 'deploy', 'analytics', 'marketing', 'support']) {
      expect(dashboard).toContain(`data-mobile-section="${section}"`);
    }
    expect(dashboardJs).toContain("sectionName === 'more'");
    expect(mobileCss).toContain('.mobile-section-switcher-grid');
  });

  it('keeps mobile storefront footer and tracking after commerce content', () => {
    const storeMobileCss = readRepoFile('css/store/mobile.css');

    expect(storeMobileCss).toMatch(/\.store-search-container\s*{\s*order: 3;/);
    expect(storeMobileCss).toMatch(/\.categories-nav\s*{\s*order: 4;/);
    expect(storeMobileCss).toMatch(/\.featured-section\s*{\s*order: 5;/);
    expect(storeMobileCss).toMatch(/\.products-section\s*{\s*order: 7;/);
    expect(storeMobileCss).toMatch(/\.store-footer\s*{\s*order: 8;/);
    expect(storeMobileCss).toMatch(/#order-tracking-section\s*{\s*order: 90;/);
  });

  it('keeps the source worker cache versioned and bounds runtime caches', () => {
    const sw = readRepoFile('sw.js');
    expect(sw).toContain("CACHE_VERSION = 'prod-2026-11-20'");
    expect(sw).toContain('Promise.allSettled');
    expect(sw).toContain('MAX_STATIC_ENTRIES = PRECACHE.length + WARM_CACHE.length + 100');
    expect(sw).toContain('MAX_HTML_ENTRIES = 20');
    expect(sw).toContain('trimCache(cache, MAX_STATIC_ENTRIES)');
    expect(readRepoFile('scripts/build.mjs')).not.toContain('...jsAssets');
  });
});
