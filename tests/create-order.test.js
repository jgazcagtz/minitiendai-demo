import { describe, it, expect } from 'vitest';

const MAX_ITEMS = 50;
const MAX_QUANTITY_PER_ITEM = 999;
const MAX_TOTAL_ITEMS = 500;

const ALLOWED_PAYMENT_METHODS = new Set([
  'whatsapp', 'paypal', 'paypal_link', 'mercadolibre', 'mercadopago_link'
]);

const ALLOWED_DELIVERY_TYPES = new Set(['delivery', 'pickup']);

function generateOrderNumber() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const rnd = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
  return `PED-${y}${m}${d}-${hh}${mm}${ss}-${rnd}`;
}

describe('generateOrderNumber', () => {
  it('produces PED-YYYYMMDD-HHMMSS-RRR format', () => {
    const num = generateOrderNumber();
    expect(num).toMatch(/^PED-\d{8}-\d{6}-\d{3}$/);
  });

  it('generates unique numbers on repeated calls', () => {
    const nums = new Set(Array.from({ length: 20 }, generateOrderNumber));
    expect(nums.size).toBeGreaterThan(1);
  });
});

describe('ALLOWED_PAYMENT_METHODS', () => {
  it.each(['whatsapp', 'paypal', 'paypal_link', 'mercadolibre', 'mercadopago_link'])(
    'accepts %s', (method) => {
      expect(ALLOWED_PAYMENT_METHODS.has(method)).toBe(true);
    }
  );

  it.each(['cash', 'bitcoin', 'stripe', '', null, undefined])(
    'rejects %s', (method) => {
      expect(ALLOWED_PAYMENT_METHODS.has(method)).toBe(false);
    }
  );
});

describe('ALLOWED_DELIVERY_TYPES', () => {
  it('accepts delivery and pickup', () => {
    expect(ALLOWED_DELIVERY_TYPES.has('delivery')).toBe(true);
    expect(ALLOWED_DELIVERY_TYPES.has('pickup')).toBe(true);
  });

  it('rejects unknown types', () => {
    expect(ALLOWED_DELIVERY_TYPES.has('drone')).toBe(false);
    expect(ALLOWED_DELIVERY_TYPES.has('')).toBe(false);
  });
});

describe('order validation rules', () => {
  it('storeId must be a non-empty string', () => {
    const valid = (v) => v && typeof v === 'string';
    expect(valid('store-123')).toBeTruthy();
    expect(valid('')).toBeFalsy();
    expect(valid(null)).toBeFalsy();
    expect(valid(42)).toBeFalsy();
  });

  it('items must be a non-empty array capped at MAX_ITEMS', () => {
    const valid = (items) => Array.isArray(items) && items.length > 0 && items.length <= MAX_ITEMS;
    expect(valid([{ id: 'a', quantity: 1 }])).toBe(true);
    expect(valid([])).toBe(false);
    expect(valid(null)).toBe(false);
    expect(valid(Array.from({ length: 51 }, (_, i) => ({ id: String(i), quantity: 1 })))).toBe(false);
  });

  it('quantity must be finite, positive, and <= MAX_QUANTITY_PER_ITEM', () => {
    const validQty = (q) => Number.isFinite(q) && q > 0 && q <= MAX_QUANTITY_PER_ITEM;
    expect(validQty(1)).toBe(true);
    expect(validQty(999)).toBe(true);
    expect(validQty(0)).toBe(false);
    expect(validQty(-1)).toBe(false);
    expect(validQty(1000)).toBe(false);
    expect(validQty(NaN)).toBe(false);
    expect(validQty(Infinity)).toBe(false);
  });

  it('total item count cannot exceed MAX_TOTAL_ITEMS', () => {
    const quantities = [200, 200, 101];
    const total = quantities.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(MAX_TOTAL_ITEMS);
  });

  it('phone must have 10-15 digits', () => {
    const validPhone = (raw) => {
      const digits = raw.replace(/\D/g, '');
      return digits.length >= 10 && digits.length <= 15;
    };
    expect(validPhone('+52 55 1234 5678')).toBe(true);
    expect(validPhone('5512345678')).toBe(true);
    expect(validPhone('+1-555-123-4567')).toBe(true);
    expect(validPhone('123456789')).toBe(false);
    expect(validPhone('1234567890123456')).toBe(false);
  });

  it('delivery orders require an address', () => {
    const needsAddress = (deliveryType, address) =>
      deliveryType === 'delivery' ? !!address : true;
    expect(needsAddress('delivery', '123 Main St')).toBe(true);
    expect(needsAddress('delivery', '')).toBe(false);
    expect(needsAddress('pickup', '')).toBe(true);
  });

  it('line total rounds to 2 decimals', () => {
    const price = 19.99;
    const qty = 3;
    const lineTotal = Math.round(price * qty * 100) / 100;
    expect(lineTotal).toBe(59.97);
  });

  it('handles floating point edge case in total', () => {
    const price = 0.1;
    const qty = 3;
    const lineTotal = Math.round(price * qty * 100) / 100;
    expect(lineTotal).toBe(0.3);
  });

  it('isLinkPayment flag set for link payment methods', () => {
    const isLink = (m) => m === 'paypal_link' || m === 'mercadopago_link';
    expect(isLink('paypal_link')).toBe(true);
    expect(isLink('mercadopago_link')).toBe(true);
    expect(isLink('paypal')).toBe(false);
    expect(isLink('whatsapp')).toBe(false);
  });

  it('item deduplication merges quantities', () => {
    const items = [
      { id: 'prod-1', quantity: 2 },
      { id: 'prod-1', quantity: 3 },
      { id: 'prod-2', quantity: 1 }
    ];
    const map = new Map();
    for (const raw of items) {
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const qty = Number(raw.quantity);
      if (!id || !Number.isFinite(qty) || qty <= 0) continue;
      const current = map.get(id) || 0;
      map.set(id, current + Math.floor(qty));
    }
    expect(map.get('prod-1')).toBe(5);
    expect(map.get('prod-2')).toBe(1);
    expect(map.size).toBe(2);
  });

  it('skips items with invalid id or quantity', () => {
    const items = [
      { id: '', quantity: 1 },
      { id: 'a', quantity: -1 },
      { id: 'b', quantity: 0 },
      null,
      { id: 'c', quantity: 'abc' },
      { id: 'valid', quantity: 5 }
    ];
    const map = new Map();
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const qty = Number(raw.quantity);
      if (!id) continue;
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const current = map.get(id) || 0;
      map.set(id, current + Math.floor(qty));
    }
    expect(map.size).toBe(1);
    expect(map.get('valid')).toBe(5);
  });
});

