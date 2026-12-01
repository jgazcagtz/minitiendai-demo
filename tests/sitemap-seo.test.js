import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sitemapHandler, { listPublishedStoreEntries, renderStoreSitemapEntries } from '../api/sitemap.js';
import * as authMiddleware from '../api/lib/auth-middleware.js';
import { BLOG_POSTS, getBlogSitemapEntries } from '../api/lib/blog-content.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function snapshot(entries) {
  return {
    forEach(callback) {
      entries.forEach((entry) =>
        callback({
          id: entry.id,
          data: () => entry.data || {}
        })
      );
    }
  };
}

function fakeDb() {
  const canonical = snapshot([
    {
      id: 'canonical-a',
      data: { publicationStatus: 'published', updatedAt: '2026-07-03T00:00:00.000Z' }
    },
    {
      id: 'both-flags',
      data: { publicationStatus: 'published', deployed: true, updatedAt: '2026-07-02T00:00:00.000Z' }
    },
    {
      id: 'custom-domain-store',
      data: {
        publicationStatus: 'published', customDomain: 'shop.example.com',
        customDomainStatus: 'active', updatedAt: '2026-07-04T00:00:00.000Z'
      }
    }
  ]);
  const deployed = snapshot([
    { id: 'deployed-a', data: { deployed: true, updatedAt: '2026-07-01T00:00:00.000Z' } },
    {
      id: 'both-flags',
      data: { publicationStatus: 'published', deployed: true, updatedAt: '2026-07-01T00:00:00.000Z' }
    },
    { id: 'stale-draft', data: { publicationStatus: 'draft', deployed: true } }
  ]);
  const legacy = snapshot([
    { id: 'legacy-b', data: { published: true, createdAt: '2026-06-02T00:00:00.000Z' } },
    { id: 'stale-draft', data: { publicationStatus: 'draft', published: true } }
  ]);

  return {
    collection(name) {
      expect(name).toBe('stores');
      return {
        where(field, operator, value) {
          expect(operator).toBe('==');
          expect(value).toBe(field === 'publicationStatus' ? 'published' : true);
              return {
                select(...fields) {
                  expect(fields).toEqual([
                    'publicationStatus', 'deployed', 'published', 'updatedAt', 'createdAt',
                    'customDomain', 'customDomainStatus', 'defaultLocale', 'enabledLocales', 'translations',
                    'name', 'storeName'
                  ]);
              return {
                get: async () => {
                  if (field === 'publicationStatus') return canonical;
                  return field === 'deployed' ? deployed : legacy;
                }
              };
            }
          };
        }
      };
    }
  };
}

