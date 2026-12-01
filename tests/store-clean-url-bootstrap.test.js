import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const storeSource = readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');

function fakeElement() {
  return {
    innerHTML: '',
    hidden: false,
    value: '',
    dataset: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
    appendChild() {},
    setAttribute() {},
    addEventListener() {},
    focus() {}
  };
}

// Minimal browser runtime for js/store.js. Render helpers that live in other
// scripts (store-render.js) are stubbed so hydration can complete in isolation.
function storeRuntime({ pathname, search = '', hostname = 'minitiendai.com' } = {}) {
  const elements = new Map();
  const domListeners = {};
  const fetchCalls = [];
  const state = { renderStoreCalls: 0 };

  const document = {
    readyState: 'complete',
    documentElement: { lang: 'es' },
    body: fakeElement(),
    head: fakeElement(),
    fonts: null,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, fakeElement());
      return elements.get(id);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => fakeElement(),
    addEventListener(type, handler) { domListeners[type] = handler; }
  };

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    setTimeout: (callback) => callback(),
    clearTimeout() {},
    navigator: { userAgent: 'vitest' },
    location: { origin: `https://${hostname}`, hostname, pathname, search, href: `https://${hostname}${pathname}${search}` },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document,
    fetch: async (url) => {
      fetchCalls.push(String(url));
      if (String(url).startsWith('/api/storefront')) {
        return { ok: true, status: 200, json: async () => ({ store: { id: 'store-abc', name: 'Fixtured store' }, products: [], categories: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
    escapeHtml: (value) => String(value ?? ''),
    // store.html loads store-i18n.js before store.js; the error page now
    // routes its copy through StoreLocale (C1), so the runtime needs the
    // real es strings for the assertions below.
    StoreLocale: {
      getLocale: () => 'es',
      configure: () => 'es',
      localizeEntity: (entity) => entity,
      t: (key) => ({
        errorNotFoundTitle: 'Tienda no encontrada',
        errorNotFoundMessage: 'La tienda que buscas no existe o fue eliminada.',
        actionGoToHome: 'Ir a MiniTiendAI',
        actionCreateStore: 'Crear mi tienda',
        actionRetry: 'Reintentar',
        actionReload: 'Recargar página',
        loadingProducts: 'Cargando productos…',
        errorUnexpected: 'Ocurrió un error inesperado.'
      })[key] || key
    },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    addEventListener() {},
    dispatchEvent() {},
    setStoreData() {},
    renderStore() { state.renderStoreCalls += 1; },
    renderProducts() {},
    renderCategoriesNav() {},
    trackStoreView() {}
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(storeSource, context);
  return { context, domListeners, fetchCalls, state, grid: () => elements.get('products-grid') };
}

describe('clean /tienda/:id storefront bootstrap', () => {
  it('resolves the store id from the canonical /tienda/:id path', () => {
    const runtime = storeRuntime({ pathname: '/tienda/store-abc' });
    expect(runtime.context.storeIdFromLocation({ pathname: '/tienda/store-abc', search: '' })).toBe('store-abc');
    expect(runtime.context.storeIdFromLocation({ pathname: '/tienda/store-abc/', search: '' })).toBe('store-abc');
    expect(runtime.context.storeIdFromLocation({ pathname: '/tienda/store-abc', search: '?lang=en' })).toBe('store-abc');
  });

  it('keeps ?id= as the authoritative source and ignores non-store paths', () => {
    const runtime = storeRuntime({ pathname: '/store.html' });
    expect(runtime.context.storeIdFromLocation({ pathname: '/store.html', search: '?id=legacy9' })).toBe('legacy9');
    expect(runtime.context.storeIdFromLocation({ pathname: '/tienda-de-abarrotes-online/', search: '' })).toBeNull();
    expect(runtime.context.storeIdFromLocation({ pathname: '/tienda/bad$id', search: '' })).toBeNull();
    expect(runtime.context.storeIdFromLocation({ pathname: '/', search: '' })).toBeNull();
  });

  it('loads the storefront on /tienda/:id instead of showing "Tienda no encontrada"', async () => {
    const runtime = storeRuntime({ pathname: '/tienda/store-abc' });
    await runtime.domListeners.DOMContentLoaded();

    expect(runtime.fetchCalls).toContain('/api/storefront?id=store-abc');
    expect(runtime.state.renderStoreCalls).toBe(1);
    expect(runtime.grid().innerHTML).not.toContain('Tienda no encontrada');
  });

  it('still loads the storefront from the legacy ?id= query URL', async () => {
    const runtime = storeRuntime({ pathname: '/store.html', search: '?id=legacy9' });
    await runtime.domListeners.DOMContentLoaded();

    expect(runtime.fetchCalls).toContain('/api/storefront?id=legacy9');
    expect(runtime.grid().innerHTML).not.toContain('Tienda no encontrada');
  });

  it('keeps the not-found error for a platform URL without any store id', async () => {
    const runtime = storeRuntime({ pathname: '/store.html', search: '' });
    await runtime.domListeners.DOMContentLoaded();

    expect(runtime.fetchCalls).toEqual([]);
    expect(runtime.grid().innerHTML).toContain('Tienda no encontrada');
  });
});
