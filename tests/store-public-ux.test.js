import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const modalHelpers = readFileSync(new URL('../js/modal-helpers.js', import.meta.url), 'utf8');
const cartSource = readFileSync(new URL('../js/cart.js', import.meta.url), 'utf8');
const checkoutSource = readFileSync(new URL('../js/cart-checkout.js', import.meta.url), 'utf8');
const productSheetSource = readFileSync(new URL('../js/store-product-sheet.js', import.meta.url), 'utf8');
const localeSource = readFileSync(new URL('../js/store-i18n.js', import.meta.url), 'utf8');
const storeRenderSource = readFileSync(new URL('../js/store-render.js', import.meta.url), 'utf8');
const storeEnhancementsSource = readFileSync(new URL('../css/store/enhancements.css', import.meta.url), 'utf8');
const storeHtml = readFileSync(new URL('../store.html', import.meta.url), 'utf8');

function loadLocale(language) {
  const document = {
    documentElement: { lang: '' },
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const location = {
    href: `https://ministore.test/store.html?lang=${language}`,
    search: `?lang=${language}`,
    assign() {}
  };
  const context = vm.createContext({
    URL,
    URLSearchParams,
    document,
    location,
    localStorage: { getItem() { return null; }, setItem() {} },
    navigator: { language },
    window: {}
  });
  vm.runInContext(localeSource, context);
  context.window.StoreLocale.configure({ defaultLocale: language, enabledLocales: ['es', 'en', 'pt'] });
  return context.window.StoreLocale;
}

describe('public store dialog lifecycle', () => {
  it('uses one stack and owned scroll locks for every checkout transition', () => {
    expect(modalHelpers).toContain('const _modalStack = []');
    expect(modalHelpers).toContain('const _scrollLockOwners = new Set()');
    expect(modalHelpers).toContain("if (event.key === 'Escape')");
    expect(modalHelpers).toContain("modal.setAttribute('aria-hidden', 'true')");
    expect(modalHelpers).toContain('_setInert(modal, true)');
    expect(modalHelpers).toContain('window.switchModal = switchModal');
    expect(cartSource).toContain('window.switchModal(cartModal');
    expect(checkoutSource).toContain('window.switchModal(modal, options)');
    expect(checkoutSource).not.toContain('// Trap focus in modals');
  });

  it('ships every initially closed public dialog as hidden and inert', () => {
    for (const id of ['cart-modal', 'payment-modal', 'customer-info-modal', 'order-confirm-modal', 'store-qr-modal', 'product-detail-sheet']) {
      const openingTag = new RegExp(`<div[^>]+id="${id}"[^>]*>`).exec(storeHtml)?.[0] ||
        new RegExp(`<div[^>]+id='${id}'[^>]*>`).exec(storeHtml)?.[0];
      expect(openingTag, `missing #${id}`).toBeTruthy();
      expect(openingTag).toContain('aria-hidden="true"');
      expect(openingTag).toMatch(/\sinert(?:\s|>)/);
    }
    expect(productSheetSource).toContain("sheet.removeAttribute('inert')");
    expect(productSheetSource).toContain("sheet.setAttribute('inert', '')");
  });
});

describe('public store locale completeness', () => {
  it('maps checkout locale keys used by checkout logic to all supported locales', () => {
    const localeKeys = [...new Set(
      Array.from(checkoutSource.matchAll(/checkoutText\((?:'|")([^'"]+)(?:'|")/g)).map((match) => match[1])
    )];
    const es = loadLocale('es');
    const en = loadLocale('en');
    const pt = loadLocale('pt');

    localeKeys.forEach((key) => {
      expect(es.t(key)).not.toBe(key);
      expect(en.t(key)).not.toBe(key);
      expect(pt.t(key)).not.toBe(key);
    });
  });

  it('interpolates the reproduced dynamic storefront states in all supported locales', () => {
    const es = loadLocale('es');
    const en = loadLocale('en');
    const pt = loadLocale('pt');
    expect(es.t('lowStock', { count: 2 })).toBe('Solo quedan 2');
    expect(en.t('lowStock', { count: 2 })).toBe('Only 2 left');
    expect(pt.t('lowStock', { count: 2 })).toBe('Restam apenas 2');
    expect(es.t('stockLimit', { count: 2, name: 'Café' })).toContain('Café');
    expect(en.t('stockLimit', { count: 2, name: 'Coffee' })).toBe('Only 2 units of Coffee are available');
    expect(pt.t('stockLimit', { count: 2, name: 'Cafe' })).toBe('Somente 2 unidades de Cafe estão disponíveis');
    expect(en.t('cashOrderMessage', { items: 'Coffee x1', total: '90.00', number: 'PED-1' }))
      .toContain('Order number: PED-1');
    expect(pt.t('cashOrderMessage', { items: 'Cafe x1', total: '90.00', number: 'PED-1' }))
      .toContain('Número do pedido: PED-1');
  });

  it('localizes featured-product and image-overlay copy', () => {
    const expectations = {
      es: ['Destacado', 'Detalles'],
      en: ['Featured', 'Details'],
      pt: ['Destaque', 'Detalhes']
    };
    for (const [locale, [featured, details]] of Object.entries(expectations)) {
      const translator = loadLocale(locale);
      expect(translator.t('featuredBadge')).toBe(featured);
      expect(translator.t('details')).toBe(details);
    }
    expect(storeRenderSource).toContain("storeRenderText('featuredBadge')");
    expect(storeEnhancementsSource).toContain("var(--store-details-label, 'Detalles \\2192')");
  });

  it('localizes the mobile help action in every storefront language', () => {
    expect(loadLocale('es').t('chatNav')).toBe('Ayuda');
    expect(loadLocale('en').t('chatNav')).toBe('Help');
    expect(loadLocale('pt').t('chatNav')).toBe('Ajuda');
    expect(loadLocale('es').t('categoriesNav')).toBe('Explorar');
    expect(loadLocale('en').t('categoriesNav')).toBe('Browse');
    expect(loadLocale('pt').t('categoriesNav')).toBe('Explorar');
    expect(storeHtml).toContain('data-store-i18n-aria-label="chatNav"');
    expect(storeHtml).toContain('data-store-i18n="chatNav"');
  });

  it('marks catalog, checkout, product-sheet, and tracking controls for translation', () => {
    const requiredHooks = [
      'data-store-i18n="whatsappOrder"',
      'data-store-i18n="sort"',
      'data-store-i18n="inStockOnly"',
      'data-store-i18n-aria-label="gridView"',
      'data-store-i18n-aria-label="listView"',
      'data-store-i18n="confirmWhatsappTitle"',
      'data-store-i18n="addToCart"',
      'data-store-i18n="trackMyOrder"',
      'data-store-i18n="trackOrder"',
      'data-store-i18n="home"',
      'data-store-i18n="categoriesNav"',
      'data-store-i18n="searchNav"',
      'data-store-i18n="cart"',
      'data-store-i18n="contact"'
    ];
    requiredHooks.forEach(hook => expect(storeHtml).toContain(hook));
    expect(productSheetSource).toContain("productSheetText('relatedProducts')");
    expect(cartSource).toContain("'cartCountOne' : 'cartCountMany'");
    expect(checkoutSource).toContain("checkoutText('noPaymentMethod'");
  });
});
