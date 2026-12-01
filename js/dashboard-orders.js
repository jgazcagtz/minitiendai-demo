// Dashboard Orders Module — extracted from dashboard.js
// Manages order CRUD, filtering, pagination, bulk actions, and shipment tracking
// Depends on globals: orders, currentStore, currentUser, products (from dashboard.js)
// Depends on functions: showNotification, closeAllModals, showLoadingButton, showSuccessButton (from dashboard.js)
// Depends on: escapeHtml (from js/utils.js)

// Order management state
let selectedOrders = new Set();
let currentPage = 1;
const ordersPerPage = 12;

// Firestore cursor-based pagination state for store-owner orders
let storeOrdersPagination = {
  lastDoc: null,
  loading: false,
  hasMore: true,
  pageSize: 25
};

const ORDER_LIFECYCLE_STATUS = Object.freeze({
  ACTIVE: 'active',
  ARCHIVED: 'archived'
});

function getOrderLifecycleStatus(order) {
  return order?.orderLifecycleStatus === ORDER_LIFECYCLE_STATUS.ARCHIVED
    ? ORDER_LIFECYCLE_STATUS.ARCHIVED
    : ORDER_LIFECYCLE_STATUS.ACTIVE;
}

function isOrderArchived(order) {
  return getOrderLifecycleStatus(order) === ORDER_LIFECYCLE_STATUS.ARCHIVED;
}

function getOrderDisplayNumber(order) {
  return order?.orderNumber || (order?.id ? order.id.substring(0, 8).toUpperCase() : '');
}

function orderPaymentText(key) {
  const copy = {
    es: { label: 'Pago', paid: 'Confirmado por el proveedor', pending: 'Pendiente de confirmación', unverified: 'Verificación manual requerida', failed: 'Fallido', expired: 'Vencido', refunded: 'Reembolsado', partially_refunded: 'Reembolso parcial', refund_pending: 'Reembolso en proceso', disputed: 'En disputa', review: 'Requiere revisión', manage: 'Ver pago y reembolsos', wait: 'Consulta el pago antes de preparar o entregar el pedido.', refund: 'Administra la cancelación y el reembolso desde Pagos.' },
    en: { label: 'Payment', paid: 'Confirmed by provider', pending: 'Awaiting confirmation', unverified: 'Manual verification required', failed: 'Failed', expired: 'Expired', refunded: 'Refunded', partially_refunded: 'Partially refunded', refund_pending: 'Refund processing', disputed: 'Disputed', review: 'Review required', manage: 'View payment and refunds', wait: 'Check payment before preparing or delivering the order.', refund: 'Manage cancellation and refunds from Payments.' },
    pt: { label: 'Pagamento', paid: 'Confirmado pelo provedor', pending: 'Aguardando confirmação', unverified: 'Verificação manual necessária', failed: 'Falhou', expired: 'Expirado', refunded: 'Reembolsado', partially_refunded: 'Reembolso parcial', refund_pending: 'Reembolso em processamento', disputed: 'Em disputa', review: 'Requer revisão', manage: 'Ver pagamento e reembolsos', wait: 'Confira o pagamento antes de preparar ou entregar o pedido.', refund: 'Gerencie cancelamentos e reembolsos em Pagamentos.' }
  };
  const language = typeof window !== 'undefined' && typeof window.resolveLocale === 'function'
    ? window.resolveLocale()
    : String(document.documentElement.lang || 'es').slice(0, 2);
  return (copy[language] || copy.es)[key] || (copy[language] || copy.es).review;
}

function orderPaymentMethodLabel(order) {
  const labels = { stripe_checkout: 'Stripe', mercadopago_checkout: 'Mercado Pago', paypal_checkout: 'PayPal',
    paypal: 'PayPal', paypal_link: 'PayPal', mercadolibre: 'Mercado Pago', mercadopago_link: 'Mercado Pago', whatsapp: 'WhatsApp' };
  return labels[order.paymentMethod] || order.paymentMethod || 'WhatsApp';
}

// Orders copy flows through the shared I18N system so EN/PT dashboards stop
// rendering Spanish statuses, dates, and empty states. Spanish remains the
// fallback when the controller has not loaded yet.
function ordersT(key, fallback) {
  const translated = window.I18N?.t?.(key);
  return typeof translated === 'string' && translated !== key ? translated : fallback;
}

// Derived from the canonical declaration in js/state-machines.js so every
// real state — including `delivered` — keeps a label here. The literal map is
// only the fallback when the module is absent (pinned by contract test).
function orderStatusLabels() {
  const machines = window.MiniTiendAIStateMachines;
  const language = typeof window.resolveLocale === 'function'
    ? window.resolveLocale()
    : String(document.documentElement.lang || 'es').slice(0, 2);
  if (machines) {
    const labels = {};
    for (const status of machines.ORDER_STATUS) {
      labels[status] = ordersT(machines.ORDER_STATUS_I18N_KEYS[status], machines.orderStatusFallbackLabel(status, language));
    }
    return labels;
  }
  return {
    pending: ordersT('orders-status-pending', 'Pendiente'),
    processing: ordersT('orders-status-processing', 'En Proceso'),
    completed: ordersT('orders-status-completed', 'Completado'),
    delivered: ordersT('orders-status-delivered', 'Entregado'),
    cancelled: ordersT('orders-status-cancelled', 'Cancelado')
  };
}

function dashboardDateLocale() {
  const language = String(document.documentElement.lang || 'es').slice(0, 2);
  if (language === 'pt') return 'pt-BR';
  if (language === 'en') return 'en-US';
  return 'es-MX';
}

function formatOrderItemsCount(count) {
  return ordersT('orders-items', '{count} ítems').replace('{count}', String(count || 0));
}

function canFulfillOrder(order) {
  return order?.integratedPayment !== true || (['paid', 'partially_refunded'].includes(order.paymentStatus) &&
    !order.inventoryReviewRequired && !order.couponReviewRequired);
}

function renderOrderPaymentState(order, { action = false } = {}) {
  const status = order.integratedPayment === true ? (order.paymentStatus || 'pending') : 'unverified';
  return `<div class="order-payment-state"><span>${escapeHtml(orderPaymentText('label'))}: ${escapeHtml(orderPaymentText(status))}</span>${
    action && order.integratedPayment === true ? `<button type="button" class="btn btn-outline" data-action="openPaymentsFromOrder">${escapeHtml(orderPaymentText('manage'))}</button>` : ''}</div>`;
}

