import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/product-images.js', () => ({
  sanitizeImageSearchQuery: query => String(query || '').trim().slice(0, 160)
}));

const {
  classifyGeneratedPrice,
  finalizeGeneratedStorePackage,
  filterSuggestedTrustBadges,
  filterSuggestedAnnouncement,
  buildCreationReviewState,
  aiReviewSatisfied,
  normalizeGenerationCurrency,
  currencyLabel,
  PRICE_STATUS
} = await import('../api/lib/generated-store-review.js');
const { publicationReadiness } = await import('../api/stores/publish.js');

function package_(overrides = {}) {
  return {
    store: {
      name: 'Ferretería Luna',
      description: 'Todo para tu proyecto',
      industry: 'Ferretería',
      theme: 'red',
      designPreset: 'essentials',
      keywords: ['tornillos'],
      businessHours: 'Lun-Vie: 9:00-18:00',
      address: 'Av. Siempre Viva 742',
      merchandising: {
        heroHeadline: 'Herramientas para cada proyecto',
        heroSubheadline: 'Encuentra lo que buscas',
        announcement: '20% de descuento hoy',
        trustBadges: ['Entrega rápida', 'Pago seguro', 'Atención experta'],
        featuredProductNames: ['Martillo']
      },
      ...overrides.store
    },
    categories: [{ name: 'Herramientas', description: 'Manual y eléctrica' }],
    products: [
      { name: 'Martillo 16 oz', description: 'Mango de fibra', price: 165, categoryIndex: 0, imageSearchQuery: 'claw hammer' },
      { name: 'Caja de tornillos 100p', description: 'Acero inoxidable', price: 89.5, categoryIndex: 0 },
      { name: 'Taladro percutor', description: '650W', price: 899, categoryIndex: 0 },
      { name: 'Cinta métrica 5m', description: 'Con freno', price: '45', categoryIndex: 0 }
    ],
    ...overrides
  };
}

describe('generated price classification', () => {
  it('keeps finite non-negative prices as reviewable suggestions', () => {
    expect(classifyGeneratedPrice(165)).toEqual({ price: 165, priceStatus: PRICE_STATUS.SUGGESTED });
    expect(classifyGeneratedPrice('89.5')).toEqual({ price: 89.5, priceStatus: PRICE_STATUS.SUGGESTED });
    expect(classifyGeneratedPrice(0)).toEqual({ price: 0, priceStatus: PRICE_STATUS.SUGGESTED });
  });

  it.each([undefined, null, NaN, 'gratis', -5, Infinity])('turns invalid price %s into an explicit unconfirmed null', value => {
    expect(classifyGeneratedPrice(value)).toEqual({ price: null, priceStatus: PRICE_STATUS.UNCONFIRMED });
  });

  it('caps absurd prices instead of silently selling them', () => {
    expect(classifyGeneratedPrice(2_000_000).price).toBe(999999);
  });
});

describe('suggested merchandising grounding', () => {
  it('drops operational trust claims and keeps honest differentiators', () => {
    expect(filterSuggestedTrustBadges(['Entrega rápida', 'Pago seguro', 'Hecho en México', 'Certificado ISO 9001', 'Asesoría experta']))
      .toEqual(['Asesoría experta']);
  });

  it('removes announcements that invent discounts or urgency', () => {
    expect(filterSuggestedAnnouncement('20% de descuento hoy')).toBe('');
    expect(filterSuggestedAnnouncement('Envío gratis en compras mayores')).toBe('');
    expect(filterSuggestedAnnouncement('Últimas unidades')).toBe('');
    expect(filterSuggestedAnnouncement('Nuevo catálogo de temporada')).toBe('Nuevo catálogo de temporada');
  });
});

