import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import middleware, { config } from '../middleware.js';
import { isPublishedStore, parseFirestoreDoc, renderStorePage, renderStoreSeo } from '../api/lib/seo-content.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const originalFetch = global.fetch;

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function countMatches(value, pattern) {
  return (value.match(pattern) || []).length;
}

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('static landing route boundary', () => {
  it('keeps generation static while enforcing platform and customer-host boundaries', () => {
    expect(config.matcher).toEqual([
      '/', '/store.html', '/index.html', '/dashboard.html', '/admin-dashboard.html',
      '/ai-assistant.html', '/design-system.html', '/kb.html', '/offline.html',
      '/9670fd450eb22f1a0a4d663deb1204e4.html', '/__/auth/:path*',
      '/blog/:path*', '/en/:path*', '/pt/:path*', '/tienda/:path*',
      '/tienda-de-abarrotes-online/:path*', '/ferreteria-online/:path*'
    ]);
    expect(readRepoFile('middleware.js')).not.toContain('renderLandingPage');
  });

  it('keeps canonical slash redirects in the static Vercel route configuration', () => {
    const vercel = JSON.parse(readRepoFile('vercel.json'));
    expect(vercel.redirects).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: '/en', destination: '/en/', permanent: true }),
      expect.objectContaining({ source: '/pt', destination: '/pt/', permanent: true })
    ]));
  });
});

