import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as merchantSchema from '../api/lib/merchant-schema.js';
import { renderStorePage } from '../api/lib/seo-content.js';

// The browser mirror is a classic script; evaluate it against a sandbox window.
function loadClassicMerchantSchema() {
  const code = readFileSync(new URL('../js/merchant-schema.js', import.meta.url), 'utf8');
  const sandbox = {};
  new Function('window', code)(sandbox);
  return sandbox.MerchantSchema;
}

const classic = loadClassicMerchantSchema();

const API_EXPORTS = ['buildProductBrand', 'buildMerchantReturnPolicy', 'buildShippingDetails', 'buildMerchantOfferFields'];

describe('merchant schema helpers (api/lib canonical)', () => {
  it('exposes exactly the shared entry points on both implementations', () => {
    for (const name of API_EXPORTS) {
      expect(typeof classic[name]).toBe('function');
    }
  });

  it('builds the brand from the store name without inventing identifiers', () => {
    expect(merchantSchema.buildProductBrand('  Tienda Doña Lupe ')).toEqual({ '@type': 'Brand', name: 'Tienda Doña Lupe' });
    expect(merchantSchema.buildProductBrand('')).toBeNull();
    expect(merchantSchema.buildProductBrand(null)).toBeNull();
    expect(merchantSchema.buildProductBrand('x'.repeat(400)).name).toHaveLength(160);
  });

  it('defaults to MerchantReturnNotPermitted when the seller declares no window', () => {
    expect(merchantSchema.buildMerchantReturnPolicy({}, 'MXN')).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'MX',
      returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted'
    });
  });

  it('uses the seller-declared finite window when configured', () => {
    expect(merchantSchema.buildMerchantReturnPolicy({ returnPolicyDays: 15 }, 'MXN')).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'MX',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 15
    });
    expect(merchantSchema.buildMerchantReturnPolicy({ returnPolicyDays: 0 }, 'MXN').returnPolicyCategory).toContain('NotPermitted');
    for (const invalid of [-1, 400, 7.5, '15', null]) {
      expect(merchantSchema.buildMerchantReturnPolicy({ returnPolicyDays: invalid }, 'MXN').returnPolicyCategory).toContain('NotPermitted');
    }
  });

  it('emits shipping details only from real store shipping configuration', () => {
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: true, flatRate: 89 } }, 'MXN')).toEqual({
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: 89, currency: 'MXN' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'MX' }
    });
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: true, flatRate: 0 } }, 'COP')).toMatchObject({ shippingRate: { currency: 'COP' }, shippingDestination: { addressCountry: 'CO' } });
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: true, flatRate: 290 } }, 'GTQ')).toMatchObject({ shippingRate: { currency: 'GTQ' }, shippingDestination: { addressCountry: 'GT' } });
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: false, flatRate: 89 } }, 'MXN')).toBeNull();
    expect(merchantSchema.buildShippingDetails({}, 'MXN')).toBeNull();
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: true } }, 'MXN')).toBeNull();
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: true, flatRate: -5 } }, 'MXN')).toBeNull();
  });

  it('omits shipping (and never guesses a country) for unmapped currencies', () => {
    expect(merchantSchema.buildMerchantReturnPolicy({}, 'EUR')).toBeNull();
    expect(merchantSchema.buildShippingDetails({ shipping: { enabled: true, flatRate: 5 } }, 'EUR')).toBeNull();
    expect(merchantSchema.buildMerchantOfferFields({}, 'EUR')).toEqual({});
  });

  it('filters null fields out of the offer bundle', () => {
    const store = { returnPolicyDays: 7, shipping: { enabled: true, flatRate: 50 } };
    const fields = merchantSchema.buildMerchantOfferFields(store, 'MXN');
    expect(Object.keys(fields).sort()).toEqual(['hasMerchantReturnPolicy', 'shippingDetails']);
    expect(merchantSchema.buildMerchantOfferFields({}, 'MXN')).toEqual({
      hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'MX', returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' }
    });
  });

  it('keeps the browser mirror byte-equivalent on a fixture matrix', () => {
    const stores = [
      {},
      { returnPolicyDays: 30 },
      { returnPolicyDays: 0 },
      { returnPolicyDays: '12' },
      { shipping: { enabled: true, flatRate: 99 } },
      { shipping: { enabled: true, flatRate: 0 }, returnPolicyDays: 3 },
      { shipping: { enabled: false, flatRate: 20 }, returnPolicyDays: 365 },
      { returnPolicyDays: 1000, shipping: { enabled: true, flatRate: 12.5 } }
    ];
    for (const store of stores) {
      for (const currency of ['MXN', 'USD', 'PEN', 'EUR', 'BRL', 'mxn']) {
        for (const name of API_EXPORTS) {
          const args = name === 'buildProductBrand' ? ['  Ferretería El Tornillo '] : [store, currency];
          expect(JSON.stringify(classic[name](...args))).toBe(JSON.stringify(merchantSchema[name](...args)));
        }
      }
    }
  });
});

describe('storefront SSR merchant data', () => {
  const template = readFileSync(new URL('../store.html', import.meta.url), 'utf8');
  const baseContext = {
    storeId: 'shop',
    locale: 'es',
    storeData: {
      publicationStatus: 'published',
      name: 'Base',
      defaultLocale: 'es',
      enabledLocales: ['es'],
      returnPolicyDays: 15,
      shipping: { enabled: true, flatRate: 89, pickupEnabled: false }
    },
    products: [{ id: 'rice', name: 'Arroz', price: 20, stock: 3 }]
  };

  function serverSchema(context) {
    const html = renderStorePage(template, context);
    expect(html.match(/type="application\/ld\+json"/g)).toHaveLength(1);
    const match = html.match(/<script type="application\/ld\+json" data-minitiendai-jsonld="server">([\s\S]*?)<\/script>/);
    expect(match).toBeTruthy();
    return JSON.parse(match[1]);
  }

  function productItems(context) {
    const schema = serverSchema(context);
    const catalog = schema['@graph'].find((node) => node['@type'] === 'ItemList');
    return catalog.itemListElement.map((entry) => entry.item);
  }

  it('enriches SSR products with brand, return policy and shipping details', () => {
    const [item] = productItems(baseContext);
    expect(item.brand).toEqual({ '@type': 'Brand', name: 'Base' });
    expect(item.offers.hasMerchantReturnPolicy).toEqual({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'MX',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 15
    });
    expect(item.offers.shippingDetails).toEqual({
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: 89, currency: 'MXN' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'MX' }
    });
  });

  it('falls back to MerchantReturnNotPermitted and omits shipping for unconfigured stores', () => {
    const [item] = productItems({
      ...baseContext,
      storeData: { ...baseContext.storeData, returnPolicyDays: undefined, shipping: undefined }
    });
    expect(item.offers.hasMerchantReturnPolicy.returnPolicyCategory).toBe('https://schema.org/MerchantReturnNotPermitted');
    expect(item.offers.shippingDetails).toBeUndefined();
  });

  it('keeps EUR stores free of guessed shipping destinations', () => {
    const [item] = productItems({
      ...baseContext,
      storeData: { ...baseContext.storeData, currency: 'EUR' },
      products: [{ id: 'rice', name: 'Arroz', price: 20, currency: 'EUR' }]
    });
    expect(item.offers.priceCurrency).toBe('EUR');
    expect(item.offers.shippingDetails).toBeUndefined();
    expect(item.offers.hasMerchantReturnPolicy).toBeUndefined();
  });
});
