/* MiniTiendAI service worker — conservative offline shell */
const CACHE_VERSION = 'prod-2026-11-20';
const STATIC_CACHE = `mta-static-${CACHE_VERSION}`;
const HTML_CACHE = `mta-html-${CACHE_VERSION}`;
// Install-time cache budget is the offline shell only (~260 KB raw). The
// dashboard/store suites (~2.5 MB) arrive after first paint via WARM_CACHE,
// so a first landing visit never pays for the whole app (audit W1-1).
// Headroom of 100 covers runtime-cached assets on top of the shell.
const MAX_HTML_ENTRIES = 20;

// Offline shell: landing HTML + legal/kb pages + core css/js. Entries here
// are protected from trimCache eviction so the first runtime write can never
// drop '/' or the core stylesheets (audit W1-2).
const PRECACHE = [
  '/',
  '/en/',
  '/pt/',
  '/offline.html',
  '/manifest.json',
  '/privacy.html',
  '/terms.html',
  '/kb.html',
  '/css/tokens.css',
  '/css/reset.css',
  '/css/themes.css',
  '/css/base.css',
  '/css/dark-mode.css',
  '/css/landing/theme.css',
  '/css/landing/creation-first.css',
  '/js/darkmode.js',
  '/js/locale-prepaint.js',
  '/js/toast.js',
  '/js/error-handler.js',
  '/js/sw-register.js'
];

// Everything the storefront and dashboard surfaces still need, warmed lazily
// by the WARM_CACHE message (requestIdleCallback after first paint, sent from
// sw-register.js). Keys must mirror the pages' script tags VERBATIM —
// store.html requests '/js/store.js?v=5', so the query string stays (W1-3).
const WARM_CACHE = [
  '/dashboard.html',
  '/store.html',
  '/blog/',
  '/en/blog/',
  '/pt/blog/',
  '/css/components/buttons.css',
  '/css/components/forms.css',
  '/css/components/cards.css',
  '/css/components/modals.css',
  '/css/legal.css',
  '/css/kb.css',
  '/css/store.css',
  '/css/dashboard.css',
  '/css/dashboard/layout.css',
  '/css/dashboard/skeleton.css',
  '/css/dashboard/business-switcher.css',
  '/css/dashboard/stats.css',
  '/css/dashboard/products.css',
  '/css/dashboard/categories.css',
  '/css/dashboard/orders.css',
  '/css/dashboard/modals.css',
  '/css/dashboard/import.css',
  '/css/dashboard/deploy.css',
  '/css/dashboard/settings.css',
  '/css/dashboard/support.css',
  '/css/dashboard/tutorial.css',
  '/css/dashboard/payment.css',
  '/css/dashboard/business-manager.css',
  '/css/dashboard/analytics.css',
  '/css/dashboard/mobile-nav.css',
  '/css/dashboard/dark-mode.css',
  '/css/dashboard/responsive.css',
  '/css/store/layout.css',
  '/css/store/categories.css',
  '/css/store/search.css',
  '/css/store/products.css',
  '/css/store/design-presets.css',
  '/css/store/design-v2.css',
  '/css/store/buttons.css',
  '/css/store/cart.css',
  '/css/store/checkout.css',
  '/css/store/modals.css',
  '/css/store/footer.css',
  '/css/store/integrations.css',
  '/css/store/mobile.css',
  '/css/store/reviews.css',
  '/css/store/enhancements.css',
  '/css/store/dark-mode.css',
  '/css/store/chatbot.css',
  '/css/forced-colors.css',
  '/css/dashboard/assistant-widget.css',
  '/js/theme-prepaint.js',
  '/js/font-loader.js',
  '/js/firebase.js',
  '/js/store.js?v=5',
  '/js/store-i18n.js',
  '/js/store-api.js',
  '/js/store-init.js',
  '/js/store-design-registry.js',
  '/js/store-render.js',
  '/js/store-media.js',
  '/js/store-theme.js',
  '/js/store-search.js',
  '/js/store-enhancements.js',
  '/js/store-chatbot.js',
  '/js/store-product-sheet.js',
  '/js/store-lazy-features.js',
  '/js/store-design-preview.js',
  '/js/store-payment-resume.js',
  '/js/store-tracking.js',
  '/js/store-capabilities.js',
  '/js/state-machines.js',
  '/js/merchant-schema.js',
  '/js/store-format.js',
  '/js/data-actions.js',
  '/js/growth.js',
  '/js/cart.js',
  '/js/cart-checkout.js',
  '/js/utils.js',
  '/js/auth.js',
  '/js/affiliate-config.js',
  '/js/app-routing.js',
  '/js/social-links.js',
  '/js/modal-helpers.js',
  '/js/firestore-helpers.js',
  '/js/gtag-init.js',
  '/js/store-lifecycle.js',
  '/js/qa-firebreak.js',
  '/js/import-validation.js',
  '/js/feature-flags.js',
  '/js/store-public-url.js',
  '/js/product-events.js',
  '/js/store-studio.js',
  '/js/store-publication.js',
  '/js/premium-plan.js',
  '/js/dashboard.js',
  '/js/dashboard-feature-loader.js',
  '/js/dashboard-products.js',
  '/js/dashboard-categories.js',
  '/js/dashboard-deploy.js',
  '/js/dashboard-realtime.js',
  '/js/dashboard-ai-embed.js',
  '/js/dashboard-orders.js',
  '/js/dashboard-business.js',
  '/js/dashboard-assistant-widget.js',
  '/js/dashboard-affiliate.js',
  '/js/dashboard-telegram-deeplink.js',
  '/js/dashboard-tutorial.js',
  '/js/dashboard-qr.js',
  '/js/dashboard-support.js',
  '/js/dashboard-reviews.js',
  '/js/dashboard-marketing.js',
  '/js/dashboard-init.js',
  '/js/dashboard-store-lifecycle.js',
  '/js/push-notifications.js',
  '/js/import.js',
  '/js/orders.js',
  '/js/templates.js',
  '/js/debug.js',
  '/js/error-suppressor.js',
  '/js/loading-screen.js',
  '/js/ai-assistant.js',
  '/js/ai-wizard-ui.js',
  '/js/i18n.js'
];

