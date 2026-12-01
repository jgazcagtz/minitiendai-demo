import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

function templates() {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../js/templates.js', import.meta.url), 'utf8'), { window });
  return window;
}

describe('reviewed multilingual store templates', () => {
  it('localizes every template, category and product while preserving commercial data', () => {
    const api = templates();
    for (const type of ['store', 'menu']) {
      const original = api.getTemplatesByType(type, 'es');
      expect(original).toHaveLength(type === 'store' ? 15 : 11);
      for (const locale of ['en', 'pt']) {
        const localized = api.getTemplatesByType(type, locale);
        localized.forEach((template, index) => {
          expect(template).toMatchObject({ id: original[index].id, defaultLocale: locale, enabledLocales: [locale] });
          expect(template.description).not.toBe(original[index].description);
          expect(template.categories).toHaveLength(original[index].categories.length);
          expect(template.products).toHaveLength(original[index].products.length);
          for (const entity of [...template.categories, ...template.products]) {
            expect(entity.name).toBeTruthy();
            expect(entity.description).toBeTruthy();
          }
          template.products.forEach((product, productIndex) => {
            const base = original[index].products[productIndex];
            expect(product.price).toBe(base.price);
            expect(product.stock).toBe(base.stock);
            expect(product.categoryIndex).toBe(base.categoryIndex);
          });
        });
      }
    }
  });

  it('provides grocery packaged units and keeps returned edits isolated from the templates', () => {
    const api = templates();
    const grocery = api.getTemplateById('grocery', 'pt');
    expect(grocery.name).toBe('Mercadinho do Bairro');
    expect(grocery.products.every(product => Number.isInteger(product.stock))).toBe(true);
    grocery.products[0].price = 0;
    expect(api.getTemplateById('grocery', 'pt').products[0].price).toBe(32);
    expect(api.getTemplateById('unknown', 'pt')).toBeUndefined();
  });

  it.each(['es', 'en', 'pt'])('offers a hardware catalog with dimensions and explicit review guidance in %s', locale => {
    const hardware = templates().getTemplateById('hardware', locale);
    expect(hardware).toMatchObject({ id: 'hardware', theme: 'orange', designPreset: 'catalog', defaultLocale: locale });
    expect(hardware.categories).toHaveLength(4);
    expect(hardware.products).toHaveLength(8);
    expect(hardware.products.filter(product => product.categoryIndex === 2)).toHaveLength(2);
    expect(hardware.products.every(product => product.price > 0 && product.description.includes('Confirm'))).toBe(true);
    expect(hardware.description).toMatch(/Catálogo de e[jx]emplo|Example catalog/);
  });
});