function renderOrderContact(value, type) {
  const contact = String(value || '').trim();
  const phone = contact.replace(/\D/g, '');
  const valid = type === 'phone' ? /^[+\d\s().-]+$/.test(contact) && /^\d{10,15}$/.test(phone)
    : /^[^\s@<>"'`\\]+@[^\s@<>"'`\\]+\.[^\s@<>"'`\\]+$/.test(contact);
  const node = document.createElement(valid ? 'a' : 'span');
  node.textContent = contact || 'N/A';
  if (valid) node.setAttribute('href', type === 'phone' ? `tel:${contact.startsWith('+') ? '+' : ''}${phone}` : `mailto:${encodeURIComponent(contact)}`);
  return node.outerHTML;
}

function getOrderTimestamp(order) {
  const raw = order?.createdAt;
  if (raw?.toDate) return raw.toDate();
  const date = new Date(raw || 0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function applyOrderLifecycleLocally(orderId, status) {
  orders = orders.map(order => order.id === orderId
    ? { ...order, orderLifecycleStatus: status, updatedAt: new Date() }
    : order);
  if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
}

function removeOrderLocally(orderId) {
  orders = orders.filter(order => order.id !== orderId);
  selectedOrders.delete(orderId);
  if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
}

function refreshOrderDependentViews() {
  renderOrders();
  updateOrdersStats();
  renderCustomers();
  updateDashboardStats?.();
}

// ============================================
// Orders Management Functions
// ============================================

// Load orders with cursor-based Firestore pagination (25 per page)
async function loadOrders(reset, options = {}) {
  if (!currentStore) {
    console.warn('loadOrders: No currentStore available');
    return false;
  }
  if (!currentUser || !currentUser.uid) {
    console.warn('loadOrders: No authenticated user');
    return false;
  }
  if (storeOrdersPagination.loading) return false;
  storeOrdersPagination.loading = true;

  // Default: reset=true when called without argument (initial load / refresh)
  if (reset === undefined) reset = true;

  try {
    if (reset) {
      orders = [];
      storeOrdersPagination.lastDoc = null;
      storeOrdersPagination.hasMore = true;
      currentPage = 1;
    }

    let ordersSnapshot;
    // ownerId filter is required by Firestore rules; storeId narrows further.
    // The orders(ownerId, storeId, createdAt DESC) composite index is deployed,
    // so the old load-everything fallback is gone — a missing index is an
    // infrastructure error, not something to paper over with an unbounded read.
    try {
      let query = firebase.firestore()
        .collection('orders')
        .where('ownerId', '==', currentUser.uid)
        .where('storeId', '==', currentStore.id)
        .orderBy('createdAt', 'desc')
        .limit(storeOrdersPagination.pageSize);

      if (storeOrdersPagination.lastDoc) {
        query = query.startAfter(storeOrdersPagination.lastDoc);
      }

      ordersSnapshot = await query.get();
    } catch (error) {
      console.error('Error loading orders:', error.code, error.message);
      throw error;
    }

    const newOrders = ordersSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    orders = orders.concat(newOrders);

    // Store the last document snapshot for cursor-based pagination
    if (ordersSnapshot.docs.length > 0) {
      storeOrdersPagination.lastDoc = ordersSnapshot.docs[ordersSnapshot.docs.length - 1];
    }

    // Determine if more pages exist
    storeOrdersPagination.hasMore = ordersSnapshot.docs.length === storeOrdersPagination.pageSize;

    // Defense in depth: the query orders server-side; this keeps mixed-page
    // renders ordered if a newer order lands between page fetches.
    orders.sort((a, b) => {
      const dateA = a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
      const dateB = b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
      return dateB - dateA; // Newest first
    });

    // Initialize view toggle if validation passes
    initializeOrderViewToggle();

    renderOrders();
    updateOrdersStats();
    renderCustomers();
    renderStoreOrdersLoadMoreButton();
    return true;
  } catch (error) {
    console.error('Error loading orders:', error);
    window.showDashboardLoadError?.('orders-list', 'No pudimos cargar los pedidos.', () => loadOrders(true));
    if (!options.silent) {
      showNotification('Error al cargar los pedidos.', 'error');
    }
    return false;
  } finally {
    storeOrdersPagination.loading = false;
  }
}

// Load next page of store orders
function loadMoreStoreOrders() {
  if (storeOrdersPagination.hasMore && !storeOrdersPagination.loading) {
    loadOrders(false);
  }
}

// Render "Load More" button for store orders
function renderStoreOrdersLoadMoreButton() {
  const ordersList = document.getElementById('orders-list');
  if (!ordersList) return;

  // Remove existing button if any
  let existingBtn = document.getElementById('store-orders-load-more');
  if (existingBtn) existingBtn.remove();

  if (storeOrdersPagination.hasMore) {
    const container = document.createElement('div');
    container.id = 'store-orders-load-more';
    container.style.cssText = 'text-align: center; padding: 20px; grid-column: 1 / -1;';
    container.innerHTML = `
      <button class="btn btn-outline" data-action="loadMoreStoreOrders" style="padding: 12px 24px; font-size: 0.95rem;">
        <i class="fas fa-plus-circle"></i> Cargar Más Pedidos
      </button>
      <p style="color: var(--text-secondary, #718096); font-size: 0.85rem; margin-top: 8px;">
        Mostrando ${orders.length} pedidos
      </p>
    `;
    ordersList.parentNode.insertBefore(container, ordersList.nextSibling);
  } else if (orders.length > 0) {
    const container = document.createElement('div');
    container.id = 'store-orders-load-more';
    container.style.cssText = 'text-align: center; padding: 12px; color: var(--text-secondary, #718096); font-size: 0.85rem; grid-column: 1 / -1;';
    container.textContent = `Mostrando todos los ${orders.length} pedidos`;
    ordersList.parentNode.insertBefore(container, ordersList.nextSibling);
  }
}

window.loadMoreStoreOrders = loadMoreStoreOrders;

// BUG-006: setupOrdersRealtimeListener and cleanupOrdersListener removed by audit
// The orders listener in setupRealTimeListeners() (L3544) is the canonical version
// that handles everything including fallback and new-order notifications.

// Initialize order view toggle
function initializeOrderViewToggle() {
  const viewBtns = document.querySelectorAll('.view-btn');
  const ordersList = document.getElementById('orders-list');

  if (!viewBtns.length || !ordersList) return;

  viewBtns.forEach(btn => {
    // Remove individual event listeners to avoid duplicates if called multiple times
    // A cleaner way is to check if we already attached a listener or just rely on replacement
    // Since this is a simple dashboard, we'll just add the listener.
    // Ideally we'd use a named function or check a flag, but let's assume this is safe for now
    // or use a wrapper to ensure single initialization if needed.
    // For now, let's just make sure we don't attach multiple times by using a flag on the parent

    btn.onclick = (e) => {
      const view = btn.getAttribute('data-view');

      // Update active state
      viewBtns.forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');

      // Update list view
      ordersList.setAttribute('data-view', view);

      // Re-render
      renderOrders();
    };
  });
}

// Render orders with enhanced features
function renderOrders() {
  const ordersList = document.getElementById('orders-list');
  if (!ordersList) return;

  // Get filter values
  const lifecycleFilter = document.getElementById('order-lifecycle-filter')?.value || ORDER_LIFECYCLE_STATUS.ACTIVE;
  const statusFilter = document.getElementById('order-filter')?.value || 'all';
  const searchQuery = (document.getElementById('order-search')?.value || '').toLowerCase();
  const sortBy = document.getElementById('order-sort')?.value || 'newest';
  const dateRange = document.getElementById('order-date-range')?.value || 'all';
  const viewMode = ordersList.getAttribute('data-view') || 'grid';

  // Filter orders
  let filteredOrders = orders.filter(order => {
    const lifecycleStatus = getOrderLifecycleStatus(order);
    if (lifecycleFilter !== 'all' && lifecycleStatus !== lifecycleFilter) return false;

    // Status filter
    if (statusFilter !== 'all' && order.status !== statusFilter) return false;

    // Search filter
    if (searchQuery) {
      const searchableText = [
        order.customerName || '',
        order.customerPhone || '',
        order.customerEmail || '',
        order.orderNumber || order.id,
        order.id
      ].join(' ').toLowerCase();
      if (!searchableText.includes(searchQuery)) return false;
    }

    // Date range filter
    if (dateRange !== 'all') {
      const orderDate = order.createdAt?.toDate ? order.createdAt.toDate() : new Date(order.createdAt);
      const now = new Date();
      let startDate;

      switch (dateRange) {
        case 'today':
          startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          break;
        case 'week':
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case 'month':
          startDate = new Date(now.getFullYear(), now.getMonth(), 1);
          break;
        case 'year':
          startDate = new Date(now.getFullYear(), 0, 1);
          break;
      }
      if (orderDate < startDate) return false;
    }

    return true;
  });

  // Sort orders
  filteredOrders.sort((a, b) => {
    switch (sortBy) {
      case 'newest':
      {
        const dateA = a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
        const dateB = b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
        return dateB - dateA;
      }
      case 'oldest':
      {
        const dateA2 = a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
        const dateB2 = b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
        return dateA2 - dateB2;
      }
      case 'amount-high':
        return (b.total || 0) - (a.total || 0);
      case 'amount-low':
        return (a.total || 0) - (b.total || 0);
      case 'customer':
      {
        const nameA = (a.customerName || '').toLowerCase();
        const nameB = (b.customerName || '').toLowerCase();
        return nameA.localeCompare(nameB);
      }
      default:
        return 0;
    }
  });

  // Pagination
  const totalPages = Math.ceil(filteredOrders.length / ordersPerPage);
  const startIndex = (currentPage - 1) * ordersPerPage;
  const paginatedOrders = filteredOrders.slice(startIndex, startIndex + ordersPerPage);

  // Update pagination UI
  updatePagination(totalPages, filteredOrders.length);

  // Render empty state
  if (paginatedOrders.length === 0) {
    const emptyCopy = lifecycleFilter === ORDER_LIFECYCLE_STATUS.ARCHIVED
      ? ordersT('orders-empty-archived', 'No hay pedidos archivados')
      : searchQuery
        ? ordersT('orders-empty-filtered', 'No se encontraron pedidos')
        : ordersT('orders-empty', 'No hay pedidos aún');
    ordersList.innerHTML = `
      <div class="empty-state">
        <i class="fas fa-shopping-cart" aria-hidden="true"></i>
        <h3>${escapeHtml(emptyCopy)}</h3>
        <p>${escapeHtml(searchQuery
          ? ordersT('orders-empty-filtered-desc', 'Intenta con otros términos de búsqueda')
          : ordersT('orders-empty-desc', 'Los pedidos de tus clientes aparecerán aquí'))}</p>
      </div>
    `;
    return;
  }

  const statusLabels = orderStatusLabels();
  const unnamedCustomer = ordersT('orders-customer-unnamed', 'Cliente sin nombre');
  const noPhoneLabel = ordersT('orders-no-phone', 'Sin teléfono');
  const archivedLabel = ordersT('orders-archived-badge', 'Archivado');
  const deliveryHomeLabel = ordersT('orders-delivery-home', 'Domicilio');
  const deliveryShippingLabel = ordersT('orders-delivery-shipping', 'En envío');
  const actionTitles = {
    whatsapp: ordersT('orders-action-whatsapp', 'Contactar por WhatsApp'),
    view: ordersT('orders-action-view', 'Ver Detalle'),
    print: ordersT('orders-action-print', 'Imprimir'),
    archive: ordersT('orders-action-archive', 'Archivar'),
    restore: ordersT('orders-action-restore', 'Restaurar'),
    delete: ordersT('orders-action-delete', 'Borrar permanentemente'),
    accept: ordersT('orders-action-accept', 'Aceptar'),
    complete: ordersT('orders-action-complete', 'Completar')
  };

  // Render Grid View
  if (viewMode === 'grid') {
    // Layout is owned by css/dashboard/orders.css ([data-view="grid"]): the
    // old inline minmax(300px, 1fr) overrode the responsive rules and forced
    // 300px cards into ~278px of content on 320px screens.
    ordersList.innerHTML = paginatedOrders.map(order => {
      const orderDate = order.createdAt?.toDate
        ? order.createdAt.toDate()
        : new Date(order.createdAt || Date.now());

      const formattedDate = orderDate.toLocaleDateString(dashboardDateLocale(), {
        day: '2-digit', month: 'short', year: 'numeric'
      });

      const orderNumber = getOrderDisplayNumber(order);
      const isSelected = selectedOrders.has(order.id);
      const customerInitial = (order.customerName || '?').charAt(0).toUpperCase();
      const hasPhone = order.customerPhone && order.customerPhone.trim() !== '';
      const cleanPhone = hasPhone ? order.customerPhone.replace(/\D/g, '') : '';
      const archived = isOrderArchived(order);

      return `
        <div class="order-card ${isSelected ? 'selected' : ''} ${archived ? 'archived' : ''}" data-order-id="${order.id}">
          <div class="order-checkbox">
            <input type="checkbox" ${isSelected ? 'checked' : ''} data-action="toggleOrderSelection" data-arg1="${order.id}" data-arg2="self.checked">
          </div>
          <div class="order-card-header">
            <span class="order-id">#${escapeHtml(orderNumber)}</span>
            <span class="order-date">${archived ? `<i class="fas fa-archive" aria-hidden="true"></i> ${escapeHtml(archivedLabel)} · ` : ''}${formattedDate}</span>
          </div>
          <div class="order-card-body" data-action="showOrderDetail" data-arg1="${order.id}" style="cursor: pointer;">
            <div class="customer-info">
              <div class="customer-avatar">${customerInitial}</div>
              <div class="customer-details">
                <h4>${escapeHtml(order.customerName || unnamedCustomer)}</h4>
                ${hasPhone ? `<p class="customer-phone"><i class="fas fa-phone" aria-hidden="true"></i> ${escapeHtml(order.customerPhone)}</p>` : ''}
                <p class="items-count">${escapeHtml(formatOrderItemsCount(order.items?.length))}</p>
              </div>
            </div>
            ${order.customerNotes ? `
              <div class="customer-notes" style="margin-top: 8px; padding: 8px 10px; background: rgba(255, 193, 7, 0.1); border-radius: 6px; font-size: 0.85rem; color: var(--text-secondary);">
                <i class="fas fa-sticky-note" style="color: #ffc107;"></i>
                ${escapeHtml(order.customerNotes.length > 50 ? order.customerNotes.substring(0, 50) + '...' : order.customerNotes)}
              </div>
            ` : ''}
            <div class="order-summary">
              <span class="status-badge ${order.status || 'pending'}">${escapeHtml(statusLabels[order.status] || statusLabels.pending)}</span>
              <span class="order-total">${dashboardMoney((order.total || 0))}</span>
            </div>
          </div>
          <div class="order-card-footer">
            <div class="payment-info" style="font-size: 0.85rem; color: var(--text-secondary); display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span><i class="fas fa-credit-card" aria-hidden="true"></i> ${escapeHtml(orderPaymentMethodLabel(order))}</span>
              ${renderOrderPaymentState(order)}
              ${order.deliveryType === 'delivery' ? `
                <span style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 12px; font-size: 0.75rem; ${order.trackingNumber ? 'background: rgba(16, 185, 129, 0.15); color: #059669;' : 'background: rgba(99, 102, 241, 0.15); color: #6366f1;'}">
                  <i class="fas ${order.trackingNumber ? 'fa-truck' : 'fa-home'}" aria-hidden="true"></i>
                  ${escapeHtml(order.trackingNumber ? deliveryShippingLabel : deliveryHomeLabel)}
                </span>
              ` : ''}
            </div>
            <div class="order-actions">
              ${hasPhone ? `
                <button class="btn-icon btn-whatsapp" data-action="contactOrderCustomer" data-arg1="${cleanPhone}" data-arg2="${escapeHtml(orderNumber)}" title="${escapeHtml(actionTitles.whatsapp)}">
                  <i class="fab fa-whatsapp" aria-hidden="true"></i>
                </button>
              ` : ''}
              <button class="btn-icon" data-action="openOrderDetailFromAction" data-arg1="event" data-arg2="${order.id}" title="${escapeHtml(actionTitles.view)}">
                <i class="fas fa-eye" aria-hidden="true"></i>
              </button>
              <button class="btn-icon" data-action="printOrderReceipt" data-arg1="${order.id}" title="${escapeHtml(actionTitles.print)}">
                <i class="fas fa-print" aria-hidden="true"></i>
              </button>
              ${archived ? `
                <button class="btn-icon" data-action="restoreOrder" data-arg1="${order.id}" title="${escapeHtml(actionTitles.restore)}">
                  <i class="fas fa-undo" aria-hidden="true"></i>
                </button>
                <button class="btn-icon" data-action="deleteArchivedOrder" data-arg1="${order.id}" title="${escapeHtml(actionTitles.delete)}">
                  <i class="fas fa-trash" aria-hidden="true"></i>
                </button>
              ` : `
                <button class="btn-icon" data-action="archiveOrder" data-arg1="${order.id}" title="${escapeHtml(actionTitles.archive)}">
                  <i class="fas fa-archive" aria-hidden="true"></i>
                </button>
              `}
            </div>
          </div>
        </div>
      `;
    }).join('');

  } else {
    // Render List View (Table)
    const tableRows = paginatedOrders.map(order => {
      const orderDate = order.createdAt?.toDate
        ? order.createdAt.toDate()
        : new Date(order.createdAt || Date.now());

      const formattedDate = orderDate.toLocaleDateString(dashboardDateLocale(), {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });

      const orderNumber = getOrderDisplayNumber(order);
      const isSelected = selectedOrders.has(order.id);
      const hasPhone = order.customerPhone && order.customerPhone.trim() !== '';
      const cleanPhone = hasPhone ? order.customerPhone.replace(/\D/g, '') : '';
      const archived = isOrderArchived(order);

      return `
        <tr class="${isSelected ? 'selected-row' : ''} ${archived ? 'archived-row' : ''}" data-order-id="${order.id}">
          <td>
            <input type="checkbox" ${isSelected ? 'checked' : ''} data-action="toggleOrderSelection" data-arg1="${order.id}" data-arg2="self.checked">
          </td>
          <td>
            <div style="font-weight: 700; color: var(--text-primary);">#${escapeHtml(orderNumber)}</div>
            <div style="font-size: 0.8rem; color: var(--text-tertiary);">${escapeHtml(orderPaymentMethodLabel(order))}</div>
            ${renderOrderPaymentState(order)}
          </td>
          <td style="font-size: 0.9rem;">${formattedDate}</td>
          <td>
            <div style="font-weight: 500;">${escapeHtml(order.customerName || unnamedCustomer)}</div>
            <div style="font-size: 0.8rem; color: var(--text-tertiary);">
              ${hasPhone ? `<i class="fas fa-phone" style="font-size: 0.7rem; margin-right: 4px;" aria-hidden="true"></i>${escapeHtml(order.customerPhone)}` : `<span style="color: var(--text-muted);">${escapeHtml(noPhoneLabel)}</span>`}
            </div>
          </td>
          <td>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              <span class="status-badge ${order.status || 'pending'}">${escapeHtml(statusLabels[order.status] || statusLabels.pending)}</span>
              ${archived ? `<span class="status-badge" style="background: rgba(107,114,128,.14); color:#4b5563;">${escapeHtml(archivedLabel)}</span>` : ''}
              ${order.deliveryType === 'delivery' ? `
                <span style="display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 8px; font-size: 0.7rem; width: fit-content; ${order.trackingNumber ? 'background: rgba(16, 185, 129, 0.15); color: #059669;' : 'background: rgba(99, 102, 241, 0.15); color: #6366f1;'}">
                  <i class="fas ${order.trackingNumber ? 'fa-truck' : 'fa-home'}" style="font-size: 0.65rem;" aria-hidden="true"></i>
                  ${escapeHtml(order.trackingNumber ? deliveryShippingLabel : deliveryHomeLabel)}
                </span>
              ` : ''}
            </div>
          </td>
          <td style="font-weight: 700; color: var(--text-primary);">${dashboardMoney((order.total || 0))}</td>
          <td>
            <div class="order-actions">
              ${hasPhone ? `
                <button class="btn-icon btn-whatsapp" data-action="contactOrderCustomer" data-arg1="${cleanPhone}" data-arg2="${escapeHtml(orderNumber)}" title="${escapeHtml(actionTitles.whatsapp)}">
                  <i class="fab fa-whatsapp" aria-hidden="true"></i>
                </button>
              ` : ''}
              <button class="btn-icon" data-action="openOrderDetailFromAction" data-arg1="event" data-arg2="${order.id}" title="${escapeHtml(actionTitles.view)}">
                <i class="fas fa-eye" aria-hidden="true"></i>
              </button>
              <button class="btn-icon" data-action="printOrderReceipt" data-arg1="${order.id}" title="${escapeHtml(actionTitles.print)}">
                <i class="fas fa-print" aria-hidden="true"></i>
              </button>
              ${archived ? `
                <button class="btn-icon" data-action="restoreOrder" data-arg1="${order.id}" title="${escapeHtml(actionTitles.restore)}">
                  <i class="fas fa-undo" aria-hidden="true"></i>
                </button>
                <button class="btn-icon" data-action="deleteArchivedOrder" data-arg1="${order.id}" title="${escapeHtml(actionTitles.delete)}">
                  <i class="fas fa-trash" aria-hidden="true"></i>
                </button>
              ` : `
                <button class="btn-icon" data-action="archiveOrder" data-arg1="${order.id}" title="${escapeHtml(actionTitles.archive)}">
                  <i class="fas fa-archive" aria-hidden="true"></i>
                </button>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    ordersList.innerHTML = `
      <div class="orders-table-wrapper">
        <table class="orders-table">
          <thead>
            <tr>
              <th style="width: 40px;"><input type="checkbox" id="select-all-orders" data-action="toggleAllPageOrders" data-arg1="self.checked" aria-label="${escapeHtml(ordersT('orders-th-order', 'Pedido'))}"></th>
              <th>${escapeHtml(ordersT('orders-th-order', 'Pedido'))}</th>
              <th>${escapeHtml(ordersT('orders-th-date', 'Fecha'))}</th>
              <th>${escapeHtml(ordersT('orders-th-customer', 'Cliente'))}</th>
              <th>${escapeHtml(ordersT('orders-th-status', 'Estado'))}</th>
              <th>${escapeHtml(ordersT('orders-th-total', 'Total'))}</th>
              <th style="text-align: right;">${escapeHtml(ordersT('orders-th-actions', 'Acciones'))}</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
      </div>
    `;
  }

  // Update bulk actions bar
  updateBulkActionsBar();
}

// Helper to toggle all orders on page (BUG-009: Now properly updates selectedOrders set)
function toggleAllPageOrders(checked) {
  // Support both list view (table rows) and grid view (order cards)
  const tableCheckboxes = document.querySelectorAll('.orders-table tbody input[type="checkbox"]');
  const gridCards = document.querySelectorAll('.order-card[data-order-id]');

  if (tableCheckboxes.length > 0) {
    tableCheckboxes.forEach(cb => {
      cb.checked = checked;
      const orderId = cb.getAttribute('data-order-id') || cb.closest('tr')?.getAttribute('data-order-id');
      if (orderId) {
        if (checked) selectedOrders.add(orderId);
        else selectedOrders.delete(orderId);
      }
    });
  } else if (gridCards.length > 0) {
    gridCards.forEach(card => {
      const orderId = card.getAttribute('data-order-id');
      const cb = card.querySelector('input[type="checkbox"]');
      if (cb) cb.checked = checked;
      if (orderId) {
        if (checked) selectedOrders.add(orderId);
        else selectedOrders.delete(orderId);
      }
    });
  }

  updateBulkActionsBar();
}

// Contact customer via WhatsApp about their order
function contactOrderCustomer(phone, orderNumber) {
  if (!phone) {
    showNotification('No hay número de teléfono disponible para este cliente', 'warning');
    return;
  }

  // Clean the phone number (remove non-digits)
  const cleanPhone = phone.replace(/\D/g, '');

  // Create a friendly message for the merchant to send to the customer
  const message = `Hola! Te contactamos del negocio respecto a tu pedido #${orderNumber}. `;

  // Build WhatsApp URL
  const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;

  // Open WhatsApp in new tab
  window.open(whatsappUrl, '_blank');

  showNotification('Abriendo WhatsApp para contactar al cliente...', 'success');
}

// Make the function global for onclick handlers
window.contactOrderCustomer = contactOrderCustomer;

// Get time ago string
function getTimeAgo(date) {
  const now = new Date();
  const diff = now - date;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  const relative = (key, fallback, count) => ordersT(key, fallback).replace('{count}', String(count));
  if (minutes < 1) return relative('time-just-now', 'Hace un momento', 0);
  if (minutes < 60) return relative('time-minutes-ago', 'Hace {count} minutos', minutes);
  if (hours < 24) return relative('time-hours-ago', 'Hace {count} horas', hours);
  if (days < 7) return relative('time-days-ago', 'Hace {count} días', days);
  return date.toLocaleDateString(dashboardDateLocale());
}

// Get order quick actions
function getOrderQuickActions(order) {
  const statusLabels = orderStatusLabels();

  let actions = '';

  if (order.status === 'pending' && canFulfillOrder(order)) {
    actions += `
      <button class="btn btn-sm btn-success" data-action="updateOrderStatus" data-arg1="${order.id}" data-arg2="processing" title="Aceptar">
        <i class="fas fa-check"></i>
      </button>
    `;
  }

  if (order.status === 'processing' && canFulfillOrder(order)) {
    actions += `
      <button class="btn btn-sm btn-primary" data-action="updateOrderStatus" data-arg1="${order.id}" data-arg2="completed" title="Completar">
        <i class="fas fa-check-circle"></i>
      </button>
    `;
  }

  if (order.customerPhone) {
    const phone = order.customerPhone.replace(/\D/g, '');
    actions += `
      <a href="https://wa.me/${phone}?text=Hola!%20Gracias%20por%20tu%20pedido"
         target="_blank"
         class="btn btn-sm btn-whatsapp"
         data-action="__stopPropagation"
         title="WhatsApp">
        <i class="fab fa-whatsapp"></i>
      </a>
    `;
  }

  actions += `
    <button class="btn btn-sm btn-outline" data-action="openOrderDetailFromAction" data-arg1="event" data-arg2="${order.id}" title="Ver Detalle">
      <i class="fas fa-eye"></i>
    </button>
  `;

  return `<div class="order-quick-actions">${actions}</div>`;
}

// Toggle order selection
function toggleOrderSelection(orderId, selected) {
  if (selected) {
    selectedOrders.add(orderId);
  } else {
    selectedOrders.delete(orderId);
  }
  updateBulkActionsBar();
  renderOrders();
}

// Update bulk actions bar
function updateBulkActionsBar() {
  const bulkBar = document.getElementById('bulk-actions-bar');
  const selectedCount = document.getElementById('selected-count');
  if (!bulkBar || !selectedCount) return;

  if (selectedOrders.size > 0) {
    bulkBar.style.display = 'flex';
    selectedCount.textContent = selectedOrders.size;
    const selectedList = orders.filter(order => selectedOrders.has(order.id));
    const hasActive = selectedList.some(order => !isOrderArchived(order));
    const hasArchived = selectedList.some(order => isOrderArchived(order));
    const archiveButton = document.getElementById('bulk-archive');
    const restoreButton = document.getElementById('bulk-restore');
    const deleteButton = document.getElementById('bulk-delete');
    if (archiveButton) archiveButton.style.display = hasActive ? '' : 'none';
    if (restoreButton) restoreButton.style.display = hasArchived ? '' : 'none';
    if (deleteButton) deleteButton.style.display = hasArchived ? '' : 'none';
  } else {
    bulkBar.style.display = 'none';
  }
}

// Update pagination
function updatePagination(totalPages, totalOrders) {
  const pagination = document.getElementById('orders-pagination');
  const pageInfo = document.getElementById('page-info');
  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');

  if (totalPages > 1) {
    pagination.style.display = 'flex';
    pageInfo.textContent = ordersT('orders-page-info', 'Página {page} de {total} ({count} pedidos)')
      .replace('{page}', String(currentPage))
      .replace('{total}', String(totalPages))
      .replace('{count}', String(totalOrders));
    prevBtn.disabled = currentPage === 1;
    nextBtn.disabled = currentPage === totalPages;
  } else {
    pagination.style.display = 'none';
  }
}

// Update orders stats with revenue
function updateOrdersStats() {
  const activeOrders = orders.filter(order => !isOrderArchived(order));
  const pending = activeOrders.filter(o => o.status === 'pending').length;
  const processing = activeOrders.filter(o => o.status === 'processing').length;
  const completed = activeOrders.filter(o => o.status === 'completed').length;
  const total = activeOrders.length;

  // Calculate total revenue from completed orders, grouped by currency —
  // summing raw totals across currencies invents money when a store
  // changed currency (ui-audit 2026-10-17 P2).
  const revenueByCurrency = new Map();
  activeOrders
    .filter(o => o.status === 'completed')
    .forEach(o => {
      const currency = String(o.currency || currentStore?.currency || 'MXN').toUpperCase();
      revenueByCurrency.set(currency, (revenueByCurrency.get(currency) || 0) + (Number(o.total) || 0));
    });
  // Truthful zero state: with no completed orders there is no revenue to
  // sum, so show the localized empty label instead of a fake "$0.00".
  const revenueText = revenueByCurrency.size === 0
    ? ordersT('orders-revenue-empty', 'Sin ingresos todavía')
    : [...revenueByCurrency.entries()]
      .map(([currency, sum]) => dashboardMoney(sum, { currency }))
      .join(' + ');

  // Update counts
  const pendingEl = document.getElementById('pending-orders-count');
  const processingEl = document.getElementById('processing-orders-count');
  const completedEl = document.getElementById('completed-orders-count');
  const totalEl = document.getElementById('total-orders-count');
  const revenueEl = document.getElementById('total-revenue');

  if (pendingEl) pendingEl.textContent = pending;
  if (processingEl) processingEl.textContent = processing;
  if (completedEl) completedEl.textContent = completed;
  if (totalEl) totalEl.textContent = total;
  if (revenueEl) revenueEl.textContent = revenueText;

  // Update badge in sidebar + mobile bottom nav (2026-11 growth sprint: the
  // mobile nav Orders button carried no pending signal).
  const badge = document.getElementById('orders-badge');
  if (badge) {
    if (pending > 0) {
      badge.textContent = pending;
      badge.style.display = 'inline-block';
    } else {
      badge.style.display = 'none';
    }
  }
  const mobileBadge = document.getElementById('mobile-orders-badge');
  if (mobileBadge) {
    if (pending > 0) {
      mobileBadge.textContent = pending;
      mobileBadge.classList.remove('hidden');
    } else {
      mobileBadge.classList.add('hidden');
    }
  }

  if (typeof window.renderPendingOrdersAttention === 'function') {
    window.renderPendingOrdersAttention();
  }
}

function normalizeCustomerPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 7 ? digits : '';
}

function normalizeCustomerEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeCustomerName(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCustomerGroupKey(order) {
  const phone = normalizeCustomerPhone(order?.customerPhone);
  if (phone) return `phone:${phone}`;
  const email = normalizeCustomerEmail(order?.customerEmail);
  if (email && email.includes('@')) return `email:${email}`;
  const name = normalizeCustomerName(order?.customerName);
  return name ? `name:${name}` : `order:${order?.id || crypto.randomUUID()}`;
}

function buildCustomerSummaries(sourceOrders = orders) {
  const grouped = new Map();
  sourceOrders.forEach(order => {
    const key = getCustomerGroupKey(order);
    if (!grouped.has(key)) {
      grouped.set(key, {
        key,
        name: order.customerName || ordersT('orders-customer-unnamed', 'Cliente sin nombre'),
        phone: order.customerPhone || '',
        email: order.customerEmail || '',
        orderCount: 0,
        activeOrderCount: 0,
        spendByCurrency: {},
        statusCounts: {},
        lastOrder: null,
        lastOrderAt: new Date(0)
      });
    }
    const customer = grouped.get(key);
    customer.orderCount += 1;
    if (!isOrderArchived(order)) customer.activeOrderCount += 1;
    // Spend accumulates per order currency; rendering joins the buckets.
    const orderCurrency = String(order.currency || currentStore?.currency || 'MXN').toUpperCase();
    customer.spendByCurrency = customer.spendByCurrency || {};
    customer.spendByCurrency[orderCurrency] = (customer.spendByCurrency[orderCurrency] || 0) + (Number(order.total) || 0);
    const status = order.status || 'pending';
    customer.statusCounts[status] = (customer.statusCounts[status] || 0) + 1;
    const orderDate = getOrderTimestamp(order);
    if (!customer.lastOrder || orderDate > customer.lastOrderAt) {
      customer.lastOrder = order;
      customer.lastOrderAt = orderDate;
      customer.name = order.customerName || customer.name;
      customer.phone = order.customerPhone || customer.phone;
      customer.email = order.customerEmail || customer.email;
    }
  });
  return [...grouped.values()].sort((a, b) => b.lastOrderAt - a.lastOrderAt);
}

function renderCustomerStats(customers) {
  const totalCustomers = customers.length;
  const repeatCustomers = customers.filter(customer => customer.orderCount > 1).length;
  const totalOrders = customers.reduce((sum, customer) => sum + customer.orderCount, 0);
  const revenueByCurrency = new Map();
  customers.forEach(customer => {
    Object.entries(customer.spendByCurrency || {}).forEach(([currency, sum]) => {
      revenueByCurrency.set(currency, (revenueByCurrency.get(currency) || 0) + sum);
    });
  });
  const revenueText = [...revenueByCurrency.entries()]
    .map(([currency, sum]) => dashboardMoney(sum, { currency }))
    .join(' + ');
  const totalCustomersEl = document.getElementById('crm-total-customers');
  const repeatCustomersEl = document.getElementById('crm-repeat-customers');
  const totalOrdersEl = document.getElementById('crm-total-orders');
  const totalRevenueEl = document.getElementById('crm-total-revenue');
  if (totalCustomersEl) totalCustomersEl.textContent = totalCustomers;
  if (repeatCustomersEl) repeatCustomersEl.textContent = repeatCustomers;
  if (totalOrdersEl) totalOrdersEl.textContent = totalOrders;
  if (totalRevenueEl) totalRevenueEl.textContent = revenueText;
}

function renderCustomers() {
  const list = document.getElementById('customers-list');
  if (!list) return;

  const query = String(document.getElementById('customer-search')?.value || '').trim().toLowerCase();
  let customers = buildCustomerSummaries(orders);
  renderCustomerStats(customers);

  if (query) {
    customers = customers.filter(customer => {
      const lastNumber = getOrderDisplayNumber(customer.lastOrder);
      return [
        customer.name,
        customer.phone,
        customer.email,
        lastNumber
      ].join(' ').toLowerCase().includes(query);
    });
  }

  if (customers.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <i class="fas fa-users" aria-hidden="true"></i>
        <h3>${escapeHtml(query
          ? ordersT('customers-empty-filtered', 'No encontramos clientes')
          : ordersT('customers-empty', 'Aún no hay clientes'))}</h3>
        <p>${escapeHtml(query
          ? ordersT('customers-empty-filtered-desc', 'Intenta buscar por teléfono, email, nombre o pedido.')
          : ordersT('customers-empty-desc', 'Los clientes se agruparán automáticamente desde tus pedidos.'))}</p>
      </div>
    `;
    return;
  }

  const statusLabels = orderStatusLabels();

  list.style.display = 'block';
  list.innerHTML = `
    <div class="orders-table-wrapper">
      <table class="orders-table">
        <thead>
          <tr>
            <th>${escapeHtml(ordersT('orders-th-customer', 'Cliente'))}</th>
            <th>${escapeHtml(ordersT('customers-th-last-order', 'Último pedido'))}</th>
            <th>${escapeHtml(ordersT('orders-th-order', 'Pedidos'))}</th>
            <th>${escapeHtml(ordersT('customers-th-total-spend', 'Gasto total'))}</th>
            <th>${escapeHtml(ordersT('orders-th-status', 'Estado'))}</th>
            <th style="text-align:right;">${escapeHtml(ordersT('orders-th-actions', 'Acciones'))}</th>
          </tr>
        </thead>
        <tbody>
          ${customers.map(customer => {
            const lastOrder = customer.lastOrder || {};
            const lastNumber = getOrderDisplayNumber(lastOrder);
            const phone = normalizeCustomerPhone(customer.phone);
            const statusSummary = Object.entries(customer.statusCounts)
              .sort((a, b) => b[1] - a[1])
              .map(([status, count]) => `${statusLabels[status] || status}: ${count}`)
              .join(' · ');
            return `
              <tr>
                <td>
                  <div style="font-weight: 700;">${escapeHtml(customer.name || ordersT('orders-customer-unnamed', 'Cliente sin nombre'))}</div>
                  <div style="font-size:.82rem; color:var(--text-tertiary);">
                    ${customer.phone ? `<span><i class="fas fa-phone" aria-hidden="true"></i> ${escapeHtml(customer.phone)}</span>` : ''}
                    ${customer.email ? `<span style="display:block;"><i class="fas fa-envelope" aria-hidden="true"></i> ${escapeHtml(customer.email)}</span>` : ''}
                  </div>
                </td>
                <td>
                  <div style="font-weight: 600;">#${escapeHtml(lastNumber)}</div>
                  <div style="font-size:.82rem; color:var(--text-tertiary);">${customer.lastOrderAt.toLocaleString(dashboardDateLocale())}</div>
                </td>
                <td>${customer.orderCount} <span style="color:var(--text-tertiary);">(${customer.activeOrderCount} ${escapeHtml(ordersT('customers-active', 'activos'))})</span></td>
                <td style="font-weight:700;">${Object.entries(customer.spendByCurrency || {})
                  .map(([currency, sum]) => dashboardMoney(sum, { currency }))
                  .join(' + ')}</td>
                <td style="font-size:.86rem; color:var(--text-secondary);">${escapeHtml(statusSummary || ordersT('customers-no-status', 'Sin estado'))}</td>
                <td>
                  <div class="order-actions" style="justify-content:flex-end;">
                    ${phone ? `
                      <button class="btn-icon btn-whatsapp" data-action="contactOrderCustomer" data-arg1="${phone}" data-arg2="${escapeHtml(lastNumber)}" title="${escapeHtml(ordersT('orders-action-whatsapp', 'Contactar por WhatsApp'))}">
                        <i class="fab fa-whatsapp" aria-hidden="true"></i>
                      </button>
                    ` : customer.email ? `
                      <a class="btn-icon" href="mailto:${escapeHtml(customer.email)}" title="${escapeHtml(ordersT('customers-action-email', 'Enviar email'))}">
                        <i class="fas fa-envelope" aria-hidden="true"></i>
                      </a>
                    ` : ''}
                    <button class="btn-icon" data-action="showOrderDetail" data-arg1="${lastOrder.id}" title="${escapeHtml(ordersT('customers-action-last-order', 'Ver último pedido'))}">
                      <i class="fas fa-eye" aria-hidden="true"></i>
                    </button>
                  </div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

// Update order status with state-machine validation. The table is declared
// once in js/state-machines.js (shared with api/lib/order-inventory.js);
// `delivered` is terminal with no dashboard-offered inbound edge.
const VALID_STATUS_TRANSITIONS = window.MiniTiendAIStateMachines
  ? window.MiniTiendAIStateMachines.ORDER_STATUS_TRANSITIONS
  : {
    pending:    ['processing', 'cancelled'],
    processing: ['completed', 'cancelled'],
    completed:  [],                        // terminal — no forward transitions
    delivered:  [],                        // terminal — manual creation only
    cancelled:  ['pending']                // reactivation only
  };

function buildStatusOptions(currentStatus) {
  // Resolved per call: a module-level const would freeze the pre-I18N
  // Spanish labels before the merchant's saved language applies.
  const statusLabels = orderStatusLabels();
  const allowed = VALID_STATUS_TRANSITIONS[currentStatus] || [];
  return [currentStatus, ...allowed]
    .filter((v, i, a) => a.indexOf(v) === i)
    .map(s => {
      const selected = s === currentStatus ? ' selected' : '';
      return `<option value="${s}"${selected}>${statusLabels[s] || s}</option>`;
    })
    .join('');
}

const pendingOrderMutations = new Map();

async function performOwnerOrderMutation(action, order, patch = {}, extra = {}) {
  if (!order?.id || !window.StoreApi?.authenticatedRequest) throw new Error('Recarga los pedidos antes de continuar.');
  const cacheKey = JSON.stringify([action, order.id, patch, extra]);
  let request = pendingOrderMutations.get(cacheKey);
  if (!request) {
    request = { action, storeId: order.storeId || currentStore?.id, orderId: order.id,
      operationKey: crypto.randomUUID(), expectedRevision: order.inventoryRevision || 0,
      order: patch, ...extra };
    pendingOrderMutations.set(cacheKey, request);
  }
  if (action === 'delete' && !request.stockDisposition) {
    const disposition = await showOrderConfirmDialog({
      title: '¿Cómo tratamos el inventario?',
      message: 'Al borrar este pedido, elige qué pasa con su stock.',
      choices: [
        { label: 'Conservar el stock actual (venta ya entregada)', value: 'retain', className: 'btn-outline' },
        { label: 'Devolver las unidades al inventario', value: 'restore', className: 'btn-primary' }
      ],
      cancelLabel: 'No borrar'
    });
    if (disposition !== 'retain' && disposition !== 'restore') throw new Error('Eliminación cancelada.');
    request.stockDisposition = disposition;
  }
  let result;
  try {
    result = await window.StoreApi.authenticatedRequest('/api/orders/mutate', { body: request });
  } catch (error) {
    if (error.code !== 'legacy_inventory_decision_required') {
      if (error.status && error.status < 500) pendingOrderMutations.delete(cacheKey);
      throw error;
    }
    const legacyChoice = await showOrderConfirmDialog({
      title: 'Pedido antiguo sin historial',
      message: 'Este pedido es anterior al control de inventario. ¿Sus unidades ya se descontaron del stock actual?',
      choices: [
        { label: 'Sí, ya se descontaron', value: 'already_deducted', className: 'btn-primary' },
        { label: 'No, no se descontaron', value: 'not_deducted', className: 'btn-outline' }
      ],
      cancelLabel: 'Cancelar y revisar inventario'
    });
    if (legacyChoice !== 'already_deducted' && legacyChoice !== 'not_deducted') {
      pendingOrderMutations.delete(cacheKey);
      throw new Error('Sin cambios: falta confirmar el stock del pedido antiguo.', { cause: error });
    }
    request.legacyInventory = legacyChoice;
    result = await window.StoreApi.authenticatedRequest('/api/orders/mutate', { body: request });
  }
  pendingOrderMutations.delete(cacheKey);
  if (action !== 'delete') Object.assign(order, patch, { inventoryRevision: result.inventoryRevision });
  return result;
}

async function updateOrderStatus(orderId, newStatus) {
  const order = orders.find(o => o.id === orderId);
  if (order?.integratedPayment === true && (newStatus === 'cancelled' || order.status === 'cancelled' || !canFulfillOrder(order))) {
    showNotification(orderPaymentText(newStatus === 'cancelled' || order.status === 'cancelled' ? 'refund' : 'wait'), 'warning');
    return;
  }
  const allowed = VALID_STATUS_TRANSITIONS[order?.status || 'pending'] || [];
  if (!allowed.includes(newStatus)) {
    showNotification('Ese cambio de estado no está permitido.', 'warning');
    return;
  }
  try {
    await performOwnerOrderMutation('update', order, { status: newStatus });
    showNotification('Estado e inventario actualizados.', 'success');
    refreshOrderDependentViews();
  } catch (error) {
    showNotification(error.message || 'No se pudo actualizar el pedido.', 'error');
  }
}

// contactOrderCustomer is defined above — duplicate removed by audit BUG-001

// Bulk update order status
async function bulkUpdateOrderStatus(newStatus) {
  let updated = 0;
  let skipped = 0;
  for (const orderId of [...selectedOrders]) {
    const order = orders.find(o => o.id === orderId);
    if (!(VALID_STATUS_TRANSITIONS[order?.status || 'pending'] || []).includes(newStatus)) { skipped++; continue; }
    try {
      await performOwnerOrderMutation('update', order, { status: newStatus });
      selectedOrders.delete(orderId);
      updated++;
    } catch (error) {
      skipped++;
      showNotification(error.message || 'No se pudo actualizar un pedido.', 'warning');
    }
  }
  updateBulkActionsBar();
  refreshOrderDependentViews();
  showNotification(`${updated} pedido(s) actualizado(s); ${skipped} sin cambios.`, skipped ? 'warning' : 'success');
}

// Show bulk status modal
function showBulkStatusModal() {
  const existingModal = document.getElementById('bulk-status-modal');
  if (existingModal) {
    window.openModal(existingModal, { initialFocus: '#bulk-status-select' });
    return;
  }
  const modal = document.createElement('div');
  modal.id = 'bulk-status-modal';
  modal.className = 'modal hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'bulk-status-title');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 400px;">
      <div class="modal-header">
        <h2 id="bulk-status-title">Cambiar Estado de ${selectedOrders.size} Pedido(s)</h2>
        <button type="button" class="close-modal" id="close-bulk-status" data-modal-close aria-label="Cerrar">&times;</button>
      </div>
      <div class="form-group">
        <label for="bulk-status-select">Nuevo Estado</label>
        <select id="bulk-status-select" class="filter-select">${['pending', 'processing', 'completed', 'cancelled']
          .map(status => `<option value="${status}">${orderStatusLabels()[status]}</option>`).join('')}
        </select>
      </div>
      <div class="form-actions" style="margin-top: 24px; display: flex; gap: 12px;">
        <button type="button" class="btn btn-primary" id="confirm-bulk-status">
          Actualizar
        </button>
        <button type="button" class="btn btn-outline" id="cancel-bulk-status" data-modal-close>
          Cancelar
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  // Helper to close and remove modal
  const closeAndRemove = () => {
    window.closeModal(modal);
    modal.remove();
  };

  // Attach listeners safely
  modal.querySelector('#close-bulk-status').onclick = closeAndRemove;
  modal.querySelector('#cancel-bulk-status').onclick = closeAndRemove;
  modal.addEventListener('click', event => {
    if (event.target === modal) closeAndRemove();
  });

  modal.querySelector('#confirm-bulk-status').onclick = async () => {
    const status = modal.querySelector('#bulk-status-select').value;
    // Close first, then update
    closeAndRemove();
    await bulkUpdateOrderStatus(status);
  };
  window.openModal(modal, {
    initialFocus: '#bulk-status-select',
    onEscape: closeAndRemove
  });
}

// Promise-based confirmation dialog replacing window.prompt for destructive
// order actions. Returns the chosen value (choices mode), the trimmed input
// (requireExactText mode), or null when cancelled — same semantics as prompt().
function showOrderConfirmDialog({
  title,
  message = '',
  choices = null,
  requireExactText = null,
  requireTextLabel = '',
  cancelLabel = 'Cancelar'
}) {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.id = `order-confirm-${Date.now()}`;
    modal.className = 'modal hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'order-confirm-title');

    const bodyHtml = message
      ? `<p id="order-confirm-message" style="margin: 0 0 16px; color: var(--text-secondary); line-height: 1.5;">${escapeHtml(message)}</p>`
      : '';
    const inputHtml = requireExactText !== null ? `
      <div class="form-group">
        <label for="order-confirm-input">${escapeHtml(requireTextLabel || `Escribe exactamente: ${requireExactText}`)}</label>
        <input type="text" id="order-confirm-input" autocomplete="off" autocapitalize="characters"
          placeholder="${escapeHtml(String(requireExactText))}">
      </div>` : '';
    const choicesHtml = Array.isArray(choices) ? choices.map((choice, index) => `
      <button type="button" class="btn ${choice.className || 'btn-outline'}" data-choice-index="${index}"
        style="min-height: 48px; text-align: left;">${escapeHtml(choice.label)}</button>`).join('') : '';
    const confirmHtml = !choices && requireExactText !== null
      ? `<button type="button" class="btn btn-danger" id="order-confirm-accept" style="min-height: 48px;" disabled>Confirmar</button>`
      : '';

    modal.innerHTML = `
      <div class="modal-content" style="max-width: 440px;">
        <div class="modal-header">
          <h2 id="order-confirm-title">${escapeHtml(title)}</h2>
          <button type="button" class="close-modal" data-modal-close aria-label="Cerrar">&times;</button>
        </div>
        ${bodyHtml}
        ${inputHtml}
        <div class="form-actions" style="margin-top: 20px; display: flex; flex-direction: ${choices ? 'column' : 'row'}; gap: 12px;">
          ${choicesHtml}
          ${confirmHtml}
          <button type="button" class="btn btn-outline" data-modal-close style="min-height: 48px;">${cancelLabel}</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const finish = (value) => {
      window.closeModal(modal);
      modal.remove();
      resolve(value);
    };

    modal.querySelectorAll('[data-modal-close]').forEach(control => {
      control.addEventListener('click', () => finish(null));
    });
    modal.addEventListener('click', event => {
      if (event.target === modal) finish(null);
    });

    modal.querySelectorAll('[data-choice-index]').forEach(button => {
      button.addEventListener('click', () => {
        finish(choices[Number(button.dataset.choiceIndex)].value);
      });
    });

    const input = modal.querySelector('#order-confirm-input');
    const accept = modal.querySelector('#order-confirm-accept');
    if (input && accept) {
      const syncEnabled = () => {
        const matches = input.value.trim() === String(requireExactText);
        accept.disabled = !matches;
        accept.setAttribute('aria-disabled', String(!matches));
      };
      input.addEventListener('input', syncEnabled);
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !accept.disabled) {
          event.preventDefault();
          finish(input.value.trim());
        }
      });
      accept.addEventListener('click', () => finish(input.value.trim()));
    }

    window.openModal(modal, {
      initialFocus: input ? '#order-confirm-input' : (modal.querySelector('[data-choice-index]') || null),
      onEscape: () => finish(null)
    });
  });
}

async function performOrderLifecycleAction(action, order, extra = {}) {
  if (!order?.id) throw new Error('Pedido invalido.');
  if (action === 'delete') return performOwnerOrderMutation('delete', order, {}, { confirmed: true, ...extra });
  const body = {
    action,
    orderId: order.id,
    confirmed: true,
    ...extra
  };
  if (!window.StoreApi?.authenticatedRequest) {
    throw new Error('No pudimos autenticar la accion. Recarga el dashboard.');
  }
  return window.StoreApi.authenticatedRequest('/api/orders/lifecycle', { body });
}

async function archiveOrder(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) {
    showNotification('Pedido no encontrado.', 'error');
    return;
  }
  if (isOrderArchived(order)) {
    showNotification('Ese pedido ya esta archivado.', 'info');
    return;
  }

  try {
    await performOrderLifecycleAction('archive', order);
    applyOrderLifecycleLocally(order.id, ORDER_LIFECYCLE_STATUS.ARCHIVED);
    selectedOrders.delete(order.id);
    refreshOrderDependentViews();
    showNotification('Pedido archivado. Puedes verlo en Archivados.', 'success');
  } catch (error) {
    console.error('Error archiving order:', error);
    showNotification(error?.message || 'No pudimos archivar el pedido.', 'error');
  }
}

