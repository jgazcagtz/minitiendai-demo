// Merchant-listing structured data helpers (schema.org/Product → Offer).
// Search Console "Fichas de comerciantes" expects brand, hasMerchantReturnPolicy
// and shippingDetails on product offers. Every emitted value must be true for
// the store: brand = the store's own name; shipping = the store's real
// configured rate; returns = the seller's declared window, or "not permitted"
// when the storefront advertises none (platform terms put return disclosure on
// the seller — MiniTiendAI never declares a policy on their behalf).
// Canonical implementation; js/merchant-schema.js mirrors it for the browser
// and tests/merchant-schema.test.js asserts both stay equivalent.

const SCHEMA_ORG = 'https://schema.org';

// Currencies the storefront can price in (js/store-format.js accepts any
// Intl currency) mapped to their single home market. The mapping is
// definitional for single-country currencies, including ones observed in
// production data (GTQ). EUR maps to no single country, so shipping details
// are omitted rather than guessed for it.
const CURRENCY_COUNTRY = Object.freeze({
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

export function buildProductBrand(storeName) {
  const name = String(storeName || '').trim();
  if (!name) return null;
  return { '@type': 'Brand', name: name.slice(0, 160) };
}

export function buildMerchantReturnPolicy(store, currency) {
  const country = countryForCurrency(currency);
  if (!country) return null;
  const days = store?.returnPolicyDays;
  if (typeof days === 'number' && Number.isInteger(days) && days > 0 && days <= 365) {
    return {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: country,
      returnPolicyCategory: `${SCHEMA_ORG}/MerchantReturnFiniteReturnWindow`,
      merchantReturnDays: days
    };
  }
  // No declared window: the storefront shows no return policy, so the only
  // truthful listing statement is that returns are not offered through it.
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: country,
    returnPolicyCategory: `${SCHEMA_ORG}/MerchantReturnNotPermitted`
  };
}

export function buildShippingDetails(store, currency) {
  const shipping = store?.shipping;
  if (!shipping || shipping.enabled !== true) return null;
  const rate = Number(shipping.flatRate);
  if (!Number.isFinite(rate) || rate < 0) return null;
  const country = countryForCurrency(currency);
  if (!country) return null;
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: { '@type': 'MonetaryAmount', value: rate, currency: String(currency).toUpperCase() },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: country }
  };
}

// Offer extension bundle for one product of `store` priced in `currency`.
// Returns only the fields that could be derived truthfully.
export function buildMerchantOfferFields(store, currency) {
  const fields = {
    hasMerchantReturnPolicy: buildMerchantReturnPolicy(store, currency),
    shippingDetails: buildShippingDetails(store, currency)
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null));
}
