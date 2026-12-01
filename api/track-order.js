/**
 * GET /api/track-order?orderNumber=PED-...&email=user@example.com
 * GET /api/track-order?orderNumber=PED-...&phone=5512345678
 *
 * Public (no auth) endpoint that lets customers look up their order status.
 * At least one contact channel is required as input; the match requires every
 * channel the order actually stored (both when the order kept email + phone).
 * Returns only customer-safe fields — never storeId, ownerId, or other internals.
 *
 * Rate limit: 10 requests / minute per IP through the shared API limiter.
 */

import {
    getFirestoreDb,
    handleCors,
    checkRateLimit,
    getRequestId,
    sendError,
    sendOk,
    sanitizePrompt
} from './lib/auth-middleware.js';
import { resolveStoreRequestTenant } from './lib/custom-domain.js';

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function normalizePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function orderMatchesContact(order, { email, phone }) {
    const storedEmail = normalizeEmail(order.customerEmail);
    const storedPhone = normalizePhone(order.customerPhone);
    // Verification follows the pair the order actually stored: every stored
    // channel must match. A single stored channel is sufficient identification
    // because the orderNumber (random-suffixed) plus the store scope plus the
    // per-IP rate limit already bound the lookup — buyers who only gave a
    // phone (typical WhatsApp checkout) or only an email used to be locked
    // out of tracking entirely (2026-11 retention audit).
    if (storedPhone && storedEmail) {
        return Boolean(phone) && phone === storedPhone && Boolean(email) && email === storedEmail;
    }
    if (storedPhone) return Boolean(phone) && phone === storedPhone;
    if (storedEmail) return Boolean(email) && email === storedEmail;
    return false;
}

// ─── Handler ────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
    if (handleCors(req, res, { methods: 'GET, OPTIONS', headers: 'Content-Type' })) return;

    const requestId = getRequestId(req, res);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Origin, Host');

    if (req.method !== 'GET') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, failClosed: true }))) return;

    // Parse with the standard URL API. Accessing Vercel's lazy `req.query` getter
    // invokes Node's deprecated legacy parser in the serverless runtime.
    const requestUrl = new URL(req.url || '/', `https://${req.headers?.host || 'minitiendai.com'}`);
    const orderNumber = sanitizePrompt(requestUrl.searchParams.get('orderNumber'), { maxLength: 50 }).trim();
    const emailInput = sanitizePrompt(requestUrl.searchParams.get('email'), { maxLength: 200 });
    const phoneInput = sanitizePrompt(requestUrl.searchParams.get('phone'), { maxLength: 40 });
    // Phase 2 (ui-audit 2026-10-17): the storefront sends its own storeId so
    // the same orderNumber + contact pair can never resolve to another
    // tenant's order on the platform host. Custom domains keep their
    // host-derived tenant scope.
    const storeIdInput = String(requestUrl.searchParams.get('storeId') || '').trim();
    const clientStoreId = /^[a-zA-Z0-9_-]{1,64}$/.test(storeIdInput) ? storeIdInput : '';
    const email = normalizeEmail(emailInput);
    const phone = normalizePhone(phoneInput);
    const hasValidEmail = Boolean(email) && email.includes('@');

    if (!orderNumber) {
        return sendError(res, { status: 400, code: 'missing_order_number', message: 'Se requiere el número de pedido.', requestId });
    }
    if (!hasValidEmail && !phone) {
        // At least one contact channel the order could have stored; matching
        // below still requires every channel the order actually stored.
        return sendError(res, {
            status: 400,
            code: 'missing_contact',
            message: 'Se requiere el correo electrónico o el teléfono usado en el pedido.',
            requestId
        });
    }

    // Query Firestore
    const db = getFirestoreDb();

    let snap;
    let tenant;
    let scopedStoreId = '';
    try {
        tenant = await resolveStoreRequestTenant(db, req);
        if (!tenant) {
            return sendError(res, {
                status: 404,
                code: 'order_not_found',
                message: 'No se encontró un pedido con esos datos. Verifica tu número de pedido y correo o teléfono.',
                requestId
            });
        }
        scopedStoreId = tenant.customDomain ? tenant.storeId : clientStoreId;
        let query = db.collection('orders').where('orderNumber', '==', orderNumber);
        if (scopedStoreId) query = query.where('storeId', '==', scopedStoreId);
        snap = await query.limit(10).get();
    } catch (err) {
        console.error('[track-order] Firestore query error:', err.message);
        return sendError(res, { status: 500, code: 'query_failed', message: 'Error al buscar el pedido.', requestId });
    }

    const matchingDoc = (snap.docs || []).find(doc => {
        const order = doc.data();
        if (scopedStoreId && order.storeId !== scopedStoreId) return false;
        return orderMatchesContact(order, {
            email: hasValidEmail ? email : '',
            phone
        });
    });

    if (!matchingDoc) {
        return sendError(res, {
            status: 404,
            code: 'order_not_found',
            message: 'No se encontró un pedido con esos datos. Verifica tu número de pedido y correo o teléfono.',
            requestId
        });
    }

    const order = matchingDoc.data();

    // Build sanitized response — exclude storeId, ownerId, and other internal fields.
    // Item ids are public catalog ids; the tracking card uses them to open the
    // product sheet for the delivered-order review CTA.
    const safeItems = (order.items || []).map(item => ({
        id: typeof item.id === 'string' ? item.id : '',
        name: item.name || '',
        quantity: item.quantity || 0
    }));

    const createdAt = order.createdAt
        ? (order.createdAt.toDate ? order.createdAt.toDate().toISOString() : order.createdAt)
        : null;

    return sendOk(res, {
        orderNumber: order.orderNumber,
        status: order.status || 'pending',
        paymentStatus: order.integratedPayment ? (order.paymentStatus || 'pending') : 'unverified',
        // Currency always travels so the storefront can format the total
        // with StoreFormat instead of a hardcoded "$" (Phase 2).
        currency: order.currency || 'MXN',
        refundedMinor: order.refundedMinor || 0,
        items: safeItems,
        total: order.total || 0,
        createdAt,
        storeName: order.storeName || ''
    });
}
