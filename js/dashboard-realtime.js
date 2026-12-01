// Dashboard Realtime Module — extracted from dashboard.js
// Manages Firestore real-time listeners and page visibility optimization.
// Depends on globals: productsListener, categoriesListener, storeListener, ordersListener,
//   products, categories, orders, currentStore, currentUser (from dashboard.js)
// Depends on functions: renderProducts (dashboard-products.js), renderCategories, populateCategorySelect (dashboard-categories.js),
//   updateDashboardStats, updateGuidanceSteps (dashboard.js), loadProductsManually (dashboard-products.js),
//   loadCategoriesManually (dashboard-categories.js), showNotification (toast.js)

function isDashboardFeatureReady(name) {
  return !window.DashboardFeatures || window.DashboardFeatures.isLoaded(name);
}

function isDashboardSectionActive(name) {
  return document.getElementById(`${name}-section`)?.classList.contains('active') === true;
}

// Realtime windows are bounded (audit W1-6): an unbounded onSnapshot re-read
// and re-rendered the whole collection on every write. The newest documents
// stay live; older history is loaded on demand by the paginated loaders.
const ORDERS_REALTIME_LIMIT = 200;
const PRODUCTS_REALTIME_LIMIT = 500;

// When the realtime window saturates, the catalog only shows the newest
// PRODUCTS_REALTIME_LIMIT products — say so instead of silently hiding rows.
function renderProductsTruncationNotice(truncated) {
  const grid = document.getElementById('products-grid');
  if (!grid || !grid.parentNode) return;
  const existing = document.getElementById('products-truncation-notice');
  if (!truncated) {
    existing?.remove();
    return;
  }
  const language = String(document.documentElement.lang || 'es').slice(0, 2);
  const copy = {
    es: `Mostrando los ${PRODUCTS_REALTIME_LIMIT} productos más recientes.`,
    en: `Showing the ${PRODUCTS_REALTIME_LIMIT} most recent products.`,
    pt: `Mostrando os ${PRODUCTS_REALTIME_LIMIT} produtos mais recentes.`
  }[language === 'en' || language === 'pt' ? language : 'es'];
  const notice = existing || document.createElement('p');
  notice.id = 'products-truncation-notice';
  notice.className = 'products-truncation-notice';
  notice.setAttribute('role', 'status');
  notice.textContent = copy;
  if (!existing) grid.parentNode.insertBefore(notice, grid);
}

// Merge one onSnapshot delta into the global orders list. Paginated history
// beyond the realtime window (loadOrders "Cargar Más" pages) is preserved:
// 'removed' only fires for deletions, never for an order merely sliding out
// of the newest-first window, and every added/modified doc is upserted by id.
function applyRealtimeOrderChanges(changes) {
  for (const change of changes) {
    const order = {
      id: change.doc.id,
      ...change.doc.data()
    };
    const index = orders.findIndex(existing => existing.id === order.id);
    if (change.type === 'removed') {
      if (index !== -1) orders.splice(index, 1);
      continue;
    }
    if (index === -1) orders.push(order);
    else orders[index] = order;
  }
  // Keep the merged list newest-first for the renderer and the stats.
  orders.sort((a, b) => {
    const dateA = a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
    const dateB = b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
    return dateB - dateA;
  });
}

// A failed listener must not be answered with an immediate same-query
// re-read: under a Firestore 429 that doubles quota pressure and the failure
// still renders as an empty state (the "429 UX lie", 2026-11 state audit).
// One retry after a backoff per section; the sections' own error states
// (with Reintentar) take over when the retry also fails.
const listenerRecoveryScheduled = new Map();
function scheduleListenerRecovery(section, recover) {
  if (listenerRecoveryScheduled.has(section)) return;
  listenerRecoveryScheduled.set(section, true);
  setTimeout(() => {
    listenerRecoveryScheduled.delete(section);
    try { recover(); } catch (error) {
      console.warn(`[realtime] ${section} recovery failed:`, error?.message);
    }
  }, 5000);
}

// Cleanup real-time listeners
function cleanupRealTimeListeners() {
  if (productsListener) {
    if (typeof productsListener === 'function') {
      productsListener();
    }
    productsListener = null;
  }

  if (categoriesListener) {
    if (typeof categoriesListener === 'function') {
      categoriesListener();
    }
    categoriesListener = null;
  }

  if (storeListener) {
    if (typeof storeListener === 'function') {
      storeListener();
    }
    storeListener = null;
  }

  if (ordersListener) {
    if (typeof ordersListener === 'function') {
      ordersListener();
    }
    ordersListener = null;
  }

  // Clear data arrays to prevent stale data
  products = [];
  categories = [];
  orders = [];
  if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();

  // BUG-012: Premature re-renders removed — new listeners will trigger renders when data arrives
}

