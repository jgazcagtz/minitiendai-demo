import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateVariantSelections } from '../api/create-order.js';
import { normalizeDesignSettings, normalizeStoreDesign } from '../api/lib/store-design.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

describe('storefront order safety', () => {
  const product = {
    variants: [
      { name: 'Talla', options: ['S', 'M'], required: true },
      { name: 'Nota', options: ['Sí'], required: false }
    ]
  };

  it('rejects missing, invalid and unknown variants', () => {
    expect(validateVariantSelections(product, {})).toMatchObject({ valid: false, code: 'missing_variant' });
    expect(validateVariantSelections(product, { Talla: 'XL' })).toMatchObject({
      valid: false,
      code: 'invalid_variant'
    });
    expect(validateVariantSelections(product, { Talla: 'M', Color: 'Rojo' })).toMatchObject({
      valid: false,
      code: 'invalid_variant_group'
    });
  });

  it('accepts complete required selections and omits optional groups', () => {
    expect(validateVariantSelections(product, { Talla: 'M' })).toEqual({ valid: true, selections: { Talla: 'M' } });
  });

  it('namespaces carts and order retries by store', () => {
    const cart = read('js/cart.js');
    expect(cart).toContain('ministore:cart:${getStoreIdForStorage()}');
    expect(cart).toContain('ministore:order-key:${getStoreIdForStorage()}');
    expect(cart).toContain("localStorage.removeItem('cart')");
    expect(read('api/create-order.js')).toContain('`${storeId}:${cleanIdempotencyKey}`');
  });
});

describe('Design v3 compatibility', () => {
  it('derives safe defaults and protects required sections', () => {
    const normalized = normalizeStoreDesign({
      designPreset: 'catalog',
      designSettings: { hiddenSections: ['products', 'reviews'], sectionOrder: ['products', 'hero', 'bad'] }
    });
    expect(normalized.designVersion).toBe(3);
    expect(normalized.designSettings).toMatchObject({
      heroStyle: 'compact',
      cardStyle: 'bordered',
      density: 'compact'
    });
    expect(normalized.designSettings.hiddenSections).toEqual(['testimonials']);
    expect(normalized.designSettings.sectionOrder.slice(0, 2)).toEqual(['catalog', 'hero']);
  });

  it('rejects arbitrary setting values', () => {
    expect(normalizeDesignSettings({ heroStyle: 'javascript', cardStyle: 'raw-css' }, 'essentials')).toMatchObject({
      heroStyle: 'centered',
      cardStyle: 'soft'
    });
  });
});

describe('server-owned public writes', () => {
  it('uses APIs for coupons, reviews and leads', () => {
    expect(read('js/cart.js')).toContain("fetch('/api/coupons/validate'");
    expect(read('js/store-reviews.js')).toContain("fetch('/api/reviews'");
    // Lead capture stays server-owned; the dead landing caller was removed.
    expect(read('api/leads.js')).toContain(".collection('leads')");
  });

  it('denies direct Firestore writes and coupon enumeration', () => {
    const rules = read('firestore.rules');
    expect(rules).toContain('Creation is rate-limited and validated by POST /api/reviews');
    expect(rules).toContain('Coupon previews go through POST /api/coupons/validate');
    expect(rules).toContain('Creation is rate-limited and validated by POST /api/leads');
    // User counters/identity are server-only: the owner update path is an
    // allow-list on changed keys (consent trail + local AI timestamp), so any
    // field outside it — storeCount/storesCreated included — fails closed.
    expect(rules).toContain("'termsAcceptedAt', 'termsVersion', 'privacyAcceptedAt', 'privacyVersion'");
  });

  it('ships a generated build manifest and per-file service-worker install', () => {
    expect(read('package.json')).toContain('scripts/build.mjs');
    expect(read('scripts/build.mjs')).toContain('build-manifest.json');
    expect(read('sw.js')).toContain('Promise.allSettled');
  });
});
