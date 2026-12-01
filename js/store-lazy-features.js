(function initializeStoreFeatureLoader(root) {
  'use strict';

  const pendingScripts = new Map();
  const pendingStyles = new Map();
  const pendingFeatures = new Map();
  const assetVersion = document.querySelector('meta[name="storefront-asset-version"]')?.content || '';

  function versionedAsset(src) {
    if (!/^\/?(?:css|js)\//.test(src)) return src;
    // Store pages also live at /tienda/:id; local bundles belong to the origin
    // root regardless of the page path or whether this build has a version.
    const url = new URL(src.startsWith('/') ? src : `/${src}`, document.baseURI);
    if (/^[a-f0-9]{16}$/.test(assetVersion)) url.searchParams.set('asset-version', assetVersion);
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function loadScript(src) {
    src = versionedAsset(src);
    if (pendingScripts.has(src)) return pendingScripts.get(src);
    const promise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing?.dataset.loaded === 'true') return resolve();
      const script = existing || document.createElement('script');
      const createdByLoader = !existing;
      script.src = src;
      script.defer = true;
      if (src.startsWith('http')) script.crossOrigin = 'anonymous';
      script.addEventListener('load', () => {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', () => {
        pendingScripts.delete(src);
        if (createdByLoader) script.remove();
        reject(new Error(`No se pudo cargar ${src}`));
      }, { once: true });
      if (!existing) document.head.appendChild(script);
    });
    pendingScripts.set(src, promise);
    return promise;
  }

  function loadStyle(href) {
    href = versionedAsset(href);
    if (pendingStyles.has(href)) return pendingStyles.get(href);
    const promise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`link[href="${href}"]`);
      if (existing?.dataset.loaded === 'true') return resolve();
      const link = existing || document.createElement('link');
      const createdByLoader = !existing;
      link.rel = 'stylesheet';
      link.href = href;
      link.addEventListener('load', () => {
        link.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      link.addEventListener('error', () => {
        pendingStyles.delete(href);
        if (createdByLoader) link.remove();
        reject(new Error(`No se pudo cargar ${href}`));
      }, { once: true });
      if (!existing) document.head.appendChild(link);
    });
    pendingStyles.set(href, promise);
    return promise;
  }

  function feature(name, factory) {
    if (!pendingFeatures.has(name)) {
      pendingFeatures.set(name, Promise.resolve().then(factory).catch(error => {
        pendingFeatures.delete(name);
        throw error;
      }));
    }
    return pendingFeatures.get(name);
  }

  function ensureModalSupport() {
    return feature('modal-support', () => Promise.all([
      loadStyle('css/components/modals.css'),
      loadScript('js/modal-helpers.js')
    ]));
  }

  function ensureCart() {
    return feature('cart', async () => {
      await Promise.all([ensureModalSupport(), loadStyle('css/store/cart.css')]);
      await loadScript('js/cart.js');
    });
  }

  function ensureCheckout() {
    return feature('checkout', async () => {
      await Promise.all([ensureCart(), loadStyle('css/store/checkout.css')]);
      await loadScript('js/cart-checkout.js');
    });
  }

  function ensureProductSheet() {
    return feature('product-sheet', async () => {
      await Promise.all([ensureModalSupport(), loadStyle('css/store/enhancements.css')]);
      await loadScript('js/store-product-sheet.js');
    });
  }

  function ensureSearch() {
    return feature('search', async () => {
      await loadScript('js/store-search.js');
      root.initPremiumFeatures?.();
      root.updateProductsCount?.(root.products?.length || 0);
    });
  }

  function ensureChatbot() {
    // A merchant-disabled assistant must not cost a bundle load either.
    if (root.storeData?.assistant?.enabled === false) return Promise.resolve();
    return feature('chatbot', () => Promise.all([
      loadStyle('css/store/chatbot.css'),
      loadScript('js/store-chatbot.js')
    ]));
  }

  function ensureDemoData() {
    return feature('demo-data', () => loadScript('js/demo-loader.js?v=2'));
  }

  function ensurePreviewAuth() {
    return feature('preview-auth', () => loadScript('js/store-preview-auth.js'));
  }

  root.ensureStoreCart = ensureCart;
  root.ensureStoreCheckout = ensureCheckout;
  root.ensureStoreProductSheet = ensureProductSheet;
  root.ensureStoreSearch = ensureSearch;
  root.ensureStoreChatbot = ensureChatbot;
  root.ensureStoreDemoData = ensureDemoData;
  root.ensureStorePreviewAuth = ensurePreviewAuth;

  if (root.matchMedia?.('(forced-colors: active)').matches) {
    void loadStyle('css/forced-colors.css').catch(error => console.warn(error.message));
  }

  document.addEventListener('click', async event => {
    const chatTrigger = event.target.closest('#mobile-chat-nav');
    if (chatTrigger) {
      event.preventDefault();
      try {
        await ensureChatbot();
        root.openStoreChatbot?.();
      } catch (error) {
        root.showNotification?.(error.message, 'error');
      }
      return;
    }

    const cartTrigger = event.target.closest('#cart-icon, [data-nav="cart"], .sticky-cart-bar');
    if (cartTrigger && typeof root.openCart !== 'function') {
      event.preventDefault();
      event.stopImmediatePropagation();
      try {
        await ensureCart();
        root.openCart?.();
      } catch (error) {
        root.showNotification?.(error.message, 'error');
      }
      return;
    }

    const card = event.target.closest('.product-card');
    if (card && !event.target.closest('button, a') && typeof root.openProductSheet !== 'function') {
      event.preventDefault();
      try {
        await ensureProductSheet();
        root.openProductSheet?.(JSON.parse(card.dataset.productData || '{}'));
      } catch (error) {
        console.warn(error.message);
      }
    }
  }, true);

  document.addEventListener('focusin', event => {
    if (event.target.closest('#product-search, #product-sort, #in-stock-only')) {
      void ensureSearch();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (event.target.closest('#product-search, #product-sort, #in-stock-only')) {
      void ensureSearch();
    }
  }, { passive: true });

  const observeSearchControls = () => {
    const controls = document.querySelector('.catalog-controls');
    if (!controls || typeof root.IntersectionObserver !== 'function') return;
    const observer = new root.IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void ensureSearch();
    }, { rootMargin: '320px 0px' });
    observer.observe(controls);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observeSearchControls, { once: true });
  else observeSearchControls();

  let productReviewSession = 0;
  document.addEventListener('product-sheet-closed', () => { productReviewSession += 1; });
  document.addEventListener('product-sheet-opened', async event => {
    const session = ++productReviewSession;
    try {
      await loadStyle('css/store/reviews.css');
      if (!root.initProductReviews) await loadScript('js/store-reviews.js');
      if (session !== productReviewSession || !document.getElementById('product-detail-sheet')?.classList.contains('active')) return;
      root.initProductReviews?.(event.detail?.product);
    } catch (error) {
      console.warn(error.message);
    }
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('#share-store-btn');
    if (!button) return;
    button.disabled = true;
    try {
      await ensureModalSupport();
      if (!root.QRCode) await loadScript('https://cdn.jsdelivr.net/npm/qrcode/build/qrcode.min.js');
      // Canonical public-URL resolver (custom-domain aware) for the QR/share
      // UTM links built by store-qr-share.js.
      if (!root.MiniTiendaStoreUrl) await loadScript('js/store-public-url.js');
      if (!root.showStoreQRModal) await loadScript('js/store-qr-share.js');
      root.showStoreQRModal?.();
    } catch (error) {
      root.showNotification?.('No se pudo abrir el código QR.', 'error');
    } finally {
      button.disabled = false;
    }
  });

  function afterInitialRender(callback, timeout) {
    const schedule = () => {
      if ('requestIdleCallback' in root) root.requestIdleCallback(callback, { timeout });
      else root.setTimeout(callback, Math.min(timeout, 3000));
    };
    // Remote product media is not an application-readiness dependency. A slow
    // image can keep `window.load` pending indefinitely, which previously also
    // blocked the enhancement, footer, chatbot, and persisted-cart bundles.
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', schedule, { once: true });
    } else {
      schedule();
    }
  }

  afterInitialRender(() => {
    void Promise.all([
      loadStyle('css/animations.css'),
      loadStyle('css/store/enhancements.css'),
      loadStyle('css/store/footer.css')
    ]).catch(error => console.warn(error.message));
  }, 2500);

  afterInitialRender(() => {
    void ensureChatbot().catch(error => console.warn(error.message));
  }, 5000);

  // Restore a persisted cart without charging every first-time visitor for the
  // commerce bundle. The cart namespace is tenant-specific.
  afterInitialRender(() => {
    try {
      const hasStoredCart = Object.keys(root.localStorage || {}).some(key => key.startsWith('ministore:cart:'));
      if (hasStoredCart) void ensureCart();
    } catch {
      // Storage can be unavailable in private mode.
    }
  }, 3500);
})(window);
