// Admin Dashboard functionality for MiniTiendAI
// Handles super admin management of users, stores, payments, and orders

// escapeHtml — provided by utils.js (loaded before this script)

// Global variables
let currentUser = null;
let allUsers = [];
let allStores = [];
let allPayments = [];
let allProducts = [];
let allOrders = [];
let adminStats = null;
let adminStatsRequest = null;

// Pagination state (legacy client-side pagination kept for stores/payments)
let pagination = {
  users: { page: 1, perPage: 10 },
  stores: { page: 1, perPage: 10 },
  payments: { page: 1, perPage: 10 },
  orders: { page: 1, perPage: 10 }
};

// Firestore cursor-based pagination state
let usersPagination = {
  lastDoc: null,        // last document snapshot for startAfter cursor
  loading: false,
  hasMore: true,
  pageSize: 50
};

let ordersPagination = {
  lastDoc: null,
  loading: false,
  hasMore: true,
  pageSize: 25
};

let storesPagination = {
  lastDoc: null,
  loading: false,
  hasMore: true,
  pageSize: 50
};

let paymentsPagination = {
  lastDoc: null,
  loading: false,
  hasMore: true,
  pageSize: 50
};

// Products have no trustworthy client-set ordering field; paginate by document
// ID (auto-indexed, stable cursor). The page is large because products only
// feed the per-store count column in the stores table.
let productsPagination = {
  lastDoc: null,
  loading: false,
  hasMore: true,
  pageSize: 300
};

// Support messages
let allSupportMessages = [];

// Leads
let allLeads = [];

// ============================================
// ADMIN AUDIT LOGGING
// ============================================

/**
 * Log an admin action to the admin_audit_log Firestore collection.
 * @param {string} action - Action name (e.g. 'delete_user', 'delete_store', 'update_user')
 * @param {Object} details - Relevant IDs and context for the action
 */
async function logAdminAction(action, details) {
  try {
    const adminId = currentUser ? currentUser.uid : 'unknown';
    await firebase.firestore()
      .collection('admin_audit_log')
      .add({
        action: action,
        details: details || {},
        adminId: adminId,
        adminEmail: currentUser ? currentUser.email : 'unknown',
        timestamp: firebase.firestore.FieldValue.serverTimestamp()
      });
  } catch (error) {
    // Audit logging should never block the main action
    console.error('Error writing audit log:', error);
  }
}

window.logAdminAction = logAdminAction;

// Initialize admin dashboard
async function initializeAdminDashboard() {
  showLoadingState();

  firebase.auth().onAuthStateChanged(async (user) => {
    if (user) {
      currentUser = user;

      // Check if user is super admin
      const isSuperAdmin = await checkSuperAdminStatus(user);
      if (!isSuperAdmin) {
        showNotification('Acceso denegado. Solo super administradores pueden acceder a este panel.', 'error');
        setTimeout(() => {
          window.location.href = window.MiniTiendAIAppRouting?.dashboardUrl?.() || '/dashboard.html';
        }, 2000);
        return;
      }

      document.getElementById('user-email').textContent = user.email;

      try {
        await loadAllData();
        setupEventListeners();
        hideLoadingState();
      } catch (error) {
        console.error('Error during admin dashboard initialization:', error);
        hideLoadingState();
        showNotification('Error al cargar el panel de administración. Por favor recarga la página.', 'error');
      }
    } else {
      window.location.href = window.MiniTiendAIAppRouting?.marketingHomeUrl?.() || '/index.html';
    }
  });
}

// Check if user is super admin
async function checkSuperAdminStatus(user) {
  try {
    const token = await user.getIdTokenResult(true);
    return token.claims.admin === true;
  } catch (error) {
    console.error('Error checking super admin status:', error);
    return false;
  }
}

// Load all data
async function loadAllData() {
  try {
    await Promise.all([
      loadAllUsers(),
      loadAllStores(),
      loadAllPayments(),
      loadAllProducts(),
      loadAllOrders(),
      loadAdminStats(),
      loadSupportMessages(),
      loadLeads(),
      loadAdminSettings()
    ]);
    loadRecentActivity();
    hideLoadingState();
  } catch (error) {
    console.error('Error loading data:', error);
    showNotification('Error al cargar los datos. Por favor recarga la página.', 'error');
    hideLoadingState();
  }
}

