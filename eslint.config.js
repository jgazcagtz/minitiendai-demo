import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';

function readonlyGlobals(names) {
  return Object.fromEntries(names.map((name) => [name, 'readonly']));
}

function writableGlobals(names) {
  return Object.fromEntries(names.map((name) => [name, 'writable']));
}

const browserGlobals = readonlyGlobals([
  'AbortController',
  'AOS',
  'Blob',
  'CustomEvent',
  'DOMPurify',
  'Event',
  'File',
  'FileReader',
  'Notification',
  'FormData',
  'HTMLElement',
  'Image',
  'ImportFeature',
  'IntersectionObserver',
  'Map',
  'MutationObserver',
  'Promise',
  'QRCode',
  'ResizeObserver',
  'Set',
  'Sortable',
  'Swiper',
  'TextDecoder',
  'TextEncoder',
  'URL',
  'URLSearchParams',
  'XLSX',
  'alert',
  'atob',
  'btoa',
  'cancelAnimationFrame',
  'clearInterval',
  'clearTimeout',
  'confirm',
  'console',
  'crypto',
  'db',
  'document',
  'fetch',
  'firebase',
  'getEventListeners',
  'globalThis',
  'history',
  'localStorage',
  'location',
  'module',
  'navigator',
  'paypal',
  'performance',
  'prompt',
  'queueMicrotask',
  'requestAnimationFrame',
  'self',
  'sessionStorage',
  'setInterval',
  'setTimeout',
  'structuredClone',
  'window'
]);

const projectGlobals = writableGlobals([
  'StoreCraftAI',
  'addNewItemAnimation',
  'addSuccessAnimation',
  'addUpdatedItemAnimation',
  'allBusinesses',
  'allLeads',
  'allStores',
  'allSupportMessages',
  'allUsers',
  'appliedCoupon',
  'applyTheme',
  'canCreateStore',
  'cart',
  'categories',
  'categoriesListener',
  'categoriesNav',
  'changeTutorialStep',
  'checkFirstTimeUser',
  'cleanupRealTimeListeners',
  'clearCart',
  'closeAllModals',
  'closeBusinessSwitcher',
  'closeCart',
  'closeCustomerInfoModal',
  'closeOrderConfirmModal',
  'closePaymentModal',
  'closeProductSheet',
  'copyStoreUrl',
  'copyToClipboard',
  'dashboardMoney',
  'couponDiscountAmount',
  'createOrderManually',
  'currentCategory',
  'currentEditingCategoryId',
  'currentEditingProductId',
  'currentPage',
  'currentStore',
  'currentUser',
  'customerInfo',
  'customerInfoModal',
  'deployStore',
  'downloadCSV',
  'emptyState',
  'escapeHtml',
  'exportOrdersToExcel',
  'finishTutorial',
  'focusSearch',
  'formatTimeAgo',
  'generateCSV',
  'generateOrderNumber',
  'getCurrentEditingCategoryId',
  'getEffectiveStoreData',
  'getFinalTotal',
  'getTemplateById',
  'getTemplatesByType',
  'handleBusinessCreation',
  'handleCustomerInfoSubmit',
  'handleGenerateStore',
  'handleImagePreview',
  'handleRegenerate',
  'hideLoadingScreen',
  'hideSkeletonLoading',
  'initPremiumFeatures',
  'initializeEmbeddedAIAssistant',
  'initializeImport',
  'loadCategories',
  'loadCategoriesManually',
  'loadDashboardReviews',
  'loadLeads',
  'loadMarketing',
  'loadOrders',
  'loadProducts',
  'loadProductsManually',
  'loadStoreData',
  'loadSupportMessages',
  'loadUserSupportMessages',
  'logAdminAction',
  'openCustomerInfoModal',
  'openImportModal',
  'openOrderConfirmModal',
  'openPaymentModal',
  'orderConfirmModal',
  'orderViaWhatsApp',
  'orders',
  'ordersListener',
  'paymentModal',
  'populateCategorySelect',
  'populateStoreForm',
  'previewGeneratedStore',
  'printSelectedOrders',
  'processConfirmedOrder',
  'products',
  'productsGrid',
  'productsListener',
  'renderCategories',
  'renderCategoriesNav',
  'renderCustomerOrderPreview',
  'renderLeads',
  'renderOrderItems',
  'renderOrders',
  'renderProducts',
  'renderStore',
  'renderSupportMessages',
  'renderUsers',
  'sanitizeHtml',
  'saveCategory',
  'saveGeneratedStore',
  'saveProduct',
  'selectBusiness',
  'selectedOrders',
  'selectedPaymentMethod',
  'selectedShippingMethod',
  'setStoreData',
  'setupMobileBottomNav',
  'setupOrderCreationListeners',
  'setupRealTimeListeners',
  'setupStickyNav',
  'shareProduct',
  'shippingCost',
  'showBulkStatusModal',
  'showBusinessCreationModal',
  'showCategoryModal',
  'showCreateOrderModal',
  'showError',
  'showLoadingButton',
  'showNotification',
  'showProductModal',
  'showSection',
  'showSignInLoading',
  'showSignOutLoading',
  'showSignUpLoading',
  'showSkeleton',
  'showSuccessButton',
  'showSupportModal',
  'showTutorial',
  'showTutorialStep',
  'skipTutorial',
  'startTutorial',
  'storeAddress',
  'storeDescription',
  'storeListener',
  'storeName',
  'submitOrderToServer',
  'toggleBusinessSwitcher',
  'updateBulkActionsBar',
  'updateDashboardStats',
  'updateGuidanceSteps',
  'updateOrderSummary',
  'updateOrdersStats',
  'updateProductsCount',
  'updateShippingDisplay',
  'updateStoreUrl',
  'uploadImage',
  'viewBusinessStore',
  'whatsappLink'
]);

