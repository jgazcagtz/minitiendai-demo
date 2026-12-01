import { createHash, createHmac, randomUUID } from 'node:crypto';
import { FieldValue } from './firebase-admin.js';
import { connectionId, getPaymentOrigin, PAYMENT_FEE_BPS, PAYMENT_AGREEMENT_VERSION } from './payment-config.js';
import { createProviderCheckout, loadReadyConnection, loadLedgerConnection,
  getMercadoPagoTestCheckout, validateMercadoPagoTestCheckoutUrl } from './payment-providers.js';

export const INTEGRATED_METHODS = Object.freeze({
  stripe_checkout: 'stripe', mercadopago_checkout: 'mercadopago', paypal_checkout: 'paypal'
});
export { PAYMENT_FEE_BPS, PAYMENT_AGREEMENT_VERSION };
// Stripe requires at least 30 minutes remaining when the API receives creation.
export const CHECKOUT_TTL_MS = 35 * 60 * 1000;

export function paymentError(status, code, message) {
  return Object.assign(new Error(message || code), { status, httpStatus: status, code });
}

export function paymentAmounts(total, currency = 'MXN') {
  // MXN is the only currency activated in this first country/provider rollout.
  if (currency !== 'MXN') throw paymentError(409, 'payment_currency_unavailable', 'Integrated payments currently require MXN.');
  const amountMinor = Math.round(Number(total) * 100);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1000 || amountMinor > 100000000) {
    throw paymentError(400, 'invalid_payment_amount', 'Integrated checkout supports MX$10 to MX$1,000,000.');
  }
  return { currency, amountMinor, feeMinor: Math.round(amountMinor * PAYMENT_FEE_BPS / 10000), feeBps: PAYMENT_FEE_BPS };
}

export function paymentRequestFingerprint(body) {
  // Audit B7: keyed HMAC — an unkeyed digest lets anyone precompute
  // fingerprints for idempotency probing. PAYMENT_FINGERPRINT_PEPPER wins;
  // the payment credential key keeps production keyed even without it.
  const pepper = process.env.PAYMENT_FINGERPRINT_PEPPER || process.env.PAYMENT_CREDENTIAL_KEY || '';
  const digest = (payload) => (pepper
    ? createHmac('sha256', pepper).update(payload).digest('hex')
    : createHash('sha256').update(payload).digest('hex'));
  return digest(JSON.stringify({
    storeId: body.storeId, paymentMethod: body.paymentMethod,
    items: body.items, deliveryType: body.deliveryType, shippingMethod: body.shippingMethod,
    customerName: body.customerName, customerPhone: body.customerPhone,
    customerEmail: body.customerEmail || '', customerAddress: body.customerAddress || '',
    customerNotes: body.customerNotes || '', couponCode: body.couponCode || ''
  }));
}