async function restoreOrder(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) {
    showNotification('Pedido no encontrado.', 'error');
    return;
  }
  if (!isOrderArchived(order)) {
    showNotification('Ese pedido ya esta activo.', 'info');
    return;
  }

  try {
    await performOrderLifecycleAction('restore', order);
    applyOrderLifecycleLocally(order.id, ORDER_LIFECYCLE_STATUS.ACTIVE);
    selectedOrders.delete(order.id);
    refreshOrderDependentViews();
    showNotification('Pedido restaurado a Activos.', 'success');
  } catch (error) {
    console.error('Error restoring order:', error);
    showNotification(error?.message || 'No pudimos restaurar el pedido.', 'error');
  }
}

async function deleteArchivedOrder(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) {
    showNotification('Pedido no encontrado.', 'error');
    return;
  }
  if (!isOrderArchived(order)) {
    showNotification('Archiva el pedido antes de borrarlo permanentemente.', 'warning');
    return;
  }

  const expected = order.orderNumber || order.id;
  const confirmation = await showOrderConfirmDialog({
    title: 'Borrar pedido permanentemente',
    message: 'Esta acción no se puede deshacer. Confirma el número del pedido para continuar.',
    requireExactText: String(expected),
    requireTextLabel: `Escribe exactamente el número del pedido: ${expected}`
  });
  if (confirmation === null) return;
  if (confirmation !== String(expected).trim()) {
    showNotification('La confirmación no coincide. No se borró el pedido.', 'warning');
    return;
  }

  try {
    await performOrderLifecycleAction('delete', order, { confirmation: confirmation.trim() });
    removeOrderLocally(order.id);
    closeAllModals?.();
    refreshOrderDependentViews();
    showNotification('Pedido borrado permanentemente.', 'success');
  } catch (error) {
    console.error('Error deleting order:', error);
    showNotification(error?.message || 'No pudimos borrar el pedido.', 'error');
  }
}

