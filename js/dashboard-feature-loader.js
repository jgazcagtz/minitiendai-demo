// MiniTiendAI dashboard feature loader.
// Keeps the current classic-script/global API while deferring section-only code.
(function initializeDashboardFeatureLoader(root) {
  'use strict';

  const QR_LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/qrcode/build/qrcode.min.js';
  const FEATURE_DEFINITIONS = Object.freeze({
    ai: Object.freeze({
      scripts: Object.freeze(['js/ai-assistant.js', 'js/ai-wizard-ui.js', 'js/dashboard-ai-embed.js'])
    }),
    import: Object.freeze({ scripts: Object.freeze(['js/import.js']) }),
    marketing: Object.freeze({ scripts: Object.freeze(['js/dashboard-marketing.js']) }),
    tutorial: Object.freeze({ scripts: Object.freeze(['js/dashboard-tutorial.js']) }),
    qr: Object.freeze({
      scripts: Object.freeze([
        Object.freeze({ src: QR_LIBRARY_URL, crossOrigin: 'anonymous' }),
        'js/dashboard-qr.js'
      ])
    }),
    support: Object.freeze({ scripts: Object.freeze(['js/dashboard-support.js']) }),
    reviews: Object.freeze({ scripts: Object.freeze(['js/dashboard-reviews.js']) }),
    analytics: Object.freeze({ scripts: Object.freeze(['js/dashboard-analytics.js']) }),
    templates: Object.freeze({ scripts: Object.freeze(['js/templates.js']) }),
    products: Object.freeze({
      // Product forms depend on category selector helpers.
      scripts: Object.freeze(['js/dashboard-categories.js', 'js/dashboard-products.js'])
    }),
    categories: Object.freeze({ scripts: Object.freeze(['js/dashboard-categories.js']) }),
    orders: Object.freeze({ scripts: Object.freeze(['js/orders.js', 'js/dashboard-orders.js']) }),
    payments: Object.freeze({ scripts: Object.freeze(['js/dashboard-payments.js']) }),
    domains: Object.freeze({ scripts: Object.freeze(['js/dashboard-domains.js']) }),
    deploy: Object.freeze({ scripts: Object.freeze(['js/dashboard-deploy.js']) }),
    premium: Object.freeze({ scripts: Object.freeze(['js/dashboard-premium.js']) }),
    design: Object.freeze({ scripts: Object.freeze(['js/store-design-thumbnails.js']) })
  });

  const SECTION_FEATURES = Object.freeze({
    'ai-assistant': 'ai',
    import: 'import',
    marketing: 'marketing',
    reviews: 'reviews',
    support: 'support',
    products: 'products',
    categories: 'categories',
    customers: 'orders',
    orders: 'orders',
    analytics: 'analytics',
    deploy: 'deploy',
    premium: 'premium'
  });

  const featureStates = new Map();
  const scriptStates = new Map();
  const functionAdapters = new Map();
  const objectAdapters = new Map();
  const activationContainers = new Map();
  const FEATURE_STATUS_COPY = Object.freeze({
    es: {
      labels: {
        ai: 'StoreCraft AI', import: 'importación', marketing: 'marketing', tutorial: 'tutorial',
        qr: 'código QR', support: 'soporte', reviews: 'reseñas', products: 'productos',
        categories: 'categorías', orders: 'pedidos', analytics: 'analíticas', templates: 'plantillas',
        payments: 'pagos', domains: 'dominios', deploy: 'publicación', premium: 'Premium',
        design: 'miniaturas de diseño'
      },
      loading: label => `Cargando ${label}…`,
      loaded: label => `Listo: ${label}.`,
      failed: label => `No pudimos cargar ${label}.`,
      retry: 'Reintentar'
    },
    en: {
      labels: {
        ai: 'StoreCraft AI', import: 'import', marketing: 'marketing', tutorial: 'tutorial',
        qr: 'QR code', support: 'support', reviews: 'reviews', products: 'products',
        categories: 'categories', orders: 'orders', analytics: 'analytics', templates: 'templates',
        payments: 'payments', domains: 'domains', deploy: 'publishing', premium: 'Premium',
        design: 'design thumbnails'
      },
      loading: label => `Loading ${label}…`,
      loaded: label => `Ready: ${label}.`,
      failed: label => `We could not load ${label}.`,
      retry: 'Try again'
    },
    pt: {
      labels: {
        ai: 'StoreCraft AI', import: 'importação', marketing: 'marketing', tutorial: 'tutorial',
        qr: 'código QR', support: 'suporte', reviews: 'avaliações', products: 'produtos',
        categories: 'categorias', orders: 'pedidos', analytics: 'análises', templates: 'modelos',
        payments: 'pagamentos', domains: 'domínios', deploy: 'publicação', premium: 'Premium',
        design: 'miniaturas de design'
      },
      loading: label => `Carregando ${label}…`,
      loaded: label => `Pronto: ${label}.`,
      failed: label => `Não foi possível carregar ${label}.`,
      retry: 'Tentar novamente'
    }
  });

  function getFeatureStatusCopy() {
    const language = String(document.documentElement?.lang || root.I18N?.currentLanguage || 'es').toLowerCase();
    return FEATURE_STATUS_COPY[language.startsWith('pt') ? 'pt' : (language.startsWith('en') ? 'en' : 'es')];
  }

  function getFeatureState(name) {
    if (!featureStates.has(name)) {
      featureStates.set(name, { name, status: 'idle', error: null, promise: null });
    }
    return featureStates.get(name);
  }

  function emitState(name, status, error = null) {
    if (typeof root.dispatchEvent !== 'function' || typeof root.CustomEvent !== 'function') return;
    root.dispatchEvent(new root.CustomEvent('dashboard-feature-state', {
      detail: { feature: name, status, error: error ? String(error.message || error) : null }
    }));
  }

  function getStatusCopy(name, status) {
    const copy = getFeatureStatusCopy();
    return (copy[status] || copy.failed)(copy.labels[name] || name);
  }

  function ensureStatusElement(name, container) {
    if (!container || typeof container.querySelector !== 'function') return null;
    let status = container.querySelector(`[data-dashboard-feature-status="${name}"]`);
    if (status) return status;

    status = document.createElement('div');
    status.className = 'dashboard-feature-status';
    status.dataset.dashboardFeatureStatus = name;
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('tabindex', '-1');
    if (typeof container.prepend === 'function') container.prepend(status);
    else container.insertBefore(status, container.firstChild || null);
    return status;
  }

  function renderFeatureState(name, container, statusName, error = null) {
    if (!container) return;
    if (statusName === 'loading') container.setAttribute('aria-busy', 'true');
    else container.removeAttribute('aria-busy');

    const status = ensureStatusElement(name, container);
    if (!status) return;
    status.hidden = false;
    status.dataset.state = statusName;
    status.textContent = '';

    const message = document.createElement('span');
    message.dataset.dashboardFeatureMessage = '';
    message.textContent = getStatusCopy(name, statusName);
    status.appendChild(message);

    if (statusName === 'failed') {
      status.setAttribute('role', 'alert');
      if (error?.message) status.setAttribute('data-error-code', String(error.code || 'load_failed'));
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-outline btn-small dashboard-feature-retry';
      retry.textContent = getFeatureStatusCopy().retry;
      retry.addEventListener('click', () => {
        void activateSectionFeature(name, container, { retry: true }).catch(() => {});
      });
      status.appendChild(retry);
      status.focus?.();
      return;
    }

    status.setAttribute('role', 'status');
    status.removeAttribute('data-error-code');
    if (statusName === 'loaded') {
      setTimeout(() => {
        if (status.dataset.state === 'loaded') status.hidden = true;
      }, 1200);
    }
  }

  function normalizeScriptSpec(specification) {
    return typeof specification === 'string'
      ? { src: specification, crossOrigin: '' }
      : specification;
  }

  function loadScript(specification, featureName, retry = false) {
    const specificationObject = normalizeScriptSpec(specification);
    const src = specificationObject.src;
    const existingState = scriptStates.get(src);
    if (existingState?.status === 'loaded') return Promise.resolve();
    if (existingState?.status === 'loading') return existingState.promise;
    if (existingState?.status === 'failed' && !retry) return Promise.reject(existingState.error);
    if (existingState?.element?.parentNode) existingState.element.remove();

    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.dashboardFeature = featureName;
    script.dataset.dashboardFeatureSrc = src;
    if (specificationObject.crossOrigin) script.crossOrigin = specificationObject.crossOrigin;

    const state = { status: 'loading', error: null, element: script, promise: null };
    state.promise = new Promise((resolve, reject) => {
      script.addEventListener('load', () => {
        state.status = 'loaded';
        resolve();
      }, { once: true });
      script.addEventListener('error', () => {
        const error = new Error(`Could not load dashboard feature script: ${src}`);
        error.code = 'dashboard_feature_script_failed';
        state.status = 'failed';
        state.error = error;
        reject(error);
      }, { once: true });
    });
    scriptStates.set(src, state);
    (document.head || document.documentElement).appendChild(script);
    return state.promise;
  }

  function bindWizardInput() {
    const input = document.getElementById('wizard-input');
    if (!input || input.dataset.lazyWizardReady === 'true') return;
    input.dataset.lazyWizardReady = 'true';
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        root.sendWizardMessage?.();
      }
    });
  }

  function initializeSupportControls() {
    const downloadButton = document.getElementById('download-account-data');
    const deletionButton = document.getElementById('request-account-deletion');
    if (downloadButton && downloadButton.dataset.accountDataReady !== 'true') {
      downloadButton.dataset.accountDataReady = 'true';
      downloadButton.addEventListener('click', root.downloadMyAccountData);
    }
    if (deletionButton && deletionButton.dataset.accountDataReady !== 'true') {
      deletionButton.dataset.accountDataReady = 'true';
      deletionButton.addEventListener('click', root.requestAccountDeletion);
    }
  }

  function runPostLoad(name) {
    if (name === 'ai') bindWizardInput();
    if (name === 'import') root.ImportFeature?.initialize?.();
    if (name === 'support') initializeSupportControls();
    if (name === 'products') {
      root.setupProductAiControls?.();
      root.setupProductCatalogControls?.();
    }
    if (name === 'orders') {
      root.setupOrderCreationListeners?.();
      root.renderCustomers?.();
    }
    if (name === 'deploy') {
      // Boot paths (updateStoreUrl via adapter, overview publish progress)
      // already queued their calls; refresh both surfaces now that the real
      // implementation is in place.
      root.updateStoreUrl?.();
      root.renderOverviewPublishProgress?.();
      // The deploy section's Domain Center entry points are rendered by the
      // domains feature's syncFeatureSurfaces; load it alongside deploy so
      // the section is complete (it self-syncs on arrival).
      root.DashboardFeatures?.load('domains').catch(() => {});
    }
    if (name === 'domains') {
      // The real namespace replaced the facade; sync sidebar/domain surfaces
      // for the currently selected business (the script self-syncs on load,
      // this covers store switches that happened while it was loading).
      root.MiniTiendDomains?.syncFeatureSurfaces?.(window.currentStore);
    }
  }

  async function loadFeature(name, options = {}) {
    const definition = FEATURE_DEFINITIONS[name];
    if (!definition) throw new TypeError(`Unknown dashboard feature: ${name}`);

    const state = getFeatureState(name);
    const container = options.container || activationContainers.get(name) || null;
    if (container) activationContainers.set(name, container);
    if (state.status === 'loaded') return name;
    if (state.status === 'loading') return state.promise;
    if (state.status === 'failed' && options.retry !== true) {
      renderFeatureState(name, container, 'failed', state.error);
      throw state.error;
    }

    state.status = 'loading';
    state.error = null;
    renderFeatureState(name, container, 'loading');
    emitState(name, 'loading');

    state.promise = (async () => {
      for (const script of definition.scripts) {
        await loadScript(script, name, options.retry === true);
      }
      runPostLoad(name);
      state.status = 'loaded';
      renderFeatureState(name, container, 'loaded');
      emitState(name, 'loaded');
      return name;
    })().catch(error => {
      state.status = 'failed';
      state.error = error;
      renderFeatureState(name, container, 'failed', error);
      emitState(name, 'failed', error);
      root.showNotification?.(getStatusCopy(name, 'failed'), 'error');
      throw error;
    });

    return state.promise;
  }

  function getPathValue(path) {
    const parts = path.split('.');
    let value = root;
    for (const part of parts) value = value?.[part];
    return value;
  }

  const recoveredFeatures = new Set();

  // A deploy can pair fresh HTML and hashed chunks with cached copies of the
  // unversioned lazy scripts (a stale-while-revalidate cache serves them one
  // load behind). Before giving up on the contract, retry the feature's
  // never-evaluated scripts once with a cache-busting URL so the current
  // deploy's code wins. Classic scripts share one global lexical scope:
  // re-evaluating a file that already ran would redeclare its top-level
  // bindings (e.g. `const AI_ASSISTANT_CONFIG`) and throw without running a
  // single statement, so recovery is strictly limited to load failures.
  async function reloadFeatureScripts(name) {
    const definition = FEATURE_DEFINITIONS[name];
    const stamp = String(Date.now());
    let retried = false;
    for (const script of definition.scripts) {
      const spec = normalizeScriptSpec(script);
      if (scriptStates.get(spec.src)?.status === 'loaded') continue;
      const bustedSrc = spec.src + (spec.src.includes('?') ? '&' : '?') + 'mtrecovery=' + stamp;
      await loadScript({ src: bustedSrc, ...(spec.crossOrigin ? { crossOrigin: spec.crossOrigin } : {}) }, name, true);
      retried = true;
    }
    if (!retried) return false;
    runPostLoad(name);
    const state = getFeatureState(name);
    state.status = 'loaded';
    state.error = null;
    renderFeatureState(name, activationContainers.get(name) || null, 'loaded');
    emitState(name, 'loaded');
    return true;
  }

  async function invoke(name, path, args = [], adapter = null) {
    const state = getFeatureState(name);
    try {
      await loadFeature(name, {
        container: activationContainers.get(name) || null,
        retry: state.status === 'failed'
      });
    } catch (error) {
      // A poisoned URL (e.g. a stale offline cache entry) fails every retry of
      // the original address; give the feature one cache-busted attempt.
      if (recoveredFeatures.has(name)) throw error;
      recoveredFeatures.add(name);
      await reloadFeatureScripts(name);
    }
    let implementation = getPathValue(path);
    if ((typeof implementation !== 'function' || implementation === adapter) && !recoveredFeatures.has(name)) {
      recoveredFeatures.add(name);
      try {
        await reloadFeatureScripts(name);
      } catch (_) { /* The contract error below reports the real failure. */ }
      implementation = getPathValue(path);
    }
    if (typeof implementation !== 'function' || implementation === adapter) {
      const error = new Error(`Dashboard feature ${name} did not provide ${path}`);
      error.code = 'dashboard_feature_contract_missing';
      throw error;
    }
    return implementation.apply(root, args);
  }

  function installFunctionAdapter(name, path) {
    const adapter = function dashboardFeatureAdapter(...args) {
      return invoke(name, path, args, adapter);
    };
    functionAdapters.set(path, adapter);
    root[path] = adapter;
  }

  function installObjectAdapter(name, objectName, methods) {
    const facade = {};
    // Lazy scripts must be able to tell this facade apart from the real
    // runtime they install over it (see ai-assistant.js); the marker is
    // non-enumerable so feature code iterating its own namespace ignores it.
    Object.defineProperty(facade, '__dashboardFeatureAdapter', { value: true });
    methods.forEach(method => {
      const adapter = function dashboardFeatureObjectAdapter(...args) {
        return invoke(name, `${objectName}.${method}`, args, adapter);
      };
      facade[method] = adapter;
      functionAdapters.set(`${objectName}.${method}`, adapter);
    });
    objectAdapters.set(objectName, facade);
    root[objectName] = facade;
  }

  async function runSectionActivation(name, container = null) {
    if (name === 'ai') return root.StoreCraftAI?.prepareEmbedded?.();
    if (name === 'products') {
      if (Array.isArray(root.products) && root.products.length > 0) return root.renderProducts?.();
      root.showSkeleton?.('products-grid', 'products', 6);
      return root.loadProductsManually?.();
    }
    if (name === 'categories') {
      if (Array.isArray(root.categories) && root.categories.length > 0) {
        root.renderCategories?.();
        return root.populateCategorySelect?.();
      }
      root.showSkeleton?.('categories-grid', 'categories', 6);
      return root.loadCategoriesManually?.();
    }
    if (name === 'orders') {
      if (Array.isArray(root.orders) && root.orders.length > 0) {
        if (container?.id === 'customers-section') return root.renderCustomers?.();
        root.renderOrders?.();
        root.updateOrdersStats?.();
        return root.renderCustomers?.();
      }
      root.showSkeleton?.(container?.id === 'customers-section' ? 'customers-list' : 'orders-list', 'orders', 4);
      return Promise.resolve(root.loadOrders?.()).then(() => {
        if (container?.id === 'customers-section') root.renderCustomers?.();
      });
    }
    if (name === 'reviews') return root.loadDashboardReviews?.();
    if (name === 'marketing') return root.loadMarketing?.();
    if (name === 'support') return root.loadUserSupportMessages?.();
    if (name === 'premium') return root.renderPremiumSection?.();
    if (name === 'analytics') return root.loadAnalytics?.();
    if (name === 'templates') {
      return root.loadTemplatesForType?.(root.__dashboardTemplateType || 'store');
    }
    if (name === 'deploy') {
      return root.refreshPublishReadiness?.();
    }
    return undefined;
  }

  async function activateSectionFeature(name, container, options = {}) {
    await loadFeature(name, { ...options, container });
    return runSectionActivation(name, container);
  }

  function activateSection(sectionName, container, options = {}) {
    const name = SECTION_FEATURES[sectionName];
    if (!name) return Promise.resolve(false);
    return activateSectionFeature(name, container, options).then(() => true);
  }

  function getPublicState(name) {
    const state = getFeatureState(name);
    return Object.freeze({ name, status: state.status, error: state.error });
  }

  root.addEventListener('languageChanged', () => {
    activationContainers.forEach((container, name) => {
      const status = container.querySelector(`[data-dashboard-feature-status="${name}"]`);
      if (!status || status.hidden) return;
      const message = status.querySelector('[data-dashboard-feature-message]');
      if (message) message.textContent = getStatusCopy(name, status.dataset.state);
      const retry = status.querySelector('.dashboard-feature-retry');
      if (retry) retry.textContent = getFeatureStatusCopy().retry;
    });
  });

  const FUNCTION_ADAPTERS = Object.freeze({
    ai: ['initializeEmbeddedAIAssistant', 'switchAIMode', 'sendWizardMessage', 'selectWizardType'],
    import: ['initializeImport', 'showImportModal', 'openImportModal', 'closeImportModal'],
    marketing: ['loadMarketing', 'generateMarketingContent', 'regenerateMarketing'],
    tutorial: ['checkFirstTimeUser', 'showTutorial', 'showTutorialWelcome', 'startTutorial', 'changeTutorialStep', 'skipTutorial', 'dismissTutorialPermanently', 'finishTutorial', 'resetTutorialProgress'],
    qr: ['showQRCodeModal', 'downloadQRCode', 'shareQRCode', 'copyStoreUrl'],
    support: ['showSupportModal', 'closeSupportModal', 'submitSupportMessage', 'loadUserSupportMessages', 'viewUserSupportTicket', 'downloadMyAccountData', 'requestAccountDeletion'],
    reviews: ['loadDashboardReviews', 'renderDashboardReviews'],
    analytics: ['loadAnalytics', 'renderAnalytics'],
    templates: ['getTemplateById', 'getTemplatesByType'],
    products: ['showProductModal', 'editProduct', 'duplicateProduct', 'toggleProductAvailability', 'deleteProduct', 'renderProducts', 'loadProductsManually', 'getFilteredDashboardProducts', 'resetProductCatalogState', 'setupProductCatalogControls', 'handleImagePreview', 'generateProductWithAI', 'setupProductAiControls', 'deleteOwnedStorageImage', 'toggleVariantsPanel', 'addVariantGroupUI', 'removeVariantGroupUI', 'readVariantsFromForm'],
    categories: ['showCategoryModal', 'editCategory', 'deleteCategory', 'renderCategories', 'populateCategorySelect', 'loadCategoriesManually'],
    orders: ['loadOrders', 'renderOrders', 'updateOrdersStats', 'showCreateOrderModal', 'setupOrderCreationListeners', 'updateOrderStatus', 'bulkUpdateOrderStatus', 'showBulkStatusModal', 'printSelectedOrders', 'showOrderDetail', 'openOrderDetailFromAction', 'archiveOrder', 'restoreOrder', 'deleteArchivedOrder', 'bulkArchiveOrders', 'bulkRestoreOrders', 'bulkDeleteArchivedOrders', 'removeOrderItem', 'printOrderReceipt', 'toggleAllPageOrders', 'toggleOrderSelection', 'updateBulkActionsBar', 'loadMoreStoreOrders', 'contactOrderCustomer', 'showEditOrderModal', 'closeEditOrderModal', 'handleEditOrder', 'openAddOrderItemModal', 'getCarrierLabel', 'getCarrierTrackingUrl', 'copyTrackingNumber', 'exportOrdersToExcel', 'createOrderManually', 'generateOrderNumber'],
    payments: ['showDashboardPayments'],
    domains: ['showDomainCenter', 'showDomainPurchaseModal'],
    deploy: ['deployStore', 'undeployStore', 'viewMyStore', 'shareMyStore', 'updateStoreUrl', 'evaluatePublishReadiness', 'hasVerifiedPublicationPaymentChannel', 'renderOverviewPublishProgress', 'refreshPublishReadiness', 'refreshVerifiedPublishReadiness', 'showPaymentAccessModal', 'contactExpert']
  });

  Object.entries(FUNCTION_ADAPTERS).forEach(([name, paths]) => {
    paths.forEach(path => installFunctionAdapter(name, path));
  });
  installObjectAdapter('ai', 'StoreCraftAI', ['initialize', 'prepareEmbedded', 'openEmbedded', 'setContext', 'generate', 'preview', 'save', 'close', 'open']);
  installObjectAdapter('import', 'ImportFeature', ['initialize', 'open', 'close']);
  installObjectAdapter('payments', 'MiniTiendaPayments', ['showDashboardPayments', 'refresh', 'safeProviderUrl', 'money', 'canOnboard', 'connectionLabel', 'connectionDescription', 'connectionReturn']);
  // syncFeatureSurfaces is deliberately NOT on the facade: it is called from
  // syncDashboardGlobals on every boot/store switch and must not trigger a
  // load; the real namespace self-syncs when the feature arrives.
  installObjectAdapter('domains', 'MiniTiendDomains', ['showDomainCenter', 'refreshDomainStatus', 'normalizeHostname', 'registrarGuide', 'stateCopy']);
  installObjectAdapter('design', 'StoreDesignThumbnails', ['createMarkup', 'getPreviewStore', 'mount']);
  root.DashboardFeatures = Object.freeze({
    FEATURE_DEFINITIONS,
    SECTION_FEATURES,
    activateSection,
    getState: getPublicState,
    invoke,
    isLoaded: name => getFeatureState(name).status === 'loaded',
    load: loadFeature,
    retry: name => loadFeature(name, {
      retry: true,
      container: activationContainers.get(name) || null
    })
  });
})(window);