const PRECACHE_KEYS = new Set(PRECACHE.map((path) => new URL(path, self.location.origin).href));
// Runtime cap must always clear the install set: a fixed 100 sat below the
// 119-entry list, so the first runtime cache write trimmed the offline shell
// itself ('/' + core css, audit W1-2).
// Cap must cover the offline shell AND the warmed suite entries plus headroom:
// a cap below PRECACHE + WARM_CACHE makes the post-warm trim evict the OLDEST
// runtime entries — freshly cached release assets from other tabs included
// (asset-era regression caught by storefront-asset-cache e2e).
const MAX_STATIC_ENTRIES = PRECACHE.length + WARM_CACHE.length + 100;
// Warm marker: /dashboard.html doubles as the offline dashboard shell and as
// the once-per-era proof that WARM_CACHE already ran (a new CACHE_VERSION
// starts with an empty cache, so warming self-renews per deploy).
const WARM_MARKER = '/dashboard.html';

// Only origins the CSP shipped on /sw.js itself allows the worker to fetch
// (connect-src covers *.googleapis.com). cdnjs.cloudflare.com and
// fonts.gstatic.com are NOT in connect-src, so proxying them through
// staleWhileRevalidate made every SW-controlled load 504 the Font Awesome
// stylesheet — storefronts lost all fa icons for returning visitors. Those
// hosts now stay on the document path, where the page CSP permits them.
const FONT_ORIGINS = [
  'https://fonts.googleapis.com'
];

function isSameOrigin(url) {
  try { return new URL(url).origin === self.location.origin; } catch (_) { return false; }
}

function isFontOrigin(url) {
  try { return FONT_ORIGINS.indexOf(new URL(url).origin) !== -1; } catch (_) { return false; }
}

function shouldBypass(url) {
  const u = url.toLowerCase();
  return (
    u.includes('/api/') ||
    u.includes('firestore.googleapis') ||
    u.includes('identitytoolkit') ||
    u.includes('securetoken') ||
    u.includes('firebaseio.com') ||
    u.includes('firebasestorage.googleapis') ||
    u.includes('gstatic.com/firebasejs') ||
    u.includes('google-analytics') ||
    u.includes('googletagmanager')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => Promise.allSettled(
      PRECACHE.map((asset) => cache.add(asset))
    ))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k.startsWith('mta-') && k !== STATIC_CACHE && k !== HTML_CACHE)
        .map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  // Audit B7: the marketing origin's SW must be able to drop its caches on
  // sign-out so a shared device never re-serves another account's shell.
  if (event.data && event.data.type === 'CLEAR_CACHE') {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    })());
  }
  // Lazy precache of the dashboard/store suites (audit W1-1): sw-register.js
  // posts this on idle after first paint. allSettled keeps one 404 from
  // aborting the rest; the WARM_MARKER check makes it once per cache era.
  if (event.data && event.data.type === 'WARM_CACHE') {
    event.waitUntil(warmCache());
  }
});

