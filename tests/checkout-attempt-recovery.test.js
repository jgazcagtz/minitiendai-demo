import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const cartSource = readFileSync(new URL('../js/cart.js', import.meta.url), 'utf8');
const checkoutSource = readFileSync(new URL('../js/cart-checkout.js', import.meta.url), 'utf8');
const resumeSource = readFileSync(new URL('../js/store-payment-resume.js', import.meta.url), 'utf8');
const attemptStorageKey = 'ministore:order-key:fixture-store';
const lastOrderStorageKey = 'ministore:last-order:fixture-store';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: vi.fn(key => values.delete(key))
  };
}

function loadRecovery({ attemptKey, lastOrder, locale = 'en', sessionData, localData } = {}) {
  const sessionStorage = sessionData || storage();
  const localStorage = localData || storage();
  // C5 (2026-10-31): the order-key/payment-attempt state is durable
  // (localStorage, per store) so a hosted-payment return survives the
  // browser discarding the tab session.
  if (attemptKey) localStorage.setItem(attemptStorageKey, attemptKey);
  if (lastOrder) localStorage.setItem(lastOrderStorageKey, JSON.stringify({ contact: 'ana@example.com', ...lastOrder }));
  const reviewNewCart = vi.fn();
  const showNotification = vi.fn();
  const elements = Object.fromEntries(['saved-payment-attempt', 'saved-payment-title', 'saved-payment-description', 'saved-payment-result', 'resume-payment-attempt', 'saved-payment-track', 'saved-payment-new-order'].map(id => [id, { hidden: true, textContent: '', disabled: false }]));
  const context = vm.createContext({
    URL,
    URLSearchParams,
    CustomEvent: class {},
    window: {
      location: { search: '?id=fixture-store' },
      dispatchEvent() {},
      addEventListener() {},
      open: vi.fn(() => ({ opener: {} })),
      StoreLocale: { getLocale: () => locale, t: key => key }
    },
    document: { readyState: 'loading', addEventListener() {}, getElementById: id => elements[id] || null, documentElement: { lang: locale } },
    sessionStorage,
    localStorage,
    reviewNewCart,
    showNotification,
    crypto: { randomUUID: () => 'new-attempt-key' },
    fetch: vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, orderId: 'order-1', orderNumber: 'PED-1', total: 120, paymentSession: { status: 'pending', url: null } }) })),
    console,
    setTimeout: vi.fn()
  });
  vm.runInContext(cartSource, context);
  vm.runInContext(checkoutSource, context);
  vm.runInContext(resumeSource, context);
  vm.runInContext('openCustomerInfoModal = reviewNewCart;', context);
  return { context, api: context.window.MiniTiendAICheckout, sessionStorage, localStorage, reviewNewCart, showNotification, elements };
}

describe('verified payment attempt recovery', () => {
  it.each(['paid', 'partially_refunded', 'refunded', 'failed', 'expired'])('allows a new cart after verified %s on a return origin without a saved attempt', status => {
    const harness = loadRecovery();
    expect(harness.api.startNewOrderAfterVerification('PED-RETURN', status)).toBe(true);
    expect(harness.reviewNewCart).toHaveBeenCalledOnce();
    expect(harness.localStorage.removeItem).not.toHaveBeenCalled();
    expect(harness.sessionStorage.removeItem).not.toHaveBeenCalled();
    expect(harness.context.fetch).not.toHaveBeenCalled();
  });

  it('does not start a new order for a pending payment even without local state', () => {
    const harness = loadRecovery();
    expect(harness.api.startNewOrderAfterVerification('PED-PENDING', 'pending')).toBe(false);
    expect(harness.reviewNewCart).not.toHaveBeenCalled();
  });

  it('clears only the attempt identity saved with the verified order', () => {
    const harness = loadRecovery({ attemptKey: 'attempt-1', lastOrder: { orderNumber: 'PED-1', idempotencyKey: 'attempt-1' } });
    harness.localStorage.setItem('ministore:order-key:another-store', 'unrelated-store-attempt');
    expect(harness.api.startNewOrderAfterVerification('PED-1', 'paid')).toBe(true);
    expect(harness.localStorage.getItem(attemptStorageKey)).toBeNull();
    expect(harness.localStorage.getItem('ministore:order-key:another-store')).toBe('unrelated-store-attempt');
  });

  it.each([
    { orderNumber: 'PED-OTHER', idempotencyKey: 'attempt-1' },
    { orderNumber: 'PED-1', idempotencyKey: 'older-attempt' },
    { orderNumber: 'PED-1' },
    undefined
  ])('preserves an unrelated or unverifiable local attempt and explains recovery', lastOrder => {
    const harness = loadRecovery({ attemptKey: 'attempt-1', lastOrder });
    expect(harness.api.startNewOrderAfterVerification('PED-1', 'paid')).toBe(false);
    expect(harness.localStorage.getItem(attemptStorageKey)).toBe('attempt-1');
    expect(harness.reviewNewCart).not.toHaveBeenCalled();
    expect(harness.showNotification).toHaveBeenCalledWith(expect.stringContaining('Check the last order or retry that checkout'), 'error');
  });

  it('saves the exact attempt identity with a durable hosted order for later verified recovery', async () => {
    const harness = loadRecovery();
    vm.runInContext("customerInfo.email = 'ana@example.com';", harness.context);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 120 })", harness.context);
    const saved = JSON.parse(harness.localStorage.getItem(lastOrderStorageKey));
    expect(saved).toMatchObject({ orderNumber: 'PED-1', idempotencyKey: 'new-attempt-key' });
    expect(harness.localStorage.getItem(attemptStorageKey)).toBe('new-attempt-key');
    expect(harness.api.startNewOrderAfterVerification('PED-1', 'expired')).toBe(true);
  });
});