describe('sitemap SEO contract', () => {
  it('never returns platform URLs from a failing customer-host sitemap', async () => {
    const dbFailure = vi.spyOn(authMiddleware, 'getFirestoreDb').mockImplementation(() => { throw new Error('temporary lookup failure'); });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = {
      statusCode: 200, headers: {}, body: '',
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      send(body) { this.body = body; return this; }
    };
    try {
      await sitemapHandler({ method: 'GET', headers: { host: 'shop.example.com' } }, response);
      expect(response.statusCode).toBe(503);
      expect(response.headers['Cache-Control']).toBe('private, no-store, max-age=0');
      expect(response.headers['X-MiniTiendAI-Sitemap-Status']).toBe('degraded');
      expect(response.body).not.toContain('minitiendai.com');
    } finally {
      dbFailure.mockRestore();
      errorLog.mockRestore();
    }
  });
  it('discovers only completed enabled locales and keeps custom domains isolated', () => {
    const data = {
      defaultLocale: 'es', enabledLocales: ['es', 'en', 'pt'],
      translations: { pt: { name: 'Mercearia' }, en: { internalReviewMarker: 'Not public copy' } },
      pendingTranslations: { en: { name: 'Pending private translation' } }
    };
    const platform = renderStoreSitemapEntries('shop', data);
    expect(platform.map((entry) => entry.loc)).toEqual([
      'https://minitiendai.com/tienda/shop',
      'https://minitiendai.com/tienda/shop?lang=pt'
    ]);
    expect(platform[0].alternates.map((entry) => entry.hreflang)).toEqual(['es-MX', 'pt-BR']);
    const custom = renderStoreSitemapEntries('shop', data, 'https://shop.example.com');
    expect(custom.map((entry) => entry.loc)).toEqual(['https://shop.example.com/', 'https://shop.example.com/?lang=pt']);
    expect(JSON.stringify(custom)).not.toContain('minitiendai.com');
    expect(JSON.stringify(platform)).not.toContain('Pending private translation');
  });
  it('returns 503 with retry guidance when the platform sitemap degrades instead of dropping stores', async () => {
    const dbFailure = vi.spyOn(authMiddleware, 'getFirestoreDb').mockImplementation(() => { throw new Error('temporary lookup failure'); });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = {
      statusCode: 200, headers: {}, body: '',
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.statusCode = code; return this; },
      send(body) { this.body = body; return this; }
    };
    try {
      await sitemapHandler({ method: 'GET', headers: { host: 'minitiendai.com' } }, response);
      expect(response.statusCode).toBe(503);
      expect(response.headers['Cache-Control']).toBe('private, no-store, max-age=0');
      expect(response.headers['Retry-After']).toBe('300');
      expect(response.headers['X-MiniTiendAI-Sitemap-Status']).toBe('degraded');
    } finally {
      dbFailure.mockRestore();
      errorLog.mockRestore();
    }
  });
  it('merges canonical and safe legacy publication results without duplicates', async () => {
    const entries = await listPublishedStoreEntries(fakeDb());
    expect(entries.map((entry) => entry.id).sort()).toEqual([
      'both-flags',
      'canonical-a',
      'deployed-a',
      'legacy-b'
    ]);
    expect(entries.find((entry) => entry.id === 'both-flags').lastmod).toBe('2026-07-02T00:00:00.000Z');
    expect(entries.some((entry) => entry.id === 'stale-draft')).toBe(false);
    expect(entries.some((entry) => entry.id === 'custom-domain-store')).toBe(false);
  });

  it('includes custom-domain stores at their own canonical host when the directory opts in', async () => {
    const entries = await listPublishedStoreEntries(fakeDb(), { includeCustomDomains: true });
    const custom = entries.find((entry) => entry.id === 'custom-domain-store');
    expect(custom).toBeTruthy();
    expect(custom.customDomain).toBe('shop.example.com');
    expect(custom.localeEntries[0].loc).toBe('https://shop.example.com/');
    expect(JSON.stringify(custom.localeEntries)).not.toContain('minitiendai.com/tienda/custom-domain-store');
    // Default contract (platform sitemap) is unchanged: still excluded.
    expect((await listPublishedStoreEntries(fakeDb())).some((entry) => entry.id === 'custom-domain-store')).toBe(false);
  });

  it('uses the apex host and excludes noindex static routes', () => {
    const sitemap = readFileSync(join(repoRoot, 'api/sitemap.js'), 'utf8');
    const robots = readFileSync(join(repoRoot, 'api/robots.js'), 'utf8');
    expect(sitemap).toContain("const SITE = 'https://minitiendai.com'");
    expect(sitemap).toContain("{ loc: '/en/'");
    expect(sitemap).toContain("{ loc: '/pt/'");
    expect(sitemap).toContain("{ loc: '/tiendas'");
    expect(sitemap).toContain('getBlogSitemapEntries');
    expect(getBlogSitemapEntries().map((entry) => entry.loc)).toEqual(expect.arrayContaining([
      '/blog/',
      '/en/blog/',
      '/pt/blog/',
      '/pt/blog/criar-loja-online-pedidos-whatsapp/',
      '/blog/validar-idea-negocio-antes-de-abrir-tienda/',
      '/en/blog/build-product-catalog-that-converts/',
      '/pt/blog/conseguir-primeiras-vendas-online/'
    ]));
    expect(getBlogSitemapEntries()).toHaveLength(3 + BLOG_POSTS.length * 3);
    expect(sitemap).not.toContain("{ loc: '/dashboard.html'");
    expect(sitemap).not.toContain("{ loc: '/store.html'");
    expect(robots).toContain("let sitemapOrigin = 'https://minitiendai.com'");
    expect(robots).toContain('`Sitemap: ${sitemapOrigin}/sitemap.xml`');
  });
});

describe('store directory SEO contract', () => {
  it('publishes ItemList structured data and a branded degraded page', () => {
    const directory = readFileSync(join(repoRoot, 'api/store-directory.js'), 'utf8');
    expect(directory).toContain("'@type': 'ItemList'");
    expect(directory).toContain('application/ld+json');
    expect(directory).toContain('itemListElement');
    // The degraded 503 is branded HTML with noindex, not plain text.
    expect(directory).toContain('<meta name="robots" content="noindex">');
    expect(directory).toContain('Directorio temporalmente no disponible');
    expect(directory).not.toContain("send('Directory temporarily unavailable')");
  });
  it('lists custom-domain stores, linked at their own canonical host', () => {
    const directory = readFileSync(join(repoRoot, 'api/store-directory.js'), 'utf8');
    expect(directory).toContain('includeCustomDomains: true');
    expect(directory).toContain('entry.customDomain');
  });
});