describe('storefront metadata contract', () => {
  it.each(['br', 'gzip'])('serves decodable canonical HTML after fetching a %s-compressed template', async encoding => {
    const template = readRepoFile('store.html');
    const compressed = encoding === 'br' ? brotliCompressSync(template) : gzipSync(template);
    let origin;
    const server = createServer(async (request, response) => {
      if (request.url === '/template') {
        response.writeHead(200, { 'content-type': 'text/html', 'content-encoding': encoding,
          'content-length': compressed.length, etag: '"template-only"', 'last-modified': 'Sat, 19 Sep 2026 00:00:00 GMT',
          'x-content-type-options': 'nosniff' });
        response.end(compressed);
        return;
      }
      try {
        const rendered = await middleware(new Request('https://minitiendai.com/tienda/store_123'));
        response.writeHead(rendered.status, Object.fromEntries(rendered.headers));
        response.end(Buffer.from(await rendered.arrayBuffer()));
      } catch {
        response.writeHead(500); response.end();
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    global.fetch = vi.fn(async input => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === 'https://minitiendai.com/api/storefront?id=store_123') {
        return Response.json({ ok: true, store: { id: 'store_123', name: 'Casa Bonita', seo: { metaTitle: 'Casa Bonita | Regalos' } },
          products: [], categories: [] });
      }
      if (target === 'https://minitiendai.com/store.html') return originalFetch(`${origin}/template`);
      throw new Error('Unexpected template request');
    });
    try {
      // Exercise actual HTTP decoding, including the stale encoding header
      // retained by fetch() after the upstream body has been decompressed.
      const response = await originalFetch(`${origin}/page`, { signal: AbortSignal.timeout(5000) });
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('Casa Bonita | Regalos');
      expect(html).toContain('<link rel="canonical" href="https://minitiendai.com/tienda/store_123">');
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(response.headers.get('etag')).toBeNull();
      expect(response.headers.get('last-modified')).toBeNull();
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30, stale-while-revalidate=86400');
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('renders the clean /tienda/:id path with canonical platform metadata', async () => {
    const template = readRepoFile('store.html');
    const fetchMock = vi.fn(async (input) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === 'https://minitiendai.com/api/storefront?id=store_123') {
        return new Response(JSON.stringify({
          ok: true,
          store: {
            id: 'store_123',
            name: 'Casa Bonita',
            description: 'Regalos mexicanos',
            address: 'Av. Reforma 123, CDMX',
            phone: '+52 55 1234 5678',
            seo: { metaTitle: 'Casa Bonita | Regalos' }
          },
          products: [],
          categories: [{ id: 'gifts', name: 'Categoría de regalos' }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target === 'https://minitiendai.com/store.html') {
        return new Response(template, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });
    global.fetch = fetchMock;

    const response = await middleware(new Request('https://minitiendai.com/tienda/store_123'));
    const html = await response.text();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(html).toContain('Casa Bonita | Regalos');
    expect(html).toContain('<meta name="robots" content="index, follow, max-image-preview:large">');
    expect(html).toContain('<link rel="canonical" href="https://minitiendai.com/tienda/store_123">');
    expect(html).toContain('"streetAddress":"Av. Reforma 123, CDMX"');
    expect(html).toContain('"telephone":"+52 55 1234 5678"');
    expect(html).not.toContain('firestore.googleapis.com');
    expect(html).toContain('data-store-ssr-category>Categoría de regalos</span>');
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30, stale-while-revalidate=86400');
  });

  it('redirects the legacy store.html query URL to the canonical clean path', async () => {
    const template = readRepoFile('store.html');
    global.fetch = vi.fn(async (input) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === 'https://minitiendai.com/api/storefront?id=store_123') {
        return new Response(JSON.stringify({
          ok: true, store: { id: 'store_123', name: 'Casa Bonita' }, products: [], categories: []
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target === 'https://minitiendai.com/store.html?id=store_123&lang=pt') {
        return new Response(template, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });

    const redirect = await middleware(new Request('https://minitiendai.com/store.html?id=store_123&lang=pt'));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('https://minitiendai.com/tienda/store_123?lang=pt');
    expect(redirect.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=86400, stale-while-revalidate=86400');
  });

  it('forwards payment-return params to the clean path without caching the redirect', async () => {
    const template = readRepoFile('store.html');
    global.fetch = vi.fn(async (input) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === 'https://minitiendai.com/api/storefront?id=store_123') {
        return new Response(JSON.stringify({
          ok: true, store: { id: 'store_123', name: 'Casa Bonita' }, products: [], categories: []
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.startsWith('https://minitiendai.com/store.html?id=store_123&')) {
        return new Response(template, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });

    // Hosted-checkout success URL built by api/lib/payment-checkout.js.
    const success = await middleware(new Request(
      'https://minitiendai.com/store.html?id=store_123&orderNumber=MX-1234&payment=return&token=PP-88&PayerID=BUYER1'
    ));
    expect(success.status).toBe(308);
    expect(success.headers.get('location')).toBe(
      'https://minitiendai.com/tienda/store_123?payment=return&orderNumber=MX-1234&token=PP-88&PayerID=BUYER1'
    );
    // A redirect that embeds one shopper's order number must never be cached.
    expect(success.headers.get('cache-control')).toBe('private, no-store, max-age=0');

    const cancel = await middleware(new Request(
      'https://minitiendai.com/store.html?id=store_123&orderNumber=MX-1234&payment=cancel'
    ));
    expect(cancel.headers.get('location')).toContain('payment=cancel');

    // Arbitrary params stay dropped.
    const filtered = await middleware(new Request(
      'https://minitiendai.com/store.html?id=store_123&orderNumber=MX-1234&payment=return&admin=1'
    ));
    expect(filtered.headers.get('location')).not.toContain('admin=1');
  });

  it('renders published metadata from the sanitized storefront API boundary', async () => {
    const template = readRepoFile('store.html');
    const fetchMock = vi.fn(async (input) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === 'https://minitiendai.com/api/storefront?id=store_123') {
        return new Response(JSON.stringify({
          ok: true,
          store: {
            id: 'store_123',
            name: 'Casa Bonita',
            description: 'Regalos mexicanos',
            seo: { metaTitle: 'Casa Bonita | Regalos' }
          },
          products: [],
          categories: [{ id: 'gifts', name: 'Categoría de regalos' }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target === 'https://minitiendai.com/store.html') {
        return new Response(template, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });
    global.fetch = fetchMock;

    const response = await middleware(new Request('https://minitiendai.com/tienda/store_123?lang=es'));
    const html = await response.text();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(html).toContain('Casa Bonita | Regalos');
    expect(html).toContain('<meta name="robots" content="index, follow, max-image-preview:large">');
    expect(html).not.toContain('firestore.googleapis.com');
    expect(html).toContain('data-store-ssr-category>Categoría de regalos</span>');
  });

  it('redirects the legacy public URL to a server-validated active domain while preserving preview mode', async () => {
    const template = readRepoFile('store.html');
    global.fetch = vi.fn(async (input) => {
      const target = input instanceof Request ? input.url : (input instanceof URL ? input.toString() : String(input));
      if (target === 'https://minitiendai.com/api/storefront?id=store_123') {
        return new Response(JSON.stringify({
          ok: true,
          store: { id: 'store_123', name: 'Casa Bonita' },
          products: [], categories: []
        }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-minitiendai-custom-domain': 'shop.example.com'
          }
        });
      }
      if (target === 'https://minitiendai.com/store.html?id=store_123&preview=1') {
        return new Response(template, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });

    const redirect = await middleware(new Request('https://minitiendai.com/store.html?id=store_123'));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('https://shop.example.com/');

    const preview = await middleware(new Request('https://minitiendai.com/store.html?id=store_123&preview=1'));
    expect(preview.status).toBe(200);
    const previewHtml = await preview.text();
    expect(previewHtml).toContain('Casa Bonita');
    expect(previewHtml).toContain('<link rel="canonical" href="https://shop.example.com/">');
    expect(preview.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    expect(preview.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive');
    expect(preview.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
  });

  it('renders the active custom-domain root with host-specific canonical metadata and bootstrap identity', async () => {
    const template = readRepoFile('store.html');
    global.fetch = vi.fn(async (input) => {
      const target = input instanceof Request || input instanceof URL ? input.toString() : String(input);
      if (target === 'https://shop.example.com/api/storefront') {
        return new Response(JSON.stringify({
          ok: true,
          store: { id: 'store_123', name: 'Casa Bonita', description: 'Regalos mexicanos' },
          products: [],
          categories: [{ id: 'custom-gifts', name: 'Regalos del dominio propio' }]
        }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-minitiendai-store-id': 'store_123'
          }
        });
      }
      if (target === 'https://minitiendai.com/store.html?customDomainTemplate=1') {
        return new Response(template, {
          status: 200,
          headers: {
            'content-type': 'text/html',
            'strict-transport-security': 'max-age=63072000; includeSubDomains; preload'
          }
        });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });

    const response = await middleware(new Request('https://shop.example.com/'));
    const html = await response.text();

    expect(html).toContain('<link rel="canonical" href="https://shop.example.com/">');
    expect(html).toContain('<meta property="og:url" content="https://shop.example.com/">');
    expect(html).toContain('<meta name="minitiendai-store-id" content="store_123">');
    expect(html).not.toContain('https://minitiendai.com/store.html?id=store_123');
    expect(response.headers.get('strict-transport-security')).toBeNull();
    expect(html).toContain('data-store-ssr-category>Regalos del dominio propio</span>');
  });

  it('preserves the authenticated draft-preview shell while anonymous draft URLs stay 404', async () => {
    const template = readRepoFile('store.html');
    global.fetch = vi.fn(async (input) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === 'https://minitiendai.com/api/storefront?id=draft_1') return new Response('{"error":{"code":"store_not_found"}}', { status: 404 });
      if (target === 'https://minitiendai.com/store.html?id=draft_1&preview=1') return new Response(template, { status: 200 });
      throw new Error(`Unexpected fetch: ${target}`);
    });
    const publicResponse = await middleware(new Request('https://minitiendai.com/store.html?id=draft_1'));
    expect(publicResponse.status).toBe(404);
    const preview = await middleware(new Request('https://minitiendai.com/store.html?id=draft_1&preview=1'));
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    expect(preview.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive');
    const html = await preview.text();
    expect(html).toContain('noindex, nofollow');
    expect(html).not.toContain('data-store-ssr-product');
    expect(html).not.toContain('data-minitiendai-jsonld="server"');
  });

  it('returns a fail-closed branded 404 for an unknown custom host instead of serving the MiniTienda landing page', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ ok: false }), {
      status: 404,
      headers: { 'content-type': 'application/json' }
    }));

    const response = await middleware(new Request('https://unknown.example.com/'));
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    const html = await response.text();
    expect(html).toContain('<h1>Tienda no disponible</h1>');
    expect(html).toContain('href="/"');
    expect(html).toContain('noindex');
  });

  it('keeps platform control-plane pages off customer hosts and canonicalizes store.html to root', async () => {
    const dashboard = await middleware(new Request('https://shop.example.com/dashboard.html'));
    expect(dashboard.status).toBe(404);

    const legacyStore = await middleware(new Request('https://shop.example.com/store.html?id=other-store&lang=pt'));
    expect(legacyStore.status).toBe(308);
    expect(legacyStore.headers.get('location')).toBe('https://shop.example.com/?lang=pt');

    const verification = await middleware(new Request('https://shop.example.com/9670fd450eb22f1a0a4d663deb1204e4.html'));
    expect(verification.status).toBe(404);

    const authHelper = await middleware(new Request('https://shop.example.com/__/auth/handler'));
    expect(authHelper.status).toBe(404);
    for (const path of ['/en/', '/pt/kb.html', '/en/kb.html', '/blog/', '/tienda-de-abarrotes-online/', '/en/grocery-store-online/', '/pt/mercadinho-online/']) {
      expect((await middleware(new Request('https://shop.example.com' + path))).status).toBe(404);
    }
  });

  it('recursively parses nested Firestore SEO maps and legacy fields', () => {
    const parsed = parseFirestoreDoc({
      name: { stringValue: 'Tienda Prueba' },
      deployed: { booleanValue: true },
      seo: {
        mapValue: {
          fields: {
            metaTitle: { stringValue: 'Título SEO' },
            keywords: {
              arrayValue: {
                values: [{ stringValue: 'artesanía' }, { stringValue: 'regalos' }]
              }
            }
          }
        }
      }
    });
    expect(parsed).toEqual({
      name: 'Tienda Prueba',
      deployed: true,
      seo: { metaTitle: 'Título SEO', keywords: ['artesanía', 'regalos'] }
    });
  });

  it('uses canonical publication and a fail-closed legacy fallback', () => {
    expect(isPublishedStore({ publicationStatus: 'published' })).toBe(true);
    expect(isPublishedStore({ publicationStatus: 'draft', deployed: true, published: true })).toBe(false);
    expect(isPublishedStore({ deployed: true })).toBe(true);
    expect(isPublishedStore({ published: true })).toBe(true);
    expect(isPublishedStore({ deployed: false, published: false })).toBe(false);
  });

  it('renders one canonical metadata block using nested SEO content', () => {
    const template = readRepoFile('store.html');
    const html = renderStorePage(template, {
      storeId: 'store_123',
      storeData: {
        name: 'Casa Bonita',
        description: 'Descripción pública',
        publicationStatus: 'published',
        deployed: true,
        logoUrl: '/logo-minitiendai.png',
        seo: {
          metaTitle: 'Casa Bonita | Regalos mexicanos',
          metaDescription: 'Explora regalos mexicanos y envía tu pedido por WhatsApp.'
        }
      }
    });

    expect(countMatches(html, /<meta name="description"/g)).toBe(1);
    expect(countMatches(html, /<meta property="og:title"/g)).toBe(1);
    expect(countMatches(html, /<link rel="canonical"/g)).toBe(1);
    expect(html).toContain('content="index, follow, max-image-preview:large"');
    expect(html).toContain('https://minitiendai.com/tienda/store_123');
    expect(html).toContain('Casa Bonita | Regalos mexicanos');
    expect(html).toContain('https://minitiendai.com/logo-minitiendai.png');
  });

  it('builds the default title, description, canonical and og tags from the store name', () => {
    // Published stores without hand-tuned SEO still get fully dynamic meta:
    // title and description carry the store name, canonical is the self
    // /tienda/<id> URL and the Open Graph image has an absolute fallback.
    const seo = renderStoreSeo({ storeId: 'casa-bonita', storeData: { publicationStatus: 'published', name: 'Casa Bonita' } });
    expect(seo).toContain('<title>Casa Bonita | MiniTiendAI</title>');
    expect(seo).toContain('<meta name="description" content="Casa Bonita — Tienda en línea creada con MiniTiendAI">');
    expect(seo).toContain('<link rel="canonical" href="https://minitiendai.com/tienda/casa-bonita">');
    expect(seo).toContain('<meta property="og:title" content="Casa Bonita | MiniTiendAI">');
    expect(seo).toMatch(/<meta property="og:image" content="https:\/\/minitiendai\.com\/[^"]+">/);
  });

  it('shares the first available product photo when the store has no logo', () => {
    // WhatsApp is the top sharing channel: a store with catalog imagery must
    // never fall back to the generic boutique card. Logo > first available
    // product > platform fallback, and alt text carries the real store name.
    const seo = renderStoreSeo({
      storeId: 'abarrotes-la-espiga',
      storeData: { publicationStatus: 'published', name: 'Abarrotes La Espiga' },
      products: [
        { id: 'p1', name: 'Arroz 1kg', available: false, imageUrl: '/img/hidden.png' },
        { id: 'p2', name: 'Frijol 1kg', available: true, imageUrl: '/img/frijol.png' },
        { id: 'p3', name: 'Aceite 1L', available: true, imageUrl: '/img/aceite.png' }
      ]
    });
    expect(seo).toContain('<meta property="og:image" content="https://minitiendai.com/img/frijol.png">');
    expect(seo).toContain('<meta name="twitter:image" content="https://minitiendai.com/img/frijol.png">');
    expect(seo).toContain('<meta property="og:image:alt" content="Abarrotes La Espiga">');
    // Unknown remote image dimensions are not asserted — only the known
    // platform fallback asset declares width/height.
    expect(seo).not.toContain('og:image:width');
  });

  it('prefers the store logo over product photos and asserts fallback dimensions', () => {
    const withLogo = renderStoreSeo({
      storeId: 'moda-luna',
      storeData: { publicationStatus: 'published', name: 'Moda Luna', logoUrl: 'https://cdn.example.com/luna.png' },
      products: [{ id: 'p1', name: 'Vestido', available: true, imageUrl: '/img/vestido.png' }]
    });
    expect(withLogo).toContain('<meta property="og:image" content="https://cdn.example.com/luna.png">');
    const fallback = renderStoreSeo({
      storeId: 'sin-fotos',
      storeData: { publicationStatus: 'published', name: 'Sin Fotos' },
      products: []
    });
    expect(fallback).toContain('og:image:width" content="960');
    expect(fallback).toContain('og:image:height" content="640');
    expect(fallback).toContain('<meta name="twitter:image:alt" content="Sin Fotos">');
  });

  it('keeps drafts and the bare template out of the index', () => {
    const template = readRepoFile('store.html');
    const draftHtml = renderStorePage(template, {
      storeId: 'draft_1',
      storeData: { name: 'Borrador', publicationStatus: 'draft', deployed: true }
    });
    expect(draftHtml).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(draftHtml).not.toContain('<meta property="og:title"');
    expect(renderStoreSeo({ storeId: '', storeData: {} })).toContain('noindex, nofollow');
    expect(template).toContain('<!-- store-seo:start -->');
    expect(template).toContain('noindex, nofollow');
  });

  it('localizes fallback snippets when a published store has no description', () => {
    for (const [locale, expected] of [['en', 'Online store created with MiniTiendAI'], ['pt', 'Loja online criada com MiniTiendAI']]) {
      const html = renderStoreSeo({ storeId: 'shop', storeData: { publicationStatus: 'published', name: 'Example', defaultLocale: locale, enabledLocales: [locale] } });
      expect(html).toContain(expected);
      expect(html).not.toContain('Tienda en línea creada');
    }
  });
});
