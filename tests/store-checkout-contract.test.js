import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const checkoutSource = readFileSync(new URL('../js/cart-checkout.js', import.meta.url), 'utf8');
const capabilitiesSource = readFileSync(new URL('../js/store-capabilities.js', import.meta.url), 'utf8');
const cartSource = readFileSync(new URL('../js/cart.js', import.meta.url), 'utf8');
const storeHtml = readFileSync(new URL('../store.html', import.meta.url), 'utf8');

function loadCheckout(overrides = {}) {
  const context = vm.createContext({ URL, window: {}, ...overrides });
  vm.runInContext(capabilitiesSource, context);
  vm.runInContext(checkoutSource, context);
  return context;
}

function makePaymentModalContext(store) {
  const mercadoOption = { style: {}, querySelector: vi.fn(() => ({ textContent: '' })) };
  const whatsappOption = { style: {}, querySelector: vi.fn(() => ({ textContent: '' })) };
  const paymentMethods = {
    querySelector: vi.fn(() => null),
    appendChild: vi.fn()
  };
  const document = {
    body: { style: {} },
    createElement: vi.fn(() => ({})),
    getElementById: vi.fn(() => null),
    querySelector: vi.fn(selector => ({
      '.payment-option[data-method="paypal"]': null,
      '.payment-option[data-method="mercadolibre"]': mercadoOption,
      '.payment-option[data-method="whatsapp"]': whatsappOption,
      '.payment-methods': paymentMethods
    })[selector] || null)
  };

  const context = loadCheckout({
    appliedCoupon: null,
    cart: [{ id: 'product-1' }],
    closeCart: vi.fn(),
    document,
    getEffectiveStoreData: vi.fn(() => store),
    paymentModal: { classList: { add: vi.fn(), remove: vi.fn() } },
    couponDiscountAmount: 0,
    renderOrderItems: vi.fn(),
    showNotification: vi.fn()
  });

  return { context, document, mercadoOption, paymentMethods, whatsappOption };
}

describe('store checkout contact contract', () => {
  it('keeps floating-cart visibility under responsive CSS control', () => {
    expect(cartSource).toContain("cartIcon.style.removeProperty('display')");
    expect(cartSource).not.toContain("cartIcon.style.display = 'flex'");
  });

  it('normalizes only WhatsApp-compatible phone lengths', () => {
    const { window } = loadCheckout();

    expect(window.normalizeCheckoutPhone('+52 (55) 1234-5678')).toBe('525512345678');
    expect(window.normalizeCheckoutPhone('123456789')).toBe('');
    expect(window.normalizeCheckoutPhone('1234567890123456')).toBe('');
  });

  it('hides WhatsApp and renders an honest unavailable state for an invalid store phone', () => {
    const { context, paymentMethods, whatsappOption } = makePaymentModalContext({ phone: '12345' });

    context.window.openPaymentModal();

    expect(whatsappOption.style.display).toBe('none');
    expect(paymentMethods.appendChild).toHaveBeenCalledTimes(1);
    expect(paymentMethods.appendChild.mock.calls[0][0].innerHTML).toContain('aún no tiene un método de pago disponible');
  });

  it('exposes WhatsApp for a valid normalized store phone', () => {
    const { context, paymentMethods, whatsappOption } = makePaymentModalContext({ phone: '+52 55 1234 5678' });

    context.window.openPaymentModal();

    expect(whatsappOption.style.display).toBe('flex');
    expect(paymentMethods.appendChild).not.toHaveBeenCalled();
  });

  it('splits tracking into email + phone fields and always sends the phone (audit B7/B5)', () => {
    expect(storeHtml).toContain('id="track-order-email"');
    expect(storeHtml).toContain('id="track-order-phone"');
    expect(storeHtml).not.toContain('id="track-order-contact"');
    // The tracking script is externalized for the strict CSP (audit B5).
    expect(storeHtml).toContain('<script src="/js/store-tracking.js"></script>');
    expect(storeHtml).not.toMatch(/<script>\s*\r?\n\s*\(function/);
    const trackingSource = readFileSync(new URL('../js/store-tracking.js', import.meta.url), 'utf8');
    expect(trackingSource).toContain("'&phone=' + encodeURIComponent(phone)");
    expect(trackingSource).toContain("'&email=' + encodeURIComponent(email)");
  });

  it('supports per-store checkout memory and last-order tracking shortcuts', () => {
    expect(storeHtml).toContain('id="remember-customer-info"');
    expect(storeHtml).toContain('id="track-last-order-btn"');
    expect(cartSource).toContain('getCustomerInfoStorageKey()');
    expect(cartSource).toContain('ministore:customer-info:');
    expect(cartSource).toContain('ministore:last-order:');
    expect(cartSource).toContain('saveLastOrderForStore(data, { email: payload.customerEmail, phone: payload.customerPhone })');
    expect(checkoutSource).toContain('persistCustomerInfoPreference');
    expect(storeHtml).toContain('fillLastOrderTracking');
  });

  it('uses localized custom checkout validation with an error summary and field relationships', () => {
    expect(storeHtml).toMatch(/<form id="customer-info-form" novalidate>/);
    expect(storeHtml).toContain('id="checkout-validation-summary"');
    expect(storeHtml).toContain('role="alert"');
    for (const field of ['name', 'phone', 'email', 'address']) {
      expect(storeHtml).toContain(`id="customer-${field}-error"`);
      expect(storeHtml).toContain(`customer-${field}-error`);
    }
    expect(checkoutSource).toContain("field?.setAttribute?.('aria-invalid', 'true')");
    expect(checkoutSource).toContain("summary.focus?.()");
  });
});

// Direct "Pedir por WhatsApp" from the cart — same message shape the checkout
// WhatsApp flow sends (product lines + total), merchant's configured number
// resolved through the shared capability registry (never hardcoded).
function cartWhatsappRuntime(store, cartItems, { withLocale = true } = {}) {
  const templates = {
    whatsappCartMessage: '¡Hola! Quiero hacer este pedido:\n\n{items}\n\n*Total:* {total}\n\n¿Me lo pueden confirmar?'
  };
  const storeLocale = withLocale
    ? {
      t: (key, replacements = {}) => String(templates[key] || key).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => (
        Object.prototype.hasOwnProperty.call(replacements, name) ? String(replacements[name]) : match
      ))
    }
    : undefined;
  const context = loadCheckout({
    cart: cartItems,
    customerInfo: { name: '', phone: '', email: '', address: '', deliveryType: 'pickup', notes: '' },
    getEffectiveStoreData: vi.fn(() => store),
    showNotification: vi.fn(),
    window: {
      open: vi.fn(),
      ...(storeLocale ? { StoreLocale: storeLocale } : {}),
      StoreFormat: { formatMoney: value => `$${Number(value || 0).toFixed(2)}` }
    }
  });
  return context;
}