// Setup real-time Firebase listeners
function setupRealTimeListeners() {
  if (!currentUser) return;
  // Clean up existing listeners before re-initializing
  cleanupRealTimeListeners();

  // Real-time products listener
  // Use storeId instead of userId to avoid index requirement
  if (!currentStore || !currentStore.id) {
    console.warn('No store found, cannot set up products listener');
    return;
  }

  // Show skeleton placeholders while waiting for first snapshot
  if (typeof showSkeleton === 'function') {
    showSkeleton('products-grid', 'products', 6);
    showSkeleton('categories-grid', 'categories', 6);
  }

  productsListener = firebase.firestore()
    .collection('products')
    .where('storeId', '==', currentStore.id)
    // Newest-first + limit uses the deployed products(storeId ASC, createdAt
    // DESC) composite (firestore.indexes.json); without orderBy a limit would
    // drop an arbitrary — not the oldest — slice of the catalog.
    .orderBy('createdAt', 'desc')
    .limit(PRODUCTS_REALTIME_LIMIT)
    .onSnapshot((snapshot) => {
      renderProductsTruncationNotice(snapshot.size >= PRODUCTS_REALTIME_LIMIT);
      // Load all products in the realtime window (initial load + updates)
      products = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          // Ensure categoryName is populated
          categoryName: data.categoryName || (data.categoryId ?
            categories.find(cat => cat.id === data.categoryId)?.name || 'Sin categoría' : 'Sin categoría')
        };
      });

      // Sort products by createdAt on the client side (newest first)
      products.sort((a, b) => {
        const dateA = a.createdAt ? (a.createdAt.toDate ? a.createdAt.toDate() : new Date(a.createdAt)) : new Date(0);
        const dateB = b.createdAt ? (b.createdAt.toDate ? b.createdAt.toDate() : new Date(b.createdAt)) : new Date(0);
        return dateB - dateA;
      });
      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
      // Keep data/stats current without pulling the product renderer into the
      // initial dashboard bundle. The active section renders after lazy load.
      if (isDashboardFeatureReady('products') && isDashboardSectionActive('products')) {
        window.renderProducts();
      }
      updateDashboardStats();
      updateGuidanceSteps();
    }, (error) => {
      console.error('Error in products listener:', error);
      scheduleListenerRecovery('products', () => {
        if (isDashboardFeatureReady('products') && isDashboardSectionActive('products')) {
          window.loadProductsManually();
        }
      });
    });

  // Real-time categories listener
  // Use storeId instead of userId to avoid index requirement
  if (!currentStore || !currentStore.id) {
    console.warn('No store found, cannot set up categories listener');
    return;
  }

  categoriesListener = firebase.firestore()
    .collection('categories')
    .where('storeId', '==', currentStore.id)
    .onSnapshot((snapshot) => {
      // Load all categories (initial load + updates)
      categories = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      // Sort categories by createdAt on the client side (newest first)
      categories.sort((a, b) => {
        const dateA = a.createdAt ? (a.createdAt.toDate ? a.createdAt.toDate() : new Date(a.createdAt)) : new Date(0);
        const dateB = b.createdAt ? (b.createdAt.toDate ? b.createdAt.toDate() : new Date(b.createdAt)) : new Date(0);
        return dateB - dateA;
      });
      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
      if (isDashboardFeatureReady('categories') && isDashboardSectionActive('categories')) {
        window.renderCategories();
        window.populateCategorySelect();
      }
      updateDashboardStats();
      updateGuidanceSteps();

      // Update product category names after categories are loaded
      if (products.length > 0) {
        products = products.map(product => ({
          ...product,
          categoryName: product.categoryId ?
            categories.find(cat => cat.id === product.categoryId)?.name || 'Sin categoría' : 'Sin categoría'
        }));
        if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
        if (isDashboardFeatureReady('products') && isDashboardSectionActive('products')) {
          window.renderProducts();
        }
      }
    }, (error) => {
      console.error('Error in categories listener:', error);
      scheduleListenerRecovery('categories', () => {
        if (isDashboardFeatureReady('categories') && isDashboardSectionActive('categories')) {
          window.loadCategoriesManually();
        }
      });
    });

  // Real-time store listener
  if (currentStore && currentStore.id) {
    const applyStoreSnapshot = (doc) => {
      if (!doc.exists) return;
      currentStore = { id: doc.id, ...doc.data() };
      const businessIndex = allBusinesses.findIndex(business => business.id === doc.id);
      if (businessIndex !== -1) allBusinesses[businessIndex] = currentStore;
      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
      populateStoreForm();
      updateStoreUrl();
      if (typeof window.updateBusinessSwitcher === 'function') window.updateBusinessSwitcher();
      if (typeof window.refreshStoreLifecycleUi === 'function') window.refreshStoreLifecycleUi(currentStore);
      // The plan is part of the store document. After a Stripe return the
      // webhook writes it seconds later: the Premium card must flip with it,
      // never keep saying "Plan gratuito" next to a payment that succeeded.
      // (js/dashboard-premium.js re-renders cheaply and only re-fetches its
      // agent cards when the store or the plan state actually changed.)
      if (typeof window.renderPremiumSection === 'function') window.renderPremiumSection();
    };
    storeListener = firebase.firestore()
      .collection('stores')
      .doc(currentStore.id)
      .onSnapshot(applyStoreSnapshot, (error) => {
        console.error('Error in store listener:', error);
        // This listener used to have no recovery at all: a dead listener left
        // the settings UI silently stale. One backoff re-read keeps it fresh.
        scheduleListenerRecovery('store', () => {
          const storeId = currentStore?.id;
          if (!storeId) return;
          firebase.firestore().collection('stores').doc(storeId).get()
            .then(applyStoreSnapshot)
            .catch(() => { /* The next snapshot or refresh covers it. */ });
        });
      });
  }

  // Real-time orders listener
  if (currentStore && currentStore.id && currentUser && currentUser.uid) {
    // The security rule requires `ownerId == request.auth.uid`, so the query
    // MUST include an equality filter on ownerId (every new/backfilled order
    // has it). We also narrow by storeId and bound the realtime window to the
    // newest ORDERS_REALTIME_LIMIT orders — same (ownerId, storeId, createdAt
    // DESC) composite index loadOrders() uses. Older history stays available
    // through loadOrders()'s cursor pagination and is merged, not clobbered,
    // by each snapshot (audit W1-6).
    const ordersQuery = firebase.firestore()
      .collection('orders')
      .where('ownerId', '==', currentUser.uid)
      .where('storeId', '==', currentStore.id)
      .orderBy('createdAt', 'desc')
      .limit(ORDERS_REALTIME_LIMIT);


// Order-arrival awareness: toast, browser notification and one GA4 event per
// new order. The first snapshot is a baseline so a reload never spams.
let knownOrderIds = null;

function announceNewOrders(orders) {
  const currentIds = new Set(orders.map(order => order.id));
  const previousIds = knownOrderIds;
  knownOrderIds = currentIds;
  if (!previousIds) return;

  orders.filter(order => !previousIds.has(order.id)).forEach(order => {
    try {
      window.showNotification?.('Nuevo pedido recibido. Revisa la sección de pedidos.', 'success');
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('MiniTiendAI', { body: 'Nuevo pedido recibido. ¡Revisa tu panel!' });
      }
      window.MiniTiendGrowth?.record('order_received', {
        store_id: currentStore?.id || '', order_id: order.id
      }, `order_received:${order.id}`);
    } catch (_) { /* notifications are best-effort */ }
  });
}

    ordersListener = ordersQuery.onSnapshot((snapshot) => {
      // Render via docChanges: only actual adds/updates/deletes touch the
      // list, so a write no longer re-reads and re-renders the whole
      // collection, and metadata-only snapshots re-render nothing.
      const changes = snapshot.docChanges();
      if (changes.length === 0) return;

      applyRealtimeOrderChanges(changes);
      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();

      announceNewOrders(orders);

      // Update UI if we're on the orders section
      const ordersSection = document.getElementById('orders-section');
      if (isDashboardFeatureReady('orders')) {
        if (ordersSection && ordersSection.classList.contains('active')) {
          window.renderOrders();
        }
        window.updateOrdersStats();
        window.renderCustomers?.();
      }
      updateDashboardStats();
    }, (error) => {
      console.error('Error in orders listener:', error);
      // The old fallback re-registered the exact same query (both are two
      // equality filters without orderBy), so it could only ever repeat the
      // failure while holding a second unbounded listener. The paginated
      // loadOrders() path owns recovery; the realtime listener stays
      // single-purpose.
      scheduleListenerRecovery('orders', () => {
        if (isDashboardFeatureReady('orders') && isDashboardSectionActive('orders')) {
          window.loadOrders();
        }
      });
    });
  }

  // Setup page visibility optimization
  setupPageVisibilityOptimization();
}

// loadCategoriesManually — moved to dashboard-categories.js

// Setup page visibility optimization
function setupPageVisibilityOptimization() {
  let isPageVisible = true;

  const onVisibilityChange = () => {
    if (document.hidden) {
      isPageVisible = false;
    } else {
      isPageVisible = true;
      setTimeout(() => {
        if (isPageVisible) updateDashboardStats();
      }, 500);
    }
  };

  const onFocus = () => {
    setTimeout(() => { updateDashboardStats(); }, 300);
  };

  if (window.trackListener) {
    window.trackListener(document, 'visibilitychange', onVisibilityChange);
    window.trackListener(window, 'focus', onFocus);
  } else {
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);
  }
}

window.cleanupRealTimeListeners = cleanupRealTimeListeners;
window.setupRealTimeListeners = setupRealTimeListeners;
window.setupPageVisibilityOptimization = setupPageVisibilityOptimization;
