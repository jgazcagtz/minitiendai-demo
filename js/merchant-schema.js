// Merchant-listing structured data helpers for the storefront (classic script).
// Browser mirror of api/lib/merchant-schema.js — keep the logic identical;
// tests/merchant-schema.test.js asserts both implementations stay equivalent.
// Attached as window.MerchantSchema for js/store-render.js product schema.
(function initMerchantSchema(root) {
  'use strict';

  var SCHEMA_ORG = 'https://schema.org';

  // Single-country currencies including ones observed in production (GTQ);
  // EUR maps to no single country and is omitted rather than guessed.
  var CURRENCY_COUNTRY = Object.freeze({
    MXN: 'MX',
    USD: 'US',
    CAD: 'CA',
    BRL: 'BR',
    ARS: 'AR',
    CLP: 'CL',
    COP: 'CO',
    PEN: 'PE',
    UYU: 'UY',
    GTQ: 'GT',
    DOP: 'DO',
    HNL: 'HN',
    NIO: 'NI',
    CRC: 'CR',
    PAB: 'PA',
    BOB: 'BO',
    PYG: 'PY'
  });

  function countryForCurrency(currency) {
    return CURRENCY_COUNTRY[String(currency || '').toUpperCase()] || null;
  }

  function buildProductBrand(storeName) {
    var name = String(storeName || '').trim();
    if (!name) return null;
    return { '@type': 'Brand', name: name.slice(0, 160) };
  }

  function buildMerchantReturnPolicy(store, currency) {
    var country = countryForCurrency(currency);
    if (!country) return null;
    var days = store && store.returnPolicyDays;
    if (typeof days === 'number' && Number.isInteger(days) && days > 0 && days <= 365) {
      return {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: country,
        returnPolicyCategory: SCHEMA_ORG + '/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: days
      };
    }
    // No declared window: the storefront shows no return policy, so the only
    // truthful listing statement is that returns are not offered through it.
    return {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: country,
      returnPolicyCategory: SCHEMA_ORG + '/MerchantReturnNotPermitted'
    };
  }

  function buildShippingDetails(store, currency) {
    var shipping = store && store.shipping;
    if (!shipping || shipping.enabled !== true) return null;
    var rate = Number(shipping.flatRate);
    if (!Number.isFinite(rate) || rate < 0) return null;
    var country = countryForCurrency(currency);
    if (!country) return null;
    return {
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: rate, currency: String(currency).toUpperCase() },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: country }
    };
  }

  function buildMerchantOfferFields(store, currency) {
    var fields = {
      hasMerchantReturnPolicy: buildMerchantReturnPolicy(store, currency),
      shippingDetails: buildShippingDetails(store, currency)
    };
    return Object.keys(fields)
      .filter(function (key) { return fields[key] !== null; })
      .reduce(function (output, key) { output[key] = fields[key]; return output; }, {});
  }

  root.MerchantSchema = Object.freeze({
    buildProductBrand: buildProductBrand,
    buildMerchantReturnPolicy: buildMerchantReturnPolicy,
    buildShippingDetails: buildShippingDetails,
    buildMerchantOfferFields: buildMerchantOfferFields
  });
})(typeof window !== 'undefined' ? window : globalThis);
