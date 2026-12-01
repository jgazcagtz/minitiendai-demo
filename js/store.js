// Store JavaScript

// Namespace — all store-scope data lives under one object.
window.MiniTiendAI = window.MiniTiendAI || {};

// Prevent any execution if already loaded
if (typeof window.storeScriptLoaded !== 'undefined') {
  throw new Error('Store.js already loaded - preventing multiple execution');
}
window.storeScriptLoaded = true;

// Backward-compatible getters/setters: window.storeData etc. proxy to
// window.MiniTiendAI.storeData, so every existing reference keeps working.
(function () {
  const ns = window.MiniTiendAI;
  const keys = ['storeData', 'products', 'categories', 'currentCategory'];
  for (const key of keys) {
    if (!(key in ns)) ns[key] = undefined;
    Object.defineProperty(window, key, {
      get() { return ns[key]; },
      set(v) { ns[key] = v; },
      configurable: true,
      enumerable: true
    });
  }
})();

// Initialize variables in window scope to prevent redeclaration errors
if (typeof window.storeData === 'undefined') {
  window.storeData = null;
}
if (typeof window.products === 'undefined') {
  window.products = [];
}
if (typeof window.categories === 'undefined') {
  window.categories = [];
}
if (typeof window.currentCategory === 'undefined') {
  window.currentCategory = 'all';
}

// DOM Elements
const storeName = document.getElementById('store-name');
const storeDescription = document.getElementById('store-description');
const storeAddress = document.getElementById('store-address');
const whatsappLink = document.getElementById('whatsapp-link');
const categoriesNav = document.getElementById('categories-nav');
const productsGrid = document.getElementById('products-grid');
const emptyState = document.getElementById('empty-state');

function storeUiText(key, replacements) {
  return window.StoreLocale?.t(key, replacements) || key;
}

function storeMoney(value, entity) {
  return window.StoreFormat?.formatMoney(value, { entity }) || `$${Number(value || 0).toFixed(2)}`;
}

function isPlatformStorefrontHost(hostname = window.location.hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  return host === 'minitiendai.com' ||
    host === 'www.minitiendai.com' ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.vercel.app');
}

// Canonical public store URLs are /tienda/:id and the browser keeps that path
// (middleware.js renders it server-side without adding a query string), so the
// id must also be readable from the pathname. Mirrors the middleware regex.
function storeIdFromLocation(location = window.location) {
  const explicitId = new URLSearchParams(location.search || '').get('id');
  if (explicitId) return explicitId;
  const pathMatch = /^\/tienda\/([a-zA-Z0-9_-]{1,64})\/?$/.exec(location.pathname || '');
  return pathMatch ? pathMatch[1] : null;
}

function normalizeStoreDesignData(store) {
  if (window.StoreDesign && store) {
    return window.StoreDesign.applyStoreDesignFields(store);
  }
  return store;
}

// Performance optimizations
const performanceOptimizations = {
  // Lazy load images
  setupLazyLoading() {
    const images = document.querySelectorAll('img[data-src]');

    if ('IntersectionObserver' in window) {
      const imageObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const img = entry.target;
            img.src = img.dataset.src;
            img.classList.remove('lazy');
            observer.unobserve(img);
          }
        });
      });

      images.forEach(img => imageObserver.observe(img));
    } else {
      // Fallback for browsers without IntersectionObserver
      images.forEach(img => {
        img.src = img.dataset.src;
        img.classList.remove('lazy');
      });
    }
  },

  // Cache store data
  cache: new Map()

  // Mobile styling is owned by css/store/mobile.css media queries. The old
  // UA-sniffed style injection doubled the CSS card gap, nuked every
  // transition duration globally, and relied on a stale regex — removed
  // (storefront ux audit 2026-10-31, B7).
};

