import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const cartSource = readFileSync(new URL('../js/cart.js', import.meta.url), 'utf8');

function loadCart() {
  const context = vm.createContext({
    URLSearchParams,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    window: {
      location: { search: '?id=fixture-store' },
      dispatchEvent() {}, addEventListener() {},
      StoreLocale: { t: key => key }
    },
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById: () => null,
      querySelectorAll: () => []
    },
    showNotification: vi.fn(),
    console,
    setTimeout: vi.fn()
  });
  vm.runInContext(cartSource, context);
  vm.runInContext('saveCartToStorage = () => {}; updateCartDisplay = () => {}; renderCartItems = () => {};', context);
  return context;
}

const product = {
  id: 'coffee', name: 'Coffee', price: 12.5, stock: 3,
  variants: [{ name: 'Size', required: true, options: ['Small', 'Large'] }]
};
const selection = (size, overrides = {}) => ({ ...product, ...overrides, selectedVariants: { Size: size } });

describe('cart product inventory shared by variant lines', () => {
  it('reserves the same product stock across distinct variant selections', () => {
    const { window } = loadCart();
    expect(window.addToCart(selection('Small')).ok).toBe(true);
    expect(window.addToCart(selection('Large')).ok).toBe(true);
    expect(window.addToCart(selection('Small')).ok).toBe(true);
    expect(window.addToCart(selection('Large'))).toMatchObject({ ok: false, reason: 'stock_limit' });
    expect(window.getCartItems().map(item => item.quantity)).toEqual([2, 1]);
  });

  it('caps quantity edits to the inventory left by other variants', () => {
    const { window } = loadCart();
    window.addToCart(selection('Small'));
    window.addToCart(selection('Large'));
    const [small, large] = window.getCartItems();
    window.updateQuantity(small.cartKey, 3);
    window.updateQuantity(large.cartKey, 3);
    expect(window.getCartItems().map(item => item.quantity)).toEqual([2, 1]);
    window.removeFromCart(small.cartKey);
    window.updateQuantity(large.cartKey, 3);
    expect(window.getCartItems()[0].quantity).toBe(3);
  });

  it('keeps inventory independent for different product IDs', () => {
    const { window } = loadCart();
    window.addToCart(selection('Small', { stock: 1 }));
    expect(window.addToCart(selection('Large', { id: 'tea', stock: 1 })).ok).toBe(true);
    expect(window.getCartItems()).toHaveLength(2);
  });

  it('preserves untracked inventory and required variant validation', () => {
    const { window } = loadCart();
    expect(window.addToCart({ ...product, stock: undefined })).toMatchObject({ ok: false, reason: 'variants_required' });
    window.addToCart(selection('Small', { stock: undefined }));
    window.addToCart(selection('Large', { stock: undefined }));
    const [small, large] = window.getCartItems();
    window.updateQuantity(small.cartKey, 7);
    window.updateQuantity(large.cartKey, 5);
    expect(window.getCartItems().map(item => item.quantity)).toEqual([7, 5]);
  });

  it('reconciles restored variant quantities and prices with the current catalog', () => {
    const context = loadCart();
    const { window } = context;
    window.addToCart(selection('Small', { stock: undefined }));
    window.addToCart(selection('Large', { stock: undefined }));
    const [small, large] = window.getCartItems();
    window.updateQuantity(small.cartKey, 2);
    window.updateQuantity(large.cartKey, 2);
    window.products = [{ ...product, stock: 3, price: 15 }];
    vm.runInContext('revalidateCartAgainstCatalog()', context);
    expect(window.getCartItems().map(item => [item.quantity, item.price])).toEqual([[2, 15], [1, 15]]);
    window.products = [{ ...product, stock: 0 }];
    vm.runInContext('revalidateCartAgainstCatalog()', context);
    expect(window.getCartItems()).toEqual([]);
  });
});

describe('cart cleared only after a verified paid order', () => {
  const paidProduct = { id: 'coffee', name: 'Coffee', price: 12.5, stock: 10 };

  function loadCartWithStorage({ lastOrder = null, savedItems = [{ id: 'coffee', quantity: 1 }] } = {}) {
    // C5 (2026-10-31): order-key/payment-attempt state is durable (localStorage).
    const sessionValues = new Map();
    const localValues = new Map([['ministore:order-key:fixture-store', 'key-1']]);
    if (savedItems) localValues.set('ministore:payment-attempt:fixture-store', JSON.stringify({ version: 1,
      payload: { storeId: 'fixture-store', idempotencyKey: 'key-1', paymentMethod: 'stripe_checkout', items: savedItems } }));
    if (lastOrder) localValues.set('ministore:last-order:fixture-store', JSON.stringify(lastOrder));
    const store = values => ({
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key)
    });
    const context = vm.createContext({
      URLSearchParams,
      CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
      window: {
        location: { search: '?id=fixture-store' },
        dispatchEvent() {}, addEventListener() {},
        StoreLocale: { t: key => key }
      },
      document: {
        readyState: 'loading', addEventListener() {},
        getElementById: () => null,
        querySelectorAll: () => []
      },
      sessionStorage: store(sessionValues),
      localStorage: store(localValues),
      showNotification: vi.fn(),
      console,
      setTimeout: vi.fn()
    });
    vm.runInContext(cartSource, context);
    vm.runInContext('saveCartToStorage = () => {}; updateCartDisplay = () => {}; renderCartItems = () => {}; closeCart = () => {};', context);
    return context;
  }

  const verifiedAttempt = { orderNumber: 'MX-1', idempotencyKey: 'key-1', contact: 'x' };

  it('empties the cart when the payment attempt is confirmed paid', () => {
    const { window } = loadCartWithStorage({ lastOrder: verifiedAttempt });
    expect(window.addToCart(paidProduct).ok).toBe(true);
    expect(window.getCartItems()).toHaveLength(1);
    expect(window.resetVerifiedPaymentAttempt('MX-1', 'paid')).toBe(true);
    expect(window.getCartItems()).toEqual([]);
  });

  it('empties the cart when the paid order was later refunded', () => {
    const { window } = loadCartWithStorage({ lastOrder: verifiedAttempt });
    window.addToCart(paidProduct);
    expect(window.resetVerifiedPaymentAttempt('MX-1', 'refunded')).toBe(true);
    expect(window.getCartItems()).toEqual([]);
  });

  it('keeps the cart for failed or expired attempts so checkout can be retried', () => {
    const { window } = loadCartWithStorage({ lastOrder: verifiedAttempt });
    window.addToCart(paidProduct);
    expect(window.resetVerifiedPaymentAttempt('MX-1', 'failed')).toBe(true);
    expect(window.getCartItems()).toHaveLength(1);
    expect(window.resetVerifiedPaymentAttempt('MX-1', 'expired')).toBe(true);
    expect(window.getCartItems()).toHaveLength(1);
  });

  it('never empties the cart when verification does not match the saved attempt', () => {
    const { window } = loadCartWithStorage({ lastOrder: verifiedAttempt });
    window.addToCart(paidProduct);
    expect(window.resetVerifiedPaymentAttempt('MX-OTHER', 'paid')).toBe(false);
    expect(window.getCartItems()).toHaveLength(1);
  });

  it('preserves the cart when a legacy receipt lacks the original item snapshot', () => {
    const { window } = loadCartWithStorage({ lastOrder: verifiedAttempt, savedItems: null });
    window.addToCart(paidProduct);
    expect(window.resetVerifiedPaymentAttempt('MX-1', 'paid')).toBe(true);
    expect(window.getCartItems()).toHaveLength(1);
  });
});
