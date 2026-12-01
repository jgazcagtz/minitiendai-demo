import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const capabilitiesSource = readFileSync(new URL('../js/store-capabilities.js', import.meta.url), 'utf8');
const checkoutSource = readFileSync(new URL('../js/cart-checkout.js', import.meta.url), 'utf8');

function fakeElement(extra = {}) {
  return {
    addEventListener: vi.fn(),
    dataset: {},
    disabled: false,
    focus: vi.fn(),
    hidden: true,
    innerHTML: '',
    removeAttribute: vi.fn(),
    setAttribute: vi.fn(),
    textContent: '',
    ...extra
  };
}

function loadCheckout({ method = 'whatsapp', result, store, clientTotal = 120 } = {}) {
  const elements = {
    'back-to-payment': fakeElement(),
    'checkout-action-message': fakeElement(),
    'checkout-action-status': fakeElement(),
    'checkout-action-title': fakeElement(),
    'confirm-order-btn': fakeElement(),
    'continue-whatsapp-unregistered': fakeElement()
  };
  const document = {
    getElementById: vi.fn(id => elements[id] || null)
  };
  const open = vi.fn(() => ({ opener: {} }));
  const submitOrderToServer = vi.fn(async () => result || {
    ok: true,
    orderNumber: 'PED-SERVER-001',
    total: clientTotal
  });
  const showNotification = vi.fn();
  const cart = [{ id: 'product-1', name: 'Café', price: 120, quantity: 1 }];
  const window = { open };
  const context = vm.createContext({
    URL,
    appliedCoupon: null,
    cart,
    console,
    couponDiscountAmount: 0,
    customerInfo: {
      name: 'Ana',
      phone: '5512345678',
      email: 'ana@example.com',
      address: '',
      deliveryType: 'pickup',
      notes: ''
    },
    document,
    getEffectiveStoreData: vi.fn(() => store || {
      phone: '+52 55 1234 5678',
      paypalMeLink: 'https://paypal.me/casa',
      mercadoPagoLink: 'https://mpago.la/abc'
    }),
    getFinalTotal: vi.fn(() => clientTotal),
    selectedPaymentMethod: method,
    shippingCost: 0,
    showNotification,
    submitOrderToServer,
    window
  });
  vm.runInContext(capabilitiesSource, context, { filename: 'js/store-capabilities.js' });
  vm.runInContext(checkoutSource, context, { filename: 'js/cart-checkout.js' });

  return {
    api: context.window.MiniTiendAICheckout,
    cart,
    elements,
    open,
    showNotification,
    submitOrderToServer
  };
}

