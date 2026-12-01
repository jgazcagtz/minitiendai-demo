// Versioned Store Studio preview bridge. It accepts presentation fields only,
// never persists data, and is active only in a same-origin framed preview.
(function initStoreDesignPreview(root) {
  'use strict';

  const MESSAGE_TYPE = 'minitiendai:design-preview';
  const READY_TYPE = 'minitiendai:design-preview-ready';
  const VERSION = 4;
  const params = new URLSearchParams(root.location.search);
  const enabled = params.get('preview') === '1' && root.parent !== root;
  const thumbnailMode = params.get('thumbnail') === '1';
  if (!enabled) return;

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function validText(value, maxLength) {
    return value === undefined || (typeof value === 'string' && value.length <= maxLength);
  }

  function validateSettings(settings, design) {
    if (settings === undefined) return true;
    if (!isPlainObject(settings)) return false;
    const options = design.DESIGN_SETTING_OPTIONS;
    const enumFields = ['layoutId', 'heroStyle', 'cardStyle', 'density', 'fontPairing', 'radius', 'imageRatio', 'heroFocalPoint'];
    for (const field of enumFields) {
      if (settings[field] !== undefined && !options[field]?.includes(settings[field])) return false;
    }
    if (settings.accentColor !== undefined && (
      typeof settings.accentColor !== 'string' ||
      design.normalizeAccentColor(settings.accentColor) !== settings.accentColor.toLowerCase()
    )) return false;
    if (settings.heroMediaUrl !== undefined && (
      typeof settings.heroMediaUrl !== 'string' ||
      (settings.heroMediaUrl !== '' && !design.normalizeHeroMediaUrl(settings.heroMediaUrl))
    )) return false;
    if (settings.reviewsEnabled !== undefined && typeof settings.reviewsEnabled !== 'boolean') return false;
    for (const field of ['sectionOrder', 'hiddenSections']) {
      if (settings[field] === undefined) continue;
      if (!Array.isArray(settings[field])) return false;
      if (!settings[field].every(key => design.SECTION_KEYS.includes(design.normalizeSectionKey(key)))) return false;
    }
    return true;
  }

  function validateStorePatch(store, design) {
    if (!isPlainObject(store)) return false;
    if (!validText(store.name, 120) || !validText(store.description, 2000) || !validText(store.industry, 120)) return false;
    if (store.theme !== undefined && !design.THEME_IDS.includes(store.theme)) return false;
    if (store.designPreset !== undefined && !design.DESIGN_PRESET_IDS.includes(store.designPreset)) return false;
    return validateSettings(store.designSettings, design);
  }

  // v4 optional catalog: presentation-only sample products/categories so a
  // template preview can show its own catalog instead of the demo dataset.
  // The shape is closed (unknown keys reject) and every bound matches the
  // sender-side gate in store-design-thumbnails.js.
  function validCatalogText(value, maxLength) {
    return typeof value === 'string' && value.trim().length >= 1 && value.length <= maxLength;
  }

  function validateCatalog(catalog, design) {
    if (!isPlainObject(catalog)) return null;
    const allowedFields = ['storeName', 'industry', 'theme', 'designPreset', 'layoutId', 'categories', 'products'];
    if (Object.keys(catalog).some(field => !allowedFields.includes(field))) return null;
    if (catalog.storeName !== undefined && !validCatalogText(catalog.storeName, 120)) return null;
    if (catalog.industry !== undefined && !validText(catalog.industry, 120)) return null;
    if (catalog.theme !== undefined && !design.THEME_IDS.includes(catalog.theme)) return null;
    if (catalog.designPreset !== undefined && !design.DESIGN_PRESET_IDS.includes(catalog.designPreset)) return null;
    if (catalog.layoutId !== undefined && !design.LAYOUT_IDS.includes(catalog.layoutId)) return null;
    if (!Array.isArray(catalog.categories) || catalog.categories.length < 1 || catalog.categories.length > 6) return null;
    if (!Array.isArray(catalog.products) || catalog.products.length < 1 || catalog.products.length > 8) return null;
    for (const category of catalog.categories) {
      if (!isPlainObject(category) || Object.keys(category).length !== 1) return null;
      if (!validCatalogText(category.name, 80)) return null;
    }
    for (const product of catalog.products) {
      if (!isPlainObject(product)) return null;
      if (Object.keys(product).some(field => !['name', 'price', 'emoji'].includes(field))) return null;
      if (!validCatalogText(product.name, 120)) return null;
      if (typeof product.price !== 'number' || !Number.isFinite(product.price) || product.price < 0) return null;
      if (product.emoji !== undefined && (typeof product.emoji !== 'string'
        || !product.emoji.trim() || product.emoji.length > 16)) return null;
    }
    return catalog;
  }

  // Replaces the in-memory demo catalog only. Nothing here persists: preview
  // frames have no write path and the transaction blockers stay installed.
  function applyCatalogPreview(catalog) {
    const currency = root.storeData?.currency || 'MXN';
    root.categories = catalog.categories.map((category, index) => {
      const entity = {
        id: `preview-cat-${index}`,
        name: category.name.trim(),
        description: '',
        translations: {}
      };
      return root.StoreLocale ? root.StoreLocale.localizeEntity(entity) : entity;
    });
    root.products = catalog.products.map((product, index) => {
      const entity = {
        id: `preview-product-${index}`,
        name: product.name.trim(),
        description: '',
        price: product.price,
        currency,
        categoryId: root.categories[index % root.categories.length].id,
        image: '',
        imageUrl: '',
        emoji: product.emoji,
        shortDescription: '',
        variants: [],
        translations: {},
        available: true
      };
      return root.StoreLocale ? root.StoreLocale.localizeEntity(entity) : entity;
    });
    root.dispatchEvent?.(new CustomEvent('store-products-loaded', { detail: { products: root.products } }));
  }

  function presentationPatch(store) {
    const patch = {};
    for (const field of ['name', 'description', 'industry', 'theme', 'designPreset']) {
      if (store[field] !== undefined) patch[field] = store[field];
    }
    if (store.designSettings !== undefined) patch.designSettings = Object.assign({}, store.designSettings);
    return patch;
  }

  function blockPreviewTransactions() {
    document.body?.setAttribute('data-store-studio-preview', 'true');
    if (thumbnailMode) document.body?.setAttribute('data-store-design-thumbnail', 'true');
    document.addEventListener('click', function blockTransactionClick(event) {
      const blocked = event.target?.closest?.([
        '.add-to-cart-btn',
        '.quick-add-btn',
        '.whatsapp-order-btn',
        '#checkout-btn',
        '#confirm-order-btn',
        '#apply-coupon-btn',
        '#clear-cart',
        '[data-method]',
        '.cart-icon',
        '.sticky-cart-bar',
        '.whatsapp-prominent',
        '.contact-link-email',
        '#share-store-btn',
        '[data-nav="cart"]',
        '[data-nav="chat"]',
        '[data-nav="contact"]'
      ].join(','));
      if (!blocked) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    document.addEventListener('submit', function blockPreviewSubmit(event) {
      // Preview is presentation-only: no checkout, reviews, chatbot, coupon,
      // contact, or future form may dispatch a write/cost-bearing request.
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  function sendReady() {
    root.parent.postMessage({ type: READY_TYPE, version: VERSION }, root.location.origin);
  }

  root.addEventListener('message', function receiveDesignPreview(event) {
    if (event.origin !== root.location.origin || event.source !== root.parent) return;
    const message = event.data;
    if (!isPlainObject(message) || message.type !== MESSAGE_TYPE || message.version !== VERSION) return;
    const design = root.StoreDesign || root.MiniTiendAIStoreDesign;
    const store = message.payload?.store;
    if (!design || !validateStorePatch(store, design)) return;
    // A malformed catalog rejects the whole message — half-applied sample data
    // would be worse than the demo dataset it replaces.
    const catalog = validateCatalog(message.payload?.catalog, design);
    if (message.payload?.catalog !== undefined && !catalog) return;

    const patch = presentationPatch(store);
    if (catalog) {
      // Catalog fields are the more specific source (a named template), so
      // they win over the generic presentation patch when both are present.
      if (catalog.storeName !== undefined) patch.name = catalog.storeName.trim();
      if (catalog.industry !== undefined) patch.industry = catalog.industry;
      if (catalog.theme !== undefined) patch.theme = catalog.theme;
      if (catalog.designPreset !== undefined) patch.designPreset = catalog.designPreset;
      if (catalog.layoutId !== undefined) {
        patch.designSettings = Object.assign({}, patch.designSettings, { layoutId: catalog.layoutId });
      }
    }

    const base = isPlainObject(root.storeData) ? root.storeData : {
      name: 'Vista previa',
      description: '',
      industry: '',
      theme: design.DEFAULT_THEME,
      designPreset: design.DEFAULT_PRESET,
      designSettings: {}
    };
    root.storeData = design.normalizeStoreDesign(Object.assign({}, base, patch));
    if (root.StoreLocale) {
      root.StoreLocale.configure(root.storeData);
      root.storeData = root.StoreLocale.localizeEntity(root.storeData);
    }
    if (catalog) applyCatalogPreview(catalog);
    if (typeof root.setStoreData === 'function') root.setStoreData(root.storeData);
    if (typeof root.renderStore === 'function') root.renderStore();
    // The framed preview owns the surface: reveal it even when the demo boot
    // is still pending, and keep the late demo-fixture render (store.js
    // awaits a lazily injected script) from clobbering this patch.
    if (typeof root.hideLoadingState === 'function') root.hideLoadingState();
    root.__storeDesignPreviewActive = true;
  });

  blockPreviewTransactions();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sendReady, { once: true });
  else queueMicrotask(sendReady);
})(window);
