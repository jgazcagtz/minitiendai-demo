(function initializeStorePublicUrl(root) {
  'use strict';

  const SUPPORTED_LOCALES = new Set(['es', 'en', 'pt']);

  function normalizeActiveDomain(store) {
    if (!store || store.customDomainStatus !== 'active') return '';
    const value = String(store.customDomain || '').trim().toLowerCase().replace(/\.$/, '');
    if (!value || value.length > 253 || /[\s/:?#@]/.test(value)) return '';
    try {
      const hostname = new URL(`https://${value}`).hostname.toLowerCase();
      return hostname === value ? hostname : '';
    } catch {
      return '';
    }
  }

  function normalizedLocale(value) {
    const locale = String(value || '').toLowerCase().split('-')[0];
    return SUPPORTED_LOCALES.has(locale) ? locale : 'es';
  }

  // Growth attribution (utm_source/medium/campaign/content) for QR prints,
  // share cards and the storefront footer. Values are slugified so a caller
  // can never smuggle extra parameters or markup into the built URL; unknown
  // keys are ignored. Private preview URLs never carry campaign parameters.
  const UTM_KEYS = ['source', 'medium', 'campaign', 'content'];

  function cleanUtmValue(value) {
    const slug = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .slice(0, 64)
      .replace(/^-+|-+$/g, '');
    return slug;
  }

  function applyUtmParameters(parameters, utm) {
    if (!utm || typeof utm !== 'object') return parameters;
    for (const key of UTM_KEYS) {
      const clean = cleanUtmValue(utm[key]);
      if (clean) parameters.set(`utm_${key}`, clean);
    }
    return parameters;
  }

  function platformStoreUrl(store, options = {}) {
    const origin = String(options.origin || root.location?.origin || 'https://minitiendai.com').replace(/\/$/, '');
    const id = String(store?.id || '');
    const locale = normalizedLocale(options.locale || store?.defaultLocale || store?.language);
    // Editor previews stay on the store.html shell (private, noindex).
    if (options.preview === true) {
      const parameters = new URLSearchParams({ id, preview: '1' });
      if (locale !== 'es') parameters.set('lang', locale);
      return `${origin}/store.html?${parameters.toString()}`;
    }
    const cleanPath = `${origin}/tienda/${encodeURIComponent(id)}`;
    if (locale === 'es' && !options.utm) return cleanPath;
    const parameters = new URLSearchParams();
    if (locale !== 'es') parameters.set('lang', locale);
    applyUtmParameters(parameters, options.utm);
    return parameters.toString() ? `${cleanPath}?${parameters.toString()}` : cleanPath;
  }

  function publicStoreUrl(store, options = {}) {
    const activeDomain = normalizeActiveDomain(store);
    if (!activeDomain || options.preview === true) return platformStoreUrl(store, options);
    const url = new URL(`https://${activeDomain}/`);
    const locale = normalizedLocale(options.locale || store?.defaultLocale || store?.language);
    if (locale !== 'es') url.searchParams.set('lang', locale);
    applyUtmParameters(url.searchParams, options.utm);
    return url.toString();
  }

  const api = Object.freeze({
    normalizeActiveDomain,
    platformStoreUrl,
    publicStoreUrl
  });

  root.MiniTiendaStoreUrl = api;
  root.publicStoreUrl = publicStoreUrl;
})(globalThis);