function prepareOriginalCart(harness) {
  vm.runInContext(`
    cart = [{ id: 'last-item', name: 'Last item', quantity: 1, price: 120, selectedVariants: { Size: 'Large' } }];
    customerInfo = { name: 'Ana', email: 'ana@example.com', phone: '5512345678', address: 'Original address', deliveryType: 'delivery', notes: 'Original notes' };
    selectedShippingMethod = 'delivery'; shippingCost = 25; appliedCoupon = { code: 'ORIGINAL' };
    saveCartToStorage();
  `, harness.context);
}

describe('frozen hosted checkout resumption', () => {
  it.each(['paid', 'partially_refunded', 'refunded'])('preserves the edited next cart after verified %s', async status => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    vm.runInContext("cart = [{ id: 'next-item', name: 'Later purchase', quantity: 2, price: 50 }]; saveCartToStorage();", harness.context);
    expect(harness.api.startNewOrderAfterVerification('PED-1', status)).toBe(true);
    expect(harness.context.window.getCartItems()).toMatchObject([{ id: 'next-item', quantity: 2 }]);
    expect(JSON.parse(harness.localStorage.getItem('ministore:cart:fixture-store'))).toMatchObject([{ id: 'next-item', quantity: 2 }]);
    expect(harness.localStorage.getItem(attemptStorageKey)).toBeNull();
  });

  it.each(['paid', 'partially_refunded', 'refunded'])('clears the unchanged purchased cart after verified %s', async status => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    expect(harness.api.startNewOrderAfterVerification('PED-1', status)).toBe(true);
    expect(harness.context.window.getCartItems()).toEqual([]);
  });

  it('freezes the corrected request after the server proves no order was created', async () => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    harness.context.fetch.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ ok: false, error: { code: 'out_of_stock', orderNotCreated: true } }) });
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    expect(harness.context.window.getSavedPaymentAttempt()).toBeNull();
    expect(harness.localStorage.getItem(attemptStorageKey)).toBeNull();
    harness.context.crypto.randomUUID = () => 'corrected-attempt-key';
    vm.runInContext("cart = [{ id: 'replacement', name: 'In stock', quantity: 1, price: 50 }];", harness.context);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 50 })", harness.context);
    await harness.context.window.resumeSavedPaymentAttempt();
    const corrected = JSON.parse(harness.context.fetch.mock.calls[1][1].body);
    expect(corrected.idempotencyKey).toBe('corrected-attempt-key');
    expect(corrected.items[0].id).toBe('replacement');
    expect(JSON.parse(harness.context.fetch.mock.calls[2][1].body)).toEqual(corrected);
  });

  it.each([undefined, false])('preserves the frozen request without an explicit no-order guarantee (%s)', async orderNotCreated => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    harness.context.fetch.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ ok: false, error: { code: 'out_of_stock', orderNotCreated } }) });
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    expect(harness.context.window.getSavedPaymentAttempt().payload.items[0].id).toBe('last-item');
    expect(harness.localStorage.getItem(attemptStorageKey)).toBe('new-attempt-key');
  });

  it('does not release a different frozen request after a rejected edited submission', async () => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    vm.runInContext("cart = [{ id: 'different-item', name: 'Other', quantity: 1, price: 10 }];", harness.context);
    harness.context.fetch.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ ok: false, error: { code: 'invalid_email', orderNotCreated: true } }) });
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 10 })", harness.context);
    expect(harness.context.window.getSavedPaymentAttempt().payload.items[0].id).toBe('last-item');
  });

  it('recovers the exact request after reload when its reservation removes the last item from the cart', async () => {
    const first = loadRecovery();
    prepareOriginalCart(first);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", first.context);
    const originalRequest = JSON.parse(first.context.fetch.mock.calls[0][1].body);
    const reloaded = loadRecovery({ sessionData: first.sessionStorage, localData: first.localStorage });
    reloaded.context.window.products = [{ id: 'last-item', name: 'Last item', price: 120, stock: 0, available: true }];
    vm.runInContext('loadCartFromStorage(); revalidateCartAgainstCatalog();', reloaded.context);
    expect(reloaded.context.window.getCartItems()).toEqual([]);
    expect(reloaded.context.fetch).not.toHaveBeenCalled();
    expect(reloaded.elements['saved-payment-attempt'].hidden).toBe(false);
    await reloaded.context.window.MiniTiendAIPaymentResume.resume();
    expect(JSON.parse(reloaded.context.fetch.mock.calls[0][1].body)).toEqual(originalRequest);
    expect(reloaded.context.window.getCartItems()).toEqual([]);
    expect(vm.runInContext('customerInfo.email', reloaded.context)).toBe('');
    expect(JSON.parse(reloaded.localStorage.getItem(lastOrderStorageKey)).email).toBe('ana@example.com');
  });

  it('preserves edited cart and contact fields while explicitly resuming the original attempt', async () => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'mercadopago_checkout', total: 145 })", harness.context);
    const originalRequest = JSON.parse(harness.context.fetch.mock.calls[0][1].body);
    vm.runInContext("cart = [{ id: 'next-item', name: 'Later purchase', quantity: 2, price: 50 }]; customerInfo = { name: 'Edited customer', email: 'edited@example.com' };", harness.context);
    await harness.context.window.resumeSavedPaymentAttempt();
    expect(JSON.parse(harness.context.fetch.mock.calls[1][1].body)).toEqual(originalRequest);
    expect(harness.context.window.getCartItems()).toMatchObject([{ id: 'next-item', quantity: 2 }]);
    expect(vm.runInContext('customerInfo.email', harness.context)).toBe('edited@example.com');
  });

  it('recovers a lost response without a tracking receipt or a new idempotency key', async () => {
    const first = loadRecovery();
    prepareOriginalCart(first);
    first.context.fetch.mockRejectedValueOnce(new Error('response lost'));
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'paypal_checkout', total: 145 })", first.context);
    expect(first.localStorage.getItem(lastOrderStorageKey)).toBeNull();
    const reloaded = loadRecovery({ sessionData: first.sessionStorage, localData: first.localStorage });
    const result = await reloaded.context.window.MiniTiendAIPaymentResume.resume();
    expect(result.orderNumber).toBe('PED-1');
    expect(JSON.parse(reloaded.context.fetch.mock.calls[0][1].body)).toEqual(JSON.parse(first.context.fetch.mock.calls[0][1].body));
    expect(reloaded.elements['saved-payment-result'].textContent).toContain('Order registered: PED-1');
  });

  it('rejects saved attempts from a different store or idempotency key without submitting anything', async () => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    harness.localStorage.setItem(attemptStorageKey, 'different-attempt');
    expect(await harness.context.window.MiniTiendAIPaymentResume.resume()).toBe(false);
    expect(harness.context.fetch).toHaveBeenCalledOnce();
    expect(harness.localStorage.getItem(attemptStorageKey)).toBe('different-attempt');
  });

  it.each([
    ['pending', 'https://checkout.stripe.com/c/pay/resumed', true],
    ['paid', 'https://checkout.stripe.com/c/pay/resumed', false],
    ['partially_refunded', 'https://checkout.stripe.com/c/pay/resumed', false],
    ['pending', 'https://attacker.example/checkout', false]
  ])('requires a separate buyer click and a valid pending session for %s %s', async (status, url, canOpen) => {
    const harness = loadRecovery();
    prepareOriginalCart(harness);
    await vm.runInContext("submitOrderToServer({ paymentMethod: 'stripe_checkout', total: 145 })", harness.context);
    harness.context.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, orderNumber: 'PED-1', total: 145, paymentSession: { status, url } }) });
    await harness.context.window.MiniTiendAIPaymentResume.resume();
    expect(harness.context.window.open).not.toHaveBeenCalled();
    await harness.context.window.MiniTiendAIPaymentResume.resume();
    expect(harness.context.window.open).toHaveBeenCalledTimes(canOpen ? 1 : 0);
    expect(harness.elements['saved-payment-new-order'].hidden).toBe(!['paid', 'partially_refunded'].includes(status));
  });
});