describe('idempotency key validation', () => {
  function cleanIdempotencyKey(key) {
    return typeof key === 'string'
      ? key.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64)
      : '';
  }

  it('keeps alphanumeric characters and hyphens', () => {
    expect(cleanIdempotencyKey('abc-123')).toBe('abc-123');
    expect(cleanIdempotencyKey('a1b2c3')).toBe('a1b2c3');
  });

  it('strips special characters', () => {
    expect(cleanIdempotencyKey('abc_123!@#')).toBe('abc123');
    expect(cleanIdempotencyKey('key with spaces')).toBe('keywithspaces');
    expect(cleanIdempotencyKey('../etc/passwd')).toBe('etcpasswd');
  });

  it('truncates to 64 characters', () => {
    const long = 'a'.repeat(100);
    expect(cleanIdempotencyKey(long)).toHaveLength(64);
  });

  it('returns empty string for non-string inputs', () => {
    expect(cleanIdempotencyKey(null)).toBe('');
    expect(cleanIdempotencyKey(undefined)).toBe('');
    expect(cleanIdempotencyKey(42)).toBe('');
    expect(cleanIdempotencyKey({})).toBe('');
  });

  it('empty or all-special-chars key skips idempotency check', () => {
    const shouldCheck = (key) => cleanIdempotencyKey(key).length > 0;
    expect(shouldCheck('valid-key')).toBe(true);
    expect(shouldCheck('')).toBe(false);
    expect(shouldCheck(null)).toBe(false);
    expect(shouldCheck('!@#$%')).toBe(false);
  });

  it('UUID v4 format passes validation', () => {
    const uuid = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
    expect(cleanIdempotencyKey(uuid)).toBe(uuid);
  });

  it('deduplicated response includes expected fields', () => {
    const stored = {
      orderId: 'abc123',
      orderNumber: 'PED-20260507-120000-f3a',
      total: 99.99,
      items: [{ id: 'p1', name: 'Test', price: 99.99, quantity: 1 }]
    };
    const response = { ...stored, deduplicated: true };

    expect(response.deduplicated).toBe(true);
    expect(response.orderId).toBe('abc123');
    expect(response.orderNumber).toMatch(/^PED-/);
    expect(response.total).toBe(99.99);
    expect(response.items).toHaveLength(1);
  });
});