// Initialize Store
document.addEventListener('DOMContentLoaded', async () => {
  // CRITICAL FIX: Move all modals outside .store-container to <body>
  // backdrop-filter on .store-container creates a new containing block (per W3C spec),
  // which breaks position:fixed on child modals — they center within the full page
  // height instead of the viewport, rendering offscreen.
  const storeContainer = document.querySelector('.store-container');
  if (storeContainer) {
    const modals = storeContainer.querySelectorAll('.modal, .product-detail-sheet');
    modals.forEach(modal => {
      document.body.appendChild(modal);
    });
  }

  // Setup performance optimizations
  // (Mobile styling is CSS-owned — see performanceOptimizations note, B7.)

  // Setup lazy loading after DOM is ready
  setTimeout(() => {
    performanceOptimizations.setupLazyLoading();
  }, 100);

  const urlParams = new URLSearchParams(window.location.search);
  const storeId = storeIdFromLocation();
  const demoType = urlParams.get('demo');
  const designThumbnailMode = urlParams.get('thumbnail') === '1';
  const customHostStorefront = !storeId && !demoType && !isPlatformStorefrontHost();

  if (demoType && typeof window.ensureStoreDemoData === 'function') {
    try {
      await window.ensureStoreDemoData();
      demoStores = window.demoStoresData || {};
    } catch (error) {
      console.error('Could not load demo fixtures:', error);
      showError('connection');
      hideLoadingState();
      return;
    }
  }

  // A real store URL always wins over temporary preview state. Clearing stale
  // session data here also prevents a later navigation from showing another
  // merchant's branding or catalog under this URL.
  if (storeId || customHostStorefront) {
    sessionStorage.removeItem('aiGeneratedStore');
    try { sessionStorage.removeItem(AI_PREVIEW_STORAGE_KEY); } catch (_) { /* storage unavailable */ }
    window.clearDemoData?.();
  } else if (demoType) {
    if (demoType === 'ai-generated') {
      const storeData = readAIPreviewPackage();
      if (storeData) {
        demoStore('ai-generated', storeData);
        return;
      }
      // Never substitute a generic demo store for a missing generated package.
      showError('not-found');
      hideLoadingState();
      return;
    }
    const demoData = designThumbnailMode ? null : window.getDemoData?.();
    if (demoData?.type === demoType) {
      window.clearDemoData?.();
      demoStore(demoType, demoData.store);
      return;
    }
    if (!window.demoStoresData?.[demoType]) {
      showError('not-found');
      hideLoadingState();
      return;
    }
    demoStore(demoType, null);
    return;
  } else {
    // Preview state is only valid on an explicit ?demo= route.
    sessionStorage.removeItem('aiGeneratedStore');
    window.clearDemoData?.();
  }
  // Published storefronts are loaded through the server DTO and do not depend
  // on client Firestore readiness. Firebase remains optional for owner preview
  // authentication and non-critical view tracking.
  await initializeStore();
});

let storeInitStarted = false;

async function initializeStore() {
  if (storeInitStarted) return;
  storeInitStarted = true;
  try {
    // Show loading state
    showLoadingState();

    // Get store ID or demo type from URL
    const urlParams = new URLSearchParams(window.location.search);
    const storeId = storeIdFromLocation();
    const demoType = urlParams.get('demo');
    const customHostStorefront = !storeId && !demoType && !isPlatformStorefrontHost();

    // A real store id always has precedence if both parameters are present.
    if (!storeId && demoType) {
      await demoStore(demoType);
      return;
    }

    // If no demo mode, require store ID
    if (!storeId && !customHostStorefront) {
      showError('not-found');
      return;
    }
    const payload = await loadStorefrontSnapshot(storeId || '');

    // Render the store (this will call setupProductEventDelegation internally)
    renderStore();
    showPaymentReturnNotice();
    showTrackingDeepLink();

    // Hide loading state
    hideLoadingState();

    // Track this store view (with session-based deduplication)
    const resolvedStoreId = payload?.store?.id || storeId;
    const previewMode = new URLSearchParams(window.location.search).get('preview') === '1';
    if (resolvedStoreId && !previewMode) trackStoreView(resolvedStoreId);
  } catch (error) {
    console.error('Error initializing store:', error);

    if (error.code === 'storefront_unavailable' || error.code === 'network_error' || error.message.includes('Servicio temporalmente no disponible')) {
      showError('connection');
    } else if (error.code === 'store_not_found' || error.status === 404 || error.message.includes('Tienda no encontrada')) {
      showError('not-found');
    } else {
      showError('generic', error.message || 'Error al cargar la tienda');
    }

    hideLoadingState();
  }
}

// Buyer-email deep link (?track=1&orderNumber=…&phone=…&email=…): opens the
// tracking card with the order prefilled and, when the contact came along,
// searches immediately — one click from the confirmation email to live
// status (2026-11 retention audit).
function showTrackingDeepLink() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('track') !== '1') return;
  const orderNumber = params.get('orderNumber') || '';
  if (!/^[A-Za-z0-9-]{1,100}$/.test(orderNumber)) return;
  const tracking = document.getElementById('order-tracking-section');
  if (tracking?.classList.contains('hidden')) window.toggleOrderTracking?.();
  const number = document.getElementById('track-order-number');
  if (number) number.value = orderNumber;
  const email = String(params.get('email') || '').trim();
  const phone = String(params.get('phone') || '').trim();
  if (email.includes('@')) {
    const emailInput = document.getElementById('track-order-email');
    if (emailInput) emailInput.value = email;
  }
  if (phone) {
    const phoneInput = document.getElementById('track-order-phone');
    if (phoneInput) phoneInput.value = phone;
  }
  if (email.includes('@') || phone) {
    // Give the tracking client a tick to observe the prefilled values.
    setTimeout(() => window.trackOrder?.(), 250);
  } else {
    document.getElementById('track-order-phone')?.focus();
  }
}

