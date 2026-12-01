import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const registrySource = readFileSync(new URL('../js/store-design-registry.js', import.meta.url), 'utf8');
const thumbnailSource = readFileSync(new URL('../js/store-design-thumbnails.js', import.meta.url), 'utf8');
const dashboardSource = readFileSync(new URL('../js/dashboard-business.js', import.meta.url), 'utf8');
const dashboardHtml = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
const previewSource = readFileSync(new URL('../js/store-design-preview.js', import.meta.url), 'utf8');
const storefrontCss = readFileSync(new URL('../css/store/design-v3.css', import.meta.url), 'utf8');
const storefrontMobileCss = readFileSync(new URL('../css/store/mobile.css', import.meta.url), 'utf8');
const cartSource = readFileSync(new URL('../js/cart.js', import.meta.url), 'utf8');
const localeSource = readFileSync(new URL('../js/store-i18n.js', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');

function thumbnailRuntime() {
  const listeners = {};
  const observers = [];
  class IntersectionObserver {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.observed = [];
      observers.push(this);
    }

    observe(target) {
      this.observed.push(target);
    }

    unobserve(target) {
      this.observed = this.observed.filter(candidate => candidate !== target);
    }

    reveal(targets = this.observed) {
      this.callback(targets.map(target => ({ target, isIntersecting: true })));
    }
  }

  const window = {
    IntersectionObserver,
    location: { href: 'https://minitiendai.com/dashboard.html', origin: 'https://minitiendai.com' },
    addEventListener(type, handler) { listeners[type] = handler; },
    clearTimeout: vi.fn(),
    escapeHtml: value => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;'),
    setTimeout: vi.fn(() => 1)
  };
  window.window = window;
  const context = vm.createContext({ console, URL, window });
  vm.runInContext(registrySource, context);
  window.StoreDesign = context.StoreDesign;
  window.MiniTiendAIStoreDesign = context.MiniTiendAIStoreDesign;
  vm.runInContext(thumbnailSource, context);
  return {
    api: window.StoreDesignThumbnails,
    listeners,
    observers,
    registry: window.StoreDesign || window.MiniTiendAIStoreDesign
  };
}

function fakeFrame(index) {
  const listeners = {};
  const wrapper = { classList: { add: vi.fn() } };
  return {
    dataset: {
      previewSrc: '/store.html?demo=restaurant&preview=1&thumbnail=1',
      thumbnailLayout: 'market',
      thumbnailPreset: 'essentials',
      thumbnailTheme: 'red'
    },
    src: '',
    isConnected: true,
    contentWindow: { id: index, postMessage: vi.fn() },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener(type) { delete listeners[type]; },
    closest() { return wrapper; },
    listeners,
    wrapper
  };
}

describe('real storefront design thumbnails', () => {
  it('covers all five layouts and nine presets through the v3 renderer contract', () => {
    const { api, registry } = thumbnailRuntime();
    expect(registry.LAYOUT_IDS).toHaveLength(5);
    expect(registry.DESIGN_PRESET_IDS).toHaveLength(9);

    registry.LAYOUT_IDS.forEach(layoutId => {
      const store = api.getPreviewStore({ layoutId });
      expect(store.designSettings.layoutId).toBe(layoutId);
      expect(registry.DESIGN_PRESET_IDS).toContain(store.designPreset);
      expect(api.createMarkup({ layoutId })).toContain(`data-thumbnail-layout="${layoutId}"`);
    });
    registry.DESIGN_PRESET_IDS.forEach(preset => {
      const store = api.getPreviewStore({ preset });
      expect(store.designPreset).toBe(preset);
      expect(registry.LAYOUT_IDS).toContain(store.designSettings.layoutId);
      expect(api.createMarkup({ preset })).toContain(`data-thumbnail-preset="${preset}"`);
    });
  });

  it('keeps the real preview frame decorative and outside the interactive choice', () => {
    const { api } = thumbnailRuntime();
    const markup = api.createMarkup({ layoutId: 'editorial', preset: 'boutique', label: 'Editorial' });

    expect(markup).toContain('iframe');
    expect(markup).toContain('loading="lazy"');
    expect(markup).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(markup).toContain('aria-hidden="true" tabindex="-1" inert');
    expect(markup).toContain('demo=restaurant&amp;preview=1&amp;thumbnail=1');
    expect(markup).not.toContain('<button');
    expect(dashboardSource).toContain('<div class="store-design-choice-card">');
    expect(dashboardSource).toContain('${renderStorefrontChoiceThumbnail({ layoutId, label })}');
    expect(dashboardSource).not.toContain('store-layout-thumbnail');
    expect(storefrontMobileCss).toContain('body:not([data-store-design-thumbnail])');
    expect(storefrontMobileCss).toContain('body[data-store-design-thumbnail] > .store-language-toggle');
  });

  it('loads intersecting frames at a maximum concurrency of two and posts only presentation data', () => {
    const { api, listeners, observers } = thumbnailRuntime();
    const frames = Array.from({ length: 5 }, (_, index) => fakeFrame(index));
    const container = { querySelectorAll: () => frames };

    expect(api.mount(container)).toBe(5);
    expect(observers).toHaveLength(1);
    expect(observers[0].options.rootMargin).toBe('240px 0px');
    expect(frames.every(frame => frame.src === '')).toBe(true);

    observers[0].reveal(frames);
    expect(frames.filter(frame => frame.src.includes('thumbnail=1'))).toHaveLength(2);

    frames[0].listeners.load();
    expect(frames.filter(frame => frame.src.includes('thumbnail=1'))).toHaveLength(3);
    expect(frames[0].contentWindow.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'minitiendai:design-preview', version: 4 }),
      'https://minitiendai.com'
    );

    listeners.message({
      origin: 'https://minitiendai.com',
      source: frames[0].contentWindow,
      data: { type: 'minitiendai:design-preview-ready', version: 4 }
    });
    expect(frames[0].wrapper.classList.add).toHaveBeenCalledWith('is-ready');
    expect(thumbnailSource).not.toMatch(/\bfetch\s*\(/);
    expect(thumbnailSource).not.toContain('StoreApi');
    expect(thumbnailSource).not.toContain('sessionStorage');
    expect(previewSource).toContain("params.get('thumbnail') === '1'");
    expect(previewSource).toContain("setAttribute('data-store-design-thumbnail', 'true')");
    expect(storefrontCss).toContain("body[data-store-design-thumbnail='true']");
    expect(cartSource).toContain("get('thumbnail') === '1'");
    expect(cartSource).toContain('if (cartReadOnlyPreview) return;');
    expect(cartSource).toContain('if (!cartReadOnlyPreview)');
    expect(localeSource).toContain("get('thumbnail') === '1'");
    expect(localeSource).toContain('if (!readOnlyThumbnailPreview)');
    expect(storeSource).toContain("const designThumbnailMode = urlParams.get('thumbnail') === '1'");
    expect(storeSource).toContain('const demoData = designThumbnailMode ? null : window.getDemoData?.()');
  });

  it('ships a shared loading/ready/failed state contract with localized labels', () => {
    const sharedCss = readFileSync(new URL('../css/components/design-thumbnails.css', import.meta.url), 'utf8');
    expect(thumbnailSource).toContain("THUMBNAIL_STYLESHEET = '/css/components/design-thumbnails.css'");
    expect(thumbnailSource).toContain('input.loadingLabel');
    expect(thumbnailSource).toContain('input.failedLabel');
    expect(thumbnailSource).toContain("defaultLabel('design-thumbnail-loading'");
    expect(thumbnailSource).toContain('store-design-thumbnail-failed');
    // CSS owns the state visibility: ready hides loading, failed shows the
    // honest "unavailable" label instead of a perpetual "loading" one.
    expect(sharedCss).toContain('.store-design-rendered-thumbnail.is-ready .store-design-thumbnail-loading');
    expect(sharedCss).toContain('.store-design-rendered-thumbnail.is-failed .store-design-thumbnail-failed');
    expect(sharedCss).toContain('.store-design-rendered-thumbnail.is-failed .store-design-thumbnail-loading');
    expect(sharedCss).toContain('prefers-reduced-motion');
    // Surfaces stop re-declaring the state layer.
    const storeStudioCss = readFileSync(new URL('../css/dashboard/store-studio.css', import.meta.url), 'utf8');
    expect(storeStudioCss).not.toContain('.is-ready .store-design-thumbnail-loading');
    const galleryCss = readFileSync(new URL('../css/landing/template-gallery.css', import.meta.url), 'utf8');
    expect(galleryCss).not.toContain('.store-design-thumbnail-loading');
  });

  it('marks a wrapper failed when the frame errors or never loads', () => {
    const { api, observers } = thumbnailRuntime();
    const frame = fakeFrame(0);
    const container = { querySelectorAll: () => [frame] };
    api.mount(container);
    observers[0].reveal([frame]);

    frame.listeners.error();
    expect(frame.wrapper.classList.add).toHaveBeenCalledWith('is-failed');
    expect(frame.dataset.thumbnailFailed).toBe('true');

    // A failed frame is not retried by a later queue pump.
    const before = frame.src;
    api.mount(container);
    observers[0].reveal([frame]);
    expect(frame.src).toBe(before);
  });

  it('ships a per-card catalog through the frame dataset into the v4 payload', () => {
    const { api, observers } = thumbnailRuntime();
    const catalog = {
      storeName: 'Moda Femenina',
      industry: 'Moda',
      categories: [{ name: 'Vestidos' }, { name: 'Accesorios' }],
      products: [
        { name: 'Vestido Casual', price: 299, emoji: '👗' },
        { name: 'Bolsa de Mano', price: 349 }
      ]
    };
    const markup = api.createMarkup({ preset: 'boutique', layoutId: 'editorial', catalog });

    // The serialized slice stays a single, closed attribute value.
    expect(markup).toMatch(/data-thumbnail-catalog="[^"]*Vestido Casual[^"]*"/);
    expect(markup).toContain('Vestidos');
    expect(markup).toContain('Bolsa de Mano');

    // The lazy post forwards the catalog alongside the presentation patch.
    const frame = fakeFrame(0);
    frame.dataset.thumbnailPreset = 'boutique';
    frame.dataset.thumbnailLayout = 'editorial';
    frame.dataset.thumbnailTheme = 'pink';
    frame.dataset.thumbnailCatalog = JSON.stringify(catalog);
    const container = { querySelectorAll: () => [frame] };
    api.mount(container);
    observers[0].reveal([frame]);
    frame.listeners.load();
    expect(frame.contentWindow.postMessage).toHaveBeenCalledWith(
      {
        type: 'minitiendai:design-preview',
        version: 4,
        payload: expect.objectContaining({ catalog })
      },
      'https://minitiendai.com'
    );
  });

  it('drops invalid catalogs instead of shipping them half-shaped', () => {
    const { api } = thumbnailRuntime();
    expect(api.sanitizeCatalog(null)).toBeNull();
    expect(api.sanitizeCatalog({ categories: [{ name: 'C' }] })).toBeNull();
    expect(api.sanitizeCatalog({
      categories: [{ name: 'C' }],
      products: [{ name: 'X', price: 1, surprise: true }]
    })).toBeNull();
    expect(api.sanitizeCatalog({
      categories: [{ name: 'C' }],
      products: [{ name: 'X', price: -3 }]
    })).toBeNull();
    expect(api.sanitizeCatalog({
      categories: Array.from({ length: 7 }, (_, index) => ({ name: `C${index}` })),
      products: [{ name: 'X', price: 1 }]
    })).toBeNull();

    // Invalid input leaves no catalog attribute, so the card keeps the
    // demo-based v3-equivalent preview.
    const markup = api.createMarkup({
      preset: 'boutique',
      catalog: { categories: [{ name: 'C' }], products: [{ name: 'X', price: 'free' }] }
    });
    expect(markup).toContain('data-thumbnail-catalog=""');
  });

  it('loads the thumbnail runtime before dashboard business controls', () => {
    // Perf audit 2026-10-18: the runtime is feature-loader lazy now — no
    // eager tag on the page at all, and the loader owns the delivery.
    expect(dashboardHtml).not.toContain('src="js/store-design-thumbnails.js"');
    const loader = readFileSync(new URL('../js/dashboard-feature-loader.js', import.meta.url), 'utf8');
    expect(loader).toContain("'js/store-design-thumbnails.js'");
    expect(loader).toContain("installObjectAdapter('design', 'StoreDesignThumbnails'");
  });
});
