// Storefront formatting shared by cards, cart, checkout, and share messages.
(function initStoreFormat(root) {
  'use strict';

  const DEFAULT_CURRENCY = 'MXN';
  const LOCALE_TAGS = Object.freeze({ es: 'es-MX', en: 'en-US', pt: 'pt-BR' });
  // Mirrors GENERATION_CURRENCIES on the server (api/lib/generated-store-review.js).
  // The wizard and dashboard settings render their currency pickers from it.
  const STORE_CURRENCIES = Object.freeze([
    'MXN', 'USD', 'EUR', 'CAD', 'GBP', 'CHF', 'PLN',
    'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'UYU', 'BOB', 'PYG', 'GTQ', 'DOP', 'CRC'
  ]);
  const STORE_CURRENCY_SET = new Set(STORE_CURRENCIES);
  const supportedCurrencies = typeof Intl.supportedValuesOf === 'function'
    ? new Set(Intl.supportedValuesOf('currency'))
    : new Set(STORE_CURRENCIES);
  const formatterCache = new Map();

  function normalizeLocale(value) {
    const token = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
    return LOCALE_TAGS[token] || LOCALE_TAGS.es;
  }

  function normalizeCurrency(value) {
    const token = String(value || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(token) || !supportedCurrencies.has(token)) return DEFAULT_CURRENCY;
    try {
      new Intl.NumberFormat('es-MX', { style: 'currency', currency: token }).format(0);
      return token;
    } catch {
      return DEFAULT_CURRENCY;
    }
  }

  function isStoreCurrency(value) {
    // Direct membership check: normalizeCurrency's MXN fallback must not make
    // an unsupported code look supported.
    const token = String(value || '').trim().toUpperCase();
    return STORE_CURRENCY_SET.has(token);
  }

  function currentLocale() {
    return normalizeLocale(
      root.StoreLocale?.getLocale?.() ||
      root.storeData?.defaultLocale ||
      root.document?.documentElement?.lang
    );
  }

  function currentCurrency(entity) {
    return normalizeCurrency(entity?.currency || root.storeData?.currency || DEFAULT_CURRENCY);
  }

  function getFormatter(locale, currency) {
    const key = `${locale}:${currency}`;
    if (!formatterCache.has(key)) {
      // Fraction digits stay at the currency's own convention: CLP, COP and
      // PYG are zero-decimal and must not render forced ".00" cents.
      formatterCache.set(key, new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol'
      }));
    }
    return formatterCache.get(key);
  }

  function formatMoney(value, options = {}) {
    const amount = Number(value);
    const safeAmount = Number.isFinite(amount) ? amount : 0;
    const locale = normalizeLocale(options.locale || currentLocale());
    const currency = normalizeCurrency(options.currency || options.entity?.currency || currentCurrency(options.entity));
    return getFormatter(locale, currency).format(safeAmount);
  }

  function formatDiscount(value, options = {}) {
    return formatMoney(-Math.abs(Number(value) || 0), options);
  }

  root.StoreFormat = Object.freeze({
    DEFAULT_CURRENCY,
    LOCALE_TAGS,
    STORE_CURRENCIES,
    currentCurrency,
    currentLocale,
    formatDiscount,
    formatMoney,
    isStoreCurrency,
    normalizeCurrency,
    normalizeLocale
  });
})(window);