function showPaymentReturnNotice() {
  const params = new URLSearchParams(window.location.search);
  const paymentFlow = params.get('payment');
  if ((paymentFlow !== 'return' && paymentFlow !== 'cancel') || document.getElementById('payment-return-notice')) return;
  const orderNumber = params.get('orderNumber') || '';
  if (!/^[A-Za-z0-9-]{1,100}$/.test(orderNumber)) return;
  const translations = {
    es: {
      return: ['Pago pendiente de verificación', 'Volver del proveedor no confirma un pago. Consulta tu pedido para comprobar el estado confirmado por el servidor.', 'Consultar pedido'],
      cancel: ['Pago no completado', 'Saliste del pago antes de terminar. Tu carrito sigue guardado; puedes intentarlo de nuevo cuando quieras.', 'Ver carrito']
    },
    en: {
      return: ['Payment awaiting verification', 'Returning from the provider does not confirm a payment. Track your order to check the server-confirmed status.', 'Track order'],
      cancel: ['Payment not completed', 'You left the payment before finishing. Your cart is still saved; you can try again whenever you like.', 'View cart']
    },
    pt: {
      return: ['Pagamento aguardando verificação', 'Voltar do provedor não confirma um pagamento. Consulte o pedido para verificar o status confirmado pelo servidor.', 'Consultar pedido'],
      cancel: ['Pagamento não concluído', 'Você saiu do pagamento antes de terminar. Seu carrinho continua salvo; pode tentar novamente quando quiser.', 'Ver carrinho']
    }
  };
  const locale = translations[window.StoreLocale?.getLocale?.()] || translations.es;
  const copy = locale[paymentFlow] || locale.return;
  const notice = document.createElement('section');
  notice.id = 'payment-return-notice';
  notice.className = 'payment-return-notice';
  notice.setAttribute('role', 'status');
  const title = document.createElement('h2'); title.textContent = copy[0];
  const description = document.createElement('p');
  description.textContent = paymentFlow === 'return' ? `${copy[1]} (${orderNumber})` : copy[1];
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'btn btn-primary'; button.textContent = copy[2];
  button.addEventListener('click', () => {
    if (paymentFlow === 'cancel') { window.openCart?.(); return; }
    const tracking = document.getElementById('order-tracking-section');
    if (tracking?.classList.contains('hidden')) window.toggleOrderTracking?.();
    const number = document.getElementById('track-order-number');
    if (number) number.value = orderNumber;
    document.getElementById('track-order-phone')?.focus();
  });
  notice.append(title, description, button);
  const main = document.querySelector('main') || document.body;
  main.prepend(notice);
}

function showLoadingState() {
  // Keep the public HTML catalog visible while its interactive data loads.
  if (productsGrid.querySelector('[data-store-ssr-product]')) return;
  // Keep the server-rendered skeleton cards painting until renderProducts
  // builds the real grid — swapping them for a plain spinner regressed the
  // perceived load (storefront UX audit 2026-10-31, C3).
  if (document.getElementById('loading-state')) return;
  productsGrid.innerHTML = `
    <div class="loading-state">
      <i class="fas fa-spinner fa-spin"></i>
      <p>${escapeHtml(storeUiText('loadingProducts'))}</p>
      <div class="loading-dots">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  `;
}

function hideLoadingState() {
  const loadingState = document.querySelector('.loading-state');
  if (loadingState) {
    loadingState.remove();
  }

  const reveal = () => {
    document.body.classList.remove('store-pending');
    const shellLoader = document.getElementById('store-shell-loader');
    if (shellLoader) shellLoader.hidden = true;
  };

  if (document.fonts?.ready) {
    Promise.race([
      document.fonts.ready,
      new Promise(resolve => setTimeout(resolve, 1500))
    ]).then(reveal, reveal);
  } else {
    reveal();
  }
}

function isOwnerPreviewRequest() {
  return new URLSearchParams(window.location.search).get('preview') === '1';
}

async function getOwnerPreviewToken() {
  if (!isOwnerPreviewRequest()) return '';
  if (typeof window.getStorePreviewAuth !== 'function' && typeof window.ensureStorePreviewAuth === 'function') {
    try {
      await window.ensureStorePreviewAuth();
    } catch (error) {
      console.warn('Could not load private preview authentication:', error.message);
    }
  }
  let auth = window.auth || null;
  if (!auth && typeof window.getStorePreviewAuth === 'function') {
    try {
      auth = await window.getStorePreviewAuth();
    } catch (error) {
      console.warn('Could not load private preview authentication:', error.message);
    }
  }
  if (!auth) return '';
  if (auth.currentUser) {
    try {
      return await auth.currentUser.getIdToken();
    } catch (error) {
      console.warn('Could not authenticate the private storefront preview:', error.message);
      return '';
    }
  }

  return new Promise((resolve) => {
    let unsubscribe = null;
    let timer = null;
    let complete = false;
    const finish = async (user) => {
      if (complete) return;
      complete = true;
      clearTimeout(timer);
      if (unsubscribe) unsubscribe();
      if (!user) {
        resolve('');
        return;
      }
      try {
        resolve(await user.getIdToken());
      } catch (error) {
        console.warn('Could not authenticate the private storefront preview:', error.message);
        resolve('');
      }
    };
    timer = setTimeout(() => finish(auth.currentUser), 3000);
    unsubscribe = auth.onAuthStateChanged(finish, () => finish(null));
  });
}

