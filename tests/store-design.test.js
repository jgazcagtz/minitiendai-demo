import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  DESIGN_PRESET_IDS,
  DESIGN_VERSION,
  LAYOUT_BY_PRESET,
  LAYOUT_IDS,
  LAYOUT_FAMILY_BY_PRESET,
  LAYOUT_FAMILY_IDS,
  THEME_VARS,
  THEME_IDS,
  applyStoreDesignFields,
  getLayoutFamily,
  inferTheme,
  normalizeDesignSettings,
  normalizeLayoutId,
  normalizeStoreDesign,
  normalizeTheme
} from '../api/lib/store-design.js';
import { STORE_SCHEMA, generateStorePrompt } from '../api/lib/prompts.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function loadStoreMedia() {
  const escapeHtml = value => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
  const window = {
    escapeHtml,
    location: { href: 'https://minitiendai.com/store.html' }
  };
  const document = {
    addEventListener: () => {},
    createElement: () => ({ textContent: '', innerHTML: '' })
  };
  vm.runInNewContext(readRepoFile('js/store-media.js'), { document, URL, window });
  return window.StoreMedia;
}

function selectValues(html, id) {
  const match = new RegExp(`<select[^>]*id="${id}"[\\s\\S]*?</select>`).exec(html);
  expect(match, `Missing select #${id}`).toBeTruthy();
  return [...match[0].matchAll(/<option value="([^"]*)">/g)].map(option => option[1]);
}

function literalValues(source, key) {
  return [...source.matchAll(new RegExp(`${key}:\\s*'([^']+)'`, 'g'))].map(match => match[1]);
}

function cssToken(source, name) {
  const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(source);
  expect(match, `Missing CSS token ${name}`).toBeTruthy();
  return match[1];
}

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)
    .map(value => parseInt(value, 16) / 255)
    .map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

