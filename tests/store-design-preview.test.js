import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const registrySource = readFileSync(new URL('../js/store-design-registry.js', import.meta.url), 'utf8');
const previewSource = readFileSync(new URL('../js/store-design-preview.js', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');
const storeHtml = readFileSync(new URL('../store.html', import.meta.url), 'utf8');
const dashboardSource = readFileSync(new URL('../js/dashboard-business.js', import.meta.url), 'utf8');
const chatbotSource = readFileSync(new URL('../js/store-chatbot.js', import.meta.url), 'utf8');
const reviewsSource = readFileSync(new URL('../js/store-reviews.js', import.meta.url), 'utf8');

function previewRuntime() {
  const listeners = {};
  const documentListeners = {};
  const messages = [];
  const parent = { postMessage(message, origin) { messages.push({ message, origin }); } };
  const body = { setAttribute() {} };
  const document = {
    body,
    readyState: 'complete',
    documentElement: { lang: 'es' },
    addEventListener(type, handler) { documentListeners[type] = handler; },
    getElementById() { return null; }
  };
  const sandbox = {
    URL,
    URLSearchParams,
    Intl,
    console,
    document,
    location: { origin: 'https://minitiendai.com', search: '?preview=1' },
    parent,
    queueMicrotask(callback) { callback(); },
    storeData: { name: 'Original', theme: 'red', designPreset: 'essentials', products: ['preserve'] },
    products: [],
    categories: [],
    addEventListener(type, handler) { listeners[type] = handler; },
    setStoreData() {},
    renderStore() { sandbox.renderCount += 1; },
    renderCount: 0
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(registrySource, context);
  vm.runInContext(previewSource, context);
  return { context, documentListeners, listeners, messages, parent };
}

describe('Store Studio design preview bridge', () => {
  it('accepts only a same-origin parent message and normalizes presentation fields', () => {
    const runtime = previewRuntime();
    const validMessage = {
      type: 'minitiendai:design-preview',
      version: 4,
      payload: {
        store: {
          name: 'Preview boutique',
          theme: 'modern',
          designPreset: 'boutique',
          designSettings: { layoutId: 'editorial' }
        }
      }
    };

    runtime.listeners.message({ origin: 'https://evil.example', source: runtime.parent, data: validMessage });
    expect(runtime.context.renderCount).toBe(0);

    runtime.listeners.message({
      origin: 'https://minitiendai.com',
      source: runtime.parent,
      data: { ...validMessage, payload: { store: { ...validMessage.payload.store, designSettings: { layoutId: 'raw-html' } } } }
    });
    expect(runtime.context.renderCount).toBe(0);

    // v3 messages no longer match the v4-only receiver.
    runtime.listeners.message({
      origin: 'https://minitiendai.com',
      source: runtime.parent,
      data: { ...validMessage, version: 3 }
    });
    expect(runtime.context.renderCount).toBe(0);

    runtime.listeners.message({ origin: 'https://minitiendai.com', source: runtime.parent, data: validMessage });
    expect(runtime.context.renderCount).toBe(1);
    expect(runtime.context.storeData.name).toBe('Preview boutique');
    expect(runtime.context.storeData.designVersion).toBe(3);
    expect(runtime.context.storeData.designSettings.layoutId).toBe('editorial');
    expect(runtime.context.storeData.products).toEqual(['preserve']);
  });

  it('announces readiness and installs capture-phase transaction guards', () => {
    const runtime = previewRuntime();
    expect(runtime.messages).toContainEqual({
      message: { type: 'minitiendai:design-preview-ready', version: 4 },
      origin: 'https://minitiendai.com'
    });
    expect(runtime.documentListeners.click).toBeTypeOf('function');
    expect(runtime.documentListeners.submit).toBeTypeOf('function');
    expect(storeHtml).toContain('js/store-design-preview.js');
    expect(storeHtml).toContain('js/store-format.js');
    expect(storeSource).toContain('resolvedStoreId && !previewMode');
    const submitEvent = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
    runtime.documentListeners.submit(submitEvent);
    expect(submitEvent.preventDefault).toHaveBeenCalledOnce();
    expect(submitEvent.stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(chatbotSource).toContain("get('preview') === '1') return");
    expect(reviewsSource).toContain("get('preview') === '1'");
    expect(dashboardSource).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(dashboardSource).not.toContain('allow-forms');
    expect(dashboardSource).not.toContain('allow-popups');
  });


  it('pushes complete unsaved v3 design settings into the existing-store preview', () => {
    expect(dashboardSource).toContain('collectStoreSettingsDesignSettings');
    expect(dashboardSource).toContain('sendStoreSettingsPreview');
    expect(dashboardSource).toContain("document.getElementById('store-layout')");
    expect(dashboardSource).toContain("document.getElementById('store-accent-color')");
    expect(dashboardSource).toContain("document.getElementById('store-hero-media-url')");
    expect(dashboardSource).toContain("document.getElementById('store-reviews-enabled')");
  });

  it('keeps a late generic-demo boot from clobbering the applied preview', () => {
    // The demo fixtures load through a lazily injected script, so store.js's
    // DOMContentLoaded boot can resolve AFTER the bridge message. The applied
    // preview marks the surface and the generic demo bails (revealing it);
    // the ai-generated merchant package still boots.
    expect(previewSource).toContain('root.__storeDesignPreviewActive = true');
    expect(storeSource).toContain("window.__storeDesignPreviewActive === true && demoType !== 'ai-generated'");
  });

  it('applies a strictly-valid v4 catalog as an in-memory preview catalog', () => {
    const runtime = previewRuntime();
    runtime.listeners.message({
      origin: 'https://minitiendai.com',
      source: runtime.parent,
      data: {
        type: 'minitiendai:design-preview',
        version: 4,
        payload: {
          store: { theme: 'pink', designPreset: 'boutique' },
          catalog: {
            storeName: 'Moda Femenina',
            industry: 'Moda',
            categories: [{ name: 'Vestidos' }, { name: 'Accesorios' }],
            products: [
              { name: 'Vestido Casual', price: 299, emoji: '👗' },
              { name: 'Bolsa de Mano', price: 349 }
            ]
          }
        }
      }
    });
    expect(runtime.context.renderCount).toBe(1);
    expect(runtime.context.storeData.name).toBe('Moda Femenina');
    expect(runtime.context.storeData.industry).toBe('Moda');
    expect(runtime.context.categories).toHaveLength(2);
    expect(runtime.context.categories[0]).toMatchObject({ id: 'preview-cat-0', name: 'Vestidos' });
    expect(runtime.context.products).toHaveLength(2);
    expect(runtime.context.products[0]).toMatchObject({
      id: 'preview-product-0',
      name: 'Vestido Casual',
      price: 299,
      emoji: '👗',
      currency: 'MXN',
      available: true
    });
    // Round-robin category assignment keeps every product inside the catalog.
    expect(runtime.context.products[1].categoryId).toBe(runtime.context.categories[1].id);
  });

  it('rejects malformed or oversized catalogs without touching the store', () => {
    const runtime = previewRuntime();
    const validStore = { theme: 'red', designPreset: 'essentials' };
    const badCatalogs = [
      { categories: [], products: [{ name: 'X', price: 1 }] },
      { categories: [{ name: 'C' }], products: [] },
      {
        categories: Array.from({ length: 7 }, (_, index) => ({ name: `C${index}` })),
        products: [{ name: 'X', price: 1 }]
      },
      {
        categories: [{ name: 'C' }],
        products: Array.from({ length: 9 }, (_, index) => ({ name: `P${index}`, price: 1 }))
      },
      { categories: [{ name: 'C', description: 'extra key' }], products: [{ name: 'X', price: 1 }] },
      { categories: [{ name: 'C' }], products: [{ name: 'X', price: '299' }] },
      { categories: [{ name: 'C' }], products: [{ name: 'X', price: Number.NaN }] },
      { categories: [{ name: 'C' }], products: [{ name: 'X', price: -1 }] },
      { categories: [{ name: 'C' }], products: [{ name: 'X' }] },
      { categories: [{ name: '' }], products: [{ name: 'X', price: 1 }] },
      { categories: [{ name: 'C' }], products: [{ name: 'X', price: 1, image: 'https://x/e.jpg' }] },
      { categories: [{ name: 'C' }], products: [{ name: 'X', price: 1 }], mascot: 'nope' },
      { storeName: '   ', categories: [{ name: 'C' }], products: [{ name: 'X', price: 1 }] },
      { theme: 'not-a-theme', categories: [{ name: 'C' }], products: [{ name: 'X', price: 1 }] }
    ];

    for (const catalog of badCatalogs) {
      runtime.listeners.message({
        origin: 'https://minitiendai.com',
        source: runtime.parent,
        data: { type: 'minitiendai:design-preview', version: 4, payload: { store: validStore, catalog } }
      });
    }
    expect(runtime.context.renderCount).toBe(0);
    expect(runtime.context.categories).toEqual([]);
    expect(runtime.context.products).toEqual([]);
  });
});