function applyStorefrontSnapshot(payload, options = {}) {
  window.storeData = normalizeStoreDesignData(payload.store);
  // W1: the server decides — premium stores ship hideBranding in the public
  // DTO. The client only ever hides; free stores keep the footer untouched.
  if (payload.store?.hideBranding === true) {
    document.getElementById('store-footer-branding')?.setAttribute('hidden', '');
  }
  // W10: the marketing opt-in at checkout exists for premium stores only. The
  // row ships hidden in the markup; only the server flag can reveal it, and a
  // free store's checkout looks exactly as before.
  if (payload.store?.marketingOptIn === true) {
    const consentRow = document.getElementById('marketing-consent-row');
    if (consentRow) {
      consentRow.removeAttribute('hidden');
      consentRow.style.display = 'flex';
    }
  }
  let resolvedLocale = null;
  if (window.StoreLocale) {
    resolvedLocale = window.StoreLocale.configure(window.storeData);
    window.storeData = window.StoreLocale.localizeEntity(window.storeData);
  }
  // The merchant can turn the storefront assistant off entirely.
  if (window.storeData?.assistant?.enabled === false) {
    document.getElementById('mobile-chat-nav')?.setAttribute('hidden', '');
  }
  if (typeof window.storeDataCallback === 'function') {
    window.storeDataCallback(window.storeData);
  }
  if (typeof window.setStoreData === 'function') {
    window.setStoreData(window.storeData);
  }

  products = payload.products
    .filter((product) => product?.available !== false)
    .map((product) => window.StoreLocale ? window.StoreLocale.localizeEntity(product) : product);
  categories = payload.categories
    .map((category) => window.StoreLocale ? window.StoreLocale.localizeEntity(category) : category);
  window.storeProducts = products;
  window.storefrontPreview = payload.preview === true;

  // SSR hydration: when the server-rendered cards already paint this exact
  // localized catalog, keep them on screen (no fetch happened, no
  // wipe-and-rebuild of up to 200 cards during boot) and upgrade them to the
  // interactive cards once the main thread goes idle. A locale mismatch
  // repaints immediately — still from island data, without a refetch.
  const ssrCardCount = document.querySelectorAll('[data-store-ssr-product]').length;
  if (options.fromIsland && payload.ssrLocale && resolvedLocale === payload.ssrLocale &&
    ssrCardCount === products.length && ssrCardCount > 0) {
    const scheduleIdle = window.requestIdleCallback || ((fn) => window.setTimeout(fn, 200));
    scheduleIdle(() => {
      // Skip if anything already rebuilt the grid (search, filter, category).
      if (document.querySelectorAll('[data-store-ssr-product]').length === ssrCardCount) {
        renderProducts();
        renderCategoriesNav();
      }
    });
  } else {
    renderProducts();
    renderCategoriesNav();
  }
  window.dispatchEvent(new CustomEvent('store-products-loaded', { detail: { products } }));
  window.dispatchEvent(new CustomEvent('storefront-loaded', {
    detail: { store: window.storeData, products, categories, preview: window.storefrontPreview }
  }));
  return payload;
}

