import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/store-search.js', import.meta.url), 'utf8');

function loadSearch() {
  const listeners = {};
  const searchInput = {
    dataset: {},
    addEventListener(type, handler) { listeners[type] = handler; },
    focus() {},
    scrollIntoView() {}
  };
  const timeouts = [];
  const document = {
    getElementById: id => {
      if (id === 'product-search') return searchInput;
      return null;
    },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const rendered = [];
  const window = {
    products: [],
    categories: []
  };
  const context = vm.createContext({
    window,
    document,
    setTimeout: (fn, delay) => { timeouts.push(fn); return timeouts.length; },
    clearTimeout: () => {},
    renderProducts: products => rendered.push(products),
    updateProductsCount: () => {},
    console
  });
  vm.runInContext(source, context, { filename: 'js/store-search.js' });
  vm.runInContext('setupSearch()', context);
  return { window, searchInput, listeners, timeouts, rendered };
}

describe('storefront product search', () => {
  it('matches queries without accents against accented product names and back', () => {
    const env = loadSearch();
    env.window.products = [
      { id: '1', name: 'Café de olla', description: '', categoryId: 'c1' },
      { id: '2', name: 'Metal frame', description: 'Diseño industrial', categoryId: 'c1' },
      { id: '3', name: 'Taza', description: '', categoryId: 'c1' }
    ];
    env.window.categories = [{ id: 'c1', name: 'Bebidas' }];
    env.searchInput.value = 'cafe';
    env.listeners.input({ target: env.searchInput });
    env.timeouts.at(-1)();
    expect(env.rendered.at(-1).map(product => product.id)).toEqual(['1']);

    env.searchInput.value = 'diseño';
    env.listeners.input({ target: env.searchInput });
    env.timeouts.at(-1)();
    expect(env.rendered.at(-1).map(product => product.id)).toEqual(['2']);

    // Accented query matches unaccented text too.
    env.searchInput.value = 'tazón';
    env.listeners.input({ target: env.searchInput });
    env.timeouts.at(-1)();
    expect(env.rendered.at(-1).map(product => product.id)).toEqual([]);
  });

  it('searches category names accent-insensitively', () => {
    const env = loadSearch();
    env.window.products = [{ id: '9', name: 'Termo', description: '', categoryId: 'c2' }];
    env.window.categories = [{ id: 'c2', name: 'Accesorios para café' }];
    env.searchInput.value = 'café';
    env.listeners.input({ target: env.searchInput });
    env.timeouts.at(-1)();
    expect(env.rendered.at(-1).map(product => product.id)).toEqual(['9']);
  });
});
