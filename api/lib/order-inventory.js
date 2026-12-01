import { createHash } from 'node:crypto';
import { FieldValue } from './firebase-admin.js';
import { getStoreLifecycleStatus, STORE_LIFECYCLE_STATUS } from './store-lifecycle.js';
import { ORDER_STATUS_TRANSITIONS } from './state-machines.js';

// Single source of truth: the transition table is declared once in
// js/state-machines.js and shared with the dashboard client.
const STATUSES = new Set(Object.keys(ORDER_STATUS_TRANSITIONS));
const TRANSITIONS = ORDER_STATUS_TRANSITIONS;

export function orderError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
function fail(status, code, message) { throw orderError(status, code, message); }
function identifier(value, field) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value) || ['__proto__', 'constructor', 'prototype'].includes(value)) {
    fail(400, 'invalid_order_input', `${field} no es válido.`);
  }
  return value;
}
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const money = value => Math.round(value * 100) / 100;

export function createInventoryAccounting(lines = []) {
  const balances = new Map();
  for (const line of lines) balances.set(line.id, (balances.get(line.id) || 0) + line.quantity);
  return { version: 1, balances: Object.fromEntries(balances) };
}

function hasAccounting(order) {
  return order?.inventoryAccounting?.version === 1 &&
    order.inventoryAccounting.balances && typeof order.inventoryAccounting.balances === 'object';
}

function quantities(items, { allowUnlinked = false } = {}) {
  if (!Array.isArray(items) || items.length > 100) fail(400, 'invalid_items', 'Revisa los productos del pedido.');
  const result = new Map();
  for (const item of items) {
    const id = item.id || item.productId;
    if (!id && allowUnlinked) continue;
    identifier(id, 'Producto');
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000) {
      fail(400, 'invalid_quantity', 'La cantidad debe ser un número entero positivo.');
    }
    result.set(id, (result.get(id) || 0) + item.quantity);
  }
  return result;
}

function ownerAllowed(user, store, order) {
  if (user?.admin === true) return;
  if (!user?.uid || store.userId !== user.uid || (order && order.ownerId !== user.uid)) {
    fail(403, 'order_forbidden', 'No tienes permiso para administrar este pedido.');
  }
}

function normalizeDetails(input, creating) {
  const output = {};
  const fields = { customerName: 200, customerPhone: 40, customerEmail: 254,
    customerAddress: 1000, customerNotes: 2000, trackingCarrier: 100, trackingNumber: 200 };
  for (const [key, max] of Object.entries(fields)) {
    if (creating || Object.hasOwn(input, key)) output[key] = text(input[key], max);
  }
  if ((creating || Object.hasOwn(input, 'customerName')) && !output.customerName) {
    fail(400, 'customer_name_required', 'Ingresa el nombre del cliente.');
  }
  if (creating || Object.hasOwn(input, 'status')) {
    output.status = input.status || 'pending';
    if (!STATUSES.has(output.status)) fail(400, 'invalid_order_status', 'Estado de pedido no válido.');
  }
  if (creating || Object.hasOwn(input, 'deliveryType')) {
    output.deliveryType = input.deliveryType || 'pickup';
    if (!['pickup', 'delivery'].includes(output.deliveryType)) fail(400, 'invalid_delivery', 'Entrega no válida.');
  }
  if (creating) output.paymentMethod = text(input.paymentMethod || 'whatsapp', 40);
  return output;
}