async function warmCache() {
  const cache = await caches.open(STATIC_CACHE);
  if (await cache.match(WARM_MARKER)) return;
  // Fill-only: never overwrite an existing response. A runtime-cached asset
  // (possibly from another release era, pinned by storefront-asset-cache e2e)
  // must not be clobbered by the warm pass — cache.add() would replace it
  // with whatever the network serves right now.
  await Promise.allSettled(WARM_CACHE.map(async (asset) => {
    if (await cache.match(asset)) return;
    await cache.add(asset);
  }));
}

// Web push (FCM). Messages sent through the Admin SDK arrive here as plain
// JSON with a `notification` payload (FCM encrypts to the browser for us), so
// the SW needs no Firebase SDK — display and click-through only.
self.addEventListener('push', (event) => {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch (_) {
    // payload stays null: event.data.json() throwing leaves nothing parsed.
  }
  const notification = payload && payload.notification;
  if (!notification) return;

  const data = (payload && payload.data) || {};
  const title = notification.title || 'MiniTiendAI';
  const options = {
    body: notification.body || '',
    icon: notification.icon || '/logo-minitiendai.webp',
    badge: notification.badge || '/logo-minitiendai.webp',
    tag: notification.tag || 'minitiendai',
    data: { url: data.url || '/dashboard.html' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/dashboard.html', self.location.origin).href;
  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      if (client.url === target && 'focus' in client) return client.focus();
    }
    for (const client of clientList) {
      if (new URL(client.url).pathname === '/dashboard.html' && 'focus' in client) {
        if ('navigate' in client) await client.navigate(target);
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = req.url;
  if (shouldBypass(url)) return;

  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');

  if (isHTML) {
    event.respondWith(networkFirst(req));
    return;
  }

  if (isSameOrigin(url)) {
    // Content-hashed build assets are immutable per URL: cache-first is safe.
    if (url.includes('/assets/build/')) {
      event.respondWith(cacheFirst(req));
      return;
    }
    // Unversioned assets must match the HTML's deploy era: network-first so a
    // freshly served dashboard never pairs with a cached lazy script from an
    // older build (stale-while-revalidate here caused era mixing).
    event.respondWith(networkFirstAsset(req));
    return;
  }

  if (isFontOrigin(url)) {
    event.respondWith(staleWhileRevalidate(req));
  }
});

async function networkFirst(req) {
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok && fresh.type !== 'opaque') {
      const cache = await caches.open(HTML_CACHE);
      cache.put(req, fresh.clone())
        .then(() => trimCache(cache, MAX_HTML_ENTRIES))
        .catch(() => {});
    }
    return fresh;
  } catch (_) {
    const cached = await caches.match(req);
    if (cached) return cached;
    const offline = await caches.match('/offline.html');
    if (offline) return offline;
    return new Response('Sin conexion', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

// Same-origin assets without a content hash: the network decides so assets
// always match the HTML's deploy; the cache only covers offline use.
async function networkFirstAsset(req) {
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok && fresh.type !== 'opaque') {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(req, fresh.clone())
        .then(() => trimCache(cache, MAX_STATIC_ENTRIES))
        .catch(() => {});
    }
    return fresh;
  } catch (_) {
    const cached = await caches.match(req);
    return cached || new Response('', { status: 504 });
  }
}

// Content-hashed build assets never change for a given URL, so the cache wins.
async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok && fresh.type !== 'opaque') {
      cache.put(req, fresh.clone())
        .then(() => trimCache(cache, MAX_STATIC_ENTRIES))
        .catch(() => {});
    }
    return fresh;
  } catch (_) {
    const cachedAfterError = await cache.match(req);
    return cachedAfterError || new Response('', { status: 504 });
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(req);
  const fresh = fetch(req).then((res) => {
    if (res && res.ok && res.type !== 'opaque') {
      cache.put(req, res.clone())
        .then(() => trimCache(cache, MAX_STATIC_ENTRIES))
        .catch(() => {});
    }
    return res;
  }).catch(() => null);
  return cached || (await fresh) || new Response('', { status: 504 });
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  // The offline shell is installed first and is never evictable: overflow
  // only trims the oldest non-shell entries, so runtime churn (or the
  // ~100-entry WARM_CACHE fill) cannot drop '/' or the core css (W1-2).
  const protectedCount = keys.filter((key) => PRECACHE_KEYS.has(key.url)).length;
  const evictable = keys.filter((key) => !PRECACHE_KEYS.has(key.url));
  const overflow = evictable.length - (maxEntries - protectedCount);
  if (overflow <= 0) return;
  await Promise.all(evictable.slice(0, overflow).map((key) => cache.delete(key)));
}