describe('store design registry', () => {
  it('normalizes legacy and invalid theme values', () => {
    expect(normalizeTheme('blue')).toBe('modern');
    expect(normalizeTheme('green')).toBe('dark');
    expect(normalizeTheme('chartreuse')).toBe('red');
  });

  it('resolves Auto theme, preset, and layout from the same business context', () => {
    const restaurantContext = { storeType: 'menu', industry: 'Gastronomía' };
    const fashionContext = { storeType: 'store', industry: 'Moda y accesorios' };

    expect(inferTheme(restaurantContext)).toBe('orange');
    expect(normalizeStoreDesign({ theme: '', designPreset: '', designSettings: {} }, restaurantContext)).toMatchObject({
      theme: 'orange',
      designPreset: 'fresh',
      designSettings: expect.objectContaining({ layoutId: 'menu' })
    });
    expect(normalizeStoreDesign({ theme: '', designPreset: '', designSettings: {} }, fashionContext)).toMatchObject({
      theme: 'pink',
      designPreset: 'boutique',
      designSettings: expect.objectContaining({ layoutId: 'editorial' })
    });
    expect(normalizeDesignSettings({}, '', restaurantContext).layoutId).toBe('menu');
  });

  it('infers presets and stamps the current design version', () => {
    expect(normalizeStoreDesign({ theme: 'blue', industry: 'Moda' })).toMatchObject({
      theme: 'modern',
      designPreset: 'boutique',
      designVersion: DESIGN_VERSION
    });

    const generated = { theme: 'space', designPreset: 'future', industry: 'Tecnologia' };
    applyStoreDesignFields(generated);
    expect(generated).toMatchObject({
      theme: 'red',
      designPreset: 'tech',
      designVersion: DESIGN_VERSION
    });
  });

  it('maps every persisted preset to a storefront layout family', () => {
    expect(LAYOUT_IDS).toEqual(['market', 'editorial', 'menu', 'catalog', 'showcase']);
    expect(LAYOUT_FAMILY_IDS).toEqual(LAYOUT_IDS);
    expect(LAYOUT_BY_PRESET).toEqual(LAYOUT_FAMILY_BY_PRESET);
    expect(LAYOUT_FAMILY_BY_PRESET).toMatchObject({
      essentials: 'market',
      playful: 'market',
      boutique: 'editorial',
      fresh: 'menu',
      catalog: 'catalog',
      tech: 'catalog',
      premium: 'showcase',
      wellness: 'showcase',
      abarrotes: 'market'
    });
    expect(DESIGN_PRESET_IDS.map(preset => getLayoutFamily(preset))).toEqual([
      'market',
      'editorial',
      'catalog',
      'menu',
      'showcase',
      'market',
      'catalog',
      'showcase',
          'market'
    ]);
  });

  it('migrates v1/v2 layout and section keys without mutating mandatory sections', () => {
    const normalized = normalizeStoreDesign({
      designVersion: 2,
      designPreset: 'fresh',
      designSettings: {
        layoutFamily: 'lively',
        sectionOrder: ['products', 'hero', 'reviews'],
        hiddenSections: ['products', 'reviews', 'hero']
      }
    });

    expect(normalized.designVersion).toBe(3);
    expect(normalized.designSettings.layoutId).toBe('menu');
    expect(normalized.designSettings.sectionOrder.slice(0, 3)).toEqual(['catalog', 'hero', 'testimonials']);
    expect(normalized.designSettings.hiddenSections).toEqual(['testimonials', 'hero']);
    expect(normalized.designSettings.reviewsEnabled).toBe(false);
    expect(normalizeLayoutId('balanced', 'premium')).toBe('market');
  });

  it('validates customization values and keeps safe deterministic defaults', () => {
    const normalized = normalizeStoreDesign({
      designPreset: 'premium',
      designSettings: {
        layoutId: 'showcase',
        accentColor: '#AABBCC',
        radius: 'pill',
        imageRatio: 'wide',
        heroMediaUrl: 'javascript:alert(1)',
        heroFocalPoint: 'bottom-right',
        reviewsEnabled: false
      }
    });

    expect(normalized.designSettings).toMatchObject({
      layoutId: 'showcase',
      accentColor: '#aabbcc',
      radius: 'pill',
      imageRatio: 'wide',
      heroMediaUrl: '',
      heroFocalPoint: 'bottom-right',
      reviewsEnabled: false
    });
  });

  it('keeps every theme and preset hero combination above WCAG AA contrast', () => {
    for (const theme of THEME_IDS) {
      const tokens = THEME_VARS[theme];
      for (const preset of DESIGN_PRESET_IDS) {
        const pairs =
          preset === 'premium'
            ? [
                ['#0f172a', '#f8fafc'],
                ['#f8fafc', '#111827']
              ]
            : preset === 'tech'
              ? [['#ffffff', '#0f172a']]
              : preset === 'wellness'
                ? [['#0f172a', '#e2e8f0']]
                : [
                    [tokens['--store-hero-text'], tokens['--store-hero-bg-start']],
                    [tokens['--store-hero-text'], tokens['--store-hero-bg-end']]
                  ];
        for (const [text, background] of pairs) {
          expect(contrast(text, background), `${theme}/${preset}: ${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe('store design static contract', () => {
  it('keeps the storefront hidden behind a stable shell until data and fonts settle', () => {
    const html = readRepoFile('store.html');
    const layout = readRepoFile('css/store/layout.css');
    const runtime = readRepoFile('js/store.js');

    expect(html).toContain('<body class="store-pending">');
    expect(html).toContain('class="store-shell-loader"');
    expect(html).toMatch(/id="categories-section"[^>]*role="region"/);
    expect(html).toContain('id="search-container" role="search"');
    expect(html).toContain('id="view-toggle-container" role="region"');
    expect(layout).toContain('body.store-pending .store-container');
    expect(runtime).toContain('document.fonts.ready');
    expect(runtime).toContain("classList.remove('store-pending')");
  });

  it('keeps every reorderable storefront section under one shared flex parent', () => {
    const html = readRepoFile('store.html');
    const container = html.slice(
      html.indexOf('<div class="store-container">'),
      html.indexOf('<!-- PayPal SDK removed')
    );
    for (const section of ['announcement', 'hero', 'categories', 'featured', 'catalog', 'trust', 'testimonials', 'footer']) {
      expect(container).toContain(`data-store-section="${section}"`);
    }
    expect(container).toContain('id="sticky-cart-bar"');
    expect(readRepoFile('css/store/buttons.css')).toContain('.sticky-cart-bar:not(.visible)');
  });

  it('uses a theme-independent WCAG AA token pair for compact checkout badges', () => {
    const tokens = readRepoFile('css/tokens.css');
    const checkout = readRepoFile('css/store/checkout.css');
    const background = cssToken(tokens, '--badge-strong-bg');
    const foreground = cssToken(tokens, '--badge-strong-text');

    expect(contrast(background, foreground)).toBeGreaterThanOrEqual(4.5);
    expect(checkout).toContain('background: var(--badge-strong-bg)');
    expect(checkout).toContain('color: var(--badge-strong-text)');
  });

  it('keeps dashboard theme and preset options aligned with the registry', () => {
    const dashboard = readRepoFile('dashboard.html');

    expect(selectValues(dashboard, 'store-theme')).toEqual(THEME_IDS);
    expect(selectValues(dashboard, 'business-theme')).toEqual(['', ...THEME_IDS]);
    expect(selectValues(dashboard, 'store-design-preset')).toEqual(DESIGN_PRESET_IDS);
    expect(selectValues(dashboard, 'business-design-preset')).toEqual(['', ...DESIGN_PRESET_IDS]);
  });

  it('keeps templates on valid themes and presets', () => {
    const templates = readRepoFile('js/templates.js');
    const themes = literalValues(templates, 'theme');
    const presets = literalValues(templates, 'designPreset');

    expect(themes).toHaveLength(26);
    expect(presets).toHaveLength(26);
    expect(themes.every(theme => THEME_IDS.includes(theme))).toBe(true);
    expect(presets.every(preset => DESIGN_PRESET_IDS.includes(preset))).toBe(true);
    expect(themes).not.toContain('blue');
    expect(themes).not.toContain('green');
  });

  it('keeps prompt schema enums aligned with the runtime registry', () => {
    const storeSchema = STORE_SCHEMA.schema.properties.store;

    expect(storeSchema.properties.theme.enum).toEqual(THEME_IDS);
    expect(storeSchema.properties.designPreset.enum).toEqual(DESIGN_PRESET_IDS);
    expect(storeSchema.properties.designVersion.enum).toEqual([DESIGN_VERSION]);

    const prompt = `${generateStorePrompt({ language: 'es' })}\n${generateStorePrompt({ language: 'en' })}`;
    for (const theme of THEME_IDS) {
      expect(prompt).toContain(theme);
    }
    for (const preset of DESIGN_PRESET_IDS) {
      expect(prompt).toContain(preset);
    }
  });

  it('persists the v3 layout inside designSettings and applies its runtime class', () => {
    const registry = readRepoFile('js/store-design-registry.js');
    const themeRuntime = readRepoFile('js/store-theme.js');

    expect(registry).toContain('LAYOUT_FAMILY_IDS');
    expect(registry).toContain('LAYOUT_IDS');
    expect(registry).toContain('layoutId');
    expect(registry).toContain('getLayoutFamily');
    expect(registry).not.toContain('target.layoutFamily');
    expect(themeRuntime).toContain('data-store-layout');
    expect(themeRuntime).toContain('layout-${layoutId}');
  });

  it('ships real v3 section slots and five composition selectors', () => {
    const html = readRepoFile('store.html');
    const css = readRepoFile('css/store/design-v3.css');
    for (const section of ['announcement', 'hero', 'categories', 'featured', 'catalog', 'trust', 'testimonials', 'footer']) {
      expect(html).toContain(`data-store-section="${section}"`);
    }
    for (const layout of LAYOUT_IDS) {
      expect(css).toContain(`body.layout-${layout}`);
    }
  });

  it('keeps storefront cards, tabs, media, and empty-cart recovery accessible', () => {
    const render = readRepoFile('js/store-render.js');
    const media = readRepoFile('js/store-media.js');
    const cart = readRepoFile('js/cart.js');
    const enhancements = readRepoFile('js/store-enhancements.js');
    expect(render).toContain("document.createElement('article')");
    expect(render).toContain("event.key === 'ArrowRight'");
    expect(render).toContain("event.key === 'Home'");
    expect(render).toContain('activeBtn.tabIndex = 0');
    expect(media).toContain('decoding="async"');
    expect(media).toContain('sizes="${escape(sizes)}"');
    expect(cart).toContain('data-empty-cart-focus');
    expect(cart).toContain("requestAnimationFrame(() => cartItems.querySelector('[data-empty-cart-focus]')?.focus())");
    expect(cart).toContain('button.hidden = !hasItems');
    expect(cart).toContain("? cartItems.querySelector('[data-empty-cart-focus]')");
    expect(enhancements).toContain('whatsappNav.hidden = true');
    expect(enhancements).toContain('whatsappNav.tabIndex = -1');
    expect(enhancements).toContain('whatsappNav.hidden = false');
  });

  it('emits responsive candidates only for an image provider with real width variants', () => {
    const media = loadStoreMedia();
    const unsplash = 'https://images.unsplash.com/photo-product?w=400&h=300&fit=crop';
    const srcset = media.getSrcSet(unsplash, { width: 800 });

    expect(srcset).toContain('w=320&h=240');
    expect(srcset).toContain(' 1600w');
    expect(media.render({ name: 'Producto', imageUrl: unsplash })).toContain(' srcset="');
    expect(media.getSrcSet('https://merchant.example/product.jpg', { width: 800 })).toBe('');
    expect(media.render({ name: 'Producto', imageUrl: 'https://merchant.example/product.jpg' })).not.toContain(' srcset="');
  });

  it('keeps branded media visible until a remote image actually loads', () => {
    const media = loadStoreMedia();
    const markup = media.render({
      name: 'Producto lento',
      imageUrl: 'https://merchant.example/product.jpg',
      imageCredit: { sourceUrl: 'https://merchant.example/source', attribution: 'Foto de prueba' }
    });
    expect(markup).toContain('class="product-media-fallback"');
    expect(markup).not.toContain('product-media-fallback is-hidden');
    expect(markup).toMatch(/<img[^>]*data-store-product-photo[^>]*aria-hidden="true">/);
    expect(markup).toMatch(/class="product-photo-credit"[^>]* hidden>/);

    const classes = new Set();
    const fallback = {
      classList: {
        add: value => classes.add(value),
        remove: value => classes.delete(value)
      }
    };
    const credit = { hidden: true };
    const imageAttributes = new Map([['aria-hidden', 'true']]);
    const image = {
      hidden: false,
      removeAttribute: name => imageAttributes.delete(name),
      setAttribute: (name, value) => imageAttributes.set(name, value),
      parentElement: {
        querySelector: selector => selector === '[data-product-media-fallback]' ? fallback : credit
      }
    };

    media.handleLoad(image);
    expect(image.hidden).toBe(false);
    expect(imageAttributes.has('aria-hidden')).toBe(false);
    expect(classes.has('is-hidden')).toBe(true);
    expect(credit.hidden).toBe(false);

    media.handleError(image);
    expect(image.hidden).toBe(true);
    expect(imageAttributes.get('aria-hidden')).toBe('true');
    expect(classes.has('is-hidden')).toBe(false);
    expect(credit.hidden).toBe(true);
  });
});