function readStoreDataIsland() {
  try {
    const island = document.getElementById('store-data-island');
    if (!island) return null;
    const payload = JSON.parse(island.textContent || 'null');
    if (!payload?.store || !Array.isArray(payload.products) || !Array.isArray(payload.categories)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function loadStorefrontSnapshot(storeId) {
  const preview = isOwnerPreviewRequest();
  const cacheIdentity = storeId || window.location.hostname;
  const cacheKey = `storefront:${cacheIdentity}:${preview ? 'preview' : 'public'}`;
  if (performanceOptimizations.cache.has(cacheKey)) {
    return performanceOptimizations.cache.get(cacheKey);
  }

  // SSR data island: the server embedded this page's public payload at render
  // time; hydrate from it instead of refetching. Owner previews always hit
  // the API (drafts need the auth token and must never be stale).
  if (!preview) {
    const islandPayload = readStoreDataIsland();
    if (islandPayload) {
      const hydrated = Promise.resolve(applyStorefrontSnapshot(islandPayload, { fromIsland: true }));
      performanceOptimizations.cache.set(cacheKey, hydrated);
      return hydrated;
    }
  }

  const request = (async () => {
    const token = await getOwnerPreviewToken();
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    let response;
    try {
      const storefrontUrl = storeId
        ? `/api/storefront?id=${encodeURIComponent(storeId)}`
        : '/api/storefront';
      response = await fetch(storefrontUrl, {
        method: 'GET',
        headers,
        cache: token ? 'no-store' : 'default'
      });
    } catch (cause) {
      const error = new Error('Servicio temporalmente no disponible. Inténtalo de nuevo.', { cause });
      error.code = 'network_error';
      throw error;
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // The status-specific error below remains more useful than a JSON parser error.
    }
    if (!response.ok) {
      const error = new Error(payload?.error?.message || (response.status === 404
        ? 'Tienda no encontrada'
        : 'Servicio temporalmente no disponible. Inténtalo de nuevo.'));
      error.code = payload?.error?.code || (response.status === 404 ? 'store_not_found' : 'storefront_unavailable');
      error.status = response.status;
      throw error;
    }
    if (!payload?.store || !Array.isArray(payload.products) || !Array.isArray(payload.categories)) {
      const error = new Error('El servidor devolvió una tienda incompleta.');
      error.code = 'storefront_unavailable';
      throw error;
    }
    return applyStorefrontSnapshot(payload);
  })();

  performanceOptimizations.cache.set(cacheKey, request);
  try {
    return await request;
  } catch (error) {
    performanceOptimizations.cache.delete(cacheKey);
    throw error;
  }
}
// Track store view with 1-hour cooldown per store to prevent abuse
async function trackStoreView(storeId) {
  try {
    const viewedKey = 'minitiendai_views';
    const COOLDOWN_MS = 60 * 60 * 1000;
    let viewed = {};
    try { viewed = JSON.parse(localStorage.getItem(viewedKey) || '{}'); } catch (_) { viewed = {}; }
    const lastSeen = viewed[storeId];
    if (lastSeen && Date.now() - lastSeen < COOLDOWN_MS) return;

    // Anonymous per-session id (random, no PII): lets the server count each
    // session at most once per day instead of once per pageview.
    let viewSession = '';
    try {
      viewSession = sessionStorage.getItem('minitiendai_view_session') || '';
      if (!viewSession) {
        viewSession = (crypto?.randomUUID?.() || `s-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`)
          .replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        sessionStorage.setItem('minitiendai_view_session', viewSession);
      }
    } catch (_) { viewSession = ''; }

    const response = await fetch('/api/store-view', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(viewSession ? { 'X-MT-Session': viewSession } : {})
      },
      body: JSON.stringify({ storeId })
    });
    if (!response.ok) return;

    viewed[storeId] = Date.now();
    const keys = Object.keys(viewed);
    if (keys.length > 100) {
      keys.sort((a, b) => viewed[a] - viewed[b]).slice(0, keys.length - 50).forEach(k => delete viewed[k]);
    }
    localStorage.setItem(viewedKey, JSON.stringify(viewed));
  } catch (error) {
    // Don't let view tracking errors break the store
    console.warn('Error tracking store view (non-critical):', error.message);
  }
}

// Render functions — moved to store-render.js
// (renderStore, renderCategoriesNav, setupCategoryEventDelegation,
//  renderProducts, createProductCard, setupProductEventDelegation, filterByCategory)

function orderViaWhatsApp(product) {
  if (!window.storeData || !window.storeData.phone) {
    showNotification(storeUiText('whatsappNumberUnavailable'), 'error');
    return;
  }

  // Same richness as the checkout message (cart-checkout.js): product line,
  // selected variant when present, quantity when > 1, and a deep link that
  // reopens this exact product's sheet on the shared URL.
  const lines = [storeUiText('whatsappProductMessage', {
    name: product.name,
    price: storeMoney(product.price, product)
  })];
  const variantValues = product.selectedVariants
    ? Object.values(product.selectedVariants).filter(Boolean)
    : [];
  if (variantValues.length) {
    lines.push(storeUiText('whatsappProductVariant', { variant: variantValues.join(' / ') }));
  }
  const quantity = Number(product.orderQuantity);
  if (Number.isFinite(quantity) && quantity > 1) {
    lines.push(`x${quantity}`);
  }
  const slug = window.storeProductSlug ? window.storeProductSlug(product) : '';
  if (slug) {
    const productUrl = new URL(window.location.href);
    productUrl.searchParams.set('product', slug);
    lines.push(storeUiText('whatsappProductUrl', { url: productUrl.toString() }));
  }
  const message = lines.join('\n');
  // Route through the capability normalizer so a 10-digit local number is
  // country-qualified instead of opening Brazil (ui-audit 2026-10-17 P2).
  const whatsappPhone = window.MiniTiendAIStoreCapabilities?.normalizeWhatsAppPhone?.(
    window.storeData.phone,
    window.storeData.defaultLocale
  ) || window.storeData.phone.replace(/\D/g, '');
  const whatsappUrl = `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(message)}`;

  window.open(whatsappUrl, '_blank');
}

function shareProduct(product) {
  // Deep link (?product=slug) so the shared URL reopens this product's sheet.
  let shareUrl = window.location.href;
  const slug = window.storeProductSlug ? window.storeProductSlug(product) : '';
  if (slug) {
    const url = new URL(window.location.href);
    url.searchParams.set('product', slug);
    shareUrl = url.toString();
  }
  if (navigator.share) {
    navigator.share({
      title: product.name,
      text: `${product.name} - ${storeMoney(product.price, product)}`,
      url: shareUrl
    });
  } else {
    // Fallback: copy to clipboard
    const shareText = `${product.name} - ${storeMoney(product.price, product)}\n${shareUrl}`;
    navigator.clipboard.writeText(shareText).then(() => {
      showNotification(storeUiText('linkCopied'), 'success');
    }).catch(() => {
      showNotification(storeUiText('copyLinkError'), 'error');
    });
  }
}

// Theme functions — moved to store-theme.js

function showError(type, customMessage) {
  const errorConfigs = {
    'not-found': {
      icon: 'fas fa-store-slash',
      title: storeUiText('errorNotFoundTitle'),
      message: storeUiText('errorNotFoundMessage'),
      primaryAction: { label: storeUiText('actionGoToHome'), href: '/' },
      secondaryAction: { label: storeUiText('actionCreateStore'), href: '/#registro' }
    },
    'connection': {
      icon: 'fas fa-wifi-slash',
      title: storeUiText('errorConnectionTitle'),
      message: storeUiText('errorConnectionMessage'),
      primaryAction: { label: storeUiText('actionRetry'), action: 'reloadPage' },
      secondaryAction: null
    },
    'permission': {
      icon: 'fas fa-lock',
      title: storeUiText('errorPermissionTitle'),
      message: storeUiText('errorPermissionMessage'),
      primaryAction: { label: storeUiText('actionGoToHome'), href: '/' },
      secondaryAction: null
    },
    'generic': {
      icon: 'fas fa-exclamation-triangle',
      title: storeUiText('errorGenericTitle'),
      message: customMessage || storeUiText('errorUnexpected'),
      primaryAction: { label: storeUiText('actionReload'), action: 'reloadPage' },
      secondaryAction: { label: storeUiText('actionGoToHome'), href: '/' }
    }
  };

  const config = errorConfigs[type] || errorConfigs['generic'];
  if (type === 'generic' && customMessage) config.message = customMessage;

  console.error('Store error:', type, config.message);

  const storeHeader = document.querySelector('.store-header');
  const cartIcon = document.getElementById('cart-icon');
  const shareBtn = document.getElementById('share-store-btn');
  const darkToggle = document.getElementById('store-theme-toggle');
  const searchBar = document.getElementById('search-container');
  const toolbar = document.getElementById('view-toggle-container');
  const featuredSection = document.getElementById('featured-section');
  const mobileNav = document.querySelector('.mobile-bottom-nav');
  if (storeHeader) storeHeader.style.display = 'none';
  if (categoriesNav) categoriesNav.style.display = 'none';
  if (cartIcon) cartIcon.style.display = 'none';
  if (shareBtn) shareBtn.style.display = 'none';
  if (darkToggle) darkToggle.style.display = 'none';
  if (searchBar) searchBar.style.display = 'none';
  if (toolbar) toolbar.style.display = 'none';
  if (featuredSection) featuredSection.style.display = 'none';
  if (mobileNav) mobileNav.style.display = 'none';
  if (emptyState) emptyState.classList.add('hidden');

  let primaryBtn;
  if (config.primaryAction.href) {
    primaryBtn = `<a href="${escapeHtml(config.primaryAction.href)}" class="btn btn-primary error-btn"><i class="fas fa-arrow-right"></i> ${escapeHtml(config.primaryAction.label)}</a>`;
  } else {
    primaryBtn = `<button class="btn btn-primary error-btn" data-action="${escapeHtml(config.primaryAction.action || '')}"><i class="fas fa-redo"></i> ${escapeHtml(config.primaryAction.label)}</button>`;
  }

  let secondaryBtn = '';
  if (config.secondaryAction) {
    secondaryBtn = `<a href="${escapeHtml(config.secondaryAction.href || '#')}" class="btn btn-outline error-btn-secondary">${escapeHtml(config.secondaryAction.label)}</a>`;
  }

  productsGrid.innerHTML = `
    <div class="error-state-fullpage">
      <div class="error-state-icon"><i class="${config.icon}"></i></div>
      <h2 class="error-state-title">${escapeHtml(config.title)}</h2>
      <p class="error-state-message">${escapeHtml(config.message)}</p>
      <div class="error-state-actions">
        ${primaryBtn}
        ${secondaryBtn}
      </div>
      <div class="error-state-brand">
        <span>MiniTiendAI</span>
      </div>
    </div>
  `;
  hideLoadingState();
}

// showNotification — provided by toast.js (loaded via <script defer>)

// Demo stores — single source of truth is demo-loader.js (loaded before this file)
let demoStores = window.demoStoresData || {};

// Reads the merchant's generated-preview package without consuming it, so a
// reload or reopen of the preview tab recovers the same handoff. The envelope
// is versioned and expires; an expired or malformed handoff never falls back
// to generic demo content pretending to be the merchant's store.
const AI_PREVIEW_STORAGE_KEY = 'minitiendai:ai-store-preview:v1';
const AI_PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

function readAIPreviewPackage() {
  const readEnvelope = key => {
    try {
      return JSON.parse(sessionStorage.getItem(key) || 'null');
    } catch (_) {
      return null;
    }
  };
  const envelope = readEnvelope(AI_PREVIEW_STORAGE_KEY);
  const isValidPackage = value => value?.store?.name && Array.isArray(value.categories) && Array.isArray(value.products);
  if (envelope?.version === 1 && isValidPackage(envelope.package)) {
    if (Date.now() - Number(envelope.savedAt || 0) > AI_PREVIEW_TTL_MS) {
      try { sessionStorage.removeItem(AI_PREVIEW_STORAGE_KEY); } catch (_) { /* storage unavailable */ }
      return null;
    }
    return envelope.package;
  }
  // Legacy handoff (written before the envelope existed): consume once.
  const legacy = readEnvelope('aiGeneratedStore');
  if (isValidPackage(legacy)) return legacy;
  return null;
}

// Demo mode for testing without Firebase
function demoStore(demoType = 'restaurant', storeData = null) {
  // A live design-preview patch must win over the late generic-demo boot:
  // store.js awaits the lazily injected demo loader, which can resolve after
  // the versioned preview bridge already applied the framed preview. The
  // ai-generated handoff keeps booting — it carries the merchant's own
  // package, not a generic demo that would clobber the preview.
  if (window.__storeDesignPreviewActive === true && demoType !== 'ai-generated') {
    hideLoadingState();
    return;
  }

  let selectedDemo;

  // Handle AI-generated stores
  if (demoType === 'ai-generated' && storeData) {
    selectedDemo = {
      name: storeData.store.name,
      description: storeData.store.description,
      phone: '',
      address: storeData.store.address || '',
      businessHours: storeData.store.businessHours || '',
      industry: storeData.store.industry || 'Comercio',
      theme: storeData.store.theme || 'modern',
      designPreset: storeData.store.designPreset || storeData.store.design || '',
      designSettings: storeData.store.designSettings || {},
      designVersion: storeData.store.designVersion,
      currency: storeData.store.currency || 'MXN',
      defaultLocale: storeData.store.defaultLocale || 'es',
      enabledLocales: storeData.store.enabledLocales || [storeData.store.defaultLocale || 'es'],
      translations: storeData.store.translations || {},
      keywords: storeData.store.keywords || [],
      merchandising: storeData.store.merchandising || null,
      testimonials: storeData.store.testimonials || [],
      socialMedia: {},
      categories: storeData.categories || [],
      products: storeData.products || []
    };
  } else {
    selectedDemo = storeData || demoStores[demoType] || demoStores.restaurant;
  }

  // Create demo store data (update window-scoped variables)
  window.storeData = normalizeStoreDesignData({
    name: selectedDemo.name,
    description: selectedDemo.description,
    phone: selectedDemo.phone,
    address: selectedDemo.address,
    businessHours: selectedDemo.businessHours,
    industry: selectedDemo.industry,
    theme: selectedDemo.theme,
    designPreset: selectedDemo.designPreset,
    designSettings: selectedDemo.designSettings || {},
    designVersion: selectedDemo.designVersion,
    currency: selectedDemo.currency || 'MXN',
    defaultLocale: selectedDemo.defaultLocale || 'es',
    enabledLocales: selectedDemo.enabledLocales || [selectedDemo.defaultLocale || 'es'],
    translations: selectedDemo.translations || {},
    keywords: selectedDemo.keywords,
    socialMedia: selectedDemo.socialMedia,
    merchandising: selectedDemo.merchandising || null,
    testimonials: selectedDemo.testimonials || []
  });
  if (window.StoreLocale) {
    window.StoreLocale.configure(window.storeData);
    window.storeData = window.StoreLocale.localizeEntity(window.storeData);
  }

  // Create demo categories (update window-scoped variables)
  window.categories = selectedDemo.categories ? selectedDemo.categories.map((cat, index) => {
    const category = {
      id: cat.id || `ai-cat-${index}`,
      name: cat.name,
      description: cat.description,
      defaultLocale: cat.defaultLocale || selectedDemo.defaultLocale || 'es',
      translations: cat.translations || {}
    };
    return window.StoreLocale ? window.StoreLocale.localizeEntity(category) : category;
  }) : [];

  // Create demo products (update window-scoped variables)
  window.products = selectedDemo.products ? selectedDemo.products.map((product, index) => {
    // Find category ID for this product
    const categoryIndex = product.categoryIndex !== undefined ? product.categoryIndex : 0;
    const categoryId = window.categories[categoryIndex]?.id || window.categories[0]?.id || 'ai-cat-0';

    const demoProduct = {
      id: product.id || `ai-product-${index}`,
      name: product.name,
      description: product.description,
      price: product.price,
      priceStatus: product.priceStatus || (product.price == null ? 'unconfirmed' : ''),
      currency: product.currency || selectedDemo.currency || 'MXN',
      categoryId: product.categoryId || categoryId,
      image: product.imageUrl || product.image || '',
      imageUrl: product.imageUrl || product.image || '',
      imageCredit: product.imageCredit || null,
      imageSearchQuery: product.imageSearchQuery || '',
      shortDescription: product.shortDescription || '',
      originalPrice: product.originalPrice,
      stock: product.stock,
      variants: Array.isArray(product.variants) ? product.variants : [],
      defaultLocale: product.defaultLocale || selectedDemo.defaultLocale || 'es',
      translations: product.translations || {},
      available: product.available !== false
    };
    return window.StoreLocale ? window.StoreLocale.localizeEntity(demoProduct) : demoProduct;
  }) : [];
  if (typeof window.setStoreData === 'function') window.setStoreData(window.storeData);
  window.dispatchEvent(new CustomEvent('store-products-loaded', { detail: { products: window.products } }));
  renderStore(); // This will call setupProductEventDelegation internally
  hideLoadingState();
}

// Function to load specific demo store
window.loadDemoStore = function (demoType) {
  if (!demoStores[demoType]) {
    showNotification('Demo no disponible.', 'error');
    return;
  }

  window.isDemoMode = true;
  window.demoType = demoType;

  demoStore(demoType);
  const url = new URL(window.location.href);
  url.searchParams.delete('id');
  url.searchParams.set('demo', demoType);
  window.history.replaceState(null, '', url.toString());
};

// Force reload function for debugging
window.forceReloadStore = function () {
  window.location.reload();
};

// QR & share functions — moved to store-qr-share.js

// ============================================
// PREMIUM STORE FEATURES
// ============================================

// Search/filter functions — moved to store-search.js

// ============================================
// FEATURED PRODUCTS CAROUSEL
// ============================================
function renderFeaturedProducts() {
  const featuredSection = document.getElementById('featured-section');
  const featuredCarousel = document.getElementById('featured-carousel');

  if (!featuredSection || !featuredCarousel) return;

  const allProducts = [...(window.products || [])];
  const preferredNames = Array.isArray(window.storeData?.merchandising?.featuredProductNames)
    ? window.storeData.merchandising.featuredProductNames.map(function (name) { return String(name || '').trim().toLowerCase(); }).filter(Boolean)
    : [];
  const selectedByMerchandising = preferredNames
    .map(function (name) {
      return allProducts.find(function (product) {
        const productName = String(product.name || '').trim().toLowerCase();
        return productName === name || productName.includes(name) || name.includes(productName);
      });
    })
    .filter(Boolean);
  const fallbackProducts = allProducts
    .sort((a, b) => (b.price || 0) - (a.price || 0))
    .slice(0, 5);
  const featuredProducts = [...selectedByMerchandising, ...fallbackProducts]
    .filter(function (product, index, list) {
      return product && list.findIndex(function (item) { return item.id === product.id; }) === index;
    })
    .slice(0, 5);

  if (featuredProducts.length < 2) {
    featuredSection.classList.add('hidden');
    return;
  }

  featuredSection.classList.remove('hidden');
  featuredCarousel.innerHTML = '';

  featuredProducts.forEach((product, index) => {
    const card = document.createElement('div');
    card.className = 'featured-card';
    card.style.setProperty('--featured-card-index', String(index));

    card.innerHTML = `
      <div class="product-image">
        ${window.StoreMedia.render(product, { sizes: '(max-width: 768px) 78vw, 340px' })}
        <div class="featured-overlay">
          <h3>${escapeHtml(product.name)}</h3>
          <span class="price">${escapeHtml(storeMoney(product.price, product))}</span>
        </div>
        <button type="button" class="quick-add-btn" data-product-id="" aria-label="${escapeHtml(storeUiText('addToCart'))}">
          <i class="fas fa-plus"></i>
        </button>
      </div>
    `;

    // Quick add handler
    const quickAddBtn = card.querySelector('.quick-add-btn');
    quickAddBtn.dataset.productId = String(product.id ?? '');
    quickAddBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      quickAddToCart(product, quickAddBtn);
    });

    featuredCarousel.appendChild(card);
  });
}

