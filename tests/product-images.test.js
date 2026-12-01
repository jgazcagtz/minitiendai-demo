import { describe, expect, it, vi } from 'vitest';
import {
  enrichProductsWithPhotos,
  normalizeHttpsImageUrl,
  sanitizeImageSearchQuery,
  searchOpenverseImage
} from '../api/lib/product-images.js';

function openverseResponse(overrides = {}) {
  return {
    ok: true,
    json: async () => ({
      results: [{
        thumbnail: 'https://images.example.test/product.jpg',
        width: 1200,
        height: 900,
        mature: false,
        creator: 'Ada Photographer',
        creator_url: 'https://creator.example.test/ada',
        license: 'by',
        license_version: '4.0',
        license_url: 'https://creativecommons.org/licenses/by/4.0/',
        foreign_landing_url: 'https://source.example.test/photo',
        ...overrides
      }]
    })
  };
}

describe('product image enrichment', () => {
  it('accepts only credential-free HTTPS image URLs', () => {
    expect(normalizeHttpsImageUrl('https://cdn.example.test/photo.webp')).toBe('https://cdn.example.test/photo.webp');
    expect(normalizeHttpsImageUrl('http://cdn.example.test/photo.webp')).toBe('');
    expect(normalizeHttpsImageUrl('javascript:alert(1)')).toBe('');
    expect(normalizeHttpsImageUrl('https://user:pass@cdn.example.test/photo.webp')).toBe('');
  });

  it('sanitizes compact search phrases without control characters', () => {
    expect(sanitizeImageSearchQuery('  artisan\u0000  coffee\n bag  ')).toBe('artisan coffee bag');
  });

  it('maps an Openverse photo and its attribution metadata', async () => {
    const fetchImpl = vi.fn(async () => openverseResponse());
    const result = await searchOpenverseImage('artisan coffee bag studio photo', { fetchImpl, timeoutMs: 1000 });

    expect(result).toMatchObject({
      imageUrl: 'https://images.example.test/product.jpg',
      imageSearchQuery: 'artisan coffee bag studio photo',
      imageCredit: {
        creator: 'Ada Photographer',
        license: 'BY 4.0',
        provider: 'Openverse'
      }
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][0]).toContain('license_type=commercial');
    expect(fetchImpl.mock.calls[0][0]).toContain('q=artisan+coffee+bag');
  });

  it('relaxes an overly specific phrase when Openverse returns no results', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [] }) })
      .mockResolvedValueOnce(openverseResponse());

    const result = await searchOpenverseImage('artisan ceramic coffee mug product photography', {
      fetchImpl,
      timeoutMs: 1000
    });

    expect(result?.imageUrl).toBe('https://images.example.test/product.jpg');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toContain('q=artisan+ceramic+coffee+mug');
    expect(fetchImpl.mock.calls[1][0]).toContain('q=artisan+ceramic');
  });

  it('fails soft when the provider is unavailable', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); });
    await expect(searchOpenverseImage('ceramic mug', { fetchImpl, timeoutMs: 1000 })).resolves.toBeNull();
  });

  it('fills missing photos, preserves trusted existing photos, and can replace model URLs', async () => {
    const fetchImpl = vi.fn(async () => openverseResponse());
    const categories = [{ id: 'coffee', name: 'Café' }];
    const products = [
      { name: 'Café de altura', categoryId: 'coffee', imageSearchQuery: 'Mexican coffee bag product photo' },
      { name: 'Taza', categoryId: 'coffee', imageUrl: 'https://owned.example.test/mug.jpg' }
    ];

    const enriched = await enrichProductsWithPhotos(products, categories, { fetchImpl, timeoutMs: 1000 });
    expect(enriched[0].imageUrl).toBe('https://images.example.test/product.jpg');
    expect(enriched[1].imageUrl).toBe('https://owned.example.test/mug.jpg');
    expect(fetchImpl).toHaveBeenCalledOnce();

    fetchImpl.mockClear();
    const replaced = await enrichProductsWithPhotos([products[1]], categories, {
      fetchImpl,
      timeoutMs: 1000,
      replaceExisting: true
    });
    expect(replaced[0].imageUrl).toBe('https://images.example.test/product.jpg');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('bounds provider fan-out for oversized catalogs', async () => {
    let active = 0;
    let maxActive = 0;
    const fetchImpl = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return { ok: true, json: async () => ({ results: [] }) };
    });
    const products = Array.from({ length: 100 }, (_, index) => ({
      name: `Catalog item ${index}`,
      imageSearchQuery: `object${index} artisan detail`
    }));

    const enriched = await enrichProductsWithPhotos(products, [], {
      fetchImpl,
      timeoutMs: 5000,
      maxAttempts: 99,
      maxProducts: 100,
      concurrency: 99
    });

    expect(enriched).toHaveLength(100);
    expect(fetchImpl).toHaveBeenCalledTimes(54);
    expect(maxActive).toBeLessThanOrEqual(4);
  });
});
