#!/usr/bin/env node

import { BLOG_LOCALES, BLOG_POSTS, blogPostPath } from '../api/lib/blog-content.js';

const baseUrl = process.argv.find((arg) => arg.startsWith('--base-url='))?.slice('--base-url='.length)?.replace(/\/$/, '');
if (!baseUrl) throw new Error('Pass --base-url=https://deployment.example');
const cookie = process.argv.find((arg) => arg.startsWith('--cookie='))?.slice('--cookie='.length) || '';

async function expectResponse(path, validator) {
  const response = await fetch(`${baseUrl}${path}`, {
    redirect: 'follow',
    headers: cookie ? { Cookie: cookie } : {}
  });
  const body = await response.text();
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${path} returned HTTP ${response.status}`);
  }
  validator(response, body);
  console.log(`[deployment-smoke] ${path} status=ok`);
}

async function expectJsonResponse(path, validator, options = {}) {
  const expectedStatus = options.expectedStatus || 200;
  const response = await fetch(`${baseUrl}${path}`, {
    redirect: 'follow',
    headers: cookie ? { Cookie: cookie } : {}
  });
  const bodyText = await response.text();
  if (response.status !== expectedStatus) {
    throw new Error(`${path} returned HTTP ${response.status}, expected ${expectedStatus}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    throw new Error(`${path} did not return valid JSON; check deployment authentication and routing`);
  }
  validator(response, parsed, bodyText);
  console.log(`[deployment-smoke] ${path} status=ok`);
}

await expectJsonResponse('/api/health', (_response, health) => {
  if (health.status !== 'ok' || health.services?.firebase !== true || health.providers?.ready !== true) {
    throw new Error('/api/health reported degraded dependencies');
  }
});

await expectResponse('/api/sitemap', (response, body) => {
  if (response.headers.get('x-minitiendai-sitemap-status') !== 'ok') {
    throw new Error('/api/sitemap returned a degraded fallback');
  }
  if (!/<loc>https:\/\/minitiendai\.com\/tienda\/[a-zA-Z0-9_-]{1,128}\/?<\/loc>/.test(body)) {
    throw new Error('/api/sitemap contains no canonical dynamic stores');
  }
});

await expectResponse('/', (_response, body) => {
  if (!body.includes('MiniTiendAI')) throw new Error('Landing page content is missing');
});

for (const blogRoute of ['/blog/', '/en/blog/', '/pt/blog/']) {
  await expectResponse(blogRoute, (_response, body) => {
    const cards = body.match(/class="blog-card"/g)?.length || 0;
    if (cards !== BLOG_POSTS.length) throw new Error(`${blogRoute} expected ${BLOG_POSTS.length} article cards, received ${cards}`);
  });
}

for (const [locale, localeMetadata] of Object.entries(BLOG_LOCALES)) {
  for (const post of BLOG_POSTS) {
    const route = blogPostPath(post, locale);
    await expectResponse(route, (_response, body) => {
      if (!body.includes(`<html lang="${localeMetadata.htmlLang}"`)) throw new Error(`${route} is missing expected HTML language ${localeMetadata.htmlLang}`);
      if (!body.includes('data-growth-cta')) throw new Error(`${route} is missing a next action`);
      if (!body.includes('rel="canonical"')) throw new Error(`${route} is missing canonical metadata`);
    });
  }
  for (const demoType of ['restaurant', 'boutique', 'tech', 'grocery']) {
    const demoRoute = `/store.html?demo=${demoType}&lang=${locale}`;
    await expectResponse(demoRoute, (_response, body) => {
      if (!body.includes('cart-count')) throw new Error(`${demoRoute} storefront cart shell is missing`);
    });
  }
}

for (const route of ['/tienda-de-abarrotes-online/', '/en/grocery-store-online/', '/pt/mercadinho-online/', '/kb.html', '/en/kb.html', '/pt/kb.html']) {
  await expectResponse(route, (_response, body) => {
    if (!body.includes('rel="canonical"') || !body.includes(`hreflang="${BLOG_LOCALES.pt.hreflang}"`)) throw new Error(`${route} lacks canonical or language alternates`);
  });
}

await expectJsonResponse('/api/track-order?orderNumber=PED-UNKNOWN&email=test%40example.com', (response, payload) => {
  if (response.status !== 404) {
    throw new Error('/api/track-order with unknown order must return 404');
  }
  if (payload.error?.code !== 'order_not_found') {
    throw new Error('/api/track-order error payload is missing expected order_not_found code');
  }
}, { expectedStatus: 404 });

await expectJsonResponse('/api/storefront', (response, payload) => {
  if (response.status !== 400 || !payload.error?.code) {
    throw new Error('/api/storefront should reject missing id with a structured error');
  }
}, { expectedStatus: 400 });

await expectResponse('/api/sitemap', (_response, body) => {
  if (!body.includes('<urlset')) throw new Error('/api/sitemap response is missing valid XML root');
  if (!body.includes('<loc>https://minitiendai.com/</loc>')) throw new Error('/api/sitemap missing homepage locator');
});

await expectResponse('/api/robots', (_response, body) => {
  if (!body.includes('Disallow: /api/')) throw new Error('/api/robots did not emit API blocklist');
});
