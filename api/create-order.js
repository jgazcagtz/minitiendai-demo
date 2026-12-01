/**
 * POST /api/create-order
 *
 * Server-side order creation.
 *
 * Security wins vs. direct client Firestore writes:
 *  • Prices are re-read from the products collection — the client cannot forge
 *    an item price or substitute another store's product.
 *  • Order number, timestamps and status are set server-side.
 *  • Customer fields are length-capped and control-char stripped.
 *  • Rate limited per-IP to mitigate spam / cost abuse.
 *  • Writes happen via Admin SDK, so Firestore rules can forbid client creates.
 *  • Idempotency: optional `idempotencyKey` prevents duplicate orders on retries.
 *    Keys are stored in the `_idempotency` collection. Set a Firestore TTL policy
 *    on `_idempotency.createdAt` (recommended: 24 h) to auto-expire old keys.
 *    Console → Firestore → TTL policies → collection `_idempotency`, field `createdAt`.
 *
 * Request body:
 *   {
 *     storeId: string (required),
 *     items: [{ id: string, quantity: number }]   // prices ignored
 *     paymentMethod: 'whatsapp'|'paypal'|'paypal_link'|'mercadolibre'|'mercadopago_link',
 *     deliveryType: 'delivery'|'pickup',
 *     customerName, customerPhone (required),
 *     customerEmail?, customerAddress?, customerNotes?, paymentId?,
 *     idempotencyKey?: string (UUID, prevents duplicate orders on retry)
 *   }
 *
 * Response: { ok, orderId, orderNumber, total, items, requestId, deduplicated? }
 */

import crypto from 'crypto';
import {
    FieldValue,
    getFirestoreDb,
    handleCors,
    checkCsrf,
    getRequestId,
    sendError,
    sendOk,
    verifyAuth,
    checkRateLimit,
    sanitizePrompt
} from './lib/auth-middleware.js';
import { sendOrderNotifications } from './lib/order-notifications.js';
import { isStorePublished } from './lib/store-publication.js';
import { resolveStoreRequestTenant } from './lib/custom-domain.js';
import { createInventoryAccounting } from './lib/order-inventory.js';
import { INTEGRATED_METHODS, createPaymentLedger, ensurePaymentSession, paymentAmounts,
    paymentError, paymentRequestFingerprint } from './lib/payment-checkout.js';
import { loadReadyConnection } from './lib/payment-providers.js';
import { connectionId } from './lib/payment-config.js';
import { isPremiumStore } from './lib/premium-plan.js';

const MAX_ITEMS = 50;
const MAX_QUANTITY_PER_ITEM = 999;
const MAX_TOTAL_ITEMS = 500;

const ALLOWED_PAYMENT_METHODS = new Set([
    'whatsapp', 'paypal', 'paypal_link', 'mercadolibre', 'mercadopago_link', ...Object.keys(INTEGRATED_METHODS)
]);

const ALLOWED_DELIVERY_TYPES = new Set(['delivery', 'pickup']);

function generateOrderNumber() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const rnd = crypto.randomBytes(3).toString('hex');
    return `PED-${y}${m}${d}-${hh}${mm}${ss}-${rnd}`;
}

function cleanField(value, maxLength = 500) {
    // Light sanitization appropriate for customer-entered text (not prompts).
    return sanitizePrompt(value, { maxLength });
}

export function validateOrderContact(customerPhone, customerEmail) {
    const rawPhone = typeof customerPhone === 'string' ? customerPhone.trim() : '';
    const phone = rawPhone.replace(/\D/g, '');
    if (!/^\+?[\d ()-]{10,40}$/.test(rawPhone) || phone.length < 10 || phone.length > 15) {
        return { valid: false, code: 'invalid_phone', message: 'A valid phone number is required' };
    }
    const email = customerEmail == null ? '' : typeof customerEmail === 'string' ? customerEmail.trim() : null;
    if (email === null || email.length > 200 || [...email].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
        || (email && !/^[^\s@<>"'\\]+@[^\s@<>"'\\]+\.[^\s@<>"'\\]+$/.test(email))) {
        return { valid: false, code: 'invalid_email', message: 'A valid email address is required when provided' };
    }
    return { valid: true, phone, email };
}

// Reject the old key atomically before permitting the client to rotate it. A
// read of an absent key alone could race an earlier request still committing.
export async function rejectUncreatedPaymentOrder(db, { storeId, key, fingerprint, provider, code, status }) {
    const ref = db.collection('_idempotency').doc(key);
    return db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        if (snap.exists) {
            const value = snap.data();
            return value.orderNotCreated === true && value.requestFingerprint === fingerprint && !value.orderId;
        }
        tx.set(ref, { storeId, requestFingerprint: fingerprint, paymentProvider: provider,
            orderNotCreated: true, rejectionCode: code, rejectionStatus: status,
            recordedAt: FieldValue.serverTimestamp(), createdAt: null });
        return true;
    });
}