describe('cart WhatsApp direct order', () => {
  const cartItems = [
    { id: 'p1', name: 'Café de olla', price: 50, quantity: 1 },
    { id: 'p2', name: 'Concha', price: 18, quantity: 1, selectedVariants: { Color: 'Azul' } }
  ];

  it('builds the wa.me link with the merchant number and the cart detail', () => {
    const context = cartWhatsappRuntime({ id: 's1', name: 'Demo', phone: '+52 55 1234 5678', defaultLocale: 'es' }, cartItems);

    const url = context.window.buildCartWhatsAppUrl();
    expect(url).toMatch(/^https:\/\/wa\.me\/525512345678\?text=/);

    const message = decodeURIComponent(url.split('?text=')[1]);
    expect(message).toContain('• Café de olla x1 - $50.00');
    expect(message).toContain('• Concha (Azul) x1 - $18.00');
    expect(message).toContain('*Total:* $68.00');
  });

  it('keeps the storefront greeting template so the merchant sees one message shape', () => {
    const context = cartWhatsappRuntime({ id: 's1', name: 'Demo', phone: '+52 55 1234 5678', defaultLocale: 'es' }, cartItems);

    const message = decodeURIComponent(context.window.buildCartWhatsAppUrl().split('?text=')[1]);
    expect(message).toContain('¡Hola! Quiero hacer este pedido:');
    expect(message).toContain('¿Me lo pueden confirmar?');
  });

  it('opens the merchant chat on click and reports honestly without a usable number', () => {
    const valid = cartWhatsappRuntime({ id: 's1', name: 'Demo', phone: '+52 55 1234 5678', defaultLocale: 'es' }, cartItems);
    valid.window.orderCartViaWhatsApp();
    expect(valid.window.open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa\.me\/525512345678\?text=/), '_blank', 'noopener');

    const invalid = cartWhatsappRuntime({ id: 's1', name: 'Demo', phone: '12345', defaultLocale: 'es' }, cartItems);
    invalid.window.orderCartViaWhatsApp();
    expect(invalid.window.open).not.toHaveBeenCalled();
    expect(invalid.showNotification).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('returns no link for an empty cart or an unresolvable merchant number', () => {
    expect(cartWhatsappRuntime({ id: 's1', phone: '+52 55 1234 5678' }, []).window.buildCartWhatsAppUrl()).toBe('');
    expect(cartWhatsappRuntime({ id: 's1', phone: '12345' }, cartItems).window.buildCartWhatsAppUrl()).toBe('');
  });

  it('exposes the cart WhatsApp action only with items and a valid number in the storefront', () => {
    expect(storeHtml).toContain('id="cart-whatsapp-btn"');
    expect(storeHtml).toContain('data-store-i18n="orderViaWhatsapp"');
    // The cart action button resolves the merchant capability before appearing
    // and rides the checkout bundle for the message builder.
    expect(cartSource).toContain("getElementById('cart-whatsapp-btn')");
    expect(cartSource).toContain('?.whatsapp?.available');
    expect(cartSource).toContain("runCheckoutAction('orderCartViaWhatsApp')");
  });
});
