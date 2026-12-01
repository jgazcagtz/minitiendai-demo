import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { buildStoreManifest } from '../api/store-manifest.js';
import { renderStorePage } from '../api/lib/seo-content.js';

const repoRoot = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = relativePath => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

describe('per-store PWA manifest', () => {
  const baseStore = {
    name: 'Café la Parroquia',
    description: 'Café de olla y pan de metate.',
    publicationStatus: 'published',
    deployed: true,
    logoUrl: 'https://res.cloudinary.com/demo/logo-upload-123.png',
    designSettings: { accentColor: '#0a7d33' }
  };

  it('builds an installable manifest with the store identity and logo', () => {
    const manifest = buildStoreManifest({ store: baseStore, storeId: 'store_123', sameOriginStorefront: false });
    expect(manifest.name).toBe('Café la Parroquia');
    expect(manifest.start_url).toBe('/tienda/store_123');
    expect(manifest.id).toBe('/tienda/store_123');
    expect(manifest.theme_color).toBe('#0a7d33');
    expect(manifest.icons[0]).toMatchObject({ src: baseStore.logoUrl, sizes: 'any', type: 'image/png' });
    // Fallback icons keep the manifest installable without a logo.
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    expect(manifest.scope).toBe('/');
  });

  it('uses the root start URL on a custom domain', () => {
    const manifest = buildStoreManifest({ store: baseStore, storeId: 'store_123', sameOriginStorefront: true });
    expect(manifest.start_url).toBe('/');
    expect(manifest.id).toBe('/');
  });

  it('falls back to the platform accent and drops invalid accent colors', () => {
    const manifest = buildStoreManifest({
      store: { ...baseStore, designSettings: { accentColor: 'javascript:alert(1)' } },
      storeId: 'store_1',
      sameOriginStorefront: false
    });
    expect(manifest.theme_color).toBe('#c81e1e');
  });

  it('caps the short name and omits empty descriptions', () => {
    const manifest = buildStoreManifest({
      store: { ...baseStore, name: 'Una tienda con un nombre realmente muy largo para un short_name', description: '' },
      storeId: 'store_1',
      sameOriginStorefront: false
    });
    expect(manifest.short_name).toHaveLength(12);
    expect(manifest).not.toHaveProperty('description');
  });

  it('rendered store pages link the store manifest endpoint instead of the platform one', () => {
    const template = read('store.html');
    const html = renderStorePage(template, {
      storeId: 'store_123',
      storeData: baseStore,
      products: [],
      categories: [],
      locale: 'es'
    });
    expect(html).toContain('<link rel="manifest" href="/api/store-manifest?id=store_123">');
    expect(html).not.toContain('<link rel="manifest" href="/manifest.json">');
  });

  it('custom-domain renders use the hostname-resolving endpoint', () => {
    const template = read('store.html');
    const html = renderStorePage(template, {
      storeId: 'store_123',
      storeData: baseStore,
      products: [],
      categories: [],
      locale: 'es',
      publicOrigin: 'https://cafeparroquia.com'
    });
    expect(html).toContain('<link rel="manifest" href="/api/store-manifest">');
  });

  it('handler emits raw manifest JSON without the API envelope', () => {
    const source = read('api/store-manifest.js');
    expect(source).toContain("content-type', 'application/manifest+json");
    expect(source).not.toContain('sendOk');
    expect(source).toContain("res.status(200).send(JSON.stringify(manifest))");
  });
});
