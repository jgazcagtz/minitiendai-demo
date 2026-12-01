import { describe, expect, it } from 'vitest';

import { createStorefrontDto, sanitizeStorefrontProduct } from '../api/lib/storefront-dto.js';

describe('storefront DTO boundary', () => {
  it('recovers readable copy from truncated legacy AI JSON descriptions', () => {
    const description = '{"description":"Captura una voz clara y cálida.","shortDescription":"Audio profesional.","seoKeywords":["audio"],"suggestedPrice":{"currency';

    expect(sanitizeStorefrontProduct('legacy-product', {
      name: 'Micrófono',
      description,
      shortDescription: '',
      translations: {
        en: {
          description: '{"description":"Clear, warm voice capture.","shortDescription":"Professional audio.","suggestedPrice":{"currency'
        }
      }
    })).toMatchObject({
      id: 'legacy-product',
      description: 'Captura una voz clara y cálida.',
      shortDescription: 'Audio profesional.',
      translations: {
        en: {
          description: 'Clear, warm voice capture.',
          shortDescription: 'Professional audio.'
        }
      }
    });
  });

  it('drops unrecoverable legacy JSON while preserving readable short copy in every locale', () => {
    expect(sanitizeStorefrontProduct('malformed-product', {
      name: 'Producto',
      description: '{"description":',
      shortDescription: 'Resumen disponible',
      translations: {
        pt: {
          description: '```json\n{"description":',
          shortDescription: 'Resumo disponível'
        }
      }
    })).toMatchObject({
      description: 'Resumen disponible',
      shortDescription: 'Resumen disponible',
      translations: {
        pt: {
          description: 'Resumo disponível',
          shortDescription: 'Resumo disponível'
        }
      }
    });
  });

  it('preserves customer-facing storefront data and drops operational fields', () => {
    const dto = createStorefrontDto({
      storeId: 'store-1',
      store: {
        userId: 'owner-secret',
        telegramChatId: 'telegram-secret',
        publicationStatus: 'published',
        views: 9001,
        orderCount: 44,
        createdAt: { seconds: 1 },
        updatedAt: { seconds: 2 },
        adminSettings: { impersonation: true },
        name: 'Café Uno',
        description: 'Pan y café',
        email: 'hola@example.com',
        phone: '+52 55 1234 5678',
        address: 'Centro',
        theme: 'dark',
        designPreset: 'editorial',
        designVersion: 2,
        designSettings: {
          layoutId: 'editorial',
          heroStyle: 'split',
          accentColor: '#112233',
          radius: 'soft',
          imageRatio: 'portrait',
          heroMediaUrl: 'https://example.com/hero.jpg',
          heroFocalPoint: 'top-right',
          reviewsEnabled: false,
          sectionOrder: ['hero', 'products'],
          internalExperiment: 'secret'
        },
        customDomain: 'cafe.example',
        customDomainStatus: 'active',
        testimonials: [{ quote: 'Excelente', name: 'Ana', role: 'Cliente', rating: 5, privateId: 'secret' }],
        paypalMeLink: 'https://paypal.me/cafeuno',
        mercadoPagoLink: 'https://mpago.la/example',
        shipping: {
          enabled: true,
          flatRate: 50,
          pickupEnabled: true,
          pickupAddress: 'Centro',
          warehouseId: 'private-warehouse'
        },
        merchandising: {
          heroHeadline: 'Recién horneado',
          trustBadges: ['Entrega local'],
          privateCampaignId: 'campaign-secret'
        },
        enabledLocales: ['es', 'en', 'internal'],
        translations: {
          en: {
            name: 'Cafe One',
            description: 'Bread and coffee',
            merchandising: { heroHeadline: 'Freshly baked', internal: 'secret' },
            internalNotes: 'secret'
          },
          internal: { name: 'Do not expose' }
        }
      },
      products: [
        {
          id: 'product-1',
          data: {
            storeId: 'store-1',
            userId: 'owner-secret',
            createdAt: { seconds: 3 },
            aiSuggestedPrice: 99,
            costPrice: 20,
            name: 'Concha',
            description: 'Con vainilla',
            shortDescription: 'Pan dulce',
            price: 35,
            originalPrice: 40,
            stock: 8,
            available: true,
            categoryId: 'category-1',
            imageUrl: 'https://example.com/concha.jpg',
            variants: [{ name: 'Tamaño', required: true, options: ['Chica', 'Grande'], skuMap: 'secret' }],
            translations: { en: { name: 'Sweet bread', shortDescription: 'Vanilla bread', notes: 'secret' } }
          }
        },
        { id: 'hidden-product', data: { name: 'Hidden', available: false, userId: 'owner-secret' } }
      ],
      categories: [
        {
          id: 'category-1',
          data: {
            storeId: 'store-1',
            userId: 'owner-secret',
            createdAt: { seconds: 4 },
            name: 'Pan dulce',
            order: 1,
            translations: { en: { name: 'Sweet bread', privateNote: 'secret' } }
          }
        }
      ]
    });

    expect(dto.store).toMatchObject({
      id: 'store-1',
      name: 'Café Uno',
      email: 'hola@example.com',
      designSettings: {
        layoutId: 'editorial',
        heroStyle: 'split',
        accentColor: '#112233',
        radius: 'soft',
        imageRatio: 'portrait',
        heroMediaUrl: 'https://example.com/hero.jpg',
        heroFocalPoint: 'top-right',
        reviewsEnabled: false,
        sectionOrder: ['hero', 'products']
      },
      customDomain: 'cafe.example',
      customDomainStatus: 'active',
      testimonials: [{ quote: 'Excelente', name: 'Ana', role: 'Cliente', rating: 5 }],
      shipping: { enabled: true, flatRate: 50, pickupAddress: 'Centro' },
      merchandising: { heroHeadline: 'Recién horneado', trustBadges: ['Entrega local'] },
      enabledLocales: ['es', 'en'],
      translations: { en: { name: 'Cafe One', merchandising: { heroHeadline: 'Freshly baked' } } }
    });
    expect(dto.store).not.toHaveProperty('userId');
    expect(dto.store).not.toHaveProperty('telegramChatId');
    expect(dto.store).not.toHaveProperty('publicationStatus');
    expect(dto.store).not.toHaveProperty('views');
    expect(dto.store).not.toHaveProperty('createdAt');
    expect(dto.store.designSettings).not.toHaveProperty('internalExperiment');
    expect(dto.store.shipping).not.toHaveProperty('warehouseId');
    expect(dto.store.merchandising).not.toHaveProperty('privateCampaignId');
    expect(dto.store.translations).not.toHaveProperty('internal');

    expect(dto.products).toHaveLength(1);
    expect(dto.products[0]).toMatchObject({
      id: 'product-1',
      name: 'Concha',
      price: 35,
      categoryId: 'category-1',
      variants: [{ name: 'Tamaño', required: true, options: ['Chica', 'Grande'] }]
    });
    expect(dto.products[0]).not.toHaveProperty('storeId');
    expect(dto.products[0]).not.toHaveProperty('userId');
    expect(dto.products[0]).not.toHaveProperty('createdAt');
    expect(dto.products[0]).not.toHaveProperty('costPrice');
    expect(dto.products[0]).not.toHaveProperty('aiSuggestedPrice');
    expect(dto.products[0].variants[0]).not.toHaveProperty('skuMap');

    expect(dto.categories).toEqual([
      {
        id: 'category-1',
        name: 'Pan dulce',
        order: 1,
        translations: { en: { name: 'Sweet bread' } }
      }
    ]);
  });

  it('ships hideBranding only for premium stores and never leaks plan fields', () => {
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const premium = createStorefrontDto({
      storeId: 'store-1',
      store: { name: 'Premium Store', plan: 'premium', premiumUntil: future, premiumSource: 'stripe', premiumOrderId: 'cs_1', userId: 'owner-1' },
      products: [],
      categories: []
    });
    expect(premium.store.hideBranding).toBe(true);
    // The public DTO must never carry the plan bookkeeping itself.
    expect(premium.store).not.toHaveProperty('plan');
    expect(premium.store).not.toHaveProperty('premiumUntil');
    expect(premium.store).not.toHaveProperty('premiumSource');
    expect(premium.store).not.toHaveProperty('premiumOrderId');
    expect(premium.store).not.toHaveProperty('userId');

    const free = createStorefrontDto({
      storeId: 'store-2',
      store: { name: 'Free Store', userId: 'owner-1' },
      products: [],
      categories: []
    });
    expect(free.store).not.toHaveProperty('hideBranding');

    const expired = createStorefrontDto({
      storeId: 'store-3',
      store: { name: 'Expired Store', plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' },
      products: [],
      categories: []
    });
    expect(expired.store).not.toHaveProperty('hideBranding');
  });
});
