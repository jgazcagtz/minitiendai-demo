import { renderStorePage } from './api/lib/seo-content.js';
import { staticCsp } from './api/lib/csp.js';
import { getRequestHostname, isPlatformHostname } from './api/lib/custom-domain.js';

export const config = {
  matcher: [
    '/', '/store.html', '/index.html', '/dashboard.html', '/admin-dashboard.html',
    '/ai-assistant.html', '/design-system.html', '/kb.html', '/offline.html',
    '/9670fd450eb22f1a0a4d663deb1204e4.html', '/__/auth/:path*',
    '/blog/:path*', '/en/:path*', '/pt/:path*', '/tienda/:path*',
    '/tienda-de-abarrotes-online/:path*', '/ferreteria-online/:path*'
  ]
};

export default async function middleware(request) {
  const url = new URL(request.url);
  const hostname = getRequestHostname(request) || url.hostname;
  if (!isPlatformHostname(hostname)) {
    if (url.pathname === '/') return renderCustomDomainStorefront(request, url);
    if (url.pathname === '/store.html') {
      const destination = new URL('/', url.origin);
      const locale = url.searchParams.get('lang');
      if (['es', 'en', 'pt'].includes(locale)) destination.searchParams.set('lang', locale);
      return new Response(null, {
        status: 308,
        headers: { Location: destination.toString(), 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }
    return customDomainErrorResponse(404, url.searchParams.get('lang'));
  }
  if (url.pathname === '/store.html') {
    return renderStorefrontMetadata(request, url);
  }
  const storePathMatch = /^\/tienda\/([a-zA-Z0-9_-]{1,64})\/?$/.exec(url.pathname);
  if (storePathMatch) {
    const storeUrl = new URL('/store.html', url.origin);
    storeUrl.searchParams.set('id', storePathMatch[1]);
    const locale = url.searchParams.get('lang');
    if (['es', 'en', 'pt'].includes(locale)) storeUrl.searchParams.set('lang', locale);
    // The template is fetched from the bare /store.html path so the inner
    // request can never re-enter storefront rendering.
    return renderStorefrontMetadata(
      request,
      storeUrl,
      new Request(new URL('/store.html', url.origin), { headers: forwardedHeaders(request) })
    );
  }
}

// Audit B5 introduced a per-request CSP nonce for runtime-rendered HTML.
// ui-audit 2026-10-17 Phase 1b removed it: storefronts carry no executable
// inline scripts (JSON-LD is data, and every control dispatches through
// data-action), so the nonce authorized nothing — pure security theater —
// while its presence in the header would disable 'unsafe-inline' and its
// stamping made publicly cached HTML share one nonce across users.

function forwardedHeaders(request) {
  const headers = new Headers({ Accept: 'application/json' });
  const protectionBypass = request.headers.get('x-vercel-protection-bypass');
  if (protectionBypass) headers.set('x-vercel-protection-bypass', protectionBypass);
  return headers;
}

async function renderCustomDomainStorefront(request, url) {
  try {
    const platformOrigin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '');
    const templateUrl = new URL('/store.html?customDomainTemplate=1', platformOrigin);
    // The template depends only on the platform origin, never on the API
    // payload — fetch both in parallel and keep the original error
    // precedence (storefront first, template second) when checking.
    const [storeResponse, templateResponse] = await Promise.all([
      fetch(new URL('/api/storefront', url.origin), {
        headers: forwardedHeaders(request),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000)
      }),
      fetch(templateUrl, {
        headers: forwardedHeaders(request),
        signal: AbortSignal.timeout(8000)
      })
    ]);
    if (!storeResponse.ok) return customDomainErrorResponse(storeResponse.status === 404 ? 404 : 503, url.searchParams.get('lang'));

    const payload = await storeResponse.json();
    const storeId = storeResponse.headers.get('x-minitiendai-store-id') || payload?.store?.id;
    if (!storeId || !payload?.store) return customDomainErrorResponse(404, url.searchParams.get('lang'));

    if (!templateResponse.ok) return customDomainErrorResponse(503, url.searchParams.get('lang'));

    const template = await templateResponse.text();
    let rendered = renderStorePage(template, {
      storeId,
      storeData: { ...payload.store, publicationStatus: 'published' },
      products: payload.products,
      categories: payload.categories,
      locale: url.searchParams.get('lang'),
      publicOrigin: url.origin
    });
    rendered = rendered.replace(
      '</head>',
      `<meta name="minitiendai-store-id" content="${escapeAttribute(storeId)}">\n</head>`
    );
    return htmlResponse(templateResponse, rendered, {
      stripHsts: true,
      csp: staticCsp(),
      cacheControl: 'public, max-age=0, s-maxage=30, stale-while-revalidate=86400'
    });
  } catch (error) {
    console.warn('[middleware] Custom-domain storefront fallback:', error?.message || error);
    return customDomainErrorResponse(503, url.searchParams.get('lang'));
  }
}

function customDomainErrorResponse(status, locale = '') {
  return new Response(brandedStorefrontErrorHtml(status, locale), {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store, max-age=0',
      'x-content-type-options': 'nosniff'
    }
  });
}