// All stock/order/journal reads precede writes. Firestore retries the whole
// callback when another checkout, editor or inventory adjustment wins a race.
export async function mutateOwnerOrder(db, user, body) {
  const action = body?.action;
  if (!['create', 'update', 'delete'].includes(action)) fail(400, 'invalid_order_action', 'Acción no válida.');
  const storeId = identifier(body.storeId, 'Negocio');
  const operationKey = identifier(body.operationKey, 'Operación');
  const operationId = createHash('sha256').update(`${user.uid}:${storeId}:${operationKey}`).digest('hex');
  const orderId = action === 'create' ? `manual-${operationId}` : identifier(body.orderId, 'Pedido');
  const journalRef = db.collection('_order_operations').doc(operationId);
  const orderRef = db.collection('orders').doc(orderId);
  const storeRef = db.collection('stores').doc(storeId);
  const input = body.order || {};
  // Replay is bound to the exact request, including its stock decision.
  const fingerprint = createHash('sha256').update(JSON.stringify({ action, orderId,
    expectedRevision: body.expectedRevision ?? null, input,
    legacyInventory: body.legacyInventory ?? null, confirmation: body.confirmation ?? null,
    stockDisposition: body.stockDisposition ?? null })).digest('hex');
  return db.runTransaction(async transaction => {
    const [storeSnap, journalSnap, orderSnap] = await Promise.all([
      transaction.get(storeRef), transaction.get(journalRef), transaction.get(orderRef)
    ]);
    if (!storeSnap.exists) fail(404, 'store_not_found', 'No encontramos ese negocio.');
    const store = storeSnap.data();
    const previous = orderSnap.exists ? orderSnap.data() : null;
    ownerAllowed(user, store, previous);
    if (journalSnap.exists) {
      const journal = journalSnap.data();
      if (journal.fingerprint !== fingerprint) fail(409, 'operation_conflict', 'Esta operación ya se usó con otros datos.');
      return { ...journal.result, deduplicated: true };
    }
    if (action !== 'create' && !previous) fail(404, 'order_not_found', 'No encontramos ese pedido.');
    if (previous && previous.storeId !== storeId) fail(403, 'order_forbidden', 'El pedido pertenece a otro negocio.');
    if (action === 'create' && previous) fail(409, 'operation_conflict', 'El pedido ya existe.');
    // Payment truth is owned by provider reconciliation, never by merchant edits.
    // Reject even identical financial values so a generic editor cannot overwrite
    // a charged snapshot or pretend that an offline order was paid online.
    const paymentFields = ['integratedPayment', 'paymentStatus', 'paymentProvider', 'paymentLedgerId',
      'providerPaymentId', 'paymentId', 'amountMinor', 'platformFeeMinor', 'feeBps', 'currency',
      'refundedMinor', 'feeRefundedMinor'];
    if (paymentFields.some(key => Object.hasOwn(input, key))) {
      fail(409, 'payment_fields_read_only', 'El estado y los importes del pago se verifican con el proveedor.');
    }
    if (previous?.integratedPayment === true) {
      const paymentSnap = await transaction.get(db.collection('paymentLedger').doc(previous.paymentLedgerId || orderId));
      if (!paymentSnap.exists) fail(409, 'payment_ledger_missing', 'El pago requiere revisión antes de modificar el pedido.');
      const payment = paymentSnap.data();
      if (payment.orderId !== orderId || payment.storeId !== storeId || payment.ownerId !== previous.ownerId) {
        fail(409, 'payment_ledger_mismatch', 'El pago no coincide con este pedido.');
      }
      if (['items', 'total', 'paymentMethod', 'shippingCost', 'discountAmount', 'couponCode', 'deliveryType', 'shippingMethod']
        .some(key => Object.hasOwn(input, key))) {
        fail(409, 'paid_order_financially_immutable', 'Los importes de un pago integrado no se pueden editar.');
      }
      if (action === 'delete') {
        if (!['refunded', 'failed', 'expired'].includes(payment.status) || body.stockDisposition !== 'retain' ||
            payment.pendingRefund || payment.inventoryReviewRequired || payment.couponReviewRequired || payment.feeReconciliationRequired || payment.captureReviewRequired ||
            !['released', 'consumed'].includes(payment.inventoryState)) {
          fail(409, 'integrated_payment_delete_blocked', 'Conserva el pedido hasta que el pago y su inventario estén resueltos.');
        }
      } else if (input.status && input.status !== previous.status) {
        if (input.status === 'cancelled' || previous.status === 'cancelled') {
          fail(409, 'payment_refund_required', 'Usa el reembolso verificado para cancelar este pedido.');
        }
        if (!['paid', 'partially_refunded'].includes(payment.status) || payment.inventoryReviewRequired || payment.couponReviewRequired) {
          fail(409, 'payment_not_verified', 'Espera a que el proveedor confirme el pago antes de preparar o entregar.');
        }
      }
    }
    if (action !== 'create' && (!Number.isSafeInteger(body.expectedRevision) ||
      body.expectedRevision !== (previous.inventoryRevision || 0))) {
      fail(409, 'order_changed', 'El pedido cambió. Actualiza la lista antes de intentarlo otra vez.');
    }
    if (getStoreLifecycleStatus(store) !== STORE_LIFECYCLE_STATUS.ACTIVE) {
      fail(409, 'store_inactive', 'Restaura el negocio antes de modificar pedidos.');
    }
    if (action === 'delete') {
      if (previous.orderLifecycleStatus !== 'archived') fail(409, 'order_must_be_archived', 'Archiva el pedido antes de borrarlo.');
      if (body.confirmed !== true || body.confirmation !== (previous.orderNumber || orderId)) {
        fail(400, 'delete_confirmation_mismatch', 'La confirmación no coincide con el pedido.');
      }
      if (!['retain', 'restore'].includes(body.stockDisposition)) {
        fail(409, 'stock_disposition_required', 'Elige si conservar el stock actual o devolver las unidades antes de borrar el pedido.');
      }
    }
    const details = action === 'delete' ? {} : normalizeDetails(input, action === 'create');
    const status = action === 'delete' ? 'cancelled' : (details.status || previous?.status || 'pending');
    if (previous && status !== previous.status && action !== 'delete' &&
      !(TRANSITIONS[previous.status || 'pending'] || []).includes(status)) {
      fail(409, 'invalid_status_transition', 'Este cambio de estado no está permitido.');
    }
    const itemsChanged = action === 'create' || Object.hasOwn(input, 'items');
    const stockAffecting = action === 'delete' ? body.stockDisposition === 'restore'
      : itemsChanged || (previous && ((previous.status === 'cancelled') !== (status === 'cancelled')));
    const tracked = hasAccounting(previous);
    const legacy = previous && !tracked && stockAffecting;
    if (legacy && !['already_deducted', 'not_deducted'].includes(body.legacyInventory)) {
      fail(409, 'legacy_inventory_decision_required', 'Confirma si el stock de este pedido antiguo ya se descontó.');
    }
    const targetItems = itemsChanged ? input.items : (previous?.items || previous?.products || []);
    if (itemsChanged && (!Array.isArray(targetItems) || targetItems.length === 0)) fail(400, 'invalid_items', 'Agrega productos al pedido.');
    const desiredQuantities = stockAffecting && status !== 'cancelled' ? quantities(targetItems) : new Map();
    const oldQuantities = legacy && body.legacyInventory === 'already_deducted'
      ? quantities(previous.items || previous.products || []) : new Map();
    const previousBalances = tracked ? previous.inventoryAccounting.balances : {};
    const productIds = new Set([...desiredQuantities.keys(), ...oldQuantities.keys(),
      ...(stockAffecting ? Object.keys(previousBalances) : []),
      ...(itemsChanged ? quantities(targetItems).keys() : [])]);
    const productDocs = new Map();
    // One getAll instead of a serialized get per product (same read set, single
    // round trip per transaction attempt).
    const inventoryIds = [...productIds];
    const identifierByIndex = inventoryIds.map((id) => {
      identifier(id, 'Producto');
      return db.collection('products').doc(id);
    });
    const inventorySnaps = await transaction.getAll(...identifierByIndex);
    let inventorySnapIndex = 0;
    for (const id of inventoryIds) {
      const snap = inventorySnaps[inventorySnapIndex++];
      if (!snap.exists || snap.data().storeId !== storeId) {
        fail(409, 'inventory_product_missing', 'Un producto ya no pertenece al catálogo. Revisa el pedido antes de ajustar stock.');
      }
      productDocs.set(id, snap.data());
    }
    const balances = {};
    const stockWrites = [];
    if (stockAffecting) {
      for (const id of productIds) {
        const product = productDocs.get(id);
        const old = tracked ? (previousBalances[id] || 0)
          : (typeof product.stock === 'number' ? (oldQuantities.get(id) || 0) : 0);
        const wanted = action === 'delete' && body.stockDisposition === 'retain' ? old
          : (typeof product.stock === 'number' ? (desiredQuantities.get(id) || 0) : 0);
        if (old > 0 && typeof product.stock !== 'number') {
          fail(409, 'inventory_tracking_changed', 'Se desactivó el stock de un producto. Revisa su inventario antes de continuar.');
        }
        if (wanted > old && product.available === false) fail(409, 'product_unavailable', 'Un producto no está disponible.');
        const delta = old - wanted;
        if (typeof product.stock === 'number' && (!Number.isSafeInteger(product.stock) || product.stock < 0 || product.stock + delta < 0)) {
          fail(409, 'insufficient_stock', `Stock insuficiente para ${text(product.name || 'un producto', 100)}.`);
        }
        if (delta) stockWrites.push({ id, stock: product.stock + delta });
        if (wanted) balances[id] = wanted;
      }
    }
    if (itemsChanged) {
      details.items = targetItems.map(item => {
        const id = item.id || item.productId;
        const product = productDocs.get(id);
        // Merchant-entered prices remain supported; totals are always computed.
        const price = Number(item.price ?? product.price);
        if (!Number.isFinite(price) || price < 0 || price > 10000000) fail(400, 'invalid_price', 'Precio no válido.');
        return { id, productId: id, name: text(product.name, 200), quantity: item.quantity, price: money(price),
          ...(item.selectedVariants && typeof item.selectedVariants === 'object'
            ? { selectedVariants: Object.fromEntries(Object.entries(item.selectedVariants).slice(0, 10)
              .map(([key, value]) => [text(key, 50), text(value, 100)])) } : {}) };
      });
      details.total = money(details.items.reduce((sum, item) => sum + item.quantity * item.price, 0));
      // Preserve existing shipping/discount pricing until its editor can recompute it.
      if (previous && (previous.couponCode || previous.shippingCost || previous.discountAmount)) {
        fail(409, 'priced_order_edit_unsupported', 'Los pedidos con envío o cupón permiten editar datos y estado; conserva sus productos.');
      }
    }
    const timestamp = FieldValue.serverTimestamp();
    const revision = (previous?.inventoryRevision || 0) + 1;
    const orderNumber = previous?.orderNumber || text(input.orderNumber, 100) || `PED-${operationId.slice(0, 12).toUpperCase()}`;
    const result = { orderId, id: orderId, orderNumber, inventoryRevision: revision,
      ...(action === 'delete' ? { deleted: true, orderLifecycleStatus: 'deleted' } : { status, total: details.total ?? previous?.total ?? 0 }) };
    for (const change of stockWrites) transaction.update(db.collection('products').doc(change.id), { stock: change.stock, updatedAt: timestamp });
    if (action === 'delete') transaction.delete(orderRef);
    else {
      const update = { ...details, inventoryRevision: revision, updatedAt: timestamp,
        ...(stockAffecting ? { inventoryAccounting: { version: 1, balances } } : {}) };
      if (legacy) update.inventoryLegacyDecision = { value: body.legacyInventory, by: user.uid, at: timestamp };
      if (action === 'create') transaction.set(orderRef, { ...update, storeId, ownerId: store.userId,
        orderNumber, creationSource: 'manual', createdAt: timestamp, clientOperationId: operationKey });
      else transaction.update(orderRef, update);
    }
    transaction.set(journalRef, { ownerId: user.uid, storeId, orderId, fingerprint, result,
      ...(action === 'delete' ? { stockDisposition: body.stockDisposition,
        retainedBalances: body.stockDisposition === 'retain' && tracked ? previousBalances : balances } : {}), createdAt: timestamp });
    return result;
  });
}