async function runBulkLifecycle(action, candidateOrders, message) {
  let success = 0;
  let failed = 0;
  for (const order of candidateOrders) {
    try {
      await performOrderLifecycleAction(action, order);
      if (action === 'archive') applyOrderLifecycleLocally(order.id, ORDER_LIFECYCLE_STATUS.ARCHIVED);
      if (action === 'restore') applyOrderLifecycleLocally(order.id, ORDER_LIFECYCLE_STATUS.ACTIVE);
      success++;
    } catch (error) {
      console.error(`Bulk ${action} failed for ${order.id}:`, error);
      failed++;
    }
  }
  selectedOrders.clear();
  refreshOrderDependentViews();
  const suffix = failed > 0 ? ` ${failed} pedido(s) no se pudieron actualizar.` : '';
  showNotification(`${success} ${message}.${suffix}`, failed > 0 ? 'warning' : 'success');
}

async function bulkArchiveOrders() {
  const selected = orders.filter(order => selectedOrders.has(order.id) && !isOrderArchived(order));
  if (selected.length === 0) {
    showNotification('Selecciona pedidos activos para archivar.', 'warning');
    return;
  }
  await runBulkLifecycle('archive', selected, 'pedido(s) archivado(s)');
}

async function bulkRestoreOrders() {
  const selected = orders.filter(order => selectedOrders.has(order.id) && isOrderArchived(order));
  if (selected.length === 0) {
    showNotification('Selecciona pedidos archivados para restaurar.', 'warning');
    return;
  }
  await runBulkLifecycle('restore', selected, 'pedido(s) restaurado(s)');
}

