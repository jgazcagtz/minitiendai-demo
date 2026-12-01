// Orders Management Utilities
// Handles order creation, Excel export, and order management

// Generate unique order number
function generateOrderNumber() {
  // Format: PED-YYYYMMDD-HHMMSS-XXX
  // Example: PED-20240115-143022-001
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const random = String(Math.floor(Math.random() * 1000)).padStart(3, '0');

  return `PED-${year}${month}${day}-${hours}${minutes}${seconds}-${random}`;
}

// Export orders to Excel
function exportOrdersToExcel(orders, storeName = 'Tienda') {
  if (!orders || orders.length === 0) {
    showNotification('No hay pedidos para exportar.', 'error');
    return;
  }

  // Create CSV content
  const headers = [
    'ID Pedido',
    'Fecha',
    'Cliente',
    'Teléfono',
    'Email',
    'Estado',
    'Tipo de Entrega',
    'Producto',
    'Cantidad',
    'Precio Unitario',
    'Subtotal',
    'Total',
    'Método de Pago',
    'Dirección',
    'Notas'
  ];

  const rows = [];

  orders.forEach(order => {
    const orderDate = order.createdAt?.toDate
      ? order.createdAt.toDate().toLocaleString('es-MX')
      : new Date(order.createdAt || Date.now()).toLocaleString('es-MX');

    // Derived from the canonical declaration in js/state-machines.js; the
    // literal map is the fallback so `delivered` never renders as "Pendiente".
    const statusLabels = {
      pending: 'Pendiente',
      processing: 'En Proceso',
      completed: 'Completado',
      delivered: 'Entregado',
      cancelled: 'Cancelado'
    };

    const status = window.MiniTiendAIStateMachines
      ? window.MiniTiendAIStateMachines.orderStatusFallbackLabel(order.status, 'es')
      : (statusLabels[order.status] || 'Pendiente');

    if (order.items && order.items.length > 0) {
      order.items.forEach((item, index) => {
        const deliveryLabel = order.deliveryType === 'delivery' ? 'A Domicilio' : 'Recoger en Local';
        const row = [
          index === 0 ? (order.orderNumber || order.id.substring(0, 8)) : '', // Order number or ID only on first row
          index === 0 ? orderDate : '', // Date only on first row
          index === 0 ? (order.customerName || 'Sin nombre') : '', // Customer only on first row
          index === 0 ? (order.customerPhone || 'N/A') : '', // Phone only on first row
          index === 0 ? (order.customerEmail || 'N/A') : '', // Email only on first row
          index === 0 ? status : '', // Status only on first row
          index === 0 ? deliveryLabel : '', // Delivery type only on first row
          item.name || 'Producto',
          item.quantity || 1,
          `${dashboardMoney((item.price || 0))}`,
          `${dashboardMoney(((item.price || 0) * (item.quantity || 1)))}`,
          index === 0 ? `${dashboardMoney((order.total || 0))}` : '', // Total only on first row
          index === 0 ? (order.paymentMethod || 'N/A') : '', // Payment method only on first row
          index === 0 ? (order.customerAddress || 'N/A') : '', // Address only on first row
          index === 0 ? (order.customerNotes || order.notes || '') : '' // Notes only on first row
        ];
        rows.push(row);
      });
    } else {
      // Order without items
      const deliveryLabel = order.deliveryType === 'delivery' ? 'A Domicilio' : 'Recoger en Local';
      const row = [
        order.orderNumber || order.id.substring(0, 8),
        orderDate,
        order.customerName || 'Sin nombre',
        order.customerPhone || 'N/A',
        order.customerEmail || 'N/A',
        status,
        deliveryLabel,
        'Sin productos',
        '',
        '',
        '',
        `${dashboardMoney((order.total || 0))}`,
        order.paymentMethod || 'N/A',
        order.customerAddress || 'N/A',
        order.customerNotes || order.notes || ''
      ];
      rows.push(row);
    }
  });

  // Convert to CSV
  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => {
      // Escape commas and quotes in cells
      const cellStr = String(cell || '');
      if (cellStr.includes(',') || cellStr.includes('"') || cellStr.includes('\n')) {
        return `"${cellStr.replace(/"/g, '""')}"`;
      }
      return cellStr;
    }).join(','))
  ].join('\n');

  // Add BOM for Excel UTF-8 support
  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });

  // Create download link
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', `pedidos_${storeName}_${new Date().toISOString().split('T')[0]}.csv`);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  showNotification('Pedidos exportados exitosamente.', 'success');
}

// Manual orders share the authenticated server inventory transaction.
async function createOrderManually(storeId, orderData, options = {}) {
  const authUser = firebase.auth && firebase.auth().currentUser;
  if (!authUser?.uid) throw new Error('Not authenticated');
  if (!window.StoreApi?.authenticatedRequest) throw new Error('Recarga el dashboard para crear pedidos.');
  const operationKey = String(options.operationKey || orderData.clientOperationId || crypto.randomUUID());
  const result = await window.StoreApi.authenticatedRequest('/api/orders/mutate', {
    body: {
      action: 'create', storeId, operationKey,
      order: { ...orderData, customerNotes: orderData.customerNotes || orderData.notes || '',
        orderNumber: options.orderNumber || orderData.orderNumber || generateOrderNumber() }
    }
  });
  if (!options.silent) showNotification(`Pedido creado: ${result.orderNumber}`, 'success');
  return { id: result.orderId, orderNumber: result.orderNumber, inventoryRevision: result.inventoryRevision };
}

// Export functions
if (typeof window !== 'undefined') {
  window.exportOrdersToExcel = exportOrdersToExcel;
  window.createOrderManually = createOrderManually;
  window.generateOrderNumber = generateOrderNumber;
}