// Load users with cursor-based pagination (page of 50)
async function loadAllUsers(reset = true) {
  if (usersPagination.loading) return;
  usersPagination.loading = true;

  try {
    if (reset) {
      allUsers = [];
      usersPagination.lastDoc = null;
      usersPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('users')
      .orderBy('createdAt', 'desc')
      .limit(usersPagination.pageSize);

    if (usersPagination.lastDoc) {
      query = query.startAfter(usersPagination.lastDoc);
    }

    const usersSnapshot = await query.get();

    const newUsers = usersSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    allUsers = allUsers.concat(newUsers);

    // Store the last document snapshot for cursor-based pagination
    if (usersSnapshot.docs.length > 0) {
      usersPagination.lastDoc = usersSnapshot.docs[usersSnapshot.docs.length - 1];
    }

    // If we got fewer than pageSize, there are no more pages
    usersPagination.hasMore = usersSnapshot.docs.length === usersPagination.pageSize;

    renderUsers();
    renderUsersLoadMoreButton();
  } catch (error) {
    console.error('Error loading users:', error);
    showNotification('Error al cargar usuarios.', 'error');
  } finally {
    usersPagination.loading = false;
  }
}

// Load next page of users (called by "Load More" button)
function loadMoreUsers() {
  if (usersPagination.hasMore && !usersPagination.loading) {
    loadAllUsers(false);
  }
}

// Render or update the "Load More" button for users
function renderUsersLoadMoreButton() {
  const tableContainer = document.querySelector('#users-section .data-table');
  if (!tableContainer) return;

  // Remove existing button if any
  let existingBtn = document.getElementById('users-load-more-container');
  if (existingBtn) existingBtn.remove();

  if (usersPagination.hasMore) {
    const container = document.createElement('div');
    container.id = 'users-load-more-container';
    container.style.cssText = 'text-align: center; padding: 20px;';
    container.innerHTML = `
      <button class="refresh-btn" data-action="loadMoreUsers" ${usersPagination.loading ? 'disabled' : ''}>
        <i class="fas fa-plus-circle"></i>
        Cargar Más Usuarios
      </button>
      <p style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 8px;">
        Mostrando ${allUsers.length} usuarios
      </p>
    `;
    tableContainer.parentNode.insertBefore(container, tableContainer.nextSibling);
  } else if (allUsers.length > 0) {
    const container = document.createElement('div');
    container.id = 'users-load-more-container';
    container.style.cssText = 'text-align: center; padding: 12px; color: var(--text-secondary); font-size: 0.85rem;';
    container.textContent = `Mostrando todos los ${allUsers.length} usuarios`;
    tableContainer.parentNode.insertBefore(container, tableContainer.nextSibling);
  }
}

window.loadMoreUsers = loadMoreUsers;

// Generic "Load More" footer for a paginated admin table (mirrors the users
// and orders buttons; resolved through the data-actions dispatcher).
function renderTableLoadMoreButton({ containerId, tableSelector, action, noun, itemsLength, hasMore, loading }) {
  const tableContainer = document.querySelector(tableSelector);
  if (!tableContainer) return;

  let existingBtn = document.getElementById(containerId);
  if (existingBtn) existingBtn.remove();

  if (hasMore || itemsLength > 0) {
    const container = document.createElement('div');
    container.id = containerId;
    if (hasMore) {
      container.style.cssText = 'text-align: center; padding: 20px;';
      container.innerHTML = `
        <button class="refresh-btn" data-action="${action}" ${loading ? 'disabled' : ''}>
          <i class="fas fa-plus-circle"></i>
          Cargar Más ${noun}
        </button>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 8px;">
          Mostrando ${itemsLength} ${noun.toLowerCase()}
        </p>
      `;
    } else {
      container.style.cssText = 'text-align: center; padding: 12px; color: var(--text-secondary); font-size: 0.85rem;';
      container.textContent = `Mostrando todos los ${itemsLength} ${noun.toLowerCase()}`;
    }
    tableContainer.parentNode.insertBefore(container, tableContainer.nextSibling);
  }
}

// Load stores with cursor-based pagination (page of 50)
async function loadAllStores(reset = true) {
  if (storesPagination.loading) return;
  storesPagination.loading = true;

  try {
    if (reset) {
      allStores = [];
      storesPagination.lastDoc = null;
      storesPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('stores')
      .orderBy('createdAt', 'desc')
      .limit(storesPagination.pageSize);

    if (storesPagination.lastDoc) {
      query = query.startAfter(storesPagination.lastDoc);
    }

    const storesSnapshot = await query.get();

    const newStores = storesSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    allStores = allStores.concat(newStores);

    if (storesSnapshot.docs.length > 0) {
      storesPagination.lastDoc = storesSnapshot.docs[storesSnapshot.docs.length - 1];
    }
    storesPagination.hasMore = storesSnapshot.docs.length === storesPagination.pageSize;

    renderStores();
    renderTableLoadMoreButton({
      containerId: 'stores-load-more-container',
      tableSelector: '#stores-section .data-table',
      action: 'loadMoreStores',
      noun: 'Tiendas',
      itemsLength: allStores.length,
      hasMore: storesPagination.hasMore,
      loading: storesPagination.loading
    });
  } catch (error) {
    console.error('Error loading stores:', error);
    showNotification('Error al cargar tiendas.', 'error');
  } finally {
    storesPagination.loading = false;
  }
}

function loadMoreStores() {
  if (storesPagination.hasMore && !storesPagination.loading) {
    loadAllStores(false);
  }
}
window.loadMoreStores = loadMoreStores;

// Load payments with cursor-based pagination (page of 50)
async function loadAllPayments(reset = true) {
  if (paymentsPagination.loading) return;
  paymentsPagination.loading = true;

  try {
    if (reset) {
      allPayments = [];
      paymentsPagination.lastDoc = null;
      paymentsPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('payments')
      .orderBy('completedAt', 'desc')
      .limit(paymentsPagination.pageSize);

    if (paymentsPagination.lastDoc) {
      query = query.startAfter(paymentsPagination.lastDoc);
    }

    const paymentsSnapshot = await query.get();

    const newPayments = paymentsSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    allPayments = allPayments.concat(newPayments);

    if (paymentsSnapshot.docs.length > 0) {
      paymentsPagination.lastDoc = paymentsSnapshot.docs[paymentsSnapshot.docs.length - 1];
    }
    paymentsPagination.hasMore = paymentsSnapshot.docs.length === paymentsPagination.pageSize;

    renderPayments();
    renderTableLoadMoreButton({
      containerId: 'payments-load-more-container',
      tableSelector: '#payments-section .data-table',
      action: 'loadMorePayments',
      noun: 'Pagos',
      itemsLength: allPayments.length,
      hasMore: paymentsPagination.hasMore,
      loading: paymentsPagination.loading
    });
  } catch (error) {
    console.error('Error loading payments:', error);
    showNotification('Error al cargar pagos.', 'error');
  } finally {
    paymentsPagination.loading = false;
  }
}

function loadMorePayments() {
  if (paymentsPagination.hasMore && !paymentsPagination.loading) {
    loadAllPayments(false);
  }
}
window.loadMorePayments = loadMorePayments;

// Load products page by page (document-ID cursor). Products only feed the
// stores table count column, so the marker below shows "+" while more
// product pages remain unloaded.
async function loadAllProducts(reset = true) {
  if (productsPagination.loading) return;
  productsPagination.loading = true;

  try {
    if (reset) {
      allProducts = [];
      productsPagination.lastDoc = null;
      productsPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('products')
      .orderBy(firebase.firestore.FieldPath.documentId())
      .limit(productsPagination.pageSize);

    if (productsPagination.lastDoc) {
      query = query.startAfter(productsPagination.lastDoc);
    }

    const productsSnapshot = await query.get();

    const newProducts = productsSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    allProducts = allProducts.concat(newProducts);

    if (productsSnapshot.docs.length > 0) {
      productsPagination.lastDoc = productsSnapshot.docs[productsSnapshot.docs.length - 1];
    }
    productsPagination.hasMore = productsSnapshot.docs.length === productsPagination.pageSize;

    renderStores();
  } catch (error) {
    console.error('Error loading products:', error);
  } finally {
    productsPagination.loading = false;
  }
}

function loadMoreProducts() {
  if (productsPagination.hasMore && !productsPagination.loading) {
    loadAllProducts(false);
  }
}
window.loadMoreProducts = loadMoreProducts;

// Load orders with cursor-based pagination (page of 25)
async function loadAllOrders(reset = true) {
  if (ordersPagination.loading) return;
  ordersPagination.loading = true;

  try {
    if (reset) {
      allOrders = [];
      ordersPagination.lastDoc = null;
      ordersPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('orders')
      .orderBy('createdAt', 'desc')
      .limit(ordersPagination.pageSize);

    if (ordersPagination.lastDoc) {
      query = query.startAfter(ordersPagination.lastDoc);
    }

    const ordersSnapshot = await query.get();

    const newOrders = ordersSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    allOrders = allOrders.concat(newOrders);

    // Store the last document snapshot for cursor-based pagination
    if (ordersSnapshot.docs.length > 0) {
      ordersPagination.lastDoc = ordersSnapshot.docs[ordersSnapshot.docs.length - 1];
    }

    // If we got fewer than pageSize, there are no more pages
    ordersPagination.hasMore = ordersSnapshot.docs.length === ordersPagination.pageSize;

    renderOrders();
    renderOrdersLoadMoreButton();

    // Set up a real-time listener for NEW orders (only on first load)
    if (reset) {
      setupAdminOrdersRealtimeListener();
    }
  } catch (error) {
    console.error('Error loading orders:', error);
  } finally {
    ordersPagination.loading = false;
  }
}

// Load next page of orders (called by "Load More" button)
function loadMoreOrders() {
  if (ordersPagination.hasMore && !ordersPagination.loading) {
    loadAllOrders(false);
  }
}

// Render or update the "Load More" button for orders
function renderOrdersLoadMoreButton() {
  const tableContainer = document.querySelector('#orders-section .data-table');
  if (!tableContainer) return;

  // Remove existing button if any
  let existingBtn = document.getElementById('orders-load-more-container');
  if (existingBtn) existingBtn.remove();

  if (ordersPagination.hasMore) {
    const container = document.createElement('div');
    container.id = 'orders-load-more-container';
    container.style.cssText = 'text-align: center; padding: 20px;';
    container.innerHTML = `
      <button class="refresh-btn" data-action="loadMoreOrders" ${ordersPagination.loading ? 'disabled' : ''}>
        <i class="fas fa-plus-circle"></i>
        Cargar Más Pedidos
      </button>
      <p style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 8px;">
        Mostrando ${allOrders.length} pedidos
      </p>
    `;
    tableContainer.parentNode.insertBefore(container, tableContainer.nextSibling);
  } else if (allOrders.length > 0) {
    const container = document.createElement('div');
    container.id = 'orders-load-more-container';
    container.style.cssText = 'text-align: center; padding: 12px; color: var(--text-secondary); font-size: 0.85rem;';
    container.textContent = `Mostrando todos los ${allOrders.length} pedidos`;
    tableContainer.parentNode.insertBefore(container, tableContainer.nextSibling);
  }
}

// Real-time listener for new admin orders (listens only for the newest order)
let adminOrdersUnsubscribe = null;

function setupAdminOrdersRealtimeListener() {
  // Clean up any existing listener
  if (adminOrdersUnsubscribe) {
    adminOrdersUnsubscribe();
    adminOrdersUnsubscribe = null;
  }

  // Listen to the most recent order to detect new ones
  adminOrdersUnsubscribe = firebase.firestore()
    .collection('orders')
    .orderBy('createdAt', 'desc')
    .limit(1)
    .onSnapshot((snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const newOrder = { id: change.doc.id, ...change.doc.data() };
          // Only add if not already in our list
          if (!allOrders.find(o => o.id === newOrder.id)) {
            allOrders.unshift(newOrder);
            renderOrders();
            renderOrdersLoadMoreButton();
            loadAdminStats({ notify: false });
          }
        }
      });
    }, (error) => {
      console.error('Admin orders real-time listener error:', error);
    });
}

window.loadMoreOrders = loadMoreOrders;

function finiteMetric(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function setMetricText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function formatMetricCount(value) {
  const number = finiteMetric(value);
  return number === null ? 'N/D' : Math.round(number).toLocaleString('es-MX');
}

function formatMetricPercent(value) {
  const number = finiteMetric(value);
  return number === null ? 'N/D' : `${number.toFixed(1)}%`;
}

function renderWeeklyTrend(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  const number = finiteMetric(value);
  const label = element.querySelector('span');
  if (label) label.textContent = number === null ? 'No disponible' : `+${Math.round(number)} esta semana`;
  element.classList.toggle('up', number !== null);
}

async function loadAdminStats({ notify = true } = {}) {
  if (!currentUser) return null;
  if (adminStatsRequest) return adminStatsRequest;

  adminStatsRequest = (async () => {
    try {
      const token = await currentUser.getIdToken();
      const response = await fetch('/api/admin/stats', {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`
        }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false || !payload.stats) {
        const error = new Error(payload.error?.message || 'No se pudieron cargar las estadisticas.');
        error.code = payload.error?.code || 'admin_stats_failed';
        error.requestId = payload.requestId || null;
        throw error;
      }

      adminStats = payload.stats;
      updateOverviewStats(adminStats);
      updateAnalytics(adminStats);
      return adminStats;
    } catch (error) {
      console.error('Error loading exact admin stats:', {
        code: error.code,
        requestId: error.requestId,
        message: error.message
      });
      if (!adminStats) {
        updateOverviewStats(null);
        updateAnalytics(null);
      }
      if (notify) {
        showNotification('No se pudieron cargar las estadisticas exactas. Intenta de nuevo.', 'error');
      }
      return null;
    } finally {
      adminStatsRequest = null;
    }
  })();

  return adminStatsRequest;
}

// Update overview stats only from the protected aggregate response. Paginated
// table arrays are intentionally never used as KPI fallbacks.
function updateOverviewStats(stats = adminStats) {
  const totals = stats?.totals || {};
  const trends = stats?.trends || {};
  setMetricText('total-users', formatMetricCount(totals.users));
  setMetricText('total-stores', formatMetricCount(totals.stores));
  setMetricText('total-products', formatMetricCount(totals.products));
  setMetricText('total-orders', formatMetricCount(totals.orders));
  setMetricText('total-payments', formatMetricCount(totals.completedPayments));

  const revenue = finiteMetric(totals.revenue);
  setMetricText(
    'total-revenue',
    revenue === null
      ? 'N/D'
      : `$${revenue.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  );
  renderWeeklyTrend('users-trend', trends.newUsersThisWeek);
  renderWeeklyTrend('stores-trend', trends.newStoresThisWeek);
}

function updateAnalytics(stats = adminStats) {
  const analytics = stats?.analytics || {};
  setMetricText('conversion-rate', formatMetricPercent(analytics.conversionRate));
  setMetricText('deployed-stores', formatMetricCount(analytics.deployedStores));
  setMetricText('ai-usage', formatMetricPercent(analytics.aiUsage));
  setMetricText('new-registrations', formatMetricCount(analytics.newRegistrations));
  updateNotificationHealth(stats?.notifications);
}

// Read-only observability for the notification channels: failures are
// recorded by every sender (telegram/push/email) but were never surfaced
// anywhere (2026-11 audit). Card shows the 7-day count with a per-type
// breakdown line.
function updateNotificationHealth(notifications) {
  const failures = notifications?.failuresLast7d || {};
  const total = Number.isFinite(notifications?.failuresTotal) ? notifications.failuresTotal
    : Object.values(failures).reduce((sum, value) => sum + value, 0);
  setMetricText('notification-failures', formatMetricCount(total));
  const detail = document.getElementById('notification-failures-detail');
  if (detail) {
    const breakdown = Object.entries(failures)
      .sort(([, a], [, b]) => b - a)
      .map(([type, count]) => `${type}: ${count}`)
      .join(' · ');
    detail.textContent = total > 0 && breakdown ? breakdown : 'Sin fallos registrados';
  }
}

// Load recent activity
function loadRecentActivity() {
  const activityContainer = document.getElementById('recent-activity');

  // Combine and sort activities
  const activities = [];

  // Add recent users
  allUsers.slice(0, 5).forEach(user => {
    const createdAt = user.createdAt?.toDate ? user.createdAt.toDate() : new Date(user.createdAt);
    activities.push({
      type: 'user',
      title: `Nuevo usuario registrado: ${user.email}`,
      time: createdAt,
      icon: 'fa-user-plus'
    });
  });

  // Add recent payments
  allPayments.slice(0, 5).forEach(payment => {
    const completedAt = payment.completedAt?.toDate ? payment.completedAt.toDate() : new Date(payment.completedAt);
    const userEmail = allUsers.find(u => u.id === payment.userId)?.email || 'Usuario desconocido';
    activities.push({
      type: 'payment',
      title: `Pago de $${payment.amount} ${payment.currency || 'USD'} - ${userEmail}`,
      time: completedAt,
      icon: 'fa-credit-card'
    });
  });

  // Add recent stores
  allStores.slice(0, 5).forEach(store => {
    const createdAt = store.createdAt?.toDate ? store.createdAt.toDate() : new Date(store.createdAt);
    activities.push({
      type: 'store',
      title: `Nueva tienda creada: ${store.name}`,
      time: createdAt,
      icon: 'fa-store'
    });
  });

  // Sort by time
  activities.sort((a, b) => b.time - a.time);

  // Render activities
  if (activities.length === 0) {
    activityContainer.innerHTML = '<p style="color: var(--text-secondary); text-align: center; padding: 20px;">No hay actividad reciente</p>';
    return;
  }

  activityContainer.innerHTML = activities.slice(0, 10).map(activity => `
    <div class="activity-item">
      <div class="activity-icon ${activity.type}">
        <i class="fas ${activity.icon}"></i>
      </div>
      <div class="activity-content">
        <div class="activity-title">${escapeHtml(activity.title)}</div>
        <div class="activity-time">${formatTimeAgo(activity.time)}</div>
      </div>
    </div>
  `).join('');
}

// formatTimeAgo — provided by utils.js

// renderUsers — moved to admin-users.js

// Render stores
function renderStores(searchTerm = '', filter = 'all') {
  const tbody = document.getElementById('stores-table-body');
  if (!tbody) return;

  let filteredStores = allStores;

  // Apply search
  if (searchTerm) {
    filteredStores = filteredStores.filter(store =>
      store.name && store.name.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }

  // Apply filter
  if (filter === 'store') {
    filteredStores = filteredStores.filter(store => (store.storeType || 'store') === 'store');
  } else if (filter === 'menu') {
    filteredStores = filteredStores.filter(store => store.storeType === 'menu');
  } else if (filter === 'deployed') {
    filteredStores = filteredStores.filter(store => store.deployed === true);
  }

  if (filteredStores.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 40px;">No se encontraron tiendas</td></tr>';
    return;
  }

  tbody.innerHTML = filteredStores.map(store => {
    const createdAt = store.createdAt ? (store.createdAt.toDate ? store.createdAt.toDate() : new Date(store.createdAt)) : new Date();
    const userEmail = allUsers.find(u => u.id === store.userId)?.email || 'N/A';
    const storeType = store.storeType || 'store';
    const storeTypeText = storeType === 'menu' ? 'Menú Digital' : 'Tienda';
    const productCount = allProducts.filter(p => p.storeId === store.id).length;
    // "+" while product pages remain unloaded: relative counts stay honest.
    const productCountText = `${productCount}${productsPagination.hasMore ? '+' : ''}`;

    return `
      <tr>
        <td>
          <strong>${escapeHtml(store.name || 'N/A')}</strong>
          ${(window.StorePublication?.isStorePublished?.(store) ?? (store.deployed === true))
    ? '<span class="payment-status status-paid" style="margin-left: 8px; font-size: 0.7rem;">Publicada</span>' : ''}
        </td>
        <td>
          <span class="store-badge ${storeType}">
            <i class="fas fa-${storeType === 'menu' ? 'utensils' : 'store'}"></i>
            ${storeTypeText}
          </span>
        </td>
        <td>${escapeHtml(userEmail)}</td>
        <td>${productCountText}</td>
        <td>${createdAt.toLocaleDateString('es-ES')}</td>
        <td>
          <a href="/store.html?id=${store.id}" target="_blank" class="action-btn btn-view">
            <i class="fas fa-external-link-alt"></i> Ver
          </a>
        </td>
      </tr>
    `;
  }).join('');
}

// ── Order store labels ────────────────────────────────────────────────────
// Orders are accounting records and outlive their store, and allStores is
// only the paginated admin table — so a storeId can be missing for two very
// different reasons: the store exists but was not loaded yet, or the store
// was permanently deleted. Unknown ids resolve once against Firestore (store
// docs are readable by super admins, and a deleted store simply returns
// exists:false); a confirmed-missing store renders as "Tienda eliminada"
// instead of a raw id. Resolution failures never claim a deletion.
const DELETED_STORE_LABEL = 'Tienda eliminada';
const orderStoreLabelCache = new Map(); // storeId → { state: 'known'|'deleted'|'pending', name }
let lastOrdersRenderArgs = { searchTerm: '', filter: 'all' };

function resolveOrderStoreLabel(storeId) {
  if (!storeId) return 'N/A';
  const cached = orderStoreLabelCache.get(storeId);
  if (cached?.state === 'deleted') return DELETED_STORE_LABEL;
  if (cached?.state === 'known') return cached.name || 'N/A';
  if (cached?.state === 'pending') return 'N/A';

  const loaded = allStores.find(s => s.id === storeId);
  if (loaded) {
    const name = String(loaded.name || loaded.storeName || '').trim();
    if (name) {
      orderStoreLabelCache.set(storeId, { state: 'known', name });
      return name;
    }
  }

  orderStoreLabelCache.set(storeId, { state: 'pending' });
  firebase.firestore().collection('stores').doc(storeId).get().then(snapshot => {
    const data = snapshot.exists ? (snapshot.data() || {}) : null;
    const name = data ? String(data.name || data.storeName || '').trim() : '';
    orderStoreLabelCache.set(storeId, name ? { state: 'known', name } : { state: 'deleted' });
    // Refresh the visible rows with the resolved label; the cache makes the
    // second pass terminal, so this can never loop.
    if (allOrders.some(order => order.storeId === storeId)) {
      renderOrders(lastOrdersRenderArgs.searchTerm, lastOrdersRenderArgs.filter);
    }
  }).catch(() => {
    // Permission or network failures must not render "Tienda eliminada":
    // drop the pending entry so the next render retries the lookup.
    orderStoreLabelCache.delete(storeId);
  });
  return 'N/A';
}

// Render orders
function renderOrders(searchTerm = '', filter = 'all') {
  const tbody = document.getElementById('orders-table-body');
  if (!tbody) return;
  lastOrdersRenderArgs = { searchTerm, filter };

  let filteredOrders = allOrders;

  // Apply search
  if (searchTerm) {
    filteredOrders = filteredOrders.filter(order =>
      (order.id && order.id.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (order.customerName && order.customerName.toLowerCase().includes(searchTerm.toLowerCase()))
    );
  }

  // Apply filter
  if (filter !== 'all') {
    filteredOrders = filteredOrders.filter(order => order.status === filter);
  }

  if (filteredOrders.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 40px;">No se encontraron pedidos</td></tr>';
    return;
  }

  tbody.innerHTML = filteredOrders.map(order => {
    const createdAt = order.createdAt ? (order.createdAt.toDate ? order.createdAt.toDate() : new Date(order.createdAt)) : new Date();
    const storeName = resolveOrderStoreLabel(order.storeId);
    // Derived from js/state-machines.js; delivered is terminal like completed.
    const statusClass = order.status === 'completed' || order.status === 'delivered' ? 'status-completed' :
      order.status === 'pending' ? 'status-pending' :
        order.status === 'cancelled' ? 'status-failed' : 'status-pending';
    const statusText = window.MiniTiendAIStateMachines
      ? window.MiniTiendAIStateMachines.orderStatusFallbackLabel(order.status, 'es')
      : order.status === 'completed' ? 'Completado' :
        order.status === 'delivered' ? 'Entregado' :
          order.status === 'pending' ? 'Pendiente' :
            order.status === 'processing' ? 'En Proceso' :
              order.status === 'cancelled' ? 'Cancelado' : order.status;

    return `
      <tr>
        <td><code style="background: #f0f0f0; padding: 4px 8px; border-radius: 4px;">${order.id.substring(0, 8)}...</code></td>
        <td>${escapeHtml(order.customerName || 'N/A')}</td>
        <td>${escapeHtml(storeName)}</td>
        <td><strong>$${(order.total || 0).toFixed(2)}</strong></td>
        <td><span class="payment-status ${statusClass}">${statusText}</span></td>
        <td>${createdAt.toLocaleDateString('es-ES')}</td>
        <td>
          <button class="action-btn btn-view" data-action="viewOrderDetails" data-arg1="${order.id}">
            <i class="fas fa-eye"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

// Render payments
function renderPayments(searchTerm = '', filter = 'all') {
  const tbody = document.getElementById('payments-table-body');
  if (!tbody) return;

  let filteredPayments = allPayments;

  // Apply search
  if (searchTerm) {
    filteredPayments = filteredPayments.filter(payment =>
      (payment.paymentId && payment.paymentId.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (payment.userId && payment.userId.toLowerCase().includes(searchTerm.toLowerCase()))
    );
  }

  // Apply filter
  if (filter !== 'all') {
    filteredPayments = filteredPayments.filter(payment => payment.status === filter);
  }

  if (filteredPayments.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 40px;">No se encontraron pagos</td></tr>';
    return;
  }

  tbody.innerHTML = filteredPayments.map(payment => {
    const userEmail = allUsers.find(u => u.id === payment.userId)?.email || payment.userId || 'N/A';
    const completedAt = payment.completedAt ? (payment.completedAt.toDate ? payment.completedAt.toDate() : new Date(payment.completedAt)) : new Date();
    const statusClass = payment.status === 'completed' ? 'status-completed' :
      payment.status === 'pending' ? 'status-pending' : 'status-failed';

    return `
      <tr>
        <td><code style="background: #f0f0f0; padding: 4px 8px; border-radius: 4px;">${payment.paymentId || payment.id || 'N/A'}</code></td>
        <td>${escapeHtml(userEmail)}</td>
        <td><strong>$${payment.amount || '0.00'} ${payment.currency || 'MXN'}</strong></td>
        <td>${payment.type || 'N/A'}</td>
        <td><span class="payment-status ${statusClass}">${payment.status || 'N/A'}</span></td>
        <td>${completedAt.toLocaleDateString('es-ES')}</td>
        <td>
          <button class="action-btn btn-view" data-action="viewPaymentDetails" data-arg1="${payment.id}">
            <i class="fas fa-eye"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

// togglePaymentAccess — moved to admin-users.js
// toggleAIAccess — moved to admin-users.js

// exportUsers — moved to admin-users.js

function exportStores() {
  const csv = generateCSV(allStores.map(s => ({
    Nombre: s.name,
    Tipo: s.storeType === 'menu' ? 'Menú Digital' : 'Tienda',
    Email: s.email,
    Publicada: s.deployed ? 'Sí' : 'No',
    'Fecha Creación': s.createdAt?.toDate ? s.createdAt.toDate().toISOString() : ''
  })));
  downloadCSV(csv, 'tiendas_minitiendai.csv');
  showNotification('Tiendas exportadas correctamente.', 'success');
}

function exportOrders() {
  const csv = generateCSV(allOrders.map(o => ({
    ID: o.id,
    Cliente: o.customerName,
    Total: o.total,
    Estado: o.status,
    'Fecha': o.createdAt?.toDate ? o.createdAt.toDate().toISOString() : ''
  })));
  downloadCSV(csv, 'pedidos_minitiendai.csv');
  showNotification('Pedidos exportados correctamente.', 'success');
}

function exportPayments() {
  const csv = generateCSV(allPayments.map(p => ({
    ID: p.paymentId || p.id,
    Monto: p.amount,
    Moneda: p.currency || 'MXN',
    Tipo: p.type,
    Estado: p.status,
    'Fecha': p.completedAt?.toDate ? p.completedAt.toDate().toISOString() : ''
  })));
  downloadCSV(csv, 'pagos_minitiendai.csv');
  showNotification('Pagos exportados correctamente.', 'success');
}

function csvSafeValue(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function generateCSV(data) {
  if (data.length === 0) return '';
  const headers = Object.keys(data[0]);
  const rows = data.map(row => headers.map(h => csvSafeValue(row[h])).join(','));
  return [headers.map(h => csvSafeValue(h)).join(','), ...rows].join('\n');
}

function downloadCSV(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
}

// View order details — modal instead of alert()
function viewOrderDetails(orderId) {
  const order = allOrders.find(o => o.id === orderId);
  if (!order) return;

  const storeName = resolveOrderStoreLabel(order.storeId);
  const itemsList = (order.items || []).map(item =>
    `<li>${escapeHtml(item.name || 'Producto')} × ${item.quantity || 1} — $${(item.price || 0).toFixed(2)}</li>`
  ).join('');

  showDetailModal('Detalle del Pedido', `
    <p><strong>ID:</strong> ${escapeHtml(orderId)}</p>
    <p><strong>Cliente:</strong> ${escapeHtml(order.customerName || 'N/A')}</p>
    <p><strong>Tienda:</strong> ${escapeHtml(storeName)}</p>
    <p><strong>Total:</strong> $${(order.total || 0).toFixed(2)}</p>
    <p><strong>Estado:</strong> ${escapeHtml(order.status || 'N/A')}</p>
    <p><strong>Items (${order.items?.length || 0}):</strong></p>
    <ul style="margin-top: 4px;">${itemsList || '<li>Sin items</li>'}</ul>
  `);
}

// View payment details — modal instead of alert()
function viewPaymentDetails(paymentId) {
  const payment = allPayments.find(p => p.id === paymentId);
  if (!payment) return;

  const user = allUsers.find(u => u.id === payment.userId);

  showDetailModal('Detalle del Pago', `
    <p><strong>ID:</strong> ${escapeHtml(payment.paymentId || payment.id)}</p>
    <p><strong>Usuario:</strong> ${escapeHtml(user?.email || 'N/A')}</p>
    <p><strong>Monto:</strong> $${escapeHtml(String(payment.amount || '0.00'))} ${escapeHtml(payment.currency || 'MXN')}</p>
    <p><strong>Tipo:</strong> ${escapeHtml(payment.type || 'N/A')}</p>
    <p><strong>Estado:</strong> ${escapeHtml(payment.status || 'N/A')}</p>
  `);
}

// Generic detail modal for order/payment views
function showDetailModal(title, bodyHtml) {
  // Remove existing modal if any
  const old = document.getElementById('admin-detail-modal');
  if (old) old.remove();

  const modal = document.createElement('div');
  modal.id = 'admin-detail-modal';
  modal.className = 'modal hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'admin-detail-modal-title');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 480px;">
      <div class="modal-header">
        <h2 id="admin-detail-modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="close-modal" data-admin-detail-close aria-label="Cerrar">&times;</button>
      </div>
      <div class="modal-body" style="font-size: 0.95rem; line-height: 1.6;">${bodyHtml}</div>
    </div>
  `;
  document.body.appendChild(modal);

  // Shared lifecycle keeps dark-mode surfaces, scroll lock and focus handling
  // identical to every other dashboard dialog.
  const closeAndRemove = () => {
    if (typeof window.closeModal === 'function') window.closeModal(modal);
    else modal.classList.add('hidden');
    modal.remove();
  };
  modal.querySelector('[data-admin-detail-close]').addEventListener('click', closeAndRemove);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeAndRemove(); });
  if (typeof window.openModal === 'function') window.openModal(modal, { initialFocus: '.close-modal' });
}

// Load admin settings from Firestore and populate the form
async function loadAdminSettings() {
  try {
    const doc = await firebase.firestore()
      .collection('admin_settings')
      .doc('notifications')
      .get();

    if (doc.exists) {
      const data = doc.data();
      const emailField = document.getElementById('admin-email');
      const newUsersCheckbox = document.getElementById('email-new-users');
      const newPaymentsCheckbox = document.getElementById('email-new-payments');

      if (emailField && data.adminEmail) emailField.value = data.adminEmail;
      if (newUsersCheckbox) newUsersCheckbox.checked = data.notifyNewUsers !== false;
      if (newPaymentsCheckbox) newPaymentsCheckbox.checked = data.notifyNewPayments !== false;
    }
  } catch (error) {
    console.error('Error loading admin settings:', error);
  }
}

// Save admin settings
async function saveAdminSettings() {
  const adminEmail = document.getElementById('admin-email').value;
  const emailNewUsers = document.getElementById('email-new-users').checked;
  const emailNewPayments = document.getElementById('email-new-payments').checked;

  try {
    await firebase.firestore()
      .collection('admin_settings')
      .doc('notifications')
      .set({
        adminEmail: adminEmail,
        notifyNewUsers: emailNewUsers,
        notifyNewPayments: emailNewPayments,
        updatedAt: new Date()
      }, { merge: true });

    // Audit log
    await logAdminAction('update_settings', {
      section: 'notifications',
      notifyNewUsers: emailNewUsers,
      notifyNewPayments: emailNewPayments
    });

    showNotification('Configuración guardada correctamente.', 'success');
  } catch (error) {
    console.error('Error saving admin settings:', error);
    showNotification('Error al guardar la configuración.', 'error');
  }
}

// Make functions available globally
window.exportStores = exportStores;
window.exportOrders = exportOrders;
window.exportPayments = exportPayments;
window.viewOrderDetails = viewOrderDetails;
window.viewPaymentDetails = viewPaymentDetails;
window.saveAdminSettings = saveAdminSettings;
window.loadAdminSettings = loadAdminSettings;
window.loadAdminStats = loadAdminStats;

// Setup event listeners
function setupEventListeners() {
  // Navigation
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const section = link.getAttribute('data-section');
      showSection(section);
      if (section === 'overview' || section === 'analytics') {
        loadAdminStats({ notify: false });
      }
    });
  });

  // Mobile menu toggle
  const menuToggle = document.getElementById('menu-toggle');
  const sidebar = document.getElementById('sidebar');
  const closeSidebar = document.getElementById('close-sidebar');

  if (menuToggle) {
    menuToggle.addEventListener('click', () => {
      sidebar.classList.add('open');
    });
  }

  if (closeSidebar) {
    closeSidebar.addEventListener('click', () => {
      sidebar.classList.remove('open');
    });
  }

  // Logout button
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', logout);
  }

  // Search boxes
  const userSearch = document.getElementById('user-search');
  const userFilter = document.getElementById('user-filter');
  if (userSearch) {
    userSearch.addEventListener('input', (e) => {
      renderUsers(e.target.value, userFilter?.value || 'all');
    });
  }
  if (userFilter) {
    userFilter.addEventListener('change', (e) => {
      renderUsers(userSearch?.value || '', e.target.value);
    });
  }

  const storeSearch = document.getElementById('store-search');
  const storeFilter = document.getElementById('store-filter');
  if (storeSearch) {
    storeSearch.addEventListener('input', (e) => {
      renderStores(e.target.value, storeFilter?.value || 'all');
    });
  }
  if (storeFilter) {
    storeFilter.addEventListener('change', (e) => {
      renderStores(storeSearch?.value || '', e.target.value);
    });
  }

  const orderSearch = document.getElementById('order-search');
  const orderFilter = document.getElementById('order-filter');
  if (orderSearch) {
    orderSearch.addEventListener('input', (e) => {
      renderOrders(e.target.value, orderFilter?.value || 'all');
    });
  }
  if (orderFilter) {
    orderFilter.addEventListener('change', (e) => {
      renderOrders(orderSearch?.value || '', e.target.value);
    });
  }

  const paymentSearch = document.getElementById('payment-search');
  const paymentFilter = document.getElementById('payment-filter');
  if (paymentSearch) {
    paymentSearch.addEventListener('input', (e) => {
      renderPayments(e.target.value, paymentFilter?.value || 'all');
    });
  }
  if (paymentFilter) {
    paymentFilter.addEventListener('change', (e) => {
      renderPayments(paymentSearch?.value || '', e.target.value);
    });
  }

  // Support search and filter
  const supportSearch = document.getElementById('support-search');
  const supportFilter = document.getElementById('support-filter');
  if (supportSearch) {
    supportSearch.addEventListener('input', (e) => {
      renderSupportMessages(e.target.value, supportFilter?.value || 'all');
    });
  }
  if (supportFilter) {
    supportFilter.addEventListener('change', (e) => {
      renderSupportMessages(supportSearch?.value || '', e.target.value);
    });
  }

  // Leads search and filter
  const leadsSearch = document.getElementById('leads-search');
  const leadsFilter = document.getElementById('leads-filter');
  if (leadsSearch) {
    leadsSearch.addEventListener('input', (e) => {
      renderLeads(e.target.value, leadsFilter?.value || 'all');
    });
  }
  if (leadsFilter) {
    leadsFilter.addEventListener('change', (e) => {
      renderLeads(leadsSearch?.value || '', e.target.value);
    });
  }
}

// Show section
function showSection(sectionName) {
  // Hide all sections
  document.querySelectorAll('.content-section').forEach(section => {
    section.classList.remove('active');
  });

  // Remove active class from all nav links
  document.querySelectorAll('.nav-link').forEach(link => {
    link.classList.remove('active');
  });

  // Show selected section
  const selectedSection = document.getElementById(`${sectionName}-section`);
  if (selectedSection) {
    selectedSection.classList.add('active');
  }

  // Reload settings if navigating to settings section
  if (sectionName === 'settings') {
    loadAdminSettings();
  }

  // Add active class to nav link
  const activeLink = document.querySelector(`[data-section="${sectionName}"]`);
  if (activeLink) {
    activeLink.classList.add('active');
  }
}

// Show loading state
function showLoadingState() {
  const loadingDiv = document.getElementById('initial-loading');
  if (loadingDiv) {
    loadingDiv.style.display = 'flex';
  }
}

// Hide loading state
function hideLoadingState() {
  const loadingDiv = document.getElementById('initial-loading');
  if (loadingDiv) {
    loadingDiv.style.display = 'none';
  }
}

// Logout function
async function logout() {
  try {
    await firebase.auth().signOut();
    showNotification('Sesión cerrada exitosamente.', 'success');
    // Redirect through the cross-origin logout relay: the marketing origin
    // still holds a live session that must be cleared, or its auth observer
    // would mint a fresh ticket and sign the admin straight back in.
    setTimeout(() => {
      window.location.href = window.MiniTiendAIAppRouting?.marketingSignoutUrl?.()
        || window.MiniTiendAIAppRouting?.marketingHomeUrl?.()
        || '/index.html';
    }, 1000);
  } catch (error) {
    console.error('Error during logout:', error);
    showNotification('Error al cerrar sesión.', 'error');
  }
}

// showNotification — provided by toast.js (loaded via <script defer>)

// Initialize dashboard when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  if (typeof firebase === 'undefined') {
    console.error('Firebase not loaded, waiting...');
    setTimeout(() => {
      if (typeof firebase !== 'undefined') {
        initializeAdminDashboard();
      } else {
        console.error('Firebase still not loaded after timeout');
        showNotification('Error: Firebase no está disponible. Por favor recarga la página.', 'error');
      }
    }, 2000);
  } else {
    initializeAdminDashboard();
  }
});

// loadSupportMessages — moved to admin-support-leads.js
// renderSupportMessages — moved to admin-support-leads.js
// viewSupportMessage — moved to admin-support-leads.js
// sendSupportReply — moved to admin-support-leads.js
// updateSupportMessageStatus — moved to admin-support-leads.js
// updateSupportBadge — moved to admin-support-leads.js
// getSubjectLabel — moved to admin-support-leads.js
// getStatusBadge — moved to admin-support-leads.js

// loadLeads — moved to admin-support-leads.js
// renderLeads — moved to admin-support-leads.js
// viewLeadDetails — moved to admin-support-leads.js
// updateLeadStatus — moved to admin-support-leads.js
// updateLeadsBadge — moved to admin-support-leads.js
// getInterestLabel — moved to admin-support-leads.js
// getBusinessLabel — moved to admin-support-leads.js
// getLeadStatusBadge — moved to admin-support-leads.js