async function bulkDeleteArchivedOrders() {
  const selected = orders.filter(order => selectedOrders.has(order.id) && isOrderArchived(order));
  if (selected.length === 0) {
    showNotification('Selecciona pedidos archivados para borrar.', 'warning');
    return;
  }
  const confirmation = await showOrderConfirmDialog({
    title: `Borrar ${selected.length} pedido(s) archivado(s)`,
    message: 'Los pedidos se borrarán permanentemente. Esta acción no se puede deshacer.',
    requireExactText: 'ELIMINAR',
    requireTextLabel: 'Escribe ELIMINAR para continuar'
  });
  if (confirmation !== 'ELIMINAR') {
    showNotification('No se borró ningún pedido.', 'info');
    return;
  }

  let success = 0;
  let failed = 0;
  for (const order of selected) {
    try {
      await performOrderLifecycleAction('delete', order, { confirmation: getOrderDisplayNumber(order) });
      removeOrderLocally(order.id);
      success++;
    } catch (error) {
      console.error(`Bulk delete failed for ${order.id}:`, error);
      failed++;
    }
  }
  selectedOrders.clear();
  refreshOrderDependentViews();
  const suffix = failed > 0 ? ` ${failed} pedido(s) no se pudieron borrar.` : '';
  showNotification(`${success} pedido(s) borrado(s) permanentemente.${suffix}`, failed > 0 ? 'warning' : 'success');
}