// Branded page for storefronts that cannot render: unknown or unpublished
// store (404) and temporary platform/API failures (503). Static copy only —
// no request data is interpolated.
function brandedStorefrontErrorHtml(status, locale = '') {
  const copy = {
    es: {
      404: {
        title: 'Tienda no disponible',
        description: 'Esta tienda no existe, cambió de dirección o dejó de estar publicada.'
      },
      503: {
        title: 'Tienda temporalmente no disponible',
        description: 'Estamos teniendo problemas para mostrar esta tienda. Intenta de nuevo en unos momentos.'
      },
      action: 'Crear tu tienda gratis'
    },
    en: {
      404: {
        title: 'Store unavailable',
        description: 'This store does not exist, has moved, or is no longer published.'
      },
      503: {
        title: 'Store temporarily unavailable',
        description: 'We are having trouble showing this store. Please try again in a few minutes.'
      },
      action: 'Create your store for free'
    },
    pt: {
      404: {
        title: 'Loja indisponível',
        description: 'Esta loja não existe, mudou de endereço ou não está mais publicada.'
      },
      503: {
        title: 'Loja temporariamente indisponível',
        description: 'Estamos com problemas para mostrar esta loja. Tente novamente em alguns minutos.'
      },
      action: 'Crie sua loja grátis'
    }
  };
  const strings = copy[locale]?.[status] || copy.es[status] || copy.es[404];
  const action = copy[locale]?.action || copy.es.action;
  const heading = strings.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const description = strings.description.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeAction = action.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html lang="${locale === 'en' || locale === 'pt' ? locale : 'es'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${heading} · MiniTiendAI</title>
<meta name="robots" content="noindex">
<meta name="description" content="MiniTiendAI: crea tu tienda en línea con IA en minutos.">
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
  font-family: 'Outfit', 'Segoe UI', system-ui, -apple-system, sans-serif;
  background: linear-gradient(135deg, #f7f8fa 0%, #eef1f6 100%); color: #1a202c; }
.card { max-width: 460px; width: 100%; text-align: center; background: #fff; border: 1px solid #e2e8f0;
  border-radius: 20px; padding: 48px 32px; box-shadow: 0 8px 30px rgba(15, 23, 42, .06); }
.logo { font-size: 1.35rem; font-weight: 800; letter-spacing: -.02em; margin-bottom: 28px; }
.logo span { color: #ff3131; }
.icon { font-size: 2.6rem; line-height: 1; margin-bottom: 16px; }
h1 { font-size: 1.4rem; font-weight: 700; margin-bottom: 10px; }
p { font-size: .97rem; color: #4a5568; line-height: 1.6; margin-bottom: 28px; }
.cta { display: inline-block; background: #ff3131; color: #fff; text-decoration: none; font-weight: 700;
  padding: 13px 28px; border-radius: 999px; font-size: .95rem; }
.cta:hover { background: #e02323; }
.footer { margin-top: 26px; font-size: .82rem; color: #a0aec0; }
</style>
</head>
<body>
<main class="card">
  <div class="logo">Mini<span>Tiend</span>AI&trade;</div>
  <div class="icon" aria-hidden="true">${status === 404 ? '🏪' : '⏳'}</div>
  <h1>${heading}</h1>
  <p>${description}</p>
  <a class="cta" href="/">${safeAction}</a>
  <p class="footer">MiniTiendAI — Tu tienda en línea con IA</p>
</main>
</body>
</html>`;
}

function escapeAttribute(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function renderStorefrontMetadata(request, url, templateRequest = null) {
  const storeId = url.searchParams.get('id');
  if (!storeId || !/^[a-zA-Z0-9_-]{1,64}$/.test(storeId)) return;
  const editorPreview = url.searchParams.get('preview') === '1';
  // The original request path decides: /tienda/:id renders directly while the
  // legacy /store.html?id= query URL consolidates onto the canonical path.
  const cameFromCleanPath = new URL(request.url).pathname !== '/store.html';

  try {
    const storefrontUrl = new URL('/api/storefront', url.origin);
    storefrontUrl.searchParams.set('id', storeId);
    // Start the static template fetch immediately: it depends on nothing from
    // the storefront payload, so the render path waits for max(api, template)
    // instead of their sum. Redirect/error paths below never await it; the
    // catch keeps the unused fetch from surfacing as a rejection.
    const templatePromise = (async () => {
      try {
        return await fetch(templateRequest || request);
      } catch {
        return null;
      }
    })();
    const storeResponse = await fetch(storefrontUrl, {
      headers: forwardedHeaders(request),
      signal: AbortSignal.timeout(8000)
    });
    if (!storeResponse.ok) {
      if (editorPreview) {
        // An unpublished store is intentionally absent from the anonymous API.
        // Serve only the private shell; the client must still authenticate the
        // owner before the API returns any draft data.
        const templateResponse = await templatePromise;
        if (templateResponse?.ok) return htmlResponse(templateResponse, await templateResponse.text(), { editorPreview: true });
      }
      return customDomainErrorResponse(storeResponse.status === 404 ? 404 : 503, url.searchParams.get('lang'));
    }

    const activeCustomDomain = storeResponse.headers.get('x-minitiendai-custom-domain');
    if (activeCustomDomain && !editorPreview) {
      const destination = new URL(`https://${activeCustomDomain}/`);
      const locale = url.searchParams.get('lang');
      if (['es', 'en', 'pt'].includes(locale)) destination.searchParams.set('lang', locale);
      return new Response(null, {
        status: 308,
        headers: {
          Location: destination.toString(),
          'Cache-Control': 'public, max-age=0, s-maxage=30',
          Vary: 'Host'
        }
      });
    }

    const payload = await storeResponse.json();
    if (!payload?.store) return;
    // A successful anonymous storefront response is publication proof. The
    // DTO intentionally omits operational publication fields.
    const storeData = { ...payload.store, publicationStatus: 'published' };
    // Consolidate legacy query URLs onto the canonical clean path, except for
    // editor previews (same-origin iframe) and the custom-domain template.
    if (!editorPreview && !cameFromCleanPath) {
      const destination = new URL(`/tienda/${encodeURIComponent(storeId)}`, url.origin);
      const locale = url.searchParams.get('lang');
      if (['es', 'en', 'pt'].includes(locale)) destination.searchParams.set('lang', locale);
      // Provider return URLs land on /store.html?id=…&payment=return&orderNumber=…
      // (plus provider-specific params). Forward the allowlisted set so the
      // payment-return notice survives the consolidation. Those params make the
      // redirect shopper-specific, so it must never be cached publicly.
      const returnParams = [
        'payment', 'orderNumber',
        'session_id', 'token', 'PayerID',
        'payment_id', 'payment_type_id', 'status', 'merchant_order_id', 'preference_id', 'collection_id', 'collection_status'
      ];
      let hasReturnParams = false;
      for (const name of returnParams) {
        const value = url.searchParams.get(name);
        if (value !== null) {
          destination.searchParams.set(name, value);
          hasReturnParams = true;
        }
      }
      return new Response(null, {
        status: 308,
        headers: {
          Location: destination.toString(),
          'Cache-Control': hasReturnParams
            ? 'private, no-store, max-age=0'
            : 'public, max-age=0, s-maxage=86400, stale-while-revalidate=86400'
        }
      });
    }
    const templateResponse = await templatePromise;
    if (!templateResponse?.ok) return;

    const template = await templateResponse.text();
    const rendered = renderStorePage(template, {
      storeId,
      storeData,
      products: payload.products,
      categories: payload.categories,
      locale: url.searchParams.get('lang'),
      ...(activeCustomDomain ? { publicOrigin: `https://${activeCustomDomain}` } : {})
    });
    return htmlResponse(templateResponse, rendered, {
      editorPreview,
      csp: editorPreview ? null : staticCsp(),
      cacheControl: 'public, max-age=0, s-maxage=30, stale-while-revalidate=86400'
    });
  } catch (error) {
    console.warn('[middleware] Store metadata fallback:', error?.message || error);
    return;
  }
}

function htmlResponse(sourceResponse, html, { stripHsts = false, editorPreview = false, cacheControl = null, csp = null } = {}) {
  const headers = new Headers(sourceResponse.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  // fetch() decodes the template body, and rendering changes its bytes again.
  // Its transport encoding and validators cannot describe this new HTML.
  for (const name of ['content-encoding', 'content-length', 'etag', 'last-modified']) headers.delete(name);
  if (stripHsts) headers.delete('strict-transport-security');
  if (csp) {
    headers.set('content-security-policy', csp);
  }
  if (editorPreview) {
    // The platform URL remains available to the same-origin dashboard editor,
    // but it must never become an indexable duplicate of the custom hostname.
    headers.set('cache-control', 'private, no-store, max-age=0');
    headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
    headers.set('content-security-policy', "frame-ancestors 'self'");
  } else if (cacheControl) {
    // Rendered storefront HTML is cacheable at the CDN edge with
    // stale-while-revalidate so crawlers never wait on a cold Firestore read.
    headers.set('cache-control', cacheControl);
  }
  return new Response(html, {
    status: sourceResponse.status,
    headers
  });
}