describe('checkout fail-closed handoff', () => {
  it.each([
    ['stripe_checkout', 'https://checkout.stripe.com/c/pay/test'],
    ['mercadopago_checkout', 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=test'],
    ['paypal_checkout', 'https://www.paypal.com/checkoutnow?token=test']
  ])('hands off %s only after the server creates its session, without declaring payment success', async (method, url) => {
    const harness = loadCheckout({ method, result: { ok: true, orderNumber: 'PED-HOSTED-001', total: 120, paymentSession: { status: 'pending', url } } });
    await harness.api.processConfirmedOrder();
    expect(harness.submitOrderToServer).toHaveBeenCalledWith({ paymentMethod: method, total: 120 });
    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('pending');
    await harness.api.processConfirmedOrder();
    expect(harness.open).toHaveBeenCalledWith(url, '_blank');
    expect(harness.submitOrderToServer).toHaveBeenCalledTimes(1);
    expect(harness.cart).toHaveLength(1);
    expect(harness.showNotification).not.toHaveBeenCalledWith(expect.any(String), 'success');
  });

  it.each(['javascript:alert(1)', 'https://checkout.stripe.com.evil.test/pay', 'https://attacker.test/pay', 'https://user:pass@checkout.stripe.com/pay'])('rejects a hostile hosted URL: %s', async url => {
    const harness = loadCheckout({ method: 'stripe_checkout', result: { ok: true, orderNumber: 'PED-HOSTED-002', total: 120, paymentSession: { status: 'pending', url } } });
    await harness.api.processConfirmedOrder();
    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('pending');
    expect(harness.cart).toHaveLength(1);
  });

  it('preserves a registered order when hosted session creation needs a retry', async () => {
    const harness = loadCheckout({ method: 'stripe_checkout', result: { ok: true, orderNumber: 'PED-HOSTED-RETRY', total: 120, paymentSession: { status: 'creation_retry', url: null } } });
    const result = await harness.api.processConfirmedOrder();
    expect(result.error.code).toBe('payment_session_unavailable');
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('pending');
    expect(harness.elements['checkout-action-message'].textContent).toContain('mismo pedido');
    expect(harness.open).not.toHaveBeenCalled();
  });

  it.each([
    ['409 conflict', 'store_not_published'],
    ['429 rate limit', 'rate_limited'],
    ['500 response', 'write_failed'],
    ['offline request', 'network_error']
  ])('preserves the cart and never opens a channel on %s', async (_label, code) => {
    const harness = loadCheckout({ result: { ok: false, error: { code } } });

    await harness.api.processConfirmedOrder();

    expect(harness.cart).toHaveLength(1);
    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('error');
    expect(harness.elements['confirm-order-btn'].innerHTML).toContain('Reintentar');
    expect(harness.showNotification).not.toHaveBeenCalledWith(expect.any(String), 'success');
  });

  it('rejects a nominal API success that omits the server tracking number', async () => {
    const harness = loadCheckout({ result: { ok: true } });

    await harness.api.processConfirmedOrder();

    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.cart).toHaveLength(1);
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('error');
  });

  it.each([
    ['paypal', 'paypal_link', 'paypal.me'],
    ['mercadolibre', 'mercadopago_link', 'mpago.la'],
    ['whatsapp', 'whatsapp', 'wa.me']
  ])('persists %s before exposing its explicit external handoff', async (method, serverMethod, hostname) => {
    const harness = loadCheckout({ method });

    await harness.api.processConfirmedOrder();

    expect(harness.submitOrderToServer).toHaveBeenCalledWith({ paymentMethod: serverMethod, total: 120 });
    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.cart).toHaveLength(1);
    expect(harness.elements['checkout-action-message'].textContent).toContain('PED-SERVER-001');

    harness.api.processConfirmedOrder();

    expect(harness.open).toHaveBeenCalledTimes(1);
    expect(new URL(harness.open.mock.calls[0][0]).hostname).toBe(hostname);
    expect(harness.cart).toHaveLength(1);
    expect(harness.showNotification).not.toHaveBeenCalledWith(expect.stringContaining('Pago exitoso'), 'success');
  });

  it('keeps the registered pending order and cart when a popup is blocked', async () => {
    const harness = loadCheckout({ method: 'paypal' });
    harness.open.mockReturnValue(null);

    await harness.api.processConfirmedOrder();
    const opened = await harness.api.processConfirmedOrder();

    expect(opened).toBe(false);
    expect(harness.cart).toHaveLength(1);
    expect(harness.submitOrderToServer).toHaveBeenCalledTimes(1);
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('error');
    expect(harness.elements['checkout-action-message'].textContent).toContain('carrito');
  });

  it('builds the PayPal amount from the authoritative server total', async () => {
    const harness = loadCheckout({
      method: 'paypal',
      clientTotal: 120,
      result: { ok: true, orderNumber: 'PED-AUTH-001', total: 999.99 }
    });

    await harness.api.processConfirmedOrder();
    expect(harness.open).not.toHaveBeenCalled();

    await harness.api.processConfirmedOrder();
    const openedUrl = new URL(harness.open.mock.calls[0][0]);

    expect(openedUrl.pathname).toBe('/casa/999.99MXN');
    expect(openedUrl.pathname).not.toContain('120.00');
  });

  it('places the authoritative amount before a PayPal.me query and fragment', async () => {
    const harness = loadCheckout({
      method: 'paypal',
      clientTotal: 120,
      result: { ok: true, orderNumber: 'PED-AUTH-QUERY', total: 999.99 },
      store: {
        paypalMeLink: 'https://paypal.me/casa?locale.x=es_MX#checkout'
      }
    });

    await harness.api.processConfirmedOrder();
    await harness.api.processConfirmedOrder();
    const openedUrl = new URL(harness.open.mock.calls[0][0]);

    // Amount is currency-qualified (paypal.me/USER/10.00MXN) so non-USD
    // stores are not charged in the recipient's default currency.
    expect(openedUrl.pathname).toBe('/casa/999.99MXN');
    expect(openedUrl.searchParams.get('locale.x')).toBe('es_MX');
    expect(openedUrl.hash).toBe('#checkout');
  });

  it('fails closed for a PayPal.me link that already contains extra path state', async () => {
    const harness = loadCheckout({
      method: 'paypal',
      result: { ok: true, orderNumber: 'PED-AUTH-PATH', total: 999.99 },
      store: {
        paypalMeLink: 'https://paypal.me/casa/120.00'
      }
    });

    const response = await harness.api.processConfirmedOrder();

    expect(response).toEqual({
      ok: false,
      error: {
        code: 'invalid_payment_link',
        message: 'Invalid PayPal payment link'
      }
    });
    expect(harness.open).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['string', '999.99'],
    ['zero', 0],
    ['negative', -1],
    ['non-finite', Infinity],
    ['overflowing', Number.MAX_VALUE]
  ])('fails closed when the PayPal server total is %s', async (_label, serverTotal) => {
    const harness = loadCheckout({
      method: 'paypal',
      result: { ok: true, orderNumber: 'PED-AUTH-INVALID', total: serverTotal }
    });

    const response = await harness.api.processConfirmedOrder();

    expect(response).toEqual({
      ok: false,
      error: {
        code: 'invalid_order_response',
        message: 'Missing authoritative order total'
      }
    });
    expect(harness.open).not.toHaveBeenCalled();
    expect(harness.elements['checkout-action-status'].dataset.state).toBe('error');
  });

  it('uses the authoritative server total in the registered WhatsApp message', async () => {
    const harness = loadCheckout({
      method: 'whatsapp',
      clientTotal: 120,
      result: { ok: true, orderNumber: 'PED-AUTH-002', total: 999.99 }
    });

    await harness.api.processConfirmedOrder();
    await harness.api.processConfirmedOrder();
    const message = new URL(harness.open.mock.calls[0][0]).searchParams.get('text');

    expect(message).toContain('*Total:* $999.99');
    expect(message).not.toContain('*Total:* $120.00');
  });

  it('keeps Mercado Pago compatible when a legacy success omits total', async () => {
    const harness = loadCheckout({
      method: 'mercadolibre',
      result: { ok: true, orderNumber: 'PED-MP-001' }
    });

    await harness.api.processConfirmedOrder();
    await harness.api.processConfirmedOrder();

    expect(harness.open).toHaveBeenCalledWith('https://mpago.la/abc', '_blank');
  });

  it('offers unregistered WhatsApp only after registration failure and omits tracking claims', async () => {
    const harness = loadCheckout({
      method: 'whatsapp',
      result: { ok: false, error: { code: 'write_failed' } }
    });

    await harness.api.processConfirmedOrder();
    expect(harness.elements['continue-whatsapp-unregistered'].hidden).toBe(false);

    const opened = harness.api.continueWhatsAppWithoutRegistration();
    const message = new URL(harness.open.mock.calls[0][0]).searchParams.get('text');

    expect(opened).toBe(true);
    expect(message).not.toMatch(/PED-|Número de pedido|Order number/i);
    expect(harness.cart).toHaveLength(1);
    expect(harness.showNotification).not.toHaveBeenCalledWith(expect.any(String), 'success');
    expect(harness.elements['checkout-action-message'].textContent).toContain('No se creó un pedido');
  });
});