// Print selected orders
function printSelectedOrders() {
  const selectedOrdersList = orders.filter(o => selectedOrders.has(o.id));
  if (selectedOrdersList.length === 0) return;

  const printWindow = window.open('', '_blank');
  const statusLabels = orderStatusLabels();

  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Pedidos - ${escapeHtml(currentStore?.name || 'Tienda')}</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 20px; }
        h1 { color: #333; }
        .order { border: 1px solid #ddd; margin: 20px 0; padding: 15px; page-break-inside: avoid; }
        .order-header { display: flex; justify-content: space-between; margin-bottom: 15px; }
        .order-info { margin: 10px 0; }
        .order-items { margin: 15px 0; }
        .order-item { display: flex; justify-content: space-between; padding: 5px 0; }
        .order-total { font-weight: bold; font-size: 1.2em; margin-top: 15px; padding-top: 15px; border-top: 2px solid #333; }
        @media print { .no-print { display: none; } }
      </style>
    </head>
    <body>
      <h1>Pedidos - ${escapeHtml(currentStore?.name || 'Tienda')}</h1>
      <p>Fecha de impresión: ${new Date().toLocaleString(dashboardDateLocale())}</p>
      ${selectedOrdersList.map(order => {
    const orderDate = order.createdAt?.toDate
      ? order.createdAt.toDate().toLocaleString(dashboardDateLocale())
      : new Date(order.createdAt).toLocaleString(dashboardDateLocale());
    return `
          <div class="order">
            <div class="order-header">
              <div><strong>Pedido #${escapeHtml(order.orderNumber || order.id.substring(0, 8))}</strong></div>
              <div>${statusLabels[order.status] || 'Pendiente'}</div>
            </div>
            <div class="order-info">
              <p><strong>Cliente:</strong> ${escapeHtml(order.customerName || 'Sin nombre')}</p>
              <p><strong>Teléfono:</strong> ${escapeHtml(order.customerPhone || 'N/A')}</p>
              <p><strong>Fecha:</strong> ${orderDate}</p>
            </div>
            <div class="order-items">
              <h3>Productos:</h3>
              ${(order.items || []).map(item => {
                const variantStr = item.selectedVariants
                  ? ' <span style="font-size:0.85em;color:#888;">(' + Object.values(item.selectedVariants).map(v => escapeHtml(String(v))).join(' / ') + ')</span>'
                  : '';
                return `
                <div class="order-item">
                  <span>${escapeHtml(item.name)}${variantStr} x${item.quantity}</span>
                  <span>${dashboardMoney((item.price * item.quantity))}</span>
                </div>`;
              }).join('')}
            </div>
            <div class="order-total">
              Total: ${dashboardMoney((order.total || 0))}
            </div>
          </div>
        `;
  }).join('')}
    </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.print();
}

function openOrderDetailFromAction(event, orderId) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  return showOrderDetail(orderId);
}

// Show order detail
async function showOrderDetail(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) {
    showNotification('Pedido no encontrado.', 'error');
    return;
  }

  const modal = document.getElementById('order-detail-modal');
  const content = document.getElementById('order-detail-content');
  if (!modal || !content) return;

  const orderDate = order.createdAt?.toDate
    ? order.createdAt.toDate().toLocaleString(dashboardDateLocale())
    : new Date(order.createdAt).toLocaleString(dashboardDateLocale());

  const statusLabels = orderStatusLabels();

  const paymentLabels = {
    'stripe_checkout': 'Stripe (integrado)',
    'mercadopago_checkout': 'Mercado Pago (integrado)',
    'paypal_checkout': 'PayPal (integrado)',
    'whatsapp': 'WhatsApp / Efectivo',
    'paypal': 'PayPal',
    'paypal_link': 'PayPal.me (verificación manual)',
    'mercadolibre': 'Mercado Pago',
    'mercadopago_link': 'Mercado Pago (verificación manual)'
  };

  const orderNumber = getOrderDisplayNumber(order);
  const hasNotes = order.customerNotes && order.customerNotes.trim() !== '';
  const hasEmail = order.customerEmail && order.customerEmail.trim() !== '';
  const hasAddress = order.customerAddress && order.customerAddress.trim() !== '';
  const archived = isOrderArchived(order);

  content.innerHTML = `
    <div class="order-detail" style="padding: 24px;">
      <!-- Order Header with Number and Status -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; flex-wrap: wrap; gap: 12px;">
        <div>
          <div style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 4px;">Número de Pedido</div>
          <div style="font-size: 1.4rem; font-weight: 700; color: var(--primary-color);">${escapeHtml(orderNumber)}</div>
          ${archived ? '<div style="margin-top:6px; color:#6b7280; font-size:.85rem;"><i class="fas fa-archive"></i> Pedido archivado</div>' : ''}
        </div>
        <div class="order-status ${order.status || 'pending'}" style="padding: 8px 16px; border-radius: 20px; font-size: 0.9rem;">
          ${statusLabels[order.status] || 'Pendiente'}
        </div>
      </div>

      <!-- Customer Info Section -->
      <div style="background: var(--background-card); border-radius: 12px; padding: 20px; margin-bottom: 20px;">
        <h3 style="margin: 0 0 16px 0; font-size: 1rem; color: var(--text-color); display: flex; align-items: center; gap: 8px;">
          <i class="fas fa-user"></i> Información del Cliente
        </h3>
        <div class="order-info" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px;">
          <div class="order-info-item">
            <div class="order-info-label" style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px;">Nombre</div>
            <div class="order-info-value" style="font-weight: 500;">${escapeHtml(order.customerName || 'Sin nombre')}</div>
          </div>
          <div class="order-info-item">
            <div class="order-info-label" style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px;">Teléfono</div>
            <div class="order-info-value" style="font-weight: 500;">
              ${order.customerPhone ? `
                ${renderOrderContact(order.customerPhone, 'phone')}
              ` : 'N/A'}
            </div>
          </div>
          ${hasEmail ? `
          <div class="order-info-item">
            <div class="order-info-label" style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px;">Email</div>
            <div class="order-info-value" style="font-weight: 500;">
              ${renderOrderContact(order.customerEmail, 'email')}
            </div>
          </div>
          ` : ''}
          ${hasAddress ? `
          <div class="order-info-item" style="grid-column: 1 / -1;">
            <div class="order-info-label" style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px;">Dirección</div>
            <div class="order-info-value" style="font-weight: 500;">${escapeHtml(order.customerAddress)}</div>
          </div>
          ` : ''}
        </div>
        ${hasNotes ? `
        <div style="margin-top: 16px; padding: 12px; background: rgba(99, 102, 241, 0.1); border-radius: 8px; border-left: 3px solid var(--primary-color);">
          <div style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px;">
            <i class="fas fa-sticky-note"></i> Notas del Cliente
          </div>
          <div style="color: var(--text-color);">${escapeHtml(order.customerNotes)}</div>
        </div>
        ` : ''}
      </div>

      <!-- Order Details Section -->
      <div style="background: var(--background-card); border-radius: 12px; padding: 20px; margin-bottom: 20px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
          <h3 style="margin: 0; font-size: 1rem; color: var(--text-color); display: flex; align-items: center; gap: 8px;">
            <i class="fas fa-shopping-bag"></i> Productos
          </h3>
          <div style="font-size: 0.85rem; color: var(--text-secondary);">
            ${orderDate}
          </div>
        </div>
        <div class="order-items" style="border-top: 1px solid var(--border-color); padding-top: 12px;">
          ${(order.items || []).map(item => {
            const variantStr = item.selectedVariants
              ? '<div style="font-size:0.8em;color:var(--text-secondary,#888);margin-top:2px;">' + Object.values(item.selectedVariants).map(v => escapeHtml(String(v))).join(' / ') + '</div>'
              : '';
            return `
            <div class="order-item" style="display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--border-color);">
              <div style="display: flex; align-items: center; gap: 12px;">
                <span class="order-item-quantity" style="background: var(--primary-color); color: white; padding: 4px 8px; border-radius: 6px; font-size: 0.85rem; font-weight: 600;">x${item.quantity}</span>
                <div>
                  <span class="order-item-name" style="font-weight: 500;">${escapeHtml(item.name)}</span>
                  ${variantStr}
                </div>
              </div>
              <span class="order-item-price" style="font-weight: 600; color: var(--primary-color);">${dashboardMoney((item.price * item.quantity))}</span>
            </div>`;
          }).join('')}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 16px; margin-top: 8px;">
          <div>
            <div style="font-size: 0.85rem; color: var(--text-secondary);">Método de Pago</div>
            <div style="font-weight: 500;">${paymentLabels[order.paymentMethod] || escapeHtml(order.paymentMethod || 'WhatsApp')}</div>
            ${renderOrderPaymentState(order, { action: true })}
          </div>
          <div style="text-align: right;">
            <div style="font-size: 0.85rem; color: var(--text-secondary);">Total</div>
            <div style="font-size: 1.5rem; font-weight: 700; color: var(--primary-color);">${dashboardMoney(order.total)}</div>
          </div>
        </div>
      </div>

      ${order.deliveryType === 'delivery' ? `
      <!-- Shipping/Tracking Section -->
      <div style="background: linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(6, 182, 212, 0.1)); border-radius: 12px; padding: 20px; margin-bottom: 20px; border: 1px solid rgba(16, 185, 129, 0.2);">
        <h3 style="margin: 0 0 16px 0; font-size: 1rem; color: var(--text-color); display: flex; align-items: center; gap: 8px;">
          <i class="fas fa-truck" style="color: #10b981;"></i> Información de Envío
          ${order.trackingNumber ? '<span style="background: #10b981; color: white; padding: 2px 8px; border-radius: 10px; font-size: 0.7rem; margin-left: 8px;">EN ENVÍO</span>' : ''}
        </h3>
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
          <i class="fas fa-map-marker-alt" style="color: #10b981; width: 16px;"></i>
          <span style="font-weight: 500;">${escapeHtml(order.customerAddress || 'Dirección no especificada')}</span>
        </div>
        ${order.trackingNumber ? `
        <div style="background: white; border-radius: 8px; padding: 12px; margin-top: 12px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <div style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px;">
                ${getCarrierLabel(order.trackingCarrier)} - Número de Guía
              </div>
              <div style="font-weight: 600; font-size: 1.1rem; font-family: monospace; color: var(--text-color);">
                ${escapeHtml(order.trackingNumber)}
              </div>
            </div>
            <div style="display: flex; gap: 8px;">
              <button class="btn btn-outline" style="padding: 8px 12px;" data-action="copyTrackingNumber" data-arg1="${escapeHtml(order.trackingNumber)}" title="Copiar número de guía">
                <i class="fas fa-copy"></i>
              </button>
              ${getCarrierTrackingUrl(order.trackingCarrier, order.trackingNumber) ? `
              <a href="${getCarrierTrackingUrl(order.trackingCarrier, order.trackingNumber)}" target="_blank" class="btn btn-primary" style="padding: 8px 16px; text-decoration: none;">
                <i class="fas fa-external-link-alt"></i> Rastrear
              </a>
              ` : ''}
            </div>
          </div>
        </div>
        ` : `
        <div style="text-align: center; padding: 16px; background: rgba(255, 255, 255, 0.5); border-radius: 8px; margin-top: 12px;">
          <i class="fas fa-box-open" style="font-size: 1.5rem; color: #9ca3af; margin-bottom: 8px;"></i>
          <p style="margin: 0; color: #6b7280; font-size: 0.9rem;">No hay información de envío aún</p>
          <button class="btn btn-outline" style="margin-top: 12px; padding: 8px 16px;" data-action="showEditOrderModal" data-arg1="${order.id}">
            <i class="fas fa-plus"></i> Agregar Guía
          </button>
        </div>
        `}
      </div>
      ` : ''}

      <!-- Actions Section -->
      <div class="order-actions" style="display: flex; flex-wrap: wrap; gap: 12px;">
        ${order.status === 'pending' && canFulfillOrder(order) ? `
          <button class="btn btn-primary" data-action="setOrderStatusFromModal" data-arg1="${order.id}" data-arg2="processing">
            <i class="fas fa-check"></i> Aceptar Pedido
          </button>
          ${order.integratedPayment !== true ? `<button class="btn btn-outline" style="border-color: #ef4444; color: #ef4444;" data-action="setOrderStatusFromModal" data-arg1="${order.id}" data-arg2="cancelled">
            <i class="fas fa-times"></i> Cancelar
          </button>` : ''}
        ` : order.status === 'processing' && canFulfillOrder(order) ? `
          <button class="btn btn-primary" data-action="setOrderStatusFromModal" data-arg1="${order.id}" data-arg2="completed">
            <i class="fas fa-check-circle"></i> Marcar como Completado
          </button>
        ` : order.status === 'cancelled' && order.integratedPayment !== true ? `
          <button class="btn btn-secondary" data-action="setOrderStatusFromModal" data-arg1="${order.id}" data-arg2="pending">
            <i class="fas fa-undo"></i> Reactivar Pedido
          </button>
        ` : ''}
        ${order.customerPhone ? `
          <a href="https://wa.me/${order.customerPhone.replace(/\D/g, '')}?text=Hola!%20Gracias%20por%20tu%20pedido%20${escapeHtml(orderNumber)}.%20"
             target="_blank"
             class="btn btn-secondary" style="background: #25D366; border-color: #25D366; color: white;">
            <i class="fab fa-whatsapp"></i> WhatsApp
          </a>
        ` : ''}
        <button class="btn btn-outline" data-action="showEditOrderModal" data-arg1="${order.id}">
          <i class="fas fa-edit"></i> Editar
        </button>
        ${archived ? `
          <button class="btn btn-secondary" data-action="restoreOrderFromModal" data-arg1="${order.id}">
            <i class="fas fa-undo"></i> Restaurar
          </button>
          <button class="btn btn-outline" style="border-color: #ef4444; color: #ef4444;" data-action="deleteArchivedOrder" data-arg1="${order.id}">
            <i class="fas fa-trash"></i> Borrar permanente
          </button>
        ` : `
          <button class="btn btn-outline" data-action="archiveOrderFromModal" data-arg1="${order.id}">
            <i class="fas fa-archive"></i> Archivar
          </button>
        `}
      </div>
    </div>
  `;

  // Fix buttons in header (which are outside content.innerHTML but in the modal)
  const printBtn = document.getElementById('print-order-btn');
  if (printBtn) {
    // Clone to remove old listeners if any
    const newBtn = printBtn.cloneNode(true);
    if (printBtn.parentNode) {
      printBtn.parentNode.replaceChild(newBtn, printBtn);
      newBtn.onclick = () => printOrderReceipt(order.id);
    }
  }

  // Hide non-functional buttons
  const exportBtn = document.getElementById('export-order-btn');
  if (exportBtn) exportBtn.style.display = 'none';

  const shareBtn = document.getElementById('share-order-btn');
  if (shareBtn) shareBtn.style.display = 'none';

  window.openModal(modal, { initialFocus: '.close-modal' });
}

