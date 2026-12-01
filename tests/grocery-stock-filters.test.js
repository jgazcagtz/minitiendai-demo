import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

function runtime() {
  const document = { documentElement: { lang: 'en' }, addEventListener() {}, getElementById() { return null; } };
  const window = { addEventListener() {} };
  const context = vm.createContext({ document, window, products: [] });
  vm.runInContext(readFileSync(new URL('../js/dashboard-products.js', import.meta.url), 'utf8'), context);
  return { window, context };
}

describe('grocery catalog stock filters', () => {
  it('combines accent-insensitive search and integer stock filters without treating unlimited stock as sold out', () => {
    const { window, context } = runtime();
    const products = [
      { id: 'low', name: 'Café', stock: 3 }, { id: 'out', name: 'Café', stock: 0 },
      { id: 'full', name: 'Café', stock: 10 }, { id: 'unlimited', name: 'Café' },
      { id: 'null', name: 'Café', stock: null }, { id: 'other', name: 'Leche', stock: 2 },
      { id: 'fraction', name: 'Café', stock: 2.5 }
    ];
    vm.runInContext("dashboardProductCatalogState.stockFilter = 'low'", context);
    expect(window.getFilteredDashboardProducts(products, 'cafe').map(item => item.id)).toEqual(['low']);
    vm.runInContext("dashboardProductCatalogState.stockFilter = 'out'", context);
    expect(window.getFilteredDashboardProducts(products).map(item => item.id)).toEqual(['out']);
    window.resetProductCatalogState();
    expect(window.getFilteredDashboardProducts(products)).toHaveLength(7);
  });
});