// Coupon numeric caps must fail closed (money audit W2-3): a malformed
// maxUses/minOrderAmount (NaN, non-numeric string, negative) used to pass the
// truthiness guards and the cap silently NEVER applied. A field is either
// absent (no cap) or a finite number >= 0 — anything else invalidates the
// coupon. Applies both to the pre-transaction validation and to the
// transactional re-validation below.
export function couponCapIsValid(value) {
    if (value === undefined || value === null) return true;
    return Number.isFinite(value) && value >= 0;
}

export function validateVariantSelections(product, selectedVariants) {
    const groups = Array.isArray(product?.variants) ? product.variants : [];
    if (groups.length === 0) return { valid: true, selections: null };

    const submitted = selectedVariants && typeof selectedVariants === 'object'
        ? selectedVariants
        : {};
    const allowedGroupNames = new Set();
    const cleanSelections = {};

    for (const group of groups) {
        const name = cleanField(group?.name, 50);
        const options = Array.isArray(group?.options)
            ? group.options.map(option => cleanField(option, 100)).filter(Boolean)
            : [];
        if (!name || options.length === 0) continue;
        allowedGroupNames.add(name);
        const selected = cleanField(submitted[name], 100);
        if (!selected) {
            if (group?.required !== false) {
                return { valid: false, code: 'missing_variant', message: `Selecciona ${name}` };
            }
            continue;
        }
        if (!options.includes(selected)) {
            return { valid: false, code: 'invalid_variant', message: `La opción de ${name} no es válida` };
        }
        cleanSelections[name] = selected;
    }

    const unknownGroup = Object.keys(submitted).find(name => !allowedGroupNames.has(name));
    if (unknownGroup) {
        return { valid: false, code: 'invalid_variant_group', message: 'El grupo de variante no es válido' };
    }

    return {
        valid: true,
        selections: Object.keys(cleanSelections).length > 0 ? cleanSelections : null
    };
}

export function getStoreOrderabilityError(store) {
    if (isStorePublished(store)) return null;
    return {
        status: 409,
        code: 'store_not_published',
        message: 'La tienda no esta publicada y no acepta pedidos.'
    };
}

export function getProductOrderabilityError(product, storeId) {
    if (product?.storeId !== storeId) {
        return {
            status: 400,
            code: 'product_store_mismatch',
            message: 'El producto no pertenece a esta tienda.'
        };
    }
    if (product?.available === false) {
        return {
            status: 409,
            code: 'product_unavailable',
            message: `El producto "${cleanField(product?.name, 100)}" no esta disponible.`
        };
    }
    return null;
}