// Show edit order modal
function showEditOrderModal(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) {
    showNotification('Pedido no encontrado.', 'error');
    return;
  }

  // Create the edit modal dynamically
  let editModal = document.getElementById('edit-order-modal');
  if (!editModal) {
    editModal = document.createElement('div');
    editModal.id = 'edit-order-modal';
    editModal.className = 'modal hidden';
    editModal.setAttribute('role', 'dialog');
    editModal.setAttribute('aria-modal', 'true');
    editModal.setAttribute('aria-labelledby', 'edit-order-modal-title');
    document.body.appendChild(editModal);
  }

  const orderNumber = order.orderNumber || order.id.substring(0, 8).toUpperCase();

  editModal.innerHTML = `
    <div class="modal-content" style="max-width: 600px;">
      <div class="modal-header">
        <h2 id="edit-order-modal-title"><i class="fas fa-edit"></i> Editar Pedido #${escapeHtml(orderNumber)}</h2>
        <button type="button" class="close-modal" data-modal-close aria-label="Cerrar">&times;</button>
      </div>
      <div class="modal-body">
        <form id="edit-order-form">
          <input type="hidden" id="edit-order-id" value="${order.id}">

          <div class="form-group">
            <label for="edit-customer-name">Nombre del Cliente *</label>
            <input type="text" id="edit-customer-name" value="${escapeHtml(order.customerName || '')}" required>
          </div>

          <div class="form-group">
            <label for="edit-customer-phone">Teléfono</label>
            <input type="tel" id="edit-customer-phone" value="${escapeHtml(order.customerPhone || '')}" placeholder="+52 55 1234 5678">
          </div>

          <div class="form-group">
            <label for="edit-customer-email">Email</label>
            <input type="email" id="edit-customer-email" value="${escapeHtml(order.customerEmail || '')}">
          </div>

          <div class="form-group">
            <label for="edit-customer-address">Dirección</label>
            <input type="text" id="edit-customer-address" value="${escapeHtml(order.customerAddress || '')}" placeholder="Calle, Número, Colonia, Ciudad">
          </div>

          <div class="form-group">
            <label for="edit-customer-notes">Notas</label>
            <textarea id="edit-customer-notes" rows="3" placeholder="Notas adicionales del pedido">${escapeHtml(order.customerNotes || '')}</textarea>
          </div>

          <div class="form-group">
            <label for="edit-order-status">Estado del Pedido</label>
            <select id="edit-order-status">
              ${buildStatusOptions(order.status || 'pending')}
            </select>
          </div>

          ${order.deliveryType === 'delivery' ? `
          <div style="margin-top: 20px; padding: 16px; background: linear-gradient(135deg, rgba(99, 102, 241, 0.1), rgba(139, 92, 246, 0.1)); border-radius: 12px; border: 1px solid rgba(99, 102, 241, 0.2);">
            <h4 style="margin: 0 0 16px 0; font-size: 1rem; color: var(--text-color); display: flex; align-items: center; gap: 8px;">
              <i class="fas fa-truck" style="color: var(--primary-color);"></i> Información de Envío
            </h4>
            <div class="form-group" style="margin-bottom: 12px;">
              <label for="edit-tracking-carrier">Paquetería</label>
              <select id="edit-tracking-carrier">
                <option value="" ${!order.trackingCarrier ? 'selected' : ''}>Seleccionar paquetería...</option>
                <option value="fedex" ${order.trackingCarrier === 'fedex' ? 'selected' : ''}>Fedex</option>
                <option value="dhl" ${order.trackingCarrier === 'dhl' ? 'selected' : ''}>DHL</option>
                <option value="estafeta" ${order.trackingCarrier === 'estafeta' ? 'selected' : ''}>Estafeta</option>
                <option value="paquetexpress" ${order.trackingCarrier === 'paquetexpress' ? 'selected' : ''}>Paquete Express</option>
                <option value="99minutos" ${order.trackingCarrier === '99minutos' ? 'selected' : ''}>99 Minutos</option>
                <option value="redpack" ${order.trackingCarrier === 'redpack' ? 'selected' : ''}>Redpack</option>
                <option value="ups" ${order.trackingCarrier === 'ups' ? 'selected' : ''}>UPS</option>
                <option value="otro" ${order.trackingCarrier === 'otro' ? 'selected' : ''}>Otro</option>
              </select>
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <label for="edit-tracking-number">Número de Guía</label>
              <input type="text" id="edit-tracking-number" value="${escapeHtml(order.trackingNumber || '')}" placeholder="Ingresa el número de rastreo">
            </div>
          </div>
          ` : ''}
        </form>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" data-modal-close>Cancelar</button>
        <button type="button" class="btn btn-primary" data-action="handleEditOrder">
          <i class="fas fa-save"></i> Guardar Cambios
        </button>
      </div>
    </div>
  `;

  const detailModal = document.getElementById('order-detail-modal');
  window.markDashboardModalClean?.(editModal);
  const openOptions = {
    initialFocus: '#edit-customer-name',
    onEscape: closeEditOrderModal
  };
  if (detailModal?.classList.contains('show') && window.replaceModal) {
    window.replaceModal(detailModal, editModal, openOptions);
  } else {
    window.openModal(editModal, openOptions);
  }
}

// Close edit order modal
function closeEditOrderModal(options = {}) {
  const modal = document.getElementById('edit-order-modal');
  if (!modal) return;
  if (window.requestCloseDashboardModal) {
    window.requestCloseDashboardModal(modal, { force: options.force === true, reason: 'edit-order-close' });
  } else {
    window.closeModal(modal);
  }
}

// Handle edit order form submission
async function handleEditOrder() {
  const orderId = document.getElementById('edit-order-id')?.value;
  if (!orderId) {
    showNotification('Error: ID del pedido no encontrado.', 'error');
    return;
  }

  const customerName = document.getElementById('edit-customer-name')?.value?.trim();
  if (!customerName) {
    showNotification('El nombre del cliente es requerido.', 'error');
    return;
  }

  const newStatus = document.getElementById('edit-order-status')?.value || 'pending';

  // Validate status transition
  const order = orders.find(o => o.id === orderId);
  if (order) {
    const currentStatus = order.status || 'pending';
    const allowed = VALID_STATUS_TRANSITIONS[currentStatus] || [];
    if (newStatus !== currentStatus && !allowed.includes(newStatus)) {
      showNotification(`No se puede cambiar de "${currentStatus}" a "${newStatus}".`, 'warning');
      return;
    }
  }

  const updatedData = {
    customerName: customerName,
    customerPhone: document.getElementById('edit-customer-phone')?.value?.trim() || '',
    customerEmail: document.getElementById('edit-customer-email')?.value?.trim() || '',
    customerAddress: document.getElementById('edit-customer-address')?.value?.trim() || '',
    customerNotes: document.getElementById('edit-customer-notes')?.value?.trim() || '',
    status: newStatus
  };

  // Add tracking info if fields exist (only for delivery orders)
  const trackingCarrier = document.getElementById('edit-tracking-carrier')?.value || '';
  const trackingNumber = document.getElementById('edit-tracking-number')?.value?.trim() || '';
  if (trackingCarrier || trackingNumber) {
    updatedData.trackingCarrier = trackingCarrier;
    updatedData.trackingNumber = trackingNumber;
  }

  try {
    await performOwnerOrderMutation('update', order, updatedData);

    showNotification('Pedido actualizado exitosamente.', 'success');
    closeEditOrderModal({ force: true });

    // The real-time listener will automatically update the orders list
  } catch (error) {
    console.error('Error updating order:', error);
    showNotification(error.message || 'Error al actualizar el pedido.', 'error');
  }
}

// Make edit functions globally available
window.showEditOrderModal = showEditOrderModal;
window.closeEditOrderModal = closeEditOrderModal;
window.handleEditOrder = handleEditOrder;

// Show create order modal
function showCreateOrderModal() {
  const modal = document.getElementById('create-order-modal');
  if (!modal) {
    console.error('create-order-modal not found in DOM');
    if (typeof showNotification === 'function') {
      showNotification('No pudimos abrir el formulario de pedidos. Inténtalo de nuevo.', 'error');
    }
    return;
  }

  // Reset form
  const form = document.getElementById('create-order-form');
  if (form) {
    form.reset();

    // Default date to today
    const dateInput = document.getElementById('order-date');
    if (dateInput) {
      dateInput.valueAsDate = new Date();
    }
  }

  // Reset order items
  window.currentOrderItems = [];

  // Update UI components if functions exist
  if (typeof updateOrderItemsList === 'function') updateOrderItemsList();
  if (typeof updateOrderTotal === 'function') updateOrderTotal();
  if (typeof updateOrderSummary === 'function') updateOrderSummary();

  // Load products for dropdown
  if (typeof loadProductsForOrder === 'function') {
    loadProductsForOrder();
  }
  window.prepareDashboardModalOperation?.(modal, 'order');
  window.setDashboardModalOperationState?.(modal, 'idle');
  window.markDashboardModalClean?.(modal);
  window.openModal(modal, {
    initialFocus: '#order-customer-name',
    onEscape: () => {
      if (window.requestCloseDashboardModal) {
        window.requestCloseDashboardModal(modal, { reason: 'escape' });
      } else {
        window.closeModal(modal);
      }
    }
  });
}
window.showCreateOrderModal = showCreateOrderModal;

// Load products for order creation
function loadProductsForOrder() {
  const productSelect = document.getElementById('order-item-product');
  if (!productSelect) return;

  productSelect.innerHTML = '<option value="">Selecciona un producto</option>';

  if (!products || products.length === 0) {
    productSelect.innerHTML += '<option value="" disabled>No hay productos disponibles</option>';
    return;
  }

  products.forEach(product => {
    const option = document.createElement('option');
    option.value = product.id;
    option.setAttribute('data-price', product.price || 0);
    option.textContent = `${product.name} - ${dashboardMoney((product.price || 0))}`;
    productSelect.appendChild(option);
  });
}

// Update order items list
function updateOrderItemsList() {
  const itemsList = document.getElementById('order-items-list');
  if (!itemsList) return;

  if (!window.currentOrderItems || window.currentOrderItems.length === 0) {
    itemsList.innerHTML = `
      <div class="empty-state" style="padding: 20px; text-align: center; color: #718096;">
        <i class="fas fa-box-open"></i>
        <p>No hay productos agregados. Selecciona productos de tu tienda.</p>
      </div>
    `;
    return;
  }

  itemsList.innerHTML = window.currentOrderItems.map((item, index) => {
    const subtotal = (item.price || 0) * (item.quantity || 1);
    const variantStr = item.selectedVariants
      ? '<div style="font-size:0.8em;color:#888;margin-top:2px;">' + Object.values(item.selectedVariants).map(v => escapeHtml(String(v))).join(' / ') + '</div>'
      : '';
    return `
      <div class="order-item-row" style="display: flex; justify-content: space-between; align-items: center; padding: 12px; background: #f7fafc; border-radius: 8px; margin-bottom: 8px;">
        <div>
          <strong>${escapeHtml(item.name)}</strong>
          ${variantStr}
          <div style="font-size: 0.9rem; color: #718096;">
            Cantidad: ${item.quantity} x ${dashboardMoney((item.price || 0))} = ${dashboardMoney(subtotal)}
          </div>
        </div>
        <button type="button" class="btn btn-outline btn-small" data-action="removeOrderItem" data-arg1="${index}" style="margin-left: 12px;">
          <i class="fas fa-trash"></i>
        </button>
      </div>
    `;
  }).join('');
}

// Update order total
function updateOrderTotal() {
  const totalPreview = document.getElementById('order-total-preview');
  if (!totalPreview) return;

  if (!window.currentOrderItems || window.currentOrderItems.length === 0) {
    totalPreview.textContent = '$0.00';
    return;
  }

  const total = window.currentOrderItems.reduce((sum, item) => {
    return sum + ((item.price || 0) * (item.quantity || 1));
  }, 0);

  totalPreview.textContent = `${dashboardMoney(total)}`;
}

// Remove order item
function removeOrderItem(index) {
  if (!window.currentOrderItems) return;
  if (!Number.isInteger(index) || index < 0 || index >= window.currentOrderItems.length) return;
  const removed = window.currentOrderItems.splice(index, 1);
  if (removed.length === 0) return;
  updateOrderItemsList();
  updateOrderTotal();
  window.markDashboardModalDirty?.('create-order-modal');
}

// Handle add order item form
function handleAddOrderItem(e) {
  e.preventDefault();
  const form = e.target;
  const formData = new FormData(form);

  const productId = formData.get('product');
  const quantity = parseInt(formData.get('quantity')) || 1;
  const price = parseFloat(formData.get('price')) || 0;

  if (!productId) {
    showNotification('Selecciona un producto.', 'error');
    return;
  }

  const product = products.find(p => p.id === productId);
  if (!product) {
    showNotification('Producto no encontrado.', 'error');
    return;
  }

  if (!window.currentOrderItems) {
    window.currentOrderItems = [];
  }

  window.currentOrderItems.push({
    id: productId,
    productId,
    name: product.name,
    quantity: quantity,
    price: price || product.price || 0
  });

  updateOrderItemsList();
  updateOrderTotal();
  window.markDashboardModalDirty?.('create-order-modal');

  // Close modal and reset form
  const modal = document.getElementById('add-order-item-modal');
  form.reset();
  window.markDashboardModalClean?.(modal);
  if (modal) window.closeModal(modal);
}

