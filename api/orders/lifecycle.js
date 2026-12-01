import {
  checkCsrf,
  checkRateLimit,
  FieldValue,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk,
  verifyAuth
} from '../lib/auth-middleware.js';

import { mutateOwnerOrder } from '../lib/order-inventory.js';

export const ORDER_LIFECYCLE_STATUS = Object.freeze({
  ACTIVE: 'active',
  ARCHIVED: 'archived'
});

const ACTIONS = new Set(['archive', 'restore', 'delete']);


function fail(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  throw error;
}

function cleanOrderId(value) {
  const orderId = sanitizePrompt(value, { maxLength: 128 });
  if (!orderId || orderId.includes('/')) fail(400, 'invalid_order_id', 'Selecciona un pedido valido.');
  return orderId;
}

function cleanConfirmation(value) {
  return sanitizePrompt(value, { maxLength: 160 });
}

function orderRecord(snapshot) {
  return { id: snapshot.id, ...(snapshot.data() || {}) };
}

export function getOrderLifecycleStatus(order) {
  return order?.orderLifecycleStatus === ORDER_LIFECYCLE_STATUS.ARCHIVED
    ? ORDER_LIFECYCLE_STATUS.ARCHIVED
    : ORDER_LIFECYCLE_STATUS.ACTIVE;
}

function assertAuthorized(user, order) {
  if (user?.admin === true || (order?.ownerId && order.ownerId === user?.uid)) return;
  fail(403, 'order_forbidden', 'No tienes permiso para administrar este pedido.');
}

async function archiveOrder(db, orderRef, user) {
  return db.runTransaction(async transaction => {
    const orderSnap = await transaction.get(orderRef);
    if (!orderSnap.exists) fail(404, 'order_not_found', 'No encontramos ese pedido.');

    const order = orderRecord(orderSnap);
    assertAuthorized(user, order);
    const status = getOrderLifecycleStatus(order);
    if (status === ORDER_LIFECYCLE_STATUS.ARCHIVED) {
      return {
        orderId: orderRef.id,
        orderNumber: order.orderNumber || '',
        orderLifecycleStatus: ORDER_LIFECYCLE_STATUS.ARCHIVED,
        alreadyArchived: true
      };
    }

    const timestamp = FieldValue.serverTimestamp();
    transaction.update(orderRef, {
      orderLifecycleStatus: ORDER_LIFECYCLE_STATUS.ARCHIVED,
      archivedAt: timestamp,
      archivedBy: user.uid,
      updatedAt: timestamp
    });

    return {
      orderId: orderRef.id,
      orderNumber: order.orderNumber || '',
      orderLifecycleStatus: ORDER_LIFECYCLE_STATUS.ARCHIVED,
      alreadyArchived: false
    };
  });
}

async function restoreOrder(db, orderRef, user) {
  return db.runTransaction(async transaction => {
    const orderSnap = await transaction.get(orderRef);
    if (!orderSnap.exists) fail(404, 'order_not_found', 'No encontramos ese pedido.');

    const order = orderRecord(orderSnap);
    assertAuthorized(user, order);
    const status = getOrderLifecycleStatus(order);
    if (status === ORDER_LIFECYCLE_STATUS.ACTIVE) {
      return {
        orderId: orderRef.id,
        orderNumber: order.orderNumber || '',
        orderLifecycleStatus: ORDER_LIFECYCLE_STATUS.ACTIVE,
        alreadyActive: true
      };
    }

    const timestamp = FieldValue.serverTimestamp();
    transaction.update(orderRef, {
      orderLifecycleStatus: ORDER_LIFECYCLE_STATUS.ACTIVE,
      archivedAt: null,
      archivedBy: null,
      restoredAt: timestamp,
      restoredBy: user.uid,
      updatedAt: timestamp
    });

    return {
      orderId: orderRef.id,
      orderNumber: order.orderNumber || '',
      orderLifecycleStatus: ORDER_LIFECYCLE_STATUS.ACTIVE,
      alreadyActive: false
    };
  });
}

async function permanentlyDeleteOrder(db, orderRef, user, body) {
  // Store id is supplied by the dashboard and authorization is repeated inside
  // the same transaction as inventory reconciliation and permanent deletion.
  return mutateOwnerOrder(db, user, { ...body, action: 'delete', orderId: orderRef.id,
    confirmation: cleanConfirmation(body.confirmation) });
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }

  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60_000, user }))) return;

  try {
    const body = req.body || {};
    const action = ACTIONS.has(body.action) ? body.action : '';
    if (!action) fail(400, 'invalid_lifecycle_action', 'Selecciona una accion valida.');
    if (body.confirmed !== true) fail(400, 'confirmation_required', 'Confirma esta accion para continuar.');

    const orderId = cleanOrderId(body.orderId);
    const db = getFirestoreDb();
    const orderRef = db.collection('orders').doc(orderId);
    let result;

    if (action === 'archive') {
      result = await archiveOrder(db, orderRef, user);
    } else if (action === 'restore') {
      result = await restoreOrder(db, orderRef, user);
    } else {
      result = await permanentlyDeleteOrder(db, orderRef, user, body);
    }

    return sendOk(res, { action, ...result });
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error('[order-lifecycle] Operation failed:', error);
    return sendError(res, {
      status,
      code: error?.code || 'order_lifecycle_failed',
      message: status < 500
        ? error.message
        : 'No se pudo completar la accion. Tus pedidos permanecen protegidos; intenta de nuevo.',
      requestId
    });
  }
}