describe('finalizeGeneratedStorePackage', () => {
  it('marks the package for merchant review and strips invented commercial facts', () => {
    const finalized = finalizeGeneratedStorePackage(package_(), { currency: 'MXN' });
    expect(finalized.store.businessHours).toBeUndefined();
    expect(finalized.store.address).toBeUndefined();
    // Only the honest differentiator survives; delivery/payment claims are dropped.
    expect(finalized.store.merchandising.trustBadges).toEqual(['Atención experta']);
    expect(finalized.store.merchandising.announcement).toBe('');
    expect(finalized.products.every(product => product.priceStatus === PRICE_STATUS.SUGGESTED)).toBe(true);
    expect(finalized.products.map(product => product.price)).toEqual([165, 89.5, 899, 45]);
    expect(finalized.review).toMatchObject({ required: true, catalogIllustrative: true });
    expect(finalized.review.reasons).toContain('ai_prices');
    expect(finalized.currency).toBe('MXN');
    // The generator never ships stock or discounts.
    expect(finalized.products.every(product => !('stock' in product) && !('originalPrice' in product))).toBe(true);
  });

  it('keeps merchant-supplied hours and addresses when present in the context', () => {
    const finalized = finalizeGeneratedStorePackage(package_(), {
      businessHours: 'Lun-Sáb 10:00-14:00',
      address: 'Calle 5 #12, Centro'
    });
    expect(finalized.store.businessHours).toBe('Lun-Sáb 10:00-14:00');
    expect(finalized.store.address).toBe('Calle 5 #12, Centro');
  });

  it('reports unconfirmed prices instead of inventing sellable ones', () => {
    const data = package_();
    data.products[1].price = 'consultar';
    data.products[2].price = -3;
    const finalized = finalizeGeneratedStorePackage(data, {});
    expect(finalized.products[1]).toMatchObject({ price: null, priceStatus: PRICE_STATUS.UNCONFIRMED });
    expect(finalized.products[2]).toMatchObject({ price: null, priceStatus: PRICE_STATUS.UNCONFIRMED });
    expect(finalized.review.unconfirmedPrices).toBe(2);
  });

  it('clamps invalid category indexes and keeps zero-price items', () => {
    const data = package_();
    data.products[0].categoryIndex = 9;
    data.products[3].price = 0;
    const finalized = finalizeGeneratedStorePackage(data, {});
    expect(finalized.products[0].categoryIndex).toBe(0);
    expect(finalized.products[3]).toMatchObject({ price: 0, priceStatus: PRICE_STATUS.SUGGESTED });
  });

  it('rejects malformed structures and thin catalogs with typed errors', () => {
    expect(() => finalizeGeneratedStorePackage({}, {})).toThrowError(/structure/i);
    const thin = package_();
    thin.products = thin.products.slice(0, 2);
    expect(() => finalizeGeneratedStorePackage(thin, {}, { minProducts: 4 })).toThrowError(/at least 4/i);
  });

  it('preserves explicit merchant prices as merchant facts', () => {
    const data = package_();
    data.products[0].price = 150;
    data.products[0].priceStatus = PRICE_STATUS.MERCHANT;
    const finalized = finalizeGeneratedStorePackage(data, {});
    expect(finalized.products[0]).toMatchObject({ price: 150, priceStatus: PRICE_STATUS.MERCHANT });
    expect(finalized.review.reasons).toContain('ai_prices');
  });
});

describe('server-enforced review before publication', () => {
  const readyStore = { name: 'Shop', description: 'Local grocery' };
  const readyProducts = [{ name: 'Rice', price: 100, active: true, available: true }];
  const base = { hasOrderChannel: true };

  it('blocks publication of AI-generated stores until facts are confirmed', () => {
    globalThis.MiniTiendAIStoreCapabilities = { resolve: () => base };
    const store = { ...readyStore, aiReview: { required: true, factsConfirmed: false } };
    expect(publicationReadiness(store, readyProducts, false)).toBe(false);
    expect(publicationReadiness({ ...store, aiReview: { required: true, factsConfirmed: true } }, readyProducts, false)).toBe(true);
  });

  it('never blocks legacy or merchant-authored stores', () => {
    globalThis.MiniTiendAIStoreCapabilities = { resolve: () => base };
    expect(publicationReadiness(readyStore, readyProducts, false)).toBe(true);
    expect(publicationReadiness({ ...readyStore, aiReview: { required: false } }, readyProducts, false)).toBe(true);
    expect(aiReviewSatisfied(undefined)).toBe(true);
  });

  it('builds a fresh unconfirmed review state for AI creations', () => {
    const state = buildCreationReviewState({ reasons: ['ai_catalog', 'ai_prices'] });
    expect(state).toMatchObject({ required: true, factsConfirmed: false, confirmedAt: null, catalogIllustrative: true });
    expect(state.reasons).toEqual(['ai_catalog', 'ai_prices']);
    expect(buildCreationReviewState({}).reasons).toEqual(['ai_catalog']);
  });
});

describe('generation currency contract', () => {
  it('accepts the LatAm/Europe display currencies and rejects everything else', () => {
    expect(normalizeGenerationCurrency('MXN')).toBe('MXN');
    expect(normalizeGenerationCurrency('USD')).toBe('USD');
    expect(normalizeGenerationCurrency('eur')).toBe('EUR');
    expect(normalizeGenerationCurrency('CLP')).toBe('CLP');
    expect(normalizeGenerationCurrency('COP')).toBe('COP');
    // Not in the supported list (ISO-valid or not): fall back to MXN.
    expect(normalizeGenerationCurrency('JPY')).toBe('MXN');
    expect(normalizeGenerationCurrency(undefined)).toBe('MXN');
    expect(normalizeGenerationCurrency('$$$')).toBe('MXN');
  });

  it('labels every supported currency for prompts', () => {
    for (const code of ['MXN', 'USD', 'EUR', 'CAD', 'GBP', 'CHF', 'PLN', 'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'UYU', 'BOB', 'PYG', 'GTQ', 'DOP', 'CRC']) {
      expect(currencyLabel(code)).toContain(code);
    }
  });
});