// Handle create order form
async function handleCreateOrder(e) {
  e.preventDefault();
  const form = e.target;
  const modal = form.closest('.modal');
  if (form.dataset.operationState === 'saving' || form.dataset.operationState === 'saved') return;
  const formData = new FormData(form);

  if (!currentStore) {
    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'Selecciona un negocio antes de crear el pedido.'
    });
    showNotification('Selecciona un negocio primero.', 'error');
    return;
  }

  if (!window.currentOrderItems || window.currentOrderItems.length === 0) {
    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'Agrega al menos un producto al pedido.'
    });
    showNotification('Agrega al menos un producto al pedido.', 'error');
    return;
  }

  const customerName = formData.get('customer-name')?.trim();
  if (!customerName) {
    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'Ingresa el nombre del cliente.'
    });
    showNotification('Ingresa el nombre del cliente.', 'error');
    return;
  }

  const targetStoreId = currentStore.id;
  const targetItems = window.currentOrderItems.map(item => ({
    ...item,
    ...(item.selectedVariants ? { selectedVariants: { ...item.selectedVariants } } : {})
  }));
  const total = targetItems.reduce((sum, item) => {
    return sum + ((item.price || 0) * (item.quantity || 1));
  }, 0);
  const operationKey = window.getDashboardModalOperationKey?.(modal, 'order') ||
    `order-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const generateOrderNumber = typeof window.generateOrderNumber === 'function'
    ? window.generateOrderNumber
    : function () {
      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      const seconds = String(now.getSeconds()).padStart(2, '0');
      const random = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
      return `PED-${year}${month}${day}-${hours}${minutes}${seconds}-${random}`;
    };
  const orderNumber = form.dataset.pendingOrderNumber || generateOrderNumber();
  form.dataset.pendingOrderNumber = orderNumber;

  const orderData = {
    customerName: customerName,
    customerPhone: formData.get('customer-phone')?.trim() || '',
    customerEmail: formData.get('customer-email')?.trim() || '',
    deliveryType: formData.get('delivery-type') || 'pickup',
    customerAddress: formData.get('customer-address')?.trim() || '',
    items: targetItems,
    total: total,
    status: formData.get('status') || 'pending',
    paymentMethod: formData.get('payment-method') || 'whatsapp',
    customerNotes: formData.get('notes')?.trim() || '',
    orderNumber,
    clientOperationId: operationKey
  };

  // Submit button might be outside the form (in modal footer) but with form attribute
  const submitButton = e.submitter || document.querySelector(`button[type="submit"][form="${form.id}"]`);
  window.setDashboardModalOperationState?.(modal, 'saving', {
    message: 'Creando el pedido...'
  });
  const stopLoading = submitButton ? showLoadingButton(submitButton, 'Creando pedido...') : () => { };
  let persistenceCommitted = false;
  let persistenceError = null;

  try {
    if (typeof createOrderManually !== 'function') throw new Error('Recarga el dashboard para crear pedidos.');
    await createOrderManually(targetStoreId, orderData, { operationKey, orderNumber, silent: true });
    persistenceCommitted = true;
  } catch (error) {
    persistenceError = error;
  }

  if (!persistenceCommitted) {
    console.error('Error creating order:', persistenceError);
    stopLoading();
    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'No pudimos crear el pedido. Tus cambios siguen en el formulario.'
    });
    showNotification(persistenceError?.message || 'No pudimos crear el pedido. Revisa los datos e inténtalo de nuevo.', 'error');
    return;
  }

  stopLoading();
  window.setDashboardModalOperationState?.(modal, 'saved', {
    message: 'Pedido creado correctamente.',
    buttonLabel: '¡Pedido creado!'
  });
  window.markDashboardModalClean?.(modal);
  window.requestCloseDashboardModal?.(modal, { force: true, reason: 'saved' });
  showNotification(`Pedido creado exitosamente. Número de pedido: ${orderNumber}`, 'success');

  try {
    const refreshed = await loadOrders(true, { silent: true });
    if (!refreshed) {
      showNotification('El pedido se guardó. Actualiza la lista si todavía no aparece.', 'warning');
    }
  } catch (refreshError) {
    console.error('Order saved but dashboard refresh failed:', refreshError);
    showNotification('El pedido se guardó. Actualiza la lista si todavía no aparece.', 'warning');
  }
}

// Setup order creation form listeners
function setupOrderCreationListeners() {
  // Add order item button
  const addOrderItemBtn = document.getElementById('add-order-item-btn');
  if (addOrderItemBtn) {
    // Remove existing event listeners by cloning
    const newBtn = addOrderItemBtn.cloneNode(true);
    if (addOrderItemBtn.parentNode) {
      addOrderItemBtn.parentNode.replaceChild(newBtn, addOrderItemBtn);

      newBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openAddOrderItemModal();
      });
    }
  } else {
    console.error('Add order item button not found');
  }

  // Add order item form
  const addOrderItemForm = document.getElementById('add-order-item-form');
  if (addOrderItemForm) {
    const newForm = addOrderItemForm.cloneNode(true);
    if (addOrderItemForm.parentNode) {
      addOrderItemForm.parentNode.replaceChild(newForm, addOrderItemForm);
      newForm.addEventListener('submit', handleAddOrderItem);

      // Re-attach select listener to the new form
      const orderItemProduct = newForm.querySelector('#order-item-product');
      if (orderItemProduct) {
        orderItemProduct.addEventListener('change', (e) => {
          const option = e.target.options[e.target.selectedIndex];
          const price = option.getAttribute('data-price') || 0;
          const priceInput = document.getElementById('order-item-price');
          if (priceInput) {
            priceInput.value = parseFloat(price).toFixed(2);
          }
        });
      }
    }
  }

  // Create order form
  const createOrderForm = document.getElementById('create-order-form');
  if (createOrderForm) {
    const newForm = createOrderForm.cloneNode(true);
    if (createOrderForm.parentNode) {
      createOrderForm.parentNode.replaceChild(newForm, createOrderForm);
      newForm.addEventListener('submit', handleCreateOrder);
    }
  }
}

// ============================================
// Print Order Receipt
// ============================================

// Print order receipt
function printOrderReceipt(orderId) {
  const order = orders.find(o => o.id === orderId);
  if (!order) {
    showNotification('Pedido no encontrado.', 'error');
    return;
  }

  const orderDate = order.createdAt?.toDate
    ? order.createdAt.toDate().toLocaleString(dashboardDateLocale())
    : new Date(order.createdAt).toLocaleString(dashboardDateLocale());

  const printWindow = window.open('', '_blank');

  const itemsHtml = (order.items || []).map(item => {
    const variantStr = item.selectedVariants
      ? '<br><span style="font-size:0.85em;color:#888;">' + Object.values(item.selectedVariants).map(v => escapeHtml(String(v))).join(' / ') + '</span>'
      : '';
    return `
    <tr>
      <td style="padding: 8px; border-bottom: 1px solid #ddd;">${escapeHtml(item.name)}${variantStr}</td>
      <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: center;">${item.quantity}</td>
      <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: right;">${dashboardMoney((item.price || 0))}</td>
      <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: right;">${dashboardMoney(((item.price || 0) * (item.quantity || 1)))}</td>
    </tr>`;
  }).join('');

  printWindow.document.write(`
    <html>
      <head>
        <title>Recibo de Pedido #${escapeHtml(order.orderNumber || order.id)}</title>
        <style>
          body { font-family: 'Helvetica', 'Arial', sans-serif; padding: 20px; max-width: 800px; margin: 0 auto; line-height: 1.6; }
          .header { text-align: center; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 2px solid #333; }
          .store-name { font-size: 24px; font-weight: bold; margin-bottom: 5px; }
          .order-details { display: flex; justify-content: space-between; margin-bottom: 30px; }
          .order-info, .customer-info { width: 48%; }
          h3 { font-size: 16px; border-bottom: 1px solid #ddd; padding-bottom: 5px; margin-bottom: 10px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
          th { background: #f9f9f9; text-align: left; padding: 10px; border-bottom: 2px solid #ddd; }
          .totals { text-align: right; }
          .total-row { font-size: 18px; font-weight: bold; padding-top: 10px; border-top: 2px solid #333; display: inline-block; margin-top: 10px; }
          .footer { text-align: center; margin-top: 50px; font-size: 12px; color: #777; border-top: 1px solid #ddd; padding-top: 20px; }
          @media print {
            body { max-width: 100%; padding: 0; }
            button { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="store-name">${escapeHtml(currentStore?.name || 'Tienda')}</div>
          <div>Recibo de Pedido</div>
        </div>

        <div class="order-details">
          <div class="order-info">
            <h3>Detalles del Pedido</h3>
            <div><strong>Nº Pedido:</strong> #${escapeHtml(order.orderNumber || order.id)}</div>
            <div><strong>Fecha:</strong> ${orderDate}</div>
            <div><strong>Estado:</strong> ${orderStatusLabels()[order.status] || orderStatusLabels().pending}</div>
            <div><strong>Método de Pago:</strong> ${escapeHtml(order.paymentMethod || 'WhatsApp')}</div>
            ${renderOrderPaymentState(order)}
          </div>
          <div class="customer-info">
            <h3>Cliente</h3>
            <div><strong>Nombre:</strong> ${escapeHtml(order.customerName || 'N/A')}</div>
            <div><strong>Teléfono:</strong> ${escapeHtml(order.customerPhone || 'N/A')}</div>
            <div><strong>Email:</strong> ${escapeHtml(order.customerEmail || 'N/A')}</div>
            <div><strong>Dirección:</strong> ${escapeHtml(order.customerAddress || 'N/A')}</div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Producto</th>
              <th style="text-align: center;">Cant.</th>
              <th style="text-align: right;">Precio Unit.</th>
              <th style="text-align: right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>

        <div class="totals">
          <div class="total-row">Total: ${dashboardMoney((order.total || 0))}</div>
        </div>

        <div class="footer">
          <p>Gracias por su compra.</p>
        </div>

        <script>
          window.onload = function() { window.print(); }
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
}

// ============================================
// Open Add Order Item Modal
// ============================================

// Open Add Order Item Modal
function openAddOrderItemModal() {
  const modal = document.getElementById('add-order-item-modal');
  if (modal) {
    if (window.getActiveModal?.() === modal) return;
    document.getElementById('add-order-item-form')?.reset();

    if (typeof loadProductsForOrder === 'function') {
      loadProductsForOrder();
    } else {
      console.warn('loadProductsForOrder function is missing, using fallback');
      // Fallback: Populate purely from products array if function is missing
      const select = document.getElementById('order-item-product');
      if (select && window.products && window.products.length > 0) {
        select.innerHTML = '<option value="">Selecciona un producto</option>';
        window.products.forEach(product => {
          const option = document.createElement('option');
          option.value = product.id;
          option.textContent = `${product.name} - $${product.price}`;
          option.setAttribute('data-price', product.price);
          option.setAttribute('data-name', product.name);
          select.appendChild(option);
        });
      }
    }
    window.markDashboardModalClean?.(modal);
    window.openModal(modal, {
      initialFocus: '#order-item-product',
      onEscape: () => {
        if (window.requestCloseDashboardModal) {
          window.requestCloseDashboardModal(modal, { reason: 'escape' });
        } else {
          window.closeModal(modal);
        }
      }
    });
  } else {
    console.error('Add order item modal not found');
    showNotification('No pudimos abrir el formulario de productos. Inténtalo de nuevo.', 'error');
  }
}

// Make globally available
window.openAddOrderItemModal = openAddOrderItemModal;

// data-action wrappers for multi-step sequences in injected markup
// (ui-audit 2026-10-17 Phase 1)
window.openPaymentsFromOrder = function openPaymentsFromOrder() {
  closeAllModals();
  window.showDashboardPayments?.();
};
window.setOrderStatusFromModal = function setOrderStatusFromModal(orderId, status) {
  updateOrderStatus(orderId, status);
  closeAllModals();
};
window.restoreOrderFromModal = function restoreOrderFromModal(orderId) {
  restoreOrder(orderId);
  closeAllModals();
};
window.archiveOrderFromModal = function archiveOrderFromModal(orderId) {
  archiveOrder(orderId);
  closeAllModals();
};

// ============================================
// SHIPMENT TRACKING HELPER FUNCTIONS
// ============================================

// Get carrier display label
function getCarrierLabel(carrier) {
  const labels = {
    'fedex': 'Fedex',
    'dhl': 'DHL',
    'estafeta': 'Estafeta',
    'paquetexpress': 'Paquete Express',
    '99minutos': '99 Minutos',
    'redpack': 'Redpack',
    'ups': 'UPS',
    'otro': 'Otro'
  };
  return labels[carrier] || 'Paquetería';
}

// Get carrier tracking URL
function getCarrierTrackingUrl(carrier, trackingNumber) {
  if (!trackingNumber) return null;

  const trackingUrls = {
    'fedex': `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(trackingNumber)}`,
    'dhl': `https://www.dhl.com/mx-es/home/tracking.html?tracking-id=${encodeURIComponent(trackingNumber)}`,
    'estafeta': `https://www.estafeta.com/herramientas/rastreo?numero=${encodeURIComponent(trackingNumber)}`,
    'paquetexpress': `https://www.paquetexpress.com.mx/rastreo/${encodeURIComponent(trackingNumber)}`,
    'redpack': `https://www.redpack.com.mx/es/rastreo/?guias=${encodeURIComponent(trackingNumber)}`,
    'ups': `https://www.ups.com/track?tracknum=${encodeURIComponent(trackingNumber)}&loc=es_MX`
  };

  return trackingUrls[carrier] || null;
}

// Copy tracking number to clipboard
function copyTrackingNumber(trackingNumber) {
  navigator.clipboard.writeText(trackingNumber).then(() => {
    showNotification('¡Número de guía copiado!', 'success');
  }).catch(() => {
    // Fallback for older browsers
    const input = document.createElement('input');
    input.value = trackingNumber;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    document.body.removeChild(input);
    showNotification('¡Número de guía copiado!', 'success');
  });
}

// Make tracking functions globally available
window.getCarrierLabel = getCarrierLabel;
window.getCarrierTrackingUrl = getCarrierTrackingUrl;
window.copyTrackingNumber = copyTrackingNumber;

// ============================================
// Global Window Assignments
// ============================================
window.loadOrders = loadOrders;
window.renderOrders = renderOrders;
window.renderCustomers = renderCustomers;
window.toggleAllPageOrders = toggleAllPageOrders;
window.toggleOrderSelection = toggleOrderSelection;
window.updateBulkActionsBar = updateBulkActionsBar;
window.updateOrdersStats = updateOrdersStats;
window.updateOrderStatus = updateOrderStatus;
window.bulkUpdateOrderStatus = bulkUpdateOrderStatus;
window.showBulkStatusModal = showBulkStatusModal;
window.printSelectedOrders = printSelectedOrders;
window.showOrderDetail = showOrderDetail;
window.openOrderDetailFromAction = openOrderDetailFromAction;
window.archiveOrder = archiveOrder;
window.restoreOrder = restoreOrder;
window.deleteArchivedOrder = deleteArchivedOrder;
window.bulkArchiveOrders = bulkArchiveOrders;
window.bulkRestoreOrders = bulkRestoreOrders;
window.bulkDeleteArchivedOrders = bulkDeleteArchivedOrders;
window.showCreateOrderModal = showCreateOrderModal;
window.removeOrderItem = removeOrderItem;
window.printOrderReceipt = printOrderReceipt;
window.setupOrderCreationListeners = setupOrderCreationListeners;
window.MiniTiendAIOrderCrm = Object.freeze({
  buildCustomerSummaries,
  normalizeCustomerPhone,
  normalizeCustomerEmail
});

// Language switches re-render every dynamic surface owned by this module:
// statuses, dates, empty states, and the orders summary all resolve copy at
// render time.
window.addEventListener?.('languageChanged', () => {
  renderOrders();
  updateOrdersStats();
  renderCustomers();
});
