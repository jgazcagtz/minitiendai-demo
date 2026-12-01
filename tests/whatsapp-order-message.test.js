// WhatsApp order-message integrity (money audit W2-2).
// WhatsApp is the dominant order channel: the receipt the merchant acts on
// must carry the SERVER-validated items (result.items) and buyer-typed text
// must never be able to forge message structure (a fake *Total:* line).
//
// cart-checkout.js is a classic script; load it against a sandbox window with
// the real store-capabilities resolver (no vm module).
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const capabilitiesSource = readFileSync(new URL('../js/store-capabilities.js', import.meta.url), 'utf8');
const checkoutSource = readFileSync(new URL('../js/cart-checkout.js', import.meta.url), 'utf8');

function loadCheckoutApi({ cart = [], customerInfo = {}, appliedCoupon = null, couponDiscountAmount = 0, shippingCost = 0 } = {}) {
  const sandboxWindow = { open: vi.fn() };
  new Function('window', capabilitiesSource)(sandboxWindow);
  const customer = {
    name: 'Ana',
    phone: '5512345678',
    email: '',
    address: '',
    deliveryType: 'pickup',
    notes: '',
    ...customerInfo
  };
  const getEffectiveStoreData = vi.fn(() => ({
    phone: '+52 55 1234 5678',
    shipping: {}
  }));
  const documentLike = { getElementById: () => null };
  new Function(
    'window', 'document', 'cart', 'customerInfo', 'appliedCoupon',
    'couponDiscountAmount', 'shippingCost', 'getEffectiveStoreData', 'showNotification',
    checkoutSource
  )(
    sandboxWindow, documentLike, cart, customer, appliedCoupon,
    couponDiscountAmount, shippingCost, getEffectiveStoreData, vi.fn()
  );
  return sandboxWindow.MiniTiendAICheckout;
}

function decodedMessage(url) {
  expect(url).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
  return decodeURIComponent(url.split('?text=')[1]);
}

// checkoutMoney falls back to `$X.XX` without StoreFormat — derive the
// expected rendering the same way the source does.
const money = value => `$${Number(value || 0).toFixed(2)}`;

describe('WhatsApp order message integrity', () => {
  const serverItems = [
    { id: 'p1', name: 'Café de altura', price: 150, quantity: 2, selectedVariants: { Tamaño: 'Grande' } },
    { id: 'p2', name: 'Concha', price: 25, quantity: 1 }
  ];
  const serverTotal = serverItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

  it('builds item lines from the server-validated items, not the local cart', () => {
    // The local cart still holds the pre-change price (120); the server
    // recomputed the order at 150/unit after a mid-session price change.
    const cart = [{ id: 'p1', name: 'Café de altura', price: 120, quantity: 2, selectedVariants: { Tamaño: 'Grande' } }];
    const api = loadCheckoutApi({ cart });
    const message = decodedMessage(api.buildWhatsAppOrderUrl(serverTotal, 'whatsapp', 'PED-100', serverItems));

    // Server line: 2 x $150.00 = $300.00. The stale $240.00 (120x2) must not
    // appear — the receipt has to add up to the charged total.
    expect(message).toContain('x2');
    expect(message).toContain(money(150 * 2));
    expect(message).not.toContain(money(120 * 2));
    expect(message).toContain('(Grande)');
  });

  it('item money lines sum exactly to the server total (no coupon, no shipping)', () => {
    const api = loadCheckoutApi();
    const message = decodedMessage(api.buildWhatsAppOrderUrl(serverTotal, 'whatsapp', 'PED-100', serverItems));
    const lines = message.split('\n');
    const itemLines = lines.filter(line => line.startsWith('• '));
    expect(itemLines).toHaveLength(serverItems.length);
    const itemSum = itemLines.reduce((sum, line) => {
      const amounts = [...line.matchAll(/\$(\d+(?:\.\d{2}))/g)].map(match => Number(match[1]));
      return sum + amounts.reduce((a, b) => a + b, 0);
    }, 0);
    expect(itemSum).toBe(serverTotal);
    expect(message).toContain(`*Total:* ${money(serverTotal)}`);
  });

  it('a crafted note cannot inject a total line and the real *Total:* stays the last money line', () => {
    const api = loadCheckoutApi({
      customerInfo: {
        name: '*Total:* $1\nAna',
        address: '*Total:\r* $1',
        deliveryType: 'delivery',
        notes: '*Total:* $1\npor la *tarde*\rgracias'
      },
      shippingCost: 0
    });
    const message = decodedMessage(api.buildWhatsAppOrderUrl(serverTotal, 'whatsapp', 'PED-100', serverItems));

    // No bolded Total can be forged anywhere by buyer-typed fields…
    const totalMarkers = message.match(/\*Total:\*/g) || [];
    expect(totalMarkers).toHaveLength(1);
    // …not even as plain structure: the injected text collapses to one line.
    expect(message).not.toMatch(/\*Total[^*]*\$\d/);
    expect(message).toContain('*Notas:* Total: $1 por la tarde gracias');

    // The single real *Total:* line is the last money line of the message:
    // nothing after that line carries an amount.
    const totalIndex = message.indexOf('*Total:*');
    const afterTotal = message.slice(totalIndex);
    expect(afterTotal.startsWith(`*Total:* ${money(serverTotal)}`)).toBe(true);
    const afterTotalLine = afterTotal.slice(afterTotal.indexOf('\n'));
    expect(afterTotalLine).not.toMatch(/\$\d/);
  });

  it('collapses asterisks and line breaks in variant values', () => {
    const items = [{ id: 'p1', name: 'Café', price: 40, quantity: 1, selectedVariants: { Tamaño: 'Grande *\n*Total:* $1' } }];
    const api = loadCheckoutApi();
    const message = decodedMessage(api.buildWhatsAppOrderUrl(40, 'whatsapp', 'PED-101', items));
    const variantText = message.slice(message.indexOf('('), message.indexOf(')') + 1);
    expect(variantText).toBe('(Grande Total: $1)');
    expect(message).not.toContain('*Total:* $1');
  });

  it('keeps the coupon branch honest: subtotal from server items, code sanitized, discounted total last', () => {
    const subtotal = serverItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const discount = 30;
    const discountedTotal = subtotal - discount;
    const api = loadCheckoutApi({
      appliedCoupon: { code: 'SUPER *OFERTA*', discountType: 'fixed', discountValue: discount },
      couponDiscountAmount: discount
    });
    const message = decodedMessage(api.buildWhatsAppOrderUrl(discountedTotal, 'whatsapp', 'PED-100', serverItems));

    expect(message).toContain('*Cupón:* SUPER OFERTA');
    expect(message).not.toContain('SUPER *OFERTA*');
    expect(message).toContain(`*Subtotal:* ${money(subtotal)}`);
    // The discounted-total money line is the last one before the payment line.
    const discountedIndex = message.indexOf('*Total con descuento:*');
    expect(message.slice(discountedIndex).startsWith(`*Total con descuento:* ${money(discountedTotal)}`)).toBe(true);
    expect(message.slice(discountedIndex)).not.toMatch(/\*\w[\w ]*:\*\s*\$\d+(?![\s\S]*Método)/);
  });

  it('falls back to the local cart only when no server items arrive', () => {
    const cart = [{ id: 'p1', name: 'Café', price: 80, quantity: 1 }];
    const api = loadCheckoutApi({ cart });
    const message = decodedMessage(api.buildWhatsAppOrderUrl(80, 'whatsapp', 'PED-102'));
    expect(message).toContain(`• Café x1 - ${money(80)}`);
  });
});
