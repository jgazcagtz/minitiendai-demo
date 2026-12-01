// Lazy, presentation-only thumbnails rendered by the real storefront.
// Frames are decorative siblings of their choice buttons, never nested controls.
(function initStoreDesignThumbnails(global) {
  'use strict';

  const MESSAGE_TYPE = 'minitiendai:design-preview';
  const READY_TYPE = 'minitiendai:design-preview-ready';
  const VERSION = 4;
  const MAX_CONCURRENT_LOADS = 2;
  const PREVIEW_URL = '/store.html?demo=restaurant&preview=1&thumbnail=1';
  // v4 adds an optional `catalog` to the payload so template previews can show
  // their own products instead of the demo dataset. Both sides run the same
  // strict shape check; anything out of shape drops the catalog (v3 behavior).
  const CATALOG_LIMITS = Object.freeze({
    maxCategories: 6,
    maxProducts: 8,
    maxNameLength: 120,
    maxCategoryNameLength: 80,
    maxEmojiLength: 16
  });
  const LAYOUT_PRESETS = Object.freeze({
    market: 'essentials',
    editorial: 'boutique',
    menu: 'fresh',
    catalog: 'catalog',
    showcase: 'premium'
  });
  const PRESET_THEMES = Object.freeze({
    essentials: 'red',
    boutique: 'pink',
    catalog: 'modern',
    fresh: 'cyan',
    premium: 'dark',
    playful: 'yellow',
    tech: 'indigo',
    wellness: 'lime'
  });

  const registeredFrames = new Set();
  const pendingFrames = [];
  let activeLoads = 0;
  let observer = null;
  const THUMBNAIL_STYLESHEET = '/css/components/design-thumbnails.css';
  const LOAD_TIMEOUT_MS = 15000;

  function defaultLabel(key, fallback) {
    const translated = global.I18N?.t?.(key);
    return typeof translated === 'string' && translated !== key ? translated : fallback;
  }

  function escape(value) {
    if (typeof global.escapeHtml === 'function') return global.escapeHtml(String(value || ''));
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function getRegistry() {
    return global.StoreDesign || global.MiniTiendAIStoreDesign || null;
  }

  function normalizeConfig(input = {}) {
    const registry = getRegistry();
    const layouts = registry?.LAYOUT_IDS || Object.keys(LAYOUT_PRESETS);
    const presets = registry?.DESIGN_PRESET_IDS || Object.keys(PRESET_THEMES);
    const themes = registry?.THEME_IDS || Object.values(PRESET_THEMES);
    const requestedPreset = presets.includes(input.preset) ? input.preset : '';
    const requestedLayout = layouts.includes(input.layoutId) ? input.layoutId : '';
    const preset = requestedPreset || LAYOUT_PRESETS[requestedLayout] || registry?.DEFAULT_PRESET || 'essentials';
    const inferredLayout = registry?.getLayoutFamily?.(preset) || 'market';
    const layoutId = requestedLayout || (layouts.includes(inferredLayout) ? inferredLayout : 'market');
    const theme = themes.includes(input.theme) ? input.theme : (PRESET_THEMES[preset] || registry?.DEFAULT_THEME || 'red');
    return { layoutId, preset, theme };
  }

  function getPreviewStore(input = {}) {
    const config = normalizeConfig(input);
    return {
      name: 'MiniTienda',
      description: 'Una selección lista para descubrir.',
      industry: config.layoutId === 'menu' ? 'Gastronomía' : 'Comercio',
      theme: config.theme,
      designPreset: config.preset,
      designSettings: { layoutId: config.layoutId }
    };
  }

  // Sender-side catalog gate: same bounds the receiver enforces. A catalog
  // that fails any check is dropped, never sent half-shaped.
  function sanitizeCatalog(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    if (!Array.isArray(input.categories) || input.categories.length < 1
      || input.categories.length > CATALOG_LIMITS.maxCategories) return null;
    if (!Array.isArray(input.products) || input.products.length < 1
      || input.products.length > CATALOG_LIMITS.maxProducts) return null;
    const categories = [];
    for (const category of input.categories) {
      if (!category || typeof category !== 'object' || Array.isArray(category)) return null;
      if (Object.keys(category).length !== 1) return null;
      const name = category.name;
      if (typeof name !== 'string' || !name.trim() || name.length > CATALOG_LIMITS.maxCategoryNameLength) return null;
      categories.push({ name });
    }
    const products = [];
    for (const product of input.products) {
      if (!product || typeof product !== 'object' || Array.isArray(product)) return null;
      if (Object.keys(product).some(key => !['name', 'price', 'emoji'].includes(key))) return null;
      const name = product.name;
      const price = product.price;
      if (typeof name !== 'string' || !name.trim() || name.length > CATALOG_LIMITS.maxNameLength) return null;
      if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return null;
      const emoji = product.emoji;
      if (emoji !== undefined && (typeof emoji !== 'string' || !emoji.trim()
        || emoji.length > CATALOG_LIMITS.maxEmojiLength)) return null;
      products.push(emoji === undefined ? { name, price } : { name, price, emoji });
    }
    const catalog = { categories, products };
    if (input.storeName !== undefined) {
      if (typeof input.storeName !== 'string' || !input.storeName.trim()
        || input.storeName.length > CATALOG_LIMITS.maxNameLength) return null;
      catalog.storeName = input.storeName.trim();
    }
    if (input.industry !== undefined) {
      if (typeof input.industry !== 'string' || input.industry.length > CATALOG_LIMITS.maxNameLength) return null;
      catalog.industry = input.industry;
    }
    return catalog;
  }

  function createMarkup(input = {}) {
    const config = normalizeConfig(input);
    const label = String(input.label || `${config.layoutId} ${config.preset}`).slice(0, 100);
    // State copy is decorative (the whole wrapper is aria-hidden) but visible:
    // surfaces may pass their own localized strings; the dashboard falls back
    // to the shared I18N keys, and both fall back to Spanish.
    const loadingText = input.loadingLabel || defaultLabel('design-thumbnail-loading', 'Vista previa');
    const failedText = input.failedLabel || defaultLabel('design-thumbnail-failed', 'Vista previa no disponible');
    const catalog = sanitizeCatalog(input.catalog);
    return `
      <div class="store-design-rendered-thumbnail" aria-hidden="true" inert>
        <iframe title="${escape(`Vista previa visual: ${label}`)}" aria-hidden="true" tabindex="-1" inert loading="lazy"
          sandbox="allow-scripts allow-same-origin" referrerpolicy="same-origin"
          data-design-thumbnail data-thumbnail-layout="${escape(config.layoutId)}"
          data-thumbnail-preset="${escape(config.preset)}" data-thumbnail-theme="${escape(config.theme)}"
          ${catalog ? `data-thumbnail-catalog="${escape(JSON.stringify(catalog))}"` : 'data-thumbnail-catalog=""'}
          data-preview-src="${escape(PREVIEW_URL)}"></iframe>
        <span class="store-design-thumbnail-loading" aria-hidden="true">${escape(loadingText)}</span>
        <span class="store-design-thumbnail-failed" aria-hidden="true">${escape(failedText)}</span>
      </div>
    `;
  }

  function frameConfig(frame) {
    return {
      layoutId: frame?.dataset?.thumbnailLayout || '',
      preset: frame?.dataset?.thumbnailPreset || '',
      theme: frame?.dataset?.thumbnailTheme || ''
    };
  }

  function frameCatalog(frame) {
    const raw = frame?.dataset?.thumbnailCatalog;
    if (!raw) return null;
    try {
      return sanitizeCatalog(JSON.parse(raw));
    } catch (_) {
      return null;
    }
  }

  function postPreview(frame) {
    if (!frame?.contentWindow || !frame.src || frame.src === 'about:blank') return;
    try {
      if (new URL(frame.src, global.location.href).origin !== global.location.origin) return;
    } catch (_) {
      return;
    }
    const payload = { store: getPreviewStore(frameConfig(frame)) };
    const catalog = frameCatalog(frame);
    if (catalog) payload.catalog = catalog;
    frame.contentWindow.postMessage({
      type: MESSAGE_TYPE,
      version: VERSION,
      payload
    }, global.location.origin);
  }

  function releaseLoad(frame) {
    if (frame.dataset.thumbnailActive !== 'true') return;
    frame.dataset.thumbnailActive = 'false';
    activeLoads = Math.max(0, activeLoads - 1);
    pumpQueue();
  }

  function markFailed(frame) {
    frame.dataset.thumbnailFailed = 'true';
    frame.closest?.('.store-design-rendered-thumbnail')?.classList?.add('is-failed');
    releaseLoad(frame);
  }

  function startLoad(frame) {
    if (!frame || frame.dataset.thumbnailLoaded === 'true' || frame.dataset.thumbnailFailed === 'true') return;
    frame.dataset.thumbnailActive = 'true';
    activeLoads += 1;

    const onLoad = () => {
      if (!String(frame.src || '').includes('thumbnail=1')) return;
      frame.removeEventListener?.('load', onLoad);
      frame.dataset.thumbnailLoaded = 'true';
      frame.closest?.('.store-design-rendered-thumbnail')?.classList?.add('is-loaded');
      postPreview(frame);
      releaseLoad(frame);
    };
    // A frame that never loads must not keep a perpetual "loading" label over
    // the design: after the timeout the wrapper enters an explicit failed state.
    const onError = () => markFailed(frame);
    frame.addEventListener('load', onLoad);
    frame.addEventListener('error', onError, { once: true });
    frame.src = frame.dataset.previewSrc || PREVIEW_URL;
    global.setTimeout?.(() => {
      if (frame.dataset.thumbnailLoaded === 'true') return;
      markFailed(frame);
    }, LOAD_TIMEOUT_MS);
  }

  function pumpQueue() {
    while (activeLoads < MAX_CONCURRENT_LOADS && pendingFrames.length > 0) {
      startLoad(pendingFrames.shift());
    }
  }

  function enqueue(frame) {
    if (!frame || frame.dataset.thumbnailQueued === 'true') return;
    frame.dataset.thumbnailQueued = 'true';
    pendingFrames.push(frame);
    pumpQueue();
  }

  function getObserver() {
    if (observer || typeof global.IntersectionObserver !== 'function') return observer;
    observer = new global.IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        enqueue(entry.target);
      });
    }, { rootMargin: '240px 0px', threshold: 0.01 });
    return observer;
  }

  function pruneDetachedFrames() {
    registeredFrames.forEach(frame => {
      if (frame.isConnected !== false) return;
      observer?.unobserve?.(frame);
      registeredFrames.delete(frame);
      const pendingIndex = pendingFrames.indexOf(frame);
      if (pendingIndex !== -1) pendingFrames.splice(pendingIndex, 1);
      releaseLoad(frame);
    });
  }

  function ensureSharedStylesheet() {
    // The loading/ready/failed contract is shared by every surface that mounts
    // thumbnails (landing gallery, Store Studio, AI wizard direction picker).
    // Injected once so no surface re-declares its own copy.
    if (typeof document === 'undefined' || !document.head?.appendChild) return;
    if (document.querySelector(`link[data-design-thumbnail-styles]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = THUMBNAIL_STYLESHEET;
    link.dataset.designThumbnailStyles = 'true';
    document.head.appendChild(link);
  }

  function mount(container) {
    pruneDetachedFrames();
    ensureSharedStylesheet();
    const frames = Array.from(container?.querySelectorAll?.('iframe[data-design-thumbnail]') || []);
    const lazyObserver = getObserver();
    frames.forEach(frame => {
      if (registeredFrames.has(frame)) return;
      registeredFrames.add(frame);
      if (lazyObserver) lazyObserver.observe(frame);
      else if (typeof global.requestIdleCallback === 'function') global.requestIdleCallback(() => enqueue(frame));
      else global.setTimeout?.(() => enqueue(frame), 0);
    });
    return frames.length;
  }

  global.addEventListener('message', event => {
    if (event.origin !== global.location.origin) return;
    if (event.data?.type !== READY_TYPE || event.data?.version !== VERSION) return;
    const frame = Array.from(registeredFrames).find(candidate => candidate.contentWindow === event.source);
    if (!frame) return;
    frame.dataset.thumbnailReady = 'true';
    frame.closest?.('.store-design-rendered-thumbnail')?.classList?.add('is-ready');
    frame.closest?.('.store-design-rendered-thumbnail')?.classList?.remove?.('is-failed');
    postPreview(frame);
  });

  global.StoreDesignThumbnails = Object.freeze({
    MAX_CONCURRENT_LOADS,
    PREVIEW_URL,
    VERSION,
    createMarkup,
    getPreviewStore,
    sanitizeCatalog,
    mount
  });
})(window);
