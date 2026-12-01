// Shared storefront/publication capability resolver.
// This is the single source of truth for channels that can actually receive an order.
(function initStoreCapabilities(root) {
  'use strict';

  const PAYMENT_METHOD_ALIASES = Object.freeze({
    paypal: 'paypal',
    paypal_link: 'paypal',
    mercadolibre: 'mercadopago',
    mercadopago: 'mercadopago',
    mercadopago_link: 'mercadopago',
    whatsapp: 'whatsapp'
  });

  function normalizePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
  }

  // A 10-digit local number is ambiguous on wa.me — it opens Brazil (+55).
  // Qualify it with the store's market before any link is built
  // (ui-audit 2026-10-17 P2): es → MX +52, en → US +1, pt → BR +55.
  function normalizeWhatsAppPhone(value, localeHint) {
    const digits = String(value || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 10) {
      const market = String(localeHint || '').toLowerCase();
      const country = market.startsWith('pt') ? '55' : market.startsWith('en') ? '1' : '52';
      return country + digits;
    }
    return digits.length >= 11 && digits.length <= 15 ? digits : '';
  }

  function normalizeHttpUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const url = new URL(candidate);
      return url.protocol === 'https:' ? url.toString() : '';
    } catch {
      return '';
    }
  }

  function normalizeProviderUrl(value, provider) {
    const normalized = normalizeHttpUrl(value);
    if (!normalized) return '';

    const hostname = new URL(normalized).hostname.toLowerCase();
    if (provider === 'paypal') {
      const valid = hostname === 'paypal.me'
        || hostname === 'www.paypal.me'
        || hostname === 'paypal.com'
        || hostname.endsWith('.paypal.com');
      return valid ? normalized.replace(/\/$/, '') : '';
    }

    if (provider === 'mercadopago') {
      const valid = hostname === 'mercadopago.com'
        || hostname === 'www.mercadopago.com'
        || hostname.endsWith('.mercadopago.com')
        || hostname.endsWith('.mercadopago.com.mx')
        || hostname === 'mpago.la'
        || hostname.endsWith('.mpago.la')
        || hostname === 'mercadolibre.com'
        || hostname === 'www.mercadolibre.com'
        || hostname.endsWith('.mercadolibre.com');
      return valid ? normalized : '';
    }

    return '';
  }

  function resolve(store, options = {}) {
    const source = store && typeof store === 'object' ? store : {};
    const phone = normalizeWhatsAppPhone(
      source.phone || source.whatsapp || source.whatsappNumber,
      source.defaultLocale || source.locale
    );
    const paypalUrl = normalizeProviderUrl(source.paypalMeLink || source.paypalLink, 'paypal');
    const mercadoPagoUrl = normalizeProviderUrl(
      source.mercadoPagoLink || source.mercadopagoLink,
      'mercadopago'
    );
    const paypalSdkAvailable = options.paypalSdkAvailable === true;

    const capabilities = {
      whatsapp: Object.freeze({
        id: 'whatsapp',
        available: Boolean(phone),
        phone,
        url: phone ? `https://wa.me/${phone}` : ''
      }),
      paypal: Object.freeze({
        id: 'paypal',
        available: Boolean(paypalUrl || paypalSdkAvailable),
        url: paypalUrl,
        sdkAvailable: paypalSdkAvailable
      }),
      mercadopago: Object.freeze({
        id: 'mercadopago',
        available: Boolean(mercadoPagoUrl),
        url: mercadoPagoUrl
      })
    };

    return Object.freeze({
      ...capabilities,
      available: Object.freeze(
        ['whatsapp', 'paypal', 'mercadopago'].filter(id => capabilities[id].available)
      ),
      hasOrderChannel: Object.values(capabilities).some(capability => capability.available)
    });
  }

  function resolveMethod(store, method, options) {
    const canonicalMethod = PAYMENT_METHOD_ALIASES[String(method || '').toLowerCase()] || '';
    const capabilities = resolve(store, options);
    return canonicalMethod ? capabilities[canonicalMethod] : null;
  }

  root.MiniTiendAIStoreCapabilities = Object.freeze({
    PAYMENT_METHOD_ALIASES,
    normalizePhone,
    normalizeWhatsAppPhone,
    normalizeProviderUrl,
    resolve,
    resolveMethod
  });
})(typeof window !== 'undefined' ? window : globalThis);