// ============================================
// QUICK ADD TO CART WITH ANIMATION
// ============================================
async function quickAddToCart(product, button) {
  try {
    await window.ensureStoreCart?.();
  } catch (error) {
    showNotification(error.message, 'error');
    return;
  }
  if (window.addToCart) {
    const result = window.addToCart(product);
    if (!result?.ok) return;

    // Animate button
    const icon = button.querySelector('i');
    button.classList.add('added');
    icon.className = 'fas fa-check';

    // Animate cart icon
    const cartIcon = document.getElementById('cart-icon');
    if (cartIcon) {
      cartIcon.classList.add('bounce');
      setTimeout(() => cartIcon.classList.remove('bounce'), 500);
    }

    // Reset button after delay
    setTimeout(() => {
      button.classList.remove('added');
      icon.className = 'fas fa-plus';
    }, 1500);

  } else {
    showNotification('Error: Carrito no disponible', 'error');
  }
}

// ============================================
// ENHANCED PRODUCT CARD WITH BADGES
// ============================================
// Also hook into when products are loaded
window.addEventListener('products-loaded', (event) => {
  if (typeof window.setupMobileBottomNav === 'function') {
    window.setupMobileBottomNav();
  }
  if (typeof window.initPremiumFeatures === 'function') {
    window.initPremiumFeatures();
  }
  renderFeaturedProducts();
  if (typeof window.updateProductsCount === 'function') {
    window.updateProductsCount(event?.detail?.count);
  }
  hideSkeletonLoading();
});

// Expose functions globally
window.renderFeaturedProducts = renderFeaturedProducts;