const nodeGlobals = readonlyGlobals([
  'AbortController',
  'AbortSignal',
  'Buffer',
  'Headers',
  'Request',
  'Response',
  'TextDecoder',
  'TextEncoder',
  'URL',
  'URLSearchParams',
  '__dirname',
  '__filename',
  'clearImmediate',
  'clearInterval',
  'clearTimeout',
  'console',
  'crypto',
  'fetch',
  'globalThis',
  'process',
  'setImmediate',
  'setInterval',
  'setTimeout',
  'structuredClone'
]);

export default [
  {
    files: ['js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...browserGlobals,
        ...projectGlobals
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      // Browser files are loaded as ordered scripts and intentionally publish
      // globals for HTML handlers and sibling scripts.
      'no-unused-vars': 'off',
      'no-redeclare': 'off',
      'no-undef': 'warn'
    }
  },
  {
    files: ['js/i18n.js', 'js/i18n-content.js', 'js/affiliate-config.js', 'js/content-tools.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...browserGlobals,
        ...projectGlobals
      }
    }
  },
  {
    files: ['api/**/*.js', 'scripts/**/*.js', 'scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: nodeGlobals
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-undef': 'warn',
      'no-redeclare': 'warn'
    }
  },
  {
    // Root service worker (classic script, worker globals).
    files: ['sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...browserGlobals,
        ...readonlyGlobals(['caches', 'clients', 'registration', 'skipWaiting', 'Request', 'Response'])
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-undef': 'warn',
      'no-redeclare': 'warn'
    }
  },
  {
    // Vercel Edge middleware (ESM, Node/Edge runtime).
    files: ['middleware.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: nodeGlobals
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-undef': 'warn',
      'no-redeclare': 'warn'
    }
  },
  {
    // Unit tests (ESM, Node runtime + vitest globals).
    files: ['tests/**/*.test.js', 'tests/helpers/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...nodeGlobals,
        ...readonlyGlobals([
          'afterAll',
          'afterEach',
          'beforeAll',
          'beforeEach',
          'describe',
          'expect',
          'it',
          'vi',
          'suite',
          'test'
        ])
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-undef': 'warn',
      'no-redeclare': 'warn'
    }
  },
  prettierConfig
];