function createTransactionError(details) {
    const error = new Error(details.message);
    error.httpStatus = details.status;
    error.code = details.code;
    return error;
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('delivery_timeout')), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (!checkCsrf(req, res)) return;
    const requestId = getRequestId(req, res);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Origin, Host, Authorization');

    if (req.method !== 'POST') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    // Optional auth — customer flow is usually unauthenticated but we'll record uid if present.
    const user = await verifyAuth(req, res, { required: false });

    // Rate limit: 10 orders / minute per IP (or per-user if authenticated).
    if (!(await checkRateLimit(req, res, { maxRequests: 10, windowMs: 60_000, user, failClosed: true }))) return;

    const {
        storeId: requestedStoreId,
        items,
        paymentMethod,
        deliveryType,
        customerName,
        customerPhone,
        customerEmail,
        customerAddress,
        customerNotes,
        // W10: explicit buyer opt-in for the store's marketing emails. Only
        // consent===true with a real email ever lands on the order; absence
        // or any other value is never a consent.
        marketingConsent,
        paymentId,
        idempotencyKey,
        couponCode,
        shippingMethod,
        locale
    } = req.body || {};

    const db = getFirestoreDb();
    let tenant;
    try {
        tenant = await resolveStoreRequestTenant(db, req, requestedStoreId);
    } catch (error) {
        console.error('[create-order] tenant lookup error:', error.message);
        return sendError(res, { status: 500, code: 'store_lookup_failed', message: 'Could not verify store', requestId });
    }
    if (!tenant) {
        return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }
    const storeId = tenant.storeId;
    if (!storeId || typeof storeId !== 'string') {
        return sendError(res, { status: 400, code: 'invalid_store', message: 'storeId is required', requestId });
    }

    // Per-store hourly ceiling: bounds order-flood and notification-bomb abuse
    // against one store from rotating IPs. Legitimate volume stays far below.
    if (!(await checkRateLimit(req, res, {
        identity: `store:${storeId}`,
        scope: 'create-order:store-hour',
        maxRequests: 120,
        windowMs: 60 * 60 * 1000,
        failClosed: true
    }))) return;

    const paymentProvider = INTEGRATED_METHODS[paymentMethod];
    const requestFingerprint = paymentRequestFingerprint({ ...req.body, storeId });
    const cleanIdempotencyKey = typeof idempotencyKey === 'string'
        ? idempotencyKey.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64) : '';
    const idempotencyDocumentId = cleanIdempotencyKey
        ? `order-${crypto.createHash('sha256').update(`${storeId}:${cleanIdempotencyKey}`).digest('hex')}` : '';
    async function rejectBeforeOrder(details) {
        let orderNotCreated = false;
        if (paymentProvider && /^[a-zA-Z0-9-]{20,64}$/.test(idempotencyKey || '') && details.status >= 400 && details.status < 500) {
            try {
                orderNotCreated = await rejectUncreatedPaymentOrder(db, { storeId, key: idempotencyDocumentId,
                    fingerprint: requestFingerprint, provider: paymentProvider, code: details.code, status: details.status });
            } catch { /* Uncertain persistence must keep the original recovery key. */ }
        }
        return sendError(res, { ...details, requestId, orderNotCreated });
    }

    if (!Array.isArray(items) || items.length === 0) {
        return rejectBeforeOrder({ status: 400, code: 'invalid_items', message: 'items must be a non-empty array', requestId });
    }

    if (items.length > MAX_ITEMS) {
        return rejectBeforeOrder({ status: 400, code: 'too_many_items', message: `Max ${MAX_ITEMS} distinct items per order`, requestId });
    }

    if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) {
        return rejectBeforeOrder({ status: 400, code: 'invalid_payment_method', message: 'Unsupported payment method', requestId });
    }

    const delivery = ALLOWED_DELIVERY_TYPES.has(deliveryType) ? deliveryType : 'pickup';

    const name = cleanField(customerName, 120);
    if (!name) {
        return rejectBeforeOrder({ status: 400, code: 'missing_name', message: 'customerName is required', requestId });
    }
    const contact = validateOrderContact(customerPhone, customerEmail);
    if (!contact.valid) return rejectBeforeOrder({ status: 400, code: contact.code, message: contact.message });
    const { phone, email } = contact;
    const address = cleanField(customerAddress, 500);
    const notes = cleanField(customerNotes, 1000);

    if (delivery === 'delivery' && !address) {
        return rejectBeforeOrder({ status: 400, code: 'missing_address', message: 'Address is required for delivery orders', requestId });
    }

    // ── Parallel read waves ─────────────────────────────────────────
    // The store doc, idempotency key and coupon lookup share no data
    // dependencies, so they fan out immediately; the product batch read joins
    // as soon as items are parsed. Every result is checked below in the
    // original sequential order, keeping error precedence (store →
    // idempotency → connection → products → coupon) and buyer-facing
    // messages identical to the previous serial implementation. The
    // no-op catch sinks keep an early rejection from surfacing as an
    // unhandled rejection when an earlier check returns first.
    // Validate publication before idempotency so draft stores cannot use an old
    // order key as a public data lookup. The transaction repeats this check.
    const storeRef = db.collection('stores').doc(storeId);
    const storeRead = storeRef.get();
    const idempotencyRead = idempotencyDocumentId
        ? db.collection('_idempotency').doc(idempotencyDocumentId).get()
        : null;
    const cleanCouponCode = typeof couponCode === 'string'
        ? couponCode.trim().toUpperCase().slice(0, 30)
        : '';
    const couponRead = cleanCouponCode
        ? db.collection('stores').doc(storeId).collection('coupons').where('code', '==', cleanCouponCode).limit(1).get()
        : null;
    idempotencyRead?.catch(() => {});
    couponRead?.catch(() => {});

    let storeSnap;
    try {
        storeSnap = await storeRead;
    } catch (err) {
        console.error('[create-order] store fetch error:', err.message);
        return rejectBeforeOrder({ status: 500, code: 'store_lookup_failed', message: 'Could not verify store', requestId });
    }
    if (!storeSnap.exists) {
        return rejectBeforeOrder({ status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }
    const store = storeSnap.data() || {};
    const storeOrderabilityError = getStoreOrderabilityError(store);
    if (storeOrderabilityError) {
        return rejectBeforeOrder({ ...storeOrderabilityError, requestId });
    }

    let paymentConnection;
    if (paymentProvider) {
        if (typeof idempotencyKey !== 'string' || !/^[a-zA-Z0-9-]{20,64}$/.test(idempotencyKey)) {
            return rejectBeforeOrder({ status: 400, code: 'payment_idempotency_required', requestId });
        }
    }
    async function savedPaymentSession(orderId) {
        try { return await ensurePaymentSession(db, orderId); }
        catch (error) {
            // The order and reservation are durable even if provider transport
            // fails. Preserve the receipt and recovery key in the browser.
            let ledger;
            try { ledger = (await db.collection('paymentLedger').doc(orderId).get()).data(); }
            catch { /* Financial status remains unknown until reconciliation. */ }
            const allowed = new Set(['creating', 'creation_retry', 'pending', 'paid', 'failed', 'expired',
                'refund_pending', 'partially_refunded', 'refunded', 'disputed']);
            return { url: null, status: allowed.has(ledger?.status) ? ledger.status : 'creation_retry',
                expiresAt: ledger?.expiresAt || null, errorCode: /^[a-z_]{1,80}$/.test(error.code || '')
                    ? error.code : 'payment_session_failed' };
        }
    }
    async function respondToReplay(data) {
        if ((data.requestFingerprint && data.requestFingerprint !== requestFingerprint) ||
            (paymentProvider && (!data.requestFingerprint || data.paymentProvider !== paymentProvider))) {
            return sendError(res, { status: 409, code: 'order_idempotency_conflict', requestId });
        }
        if (data.orderNotCreated === true && !data.orderId) {
            return sendError(res, { status: data.rejectionStatus || 409, code: data.rejectionCode || 'order_rejected',
                message: 'This checkout request was rejected. Start a new order.', requestId, orderNotCreated: true });
        }
        try {
            const paymentSession = data.paymentProvider ? await savedPaymentSession(data.orderId) : undefined;
            return sendOk(res, { orderId: data.orderId, orderNumber: data.orderNumber, total: data.total,
                items: data.items || [], deduplicated: true, ...(paymentSession ? { paymentSession } : {}) });
        } catch (error) {
            return sendError(res, { status: error.status || 502, code: error.code || 'payment_session_failed', requestId });
        }
    }

    // Idempotency: if a key is provided, check for an existing order with that key.
    if (idempotencyRead) {
        try {
            const existing = await idempotencyRead;
            if (existing.exists) {
                const data = existing.data();
                return await respondToReplay(data);
            }
        } catch (err) {
            if (paymentProvider) return sendError(res, { status: 503, code: 'payment_idempotency_unavailable', requestId });
            console.warn('[create-order] idempotency check failed, proceeding:', err.message);
        }
    }

    // Existing receipts remain recoverable when a provider is paused. Only a
    // new order requires readiness here; session replay independently gates URLs.
    if (paymentProvider) {
        try {
            paymentConnection = await loadReadyConnection(db, storeId, paymentProvider, store.userId, storeSnap);
        } catch (error) {
            return rejectBeforeOrder({ status: error.status || 503, code: error.code || 'payment_unavailable', requestId });
        }
    }

    // Deduplicate item IDs and collect quantities + variant selections.
    // Items with the same product ID but different variants are distinct line items.
    // We key by productId + sorted variant string to support multiple variant combos.
    const requestedByKey = new Map(); // key -> { id, quantity, selectedVariants }
    let totalItemCount = 0;
    for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const qty = Number(raw.quantity);
        if (paymentProvider && (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !Number.isSafeInteger(qty) || qty < 1)) {
            return rejectBeforeOrder({ status: 400, code: 'invalid_payment_items', requestId });
        }
        if (!id) continue;
        // Integer quantities only, on every path (the integrated-payment
        // branch already enforced this): a fractional quantity used to slip
        // through and Math.floor it down to a zero-quantity line item.
        if (!Number.isSafeInteger(qty) || qty < 1) continue;
        if (qty > MAX_QUANTITY_PER_ITEM) {
            return rejectBeforeOrder({ status: 400, code: 'quantity_too_high', message: `Quantity for item ${id} exceeds the limit`, requestId });
        }
        // Build a unique key from productId + sorted variant selections
        let variantKey = '';
        let cleanVariants = null;
        if (raw.selectedVariants && typeof raw.selectedVariants === 'object') {
            const entries = Object.entries(raw.selectedVariants)
                .filter(([k, v]) => typeof k === 'string' && typeof v === 'string')
                .map(([k, v]) => [k.slice(0, 50), v.slice(0, 100)]);
            if (entries.length > 0) {
                entries.sort((a, b) => a[0].localeCompare(b[0]));
                variantKey = '_' + entries.map(([k, v]) => k + ':' + v).join('_');
                cleanVariants = Object.fromEntries(entries);
            }
        }
        const mapKey = id + variantKey;
        const existing = requestedByKey.get(mapKey);
        if (existing) {
            existing.quantity += Math.floor(qty);
        } else {
            requestedByKey.set(mapKey, { id, quantity: Math.floor(qty), selectedVariants: cleanVariants });
        }
    }

    // Build the legacy requestedByProduct map (aggregated by productId) for stock checking
    const requestedByProduct = new Map();
    for (const entry of requestedByKey.values()) {
        const current = requestedByProduct.get(entry.id) || 0;
        requestedByProduct.set(entry.id, current + entry.quantity);
    }

    if (requestedByProduct.size === 0) {
        return rejectBeforeOrder({ status: 400, code: 'invalid_items', message: 'No valid items in the order', requestId });
    }

    for (const qty of requestedByProduct.values()) totalItemCount += qty;
    if (totalItemCount > MAX_TOTAL_ITEMS) {
        return rejectBeforeOrder({ status: 400, code: 'too_many_units', message: `Max ${MAX_TOTAL_ITEMS} total units per order`, requestId });
    }

    // Fetch product docs and recompute prices server-side
    const productIds = Array.from(requestedByProduct.keys());
    const productRefs = productIds.map(id => db.collection('products').doc(id));
    const productRead = db.getAll(...productRefs);
    productRead.catch(() => {});
    let productSnaps;
    try {
        productSnaps = await productRead;
    } catch (err) {
        console.error('[create-order] product fetch error:', err.message);
        return rejectBeforeOrder({ status: 500, code: 'product_lookup_failed', message: 'Could not verify products', requestId });
    }

    // Build a lookup from product ID to its fetched data
    const productDataById = new Map();
    const validatedItems = [];
    let total = 0;
    for (const snap of productSnaps) {
        if (!snap.exists) {
            return rejectBeforeOrder({ status: 400, code: 'product_not_found', message: `Product ${snap.id} not found`, requestId });
        }
        const p = snap.data() || {};
        const productOrderabilityError = getProductOrderabilityError(p, storeId);
        if (productOrderabilityError) {
            return rejectBeforeOrder({ ...productOrderabilityError, requestId });
        }
        const price = Number(p.price);
        if (!Number.isFinite(price) || price < 0) {
            return rejectBeforeOrder({ status: 400, code: 'invalid_product_price', message: `Product ${snap.id} has no valid price`, requestId });
        }
        const qty = requestedByProduct.get(snap.id);

        // Stock validation: if product has a numeric stock field, enforce it
        if (typeof p.stock === 'number') {
            if (p.stock <= 0) {
                return rejectBeforeOrder({ status: 400, code: 'out_of_stock', message: `Producto "${cleanField(p.name, 100)}" está agotado`, requestId });
            }
            if (qty > p.stock) {
                return rejectBeforeOrder({ status: 400, code: 'insufficient_stock', message: `Solo hay ${p.stock} unidad(es) disponible(s) de "${cleanField(p.name, 100)}"`, requestId });
            }
        }

        productDataById.set(snap.id, {
            name: cleanField(p.name, 200),
            price,
            image: typeof p.image === 'string' ? p.image : '',
            variants: Array.isArray(p.variants) ? p.variants : []
        });
    }

    // Build validated items from requestedByKey (preserves variant line items)
    for (const entry of requestedByKey.values()) {
        const pd = productDataById.get(entry.id);
        if (!pd) continue;
        const variantValidation = validateVariantSelections(pd, entry.selectedVariants);
        if (!variantValidation.valid) {
            return rejectBeforeOrder({
                status: 400,
                code: variantValidation.code,
                message: variantValidation.message,
                requestId
            });
        }
        const lineTotal = Math.round(pd.price * entry.quantity * 100) / 100;
        total += lineTotal;
        const item = {
            id: entry.id,
            name: pd.name,
            price: pd.price,
            quantity: entry.quantity,
            image: pd.image
        };
        if (variantValidation.selections) {
            item.selectedVariants = variantValidation.selections;
        }
        validatedItems.push(item);
    }
    total = Math.round(total * 100) / 100;

    // ── Coupon validation (server-side) ──────────────────────────
    let discountAmount = 0;
    let appliedCouponCode = null;
    let couponRef = null;
    let paymentCouponPricing = null;

    if (cleanCouponCode) {
        try {
            // The lookup ran in the parallel read wave; only the validation
            // (which needs the computed total) happens here.
            const couponSnap = await couponRead;

            if (couponSnap.empty) {
                return rejectBeforeOrder({ status: 400, code: 'coupon_not_found', message: 'Coupon not found', requestId });
            }

            const couponDoc = couponSnap.docs[0];
            const coupon = couponDoc.data() || {};
            couponRef = couponDoc.ref;
            paymentCouponPricing = { discountType: coupon.discountType, discountValue: coupon.discountValue, minOrderAmount: coupon.minOrderAmount || 0 };

            // Active check
            if (!coupon.active) {
                return rejectBeforeOrder({ status: 400, code: 'coupon_inactive', message: 'Coupon is not active', requestId });
            }

            // Numeric caps fail closed: a malformed maxUses/minOrderAmount must
            // reject the coupon, never silently disable the cap (W2-3).
            if (!couponCapIsValid(coupon.maxUses) || !couponCapIsValid(coupon.minOrderAmount)) {
                console.error('[create-order] coupon has invalid numeric caps:', JSON.stringify({
                    code: cleanCouponCode, maxUses: coupon.maxUses, minOrderAmount: coupon.minOrderAmount
                }));
                return rejectBeforeOrder({ status: 400, code: 'coupon_invalid', message: 'Coupon configuration is invalid', requestId });
            }

            // Expiry check
            if (coupon.expiresAt) {
                const expiryDate = coupon.expiresAt.toDate ? coupon.expiresAt.toDate() : new Date(coupon.expiresAt);
                if (expiryDate < new Date()) {
                    return rejectBeforeOrder({ status: 400, code: 'coupon_expired', message: 'Coupon has expired', requestId });
                }
            }

            // Max uses check (maxUses is finite >= 0 or absent here)
            if (coupon.maxUses > 0 && (coupon.usedCount || 0) >= coupon.maxUses) {
                return rejectBeforeOrder({ status: 400, code: 'coupon_max_uses', message: 'Coupon has reached its maximum usage limit', requestId });
            }

            // Minimum order check (minOrderAmount is finite >= 0 or absent here)
            if (coupon.minOrderAmount > 0 && total < coupon.minOrderAmount) {
                return rejectBeforeOrder({ status: 400, code: 'coupon_min_order', message: `Minimum order of $${coupon.minOrderAmount} required for this coupon`, requestId });
            }

            // Calculate discount
            if (coupon.discountType === 'percentage') {
                const pct = Math.min(Number(coupon.discountValue) || 0, 100);
                discountAmount = Math.round(total * (pct / 100) * 100) / 100;
            } else {
                // Fixed-amount coupons can be stored as strings by legacy
                // clients; coerce and fail closed on anything non-numeric so a
                // malformed value can never produce a NaN order total (audit A6).
                const fixedValue = Number(coupon.discountValue);
                if (!Number.isFinite(fixedValue) || fixedValue < 0) {
                    console.error('[create-order] coupon has invalid fixed discountValue:', JSON.stringify(coupon.discountValue));
                    return rejectBeforeOrder({ status: 400, code: 'coupon_invalid', message: 'Coupon discount is invalid', requestId });
                }
                discountAmount = Math.min(fixedValue, total);
            }
            discountAmount = Math.round(discountAmount * 100) / 100;
            appliedCouponCode = cleanCouponCode;

            // Apply discount to total
            total = Math.max(0, Math.round((total - discountAmount) * 100) / 100);
        } catch (couponErr) {
            console.error('[create-order] coupon validation error:', couponErr.message);
            return rejectBeforeOrder({ status: 500, code: 'coupon_validation_failed', message: 'Could not validate coupon', requestId });
        }
    }
    // ── End coupon validation ────────────────────────────────────

    // ── Shipping cost (calculated server-side from store config) ─
    const validShippingMethods = new Set(['delivery', 'pickup']);
    const cleanShippingMethod = paymentProvider ? delivery : (validShippingMethods.has(shippingMethod) ? shippingMethod : null);
    let validatedShippingCost = 0;
    if (cleanShippingMethod === 'delivery' && store.shipping && store.shipping.enabled) {
        const itemsSubtotal = validatedItems.reduce((s, i) => s + i.price * i.quantity, 0);
        if (store.shipping.freeShippingThreshold && itemsSubtotal >= store.shipping.freeShippingThreshold) {
            validatedShippingCost = 0;
        } else {
            validatedShippingCost = Math.round((store.shipping.flatRate || 0) * 100) / 100;
        }
    }
    if (validatedShippingCost > 0) {
        total = Math.round((total + validatedShippingCost) * 100) / 100;
    }
    // ── End shipping cost ───────────────────────────────────────

    const orderNumber = generateOrderNumber();
    let amounts;
    if (paymentProvider) {
        try { amounts = paymentAmounts(total, String(store.currency || 'MXN').toUpperCase()); }
        catch (error) { return rejectBeforeOrder({ status: error.status, code: error.code, message: error.message, requestId }); }
    }
    const orderDoc = {
        storeId,
        storeName: cleanField(store.name, 200),
        // Denormalize the store owner onto every order so Firestore rules can
        // authorize owner-only read/update/delete without a rule-level get().
        ownerId: typeof store.userId === 'string' ? store.userId : null,
        orderNumber,
        items: validatedItems,
        total,
        status: 'pending',
        paymentMethod,
        ...(paymentProvider ? { integratedPayment: true, paymentProvider, paymentStatus: 'pending',
            currency: amounts.currency, amountMinor: amounts.amountMinor, platformFeeMinor: amounts.feeMinor, feeBps: amounts.feeBps }
            : { paymentStatus: 'unverified' }),
        deliveryType: delivery,
        customerName: name,
        customerPhone: phone,
        customerEmail: email,
        customerAddress: address,
        customerNotes: notes,
        locale: locale === 'en' ? 'en' : 'es',
        // W10: an explicit opt-in is recorded only where the buyer could give
        // it — the checkout checkbox exists on premium storefronts only.
        ...(marketingConsent === true && email && isPremiumStore(store) ? { marketingConsent: true } : {}),
        isLinkPayment: paymentMethod === 'paypal_link' || paymentMethod === 'mercadopago_link',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
    };
    // Attach shipping info to the order document
    if (cleanShippingMethod) {
        orderDoc.shippingMethod = cleanShippingMethod;
    }
    if (validatedShippingCost > 0) {
        orderDoc.shippingCost = validatedShippingCost;
    }
    if (user?.uid) orderDoc.customerUserId = user.uid;
    if (!paymentProvider && paymentId && typeof paymentId === 'string') orderDoc.paymentId = paymentId.slice(0, 200);

    // Attach coupon info to the order document
    if (appliedCouponCode) {
        orderDoc.couponCode = appliedCouponCode;
        orderDoc.discountAmount = discountAmount;
    }

    // ── Atomic order creation ───────────────────────────────────
    // Transaction re-validates publication, product availability, stock and
    // coupon state to prevent races with merchant updates or other orders.
    let orderRefId;
    let transactionReplay;
    try {
        await db.runTransaction(async (transaction) => {
            // Re-check the store and every requested product atomically. A
            // merchant can unpublish a store or disable a product after the
            // initial reads but before this transaction begins.
            const transactionalStoreSnap = await transaction.get(storeRef);
            if (!transactionalStoreSnap.exists) {
                throw createTransactionError({
                    status: 404,
                    code: 'store_not_found',
                    message: 'Store not found'
                });
            }
            const transactionalStoreError = getStoreOrderabilityError(transactionalStoreSnap.data() || {});
            if (transactionalStoreError) throw createTransactionError(transactionalStoreError);
            if (paymentProvider) {
                const currentStore = transactionalStoreSnap.data();
                if (currentStore.userId !== store.userId || currentStore.currency !== store.currency ||
                    JSON.stringify(currentStore.shipping || {}) !== JSON.stringify(store.shipping || {})) {
                    throw paymentError(409, 'checkout_pricing_changed', 'Store pricing changed. Review your cart.');
                }
                const connected = await transaction.get(db.collection('paymentConnections').doc(connectionId(storeId, paymentProvider)));
                const value = connected.data();
                if (!connected.exists || !value.enabled || value.status !== 'ready' || value.accountId !== paymentConnection.accountId ||
                    value.ownerId !== store.userId || value.mode !== paymentConnection.mode) {
                    throw paymentError(409, 'payment_connection_changed');
                }
            }

            // Include the key in the transaction's read set: concurrent retries
            // must not create two orders or decrement stock twice.
            if (idempotencyDocumentId) {
                const replay = await transaction.get(db.collection('_idempotency').doc(idempotencyDocumentId));
                if (replay.exists) {
                    transactionReplay = replay.data();
                    return;
                }
            }

            const stockDecrements = [];
            // One getAll instead of a serialized get per product: carts reach
            // MAX_ITEMS distinct line items, and every transaction retry
            // re-runs this read set.
            const productTxRefs = Array.from(requestedByProduct.keys()).map(id => db.collection('products').doc(id));
            const productTxSnaps = await transaction.getAll(...productTxRefs);
            let txSnapIndex = 0;
            for (const [productId, quantity] of requestedByProduct.entries()) {
                const snap = productTxSnaps[txSnapIndex++];
                if (!snap.exists) {
                    throw createTransactionError({
                        status: 400,
                        code: 'product_not_found',
                        message: `Product ${productId} not found`
                    });
                }
                const p = snap.data() || {};
                const productOrderabilityError = getProductOrderabilityError(p, storeId);
                if (productOrderabilityError) throw createTransactionError(productOrderabilityError);
                // Price-equality re-validation runs for EVERY payment method
                // (W2-4): WhatsApp/manual orders used to commit stale prices
                // captured before the transaction window. Soft-fail with
                // checkout_pricing_changed so the buyer can retry on fresh
                // prices instead of being charged the old ones.
                if (Number(p.price) !== productDataById.get(productId).price ||
                    JSON.stringify(p.variants || []) !== JSON.stringify(productDataById.get(productId).variants)) {
                    throw paymentError(409, 'checkout_pricing_changed', 'Product pricing changed. Review your cart.');
                }
                if (typeof p.stock === 'number') {
                    if (p.stock <= 0) {
                        const err = new Error(`Producto "${cleanField(p.name, 100)}" está agotado`);
                        err.httpStatus = 400; err.code = 'out_of_stock';
                        throw err;
                    }
                    if (quantity > p.stock) {
                        const err = new Error(`Solo hay ${p.stock} unidad(es) disponible(s) de "${cleanField(p.name, 100)}"`);
                        err.httpStatus = 400; err.code = 'insufficient_stock';
                        throw err;
                    }
                    stockDecrements.push({ id: productId, quantity });
                }
            }

            // Re-validate coupon maxUses atomically
            if (couponRef) {
                const cSnap = await transaction.get(couponRef);
                const c = cSnap.data() || {};
                if (paymentProvider && (!cSnap.exists || !c.active ||
                    (c.expiresAt && new Date(c.expiresAt.toDate ? c.expiresAt.toDate() : c.expiresAt).getTime() <= Date.now()) ||
                    JSON.stringify({ discountType: c.discountType, discountValue: c.discountValue, minOrderAmount: c.minOrderAmount || 0 }) !== JSON.stringify(paymentCouponPricing))) {
                    throw paymentError(409, 'checkout_pricing_changed', 'Coupon changed. Review your cart.');
                }
                // Same fail-closed numeric-cap guard as the pre-transaction
                // validation: a malformed cap inside the window rejects the
                // coupon instead of silently never applying (W2-3).
                if (!couponCapIsValid(c.maxUses) || !couponCapIsValid(c.minOrderAmount)) {
                    const err = new Error('Coupon configuration is invalid');
                    err.httpStatus = 400; err.code = 'coupon_invalid';
                    throw err;
                }
                if (c.maxUses > 0 && (c.usedCount || 0) >= c.maxUses) {
                    const err = new Error('Coupon has reached its maximum usage limit');
                    err.httpStatus = 400; err.code = 'coupon_max_uses';
                    throw err;
                }
            }

            // All checks passed — write atomically
            const orderRef = db.collection('orders').doc();
            orderRefId = orderRef.id;
            transaction.set(orderRef, { ...orderDoc,
                inventoryAccounting: createInventoryAccounting(stockDecrements),
                ...(paymentProvider ? { paymentLedgerId: orderRef.id } : {}),
                inventoryRevision: 1,
                creationSource: 'checkout'
            });
            if (paymentProvider) {
                transaction.set(db.collection('paymentLedger').doc(orderRef.id), createPaymentLedger({
                    orderId: orderRef.id, order: orderDoc, connection: paymentConnection,
                    inventoryBalances: createInventoryAccounting(stockDecrements).balances,
                    couponReservation: couponRef ? { couponId: couponRef.id, quantity: 1 } : null,
                    // Custom-domain shoppers return to their own origin so
                    // cart/last-order/resume state survives the provider hop.
                    storefrontHostname: tenant?.customDomain ? String(tenant.hostname || '') : ''
                }));
            }

            for (const item of stockDecrements) {
                transaction.update(db.collection('products').doc(item.id), {
                    stock: FieldValue.increment(-item.quantity)
                });
            }

            if (couponRef) {
                transaction.update(couponRef, {
                    usedCount: FieldValue.increment(1)
                });
            }

            if (idempotencyDocumentId) {
                transaction.set(db.collection('_idempotency').doc(idempotencyDocumentId), {
                    storeId,
                    orderId: orderRef.id,
                    orderNumber,
                    total,
                    items: validatedItems,
                    requestFingerprint,
                    ...(paymentProvider ? { paymentProvider, recordedAt: FieldValue.serverTimestamp() } : {}),
                    // Financial deduplication must survive the legacy TTL on
                    // createdAt; Firestore skips null TTL fields.
                    createdAt: paymentProvider ? null : FieldValue.serverTimestamp()
                });
            }
        });
    } catch (err) {
        if (err.httpStatus || (err.status >= 400 && err.status < 500)) {
            return rejectBeforeOrder({ status: err.httpStatus || err.status, code: err.code, message: err.message });
        }
        console.error('[create-order] transaction error:', err.message);
        return sendError(res, { status: 500, code: 'write_failed', message: 'Could not save order', requestId });
    }

    if (transactionReplay) return respondToReplay(transactionReplay);

    if (paymentProvider) {
        try {
            const paymentSession = await savedPaymentSession(orderRefId);
            return sendOk(res, { orderId: orderRefId, orderNumber, total, items: validatedItems, paymentSession });
        } catch (error) {
            return sendError(res, { status: error.status || 502, code: error.code || 'payment_session_failed', requestId });
        }
    }

    // ── Buyer response before notifications ───────────────────────────
    // The order is committed; Telegram/push/email must not hold the checkout
    // response hostage (a hung provider fetch used to stall buyers until the
    // 60s function deadline). sendOk flushes the receipt to the shopper now;
    // the notification blocks below still run to completion before this
    // handler resolves — each already catches its own failures and records
    // them, so the buyer's result never depended on their outcome.
    const response = sendOk(res, {
        orderId: orderRefId,
        orderNumber,
        total,
        items: validatedItems
    });

    // Notifications (Telegram/push to the owner, confirmation email to the
    // buyer) fire after the buyer response and never block or fail it — the
    // shared bundle lives in api/lib/order-notifications.js. Integrated
    // payments skip this entirely: the money has not cleared yet, so the
    // capture reconciliation owns that order's notifications.
    await sendOrderNotifications(db, {
        store,
        orderId: orderRefId,
        storeId,
        orderNumber,
        items: validatedItems,
        total,
        currency: orderDoc.currency || store.currency || 'MXN',
        customerName: name,
        customerPhone: phone,
        customerEmail: email,
        customerAddress: address,
        customerNotes: notes,
        paymentMethod,
        deliveryType: delivery,
        locale: orderDoc.locale,
        storeName: orderDoc.storeName,
        emailRequest: req
    });

    return response;
}
