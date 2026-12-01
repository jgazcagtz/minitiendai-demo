// End-to-end server parity for StoreCraft packages: the finalized generation
// flows through the creation normalizers, the publication gate and the public
// storefront DTO exactly as a saved store would.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/product-images.js', () => ({
  sanitizeImageSearchQuery: query => String(query || '').trim().slice(0, 160),
  enrichProductsWithPhotos: async products => products,
  normalizeHttpsImageUrl: value => String(value || '')
}));
vi.mock('../api/notify.js', () => ({ sendAdminNotification: async () => {} }));

const { finalizeGeneratedStorePackage, buildCreationReviewState } = await import('../api/lib/generated-store-review.js');
const { normalizeStore, normalizeProducts } = await import('../api/stores/create.js');
const { publicationReadiness } = await import('../api/stores/publish.js');
const { createStorefrontDto } = await import('../api/lib/storefront-dto.js');

function generatedPackage() {
  return {
    store: {
      name: 'Ferretería Luna',
      description: 'Todo para construir',
      industry: 'Ferretería',
      theme: 'red',
      designPreset: 'essentials',
      keywords: ['tornillos'],
      merchandising: {
        heroHeadline: 'Herramientas para cada proyecto',
        heroSubheadline: 'Calidad y asesoría',
        announcement: 'Herramientas nuevas cada semana',
        trustBadges: ['Asesoría experta'],
        featuredProductNames: ['Taladro percutor']
      }
    },
    categories: [{ name: 'Herramientas' }],
    products: [
      { name: 'Martillo 16 oz', description: 'Mango de fibra', price: 165, categoryIndex: 0 },
      { name: 'Caja de tornillos', description: '100 piezas', price: 'consultar', categoryIndex: 0 },
      { name: 'Taladro percutor', description: '650W', price: 899, categoryIndex: 0 },
      { name: 'Cinta métrica', description: '5 m', price: 0, categoryIndex: 0 }
    ]
  };
}

describe('StoreCraft generation → creation → publication → storefront parity', () => {
  it('keeps provenance, blocks publishing before review and exposes catalog truthfully', () => {
    globalThis.MiniTiendAIStoreCapabilities = { resolve: () => ({ hasOrderChannel: true }) };

    const context = { storeName: 'Ferretería Luna', currency: 'MXN', whatsappNumber: '+525500000001', sourceLocale: 'es' };
    const finalized = finalizeGeneratedStorePackage(generatedPackage(), context, { minProducts: 4 });
    expect(finalized.review.unconfirmedPrices).toBe(1);

    // Creation normalization (AI source): price provenance survives the save.
    const store = normalizeStore({ ...finalized.store, review: finalized.review }, {
      uid: 'merchant-1', email: 'merchant@example.test', source: 'ai'
    });
    store.aiReview = buildCreationReviewState(finalized.review);
    store.whatsappNumber = '+525500000001';
    const products = normalizeProducts(finalized.products, { aiSource: true });

    expect(store.currency).toBe('MXN');
    expect(store.aiReview).toMatchObject({ required: true, factsConfirmed: false, confirmedAt: null });
    expect(store.businessHours).toBe('');
    expect(products[1]).toMatchObject({ price: null, priceStatus: 'unconfirmed' });
    expect(products[3]).toMatchObject({ price: 0, priceStatus: 'ai_suggested' });

    // Publication gate: identity + channel + products are fine, but the
    // unreviewed AI catalog blocks publishing on the server.
    const persisted = products.map(product => ({ ...product, available: true }));
    expect(publicationReadiness(store, persisted, false)).toBe(false);

    // After the merchant confirms the facts (api/stores/review), publishing is
    // allowed — the confirmation endpoint guarantees real prices at that point.
    expect(publicationReadiness({ ...store, aiReview: { ...store.aiReview, factsConfirmed: true } }, persisted, false)).toBe(true);

    // Public DTO parity: the shopper sees the same catalog truth. Unconfirmed
    // prices are absent (rendered as "price pending"), MXN travels with the
    // store, and only sanitized merchandising copy is public.
    const dto = createStorefrontDto({
      storeId: 'store-1',
      store: { ...store, published: true },
      products: persisted.map((product, index) => ({ id: `p-${index}`, data: product })),
      categories: finalized.categories.map((category, index) => ({ id: `c-${index}`, data: category }))
    });
    expect(dto.store.currency).toBe('MXN');
    expect(dto.store.merchandising.trustBadges).toEqual(['Asesoría experta']);
    expect(dto.products).toHaveLength(4);
    expect(dto.products[0]).toMatchObject({ name: 'Martillo 16 oz', price: 165 });
    expect(dto.products[1]).toMatchObject({ name: 'Caja de tornillos' });
    expect(dto.products[1].price).toBeUndefined();
    expect(dto.products[3]).toMatchObject({ price: 0 });
  });
});