export function createPaymentLedger({ orderId, order, connection, inventoryBalances = {}, couponReservation = null, storefrontHostname = '', now = Date.now() }) {
  const amounts = paymentAmounts(order.total, String(order.currency || connection.currency || 'MXN').toUpperCase());
  return {
    orderId, orderNumber: order.orderNumber, storeId: order.storeId, ownerId: order.ownerId,
    provider: connection.provider, accountId: connection.accountId,
    connectionId: connectionId(order.storeId, connection.provider), mode: connection.mode,
    ...(connection.connectionVersionId ? { connectionVersionId: connection.connectionVersionId } : {}),
    ...amounts, agreementVersion: PAYMENT_AGREEMENT_VERSION,
    status: 'creating', sessionId: null, providerPaymentId: null, creationAttempted: false,
    returnUrls: checkoutReturnUrls(order, storefrontHostname),
    refundedMinor: 0, feeRefundedMinor: 0, inventoryBalances, inventoryState: 'reserved',
    ...(couponReservation ? { couponReservation, couponState: 'reserved' } : {}),
    expiresAt: now + CHECKOUT_TTL_MS, createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
}

export function validateHostedPaymentUrl(provider, value, mode, sessionId) {
  if (provider === 'mercadopago' && mode === 'test') return validateMercadoPagoTestCheckoutUrl(value, sessionId);
  const hosts = {
    stripe: ['checkout.stripe.com'],
    mercadopago: mode === 'live' ? ['www.mercadopago.com.mx', 'sandbox.mercadopago.com.mx'] : [],
    paypal: ['www.paypal.com', 'www.sandbox.paypal.com']
  };
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      hosts[provider]?.includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

function checkoutReturnUrls(ledger, storefrontHostname = '') {
  // Same-origin return for custom-domain shoppers: the buyer's cart,
  // last-order memory and payment-resume state live in the storefront
  // origin's localStorage, so the provider must land them back there — the
  // platform origin's redirect chain drops the payment params on the way
  // to the custom domain (2026-11 retention audit). Only the tenant's
  // DNS-verified custom hostname (resolved server-side from custom_domains)
  // is ever accepted — never a client-supplied URL.
  const hostname = String(storefrontHostname || '').trim().toLowerCase();
  if (/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(hostname)) {
    const root = new URL(`https://${hostname}/`);
    root.searchParams.set('orderNumber', ledger.orderNumber);
    root.searchParams.set('payment', 'return');
    const successUrl = root.href;
    root.searchParams.set('payment', 'cancel');
    return { successUrl, cancelUrl: root.href };
  }
  // Return through the canonical app, never an arbitrary client return URL.
  const origin = getPaymentOrigin();
  if (!origin) throw paymentError(503, 'payment_configuration_invalid');
  const url = new URL('/store.html', origin);
  url.searchParams.set('id', ledger.storeId);
  url.searchParams.set('orderNumber', ledger.orderNumber);
  url.searchParams.set('payment', 'return');
  const successUrl = url.href;
  url.searchParams.set('payment', 'cancel');
  return { successUrl, cancelUrl: url.href };
}

/** Reuses the provider idempotency key after timeouts; never makes a second order. */
export async function ensurePaymentSession(db, orderId, { reconciliation = false } = {}) {
  const ref = db.collection('paymentLedger').doc(orderId);
  const leaseToken = randomUUID();
  const ledger = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw paymentError(404, 'payment_not_found');
    const data = snap.data();
    if (data.sessionId || !['creating', 'creation_retry'].includes(data.status)) return data;
    if (data.creationLeaseUntil > Date.now()) throw paymentError(409, 'payment_session_creating', 'Payment checkout is being prepared. Retry the same order.');
    tx.update(ref, { creationLeaseToken: leaseToken, creationLeaseUntil: Date.now() + 60000,
      updatedAt: FieldValue.serverTimestamp() });
    return data;
  });
  // Check the live switch and ownership on every request, including session replays.
  const connection = reconciliation ? await loadLedgerConnection(db, ledger)
    : await loadReadyConnection(db, ledger.storeId, ledger.provider, ledger.ownerId);
  if (connection.accountId !== ledger.accountId || connection.mode !== ledger.mode || connection.connectionVersionId !== ledger.connectionVersionId) {
    throw paymentError(409, 'payment_connection_changed');
  }
  if (ledger.sessionId) {
    if (ledger.provider === 'mercadopago' && ledger.mode === 'test' && ledger.status === 'pending') {
      if (ledger.expiresAt <= Date.now()) return { url: null, status: ledger.status, expiresAt: ledger.expiresAt };
      if (connection.connectionVersionId !== ledger.connectionVersionId) throw paymentError(409, 'payment_connection_changed');
      // Read the SAME preference after fresh synthetic-seller proof. This also
      // repairs old sandbox_init_point URLs without creating another preference.
      const result = await getMercadoPagoTestCheckout({ connection, order: ledger });
      const url = validateHostedPaymentUrl(ledger.provider, result.url, ledger.mode, ledger.sessionId);
      if (!url || result.sessionId !== ledger.sessionId || result.expiresAt !== ledger.expiresAt) throw paymentError(502, 'invalid_provider_checkout');
      return db.runTransaction(async tx => {
        const latest = (await tx.get(ref)).data();
        if (['sessionId', 'accountId', 'mode', 'connectionVersionId', 'ownerId', 'storeId', 'amountMinor', 'feeMinor', 'currency', 'expiresAt']
          .some(key => latest?.[key] !== ledger[key])) throw paymentError(409, 'payment_connection_changed');
        if (latest.status !== 'pending' || latest.expiresAt <= Date.now()) return { url: null, status: latest.status, expiresAt: latest.expiresAt };
        const active = (await tx.get(db.collection('paymentConnections').doc(connectionId(ledger.storeId, ledger.provider)))).data();
        if (!active || active.connectionVersionId !== ledger.connectionVersionId || active.accountId !== ledger.accountId
            || active.mode !== ledger.mode || active.ownerId !== ledger.ownerId || active.enabled !== true || active.status !== 'ready') {
          throw paymentError(409, 'payment_connection_changed');
        }
        if (latest.url !== url) tx.update(ref, { url, updatedAt: FieldValue.serverTimestamp() });
        return { url, status: latest.status, expiresAt: latest.expiresAt };
      });
    }
    return { url: ledger.status === 'pending' ? validateHostedPaymentUrl(ledger.provider, ledger.url, ledger.mode, ledger.sessionId) : null,
      status: ledger.status, expiresAt: ledger.expiresAt };
  }
  if (!['creating', 'creation_retry'].includes(ledger.status)) return { url: null, status: ledger.status, expiresAt: ledger.expiresAt };
  try {
    if (!ledger.creationAttempted && ledger.expiresAt - Date.now() < (ledger.provider === 'stripe' ? 31 * 60000 : 60000)) {
      // Never submitted: expiry can safely restore the reservation in the reconciler.
      await ref.update({ expiresAt: Date.now(), creationLeaseUntil: 0, updatedAt: FieldValue.serverTimestamp() });
      throw paymentError(409, 'payment_checkout_expired');
    }
    await db.runTransaction(async tx => {
      const latest = (await tx.get(ref)).data();
      if (latest.creationLeaseToken !== leaseToken) throw paymentError(409, 'payment_session_creating');
      tx.update(ref, { creationAttempted: true, updatedAt: FieldValue.serverTimestamp() });
    });
    const result = await createProviderCheckout({ provider: ledger.provider, connection,
      order: ledger, orderId, paymentId: orderId, ...(ledger.returnUrls || checkoutReturnUrls(ledger)),
      recoverOnly: ledger.creationAttempted === true, idempotencyKey: `checkout-${orderId}` });
    const url = validateHostedPaymentUrl(ledger.provider, result.url, ledger.mode, result.sessionId);
    if (!url || !result.sessionId) throw paymentError(502, 'invalid_provider_checkout');
    const savedStatus = await db.runTransaction(async tx => {
      const latest = (await tx.get(ref)).data();
      if (latest.creationLeaseToken !== leaseToken) throw paymentError(409, 'payment_session_creating');
      const status = ['creating', 'creation_retry'].includes(latest.status) ? 'pending' : latest.status;
      tx.update(ref, { sessionId: result.sessionId, url, providerPaymentId: latest.providerPaymentId || result.paymentId || null,
        status, creationLeaseUntil: 0,
        expiresAt: result.expiresAt || ledger.expiresAt, updatedAt: FieldValue.serverTimestamp() });
      return status;
    });
    return { url: savedStatus === 'pending' ? url : null, status: savedStatus, expiresAt: result.expiresAt || ledger.expiresAt };
  } catch (error) {
    // An HTTP timeout is not proof that the provider did not create a session.
    // Retain stock and retry the SAME provider request. Reconciliation repairs it.
    await db.runTransaction(async tx => {
      const latest = (await tx.get(ref)).data();
      if (latest?.creationLeaseToken === leaseToken && !latest.sessionId) {
        const retryable = ['creating', 'creation_retry'].includes(latest.status);
        tx.update(ref, { creationLeaseUntil: 0,
          ...(retryable ? { status: 'creation_retry',
            ...(error.definitelyNotSubmitted === true ? { creationAttempted: false } : {}),
            lastErrorCode: error.code || 'provider_checkout_failed' } : {}),
          updatedAt: FieldValue.serverTimestamp() });
      }
    });
    throw paymentError(error.status || 502, error.code || 'provider_checkout_failed', 'Checkout could not be prepared. Retry the same order.');
  }
}
