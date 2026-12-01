import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const demoLoaderSource = readFileSync(new URL('../js/demo-loader.js', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');

function loadDemoLoader(pathname, documentLocale = 'es') {
  const storage = new Map();
  const location = {
    href: `https://minitiendai.test${pathname}`,
    pathname
  };
  const document = {
    documentElement: {
      dataset: { locale: documentLocale },
      lang: documentLocale === 'pt' ? 'pt-BR' : (documentLocale === 'es' ? 'es-MX' : 'en')
    }
  };
  const sessionStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); }
  };
  const window = { document, location };
  const context = vm.createContext({
    URLSearchParams,
    console,
    document,
    sessionStorage,
    window
  });
  vm.runInContext(demoLoaderSource, context);
  return { location, sessionStorage, window };
}

describe('localized demo storefront contract', () => {
  it('root-anchors every landing demo journey and carries the route locale', () => {
    const landings = [
      { locale: 'es', pathname: '/' },
      { locale: 'en', pathname: '/en/' },
      { locale: 'pt', pathname: '/pt/' }
    ];

    for (const landing of landings) {
      for (const demoType of ['restaurant', 'boutique', 'tech', 'grocery']) {
        const runtime = loadDemoLoader(landing.pathname, landing.locale);
        runtime.window.loadDemoStore(demoType);

        expect(runtime.location.href).toBe(`/store.html?demo=${demoType}&lang=${landing.locale}`);
        expect(runtime.location.href).not.toContain('/en/store.html');
        expect(runtime.location.href).not.toContain('/pt/store.html');
        expect(JSON.parse(runtime.sessionStorage.getItem('demoData'))).toMatchObject({
          type: demoType,
          store: { defaultLocale: 'es', enabledLocales: ['es', 'en', 'pt'] }
        });
      }
    }
  });

  it('ships complete English and Brazilian Portuguese copy for every fixture entity', () => {
    const { window } = loadDemoLoader('/');

    for (const demoType of ['restaurant', 'boutique', 'tech', 'grocery']) {
      const store = window.demoStoresData[demoType];
      expect(store.defaultLocale).toBe('es');
      expect(store.enabledLocales).toEqual(['es', 'en', 'pt']);

      for (const locale of ['en', 'pt']) {
        expect(store.translations[locale].name).toBeTruthy();
        expect(store.translations[locale].description).toBeTruthy();
        for (const category of store.categories) {
          expect(category.translations[locale].name).toBeTruthy();
          expect(category.translations[locale].description).toBeTruthy();
        }
        for (const product of store.products) {
          expect(product.translations[locale].name).toBeTruthy();
          expect(product.translations[locale].description).toBeTruthy();
        }
      }
    }
  });

  it('configures and localizes demo store, category, and product entities', () => {
    const demoSection = storeSource.slice(storeSource.indexOf('function demoStore('), storeSource.indexOf('// Function to load specific demo store'));
    expect(demoSection).toContain('window.StoreLocale.configure(window.storeData)');
    expect(demoSection.match(/window\.StoreLocale\.localizeEntity\(/g)).toHaveLength(3);
    expect(demoSection).toContain('defaultLocale: selectedDemo.defaultLocale');
    expect(demoSection).toContain('enabledLocales: selectedDemo.enabledLocales');
    expect(demoSection).toContain('translations: selectedDemo.translations');
  });
});
