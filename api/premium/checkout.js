// Vercel Serverless Function — Premium tier Stripe Checkout (W0).
//
// Charges MiniTiendAI Premium: $999 MXN per year, on the PLATFORM Stripe
// account (no Connect account header, no application fee). This is a flow
// SEPARATE from the store-payments checkout: store money paths, pilot gates
// and per-store paymentConnections are untouched.
//
// Activation: PAYMENT_STRIPE_SECRET_KEY (mode-varianted like store payments)
// plus PUBLIC_APP_ORIGIN for the return URLs. Configuration failures answer
// 503 premium_unconfigured — never a partial charge.
import { randomUUID } from 'node:crypto';
import {
  handleCors, checkCsrf, verifyAuth, checkRateLimit,
  getFirestoreDb, getRequestId, sendError, sendOk
} from '../lib/auth-middleware.js';
import { getPaymentConfig, getPaymentOrigin } from '../lib/payment-config.js';
import { isPremiumStore, PREMIUM_PRICE_MXN_MINOR, PREMIUM_PRODUCT_NAME } from '../lib/premium.js';

const STRIPE_CHECKOUT_URL = 'https://api.stripe.com/v1/checkout/sessions';

function premiumError(status, code, message) {
  return Object.assign(new Error(message || code), { status, code });
}

// The platform key must match the active payment mode. No Stripe-Account
// header: premium charges MiniTiendAI itself, not a connected store account.
function premiumStripeHeaders(config, idempotencyKey) {
  if (!new RegExp(`^(sk|rk)_${config.mode}_`).test(config.secretKey)) {
    throw premiumError(503, 'premium_unconfigured', 'Premium checkout is not configured.');
  }
  return {
    Authorization: `Bearer ${config.secretKey}`,
    'Stripe-Version': '2026-08-26.dahlia',
    'Idempotency-Key': idempotencyKey
  };
}

function premiumReturnUrl(origin, outcome) {
  const url = new URL('/dashboard.html', origin);
  url.searchParams.set('premium', outcome);
  url.hash = 'premium';
  return url.href;
}

export function buildPremiumCheckoutForm({ storeId, ownerId, successUrl, cancelUrl }) {
  return new URLSearchParams({
    mode: 'payment',
    'payment_method_types[0]': 'card',
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: storeId,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'mxn',
    'line_items[0][price_data][unit_amount]': String(PREMIUM_PRICE_MXN_MINOR),
    'line_items[0][price_data][product_data][name]': PREMIUM_PRODUCT_NAME,
    'metadata[purpose]': 'premium_annual',
    'metadata[store_id]': storeId,
    'metadata[owner_id]': ownerId
  }).toString();
}

export function validatePremiumCheckoutUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && url.hostname === 'checkout.stripe.com' ? url.href : null;
  } catch { return null; }
}

async function createPremiumSession(config, form, idempotencyKey) {
  let data;
  try {
    const response = await fetch(STRIPE_CHECKOUT_URL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', ...premiumStripeHeaders(config, idempotencyKey) },
      body: form
    });
    try { data = await response.json(); } catch {
      throw premiumError(502, 'premium_provider_invalid', 'The payment provider returned an invalid response.');
    }
    if (!response.ok) {
      // Never forward provider bodies: they can contain credentials or emails.
      throw premiumError(502, 'premium_provider_rejected', 'The payment provider could not start the premium checkout.');
    }
  } catch (error) {
    if (Number.isInteger(error.status) && typeof error.code === 'string') throw error;
    throw premiumError(502, 'premium_provider_unavailable', 'The payment provider is temporarily unavailable.');
  }
  const url = validatePremiumCheckoutUrl(data?.url);
  if (!url || typeof data?.id !== 'string' || !data.id) {
    throw premiumError(502, 'premium_provider_invalid', 'The payment provider did not return a valid checkout URL.');
  }
  return { sessionId: data.id, url };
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
  if (!(await checkRateLimit(req, res, { maxRequests: 6, windowMs: 60_000, user, failClosed: true }))) return;

  try {
    const { storeId } = req.body || {};
    // Same id grammar requirePremiumStore enforces: anything but a plain id
    // string must never reach a Firestore document path.
    if (typeof storeId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId)) {
      return sendError(res, { status: 400, code: 'missing_store_id', message: 'Store ID is required', requestId });
    }

    const db = getFirestoreDb();
    const storeSnap = await db.collection('stores').doc(storeId).get();
    if (!storeSnap.exists) {
      return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }
    const store = storeSnap.data();
    if (store.userId !== user.uid) {
      return sendError(res, { status: 403, code: 'store_forbidden', message: 'You do not own this store', requestId });
    }
    // An active plan must not be charged again: renewal opens once it lapses.
    if (isPremiumStore(store)) {
      return sendOk(res, { alreadyPremium: true });
    }

    const config = getPaymentConfig('stripe');
    // Never charge premium in test mode from the production deployment: with
    // a test key anyone could "pay" with a test card, and the webhook (same
    // mode rule) would refuse to grant the plan — paid, never delivered.
    if (config.configurationReason === 'test_payments_forbidden_in_production') {
      throw premiumError(503, 'premium_unconfigured', 'Premium checkout is not configured.');
    }
    const origin = getPaymentOrigin();
    const appOrigin = String(process.env.PUBLIC_APP_ORIGIN || 'https://app.minitiendai.com').replace(/\/$/, '');
    if (!/^https:\/\/[a-z0-9.-]+$/.test(appOrigin) || !origin) {
      throw premiumError(503, 'premium_unconfigured', 'Premium checkout is not configured.');
    }
    const successUrl = premiumReturnUrl(appOrigin, 'success');
    const cancelUrl = premiumReturnUrl(appOrigin, 'cancelled');
    const form = buildPremiumCheckoutForm({ storeId, ownerId: user.uid, successUrl, cancelUrl });
    const { url } = await createPremiumSession(config, form, randomUUID());
    return sendOk(res, { url });
  } catch (error) {
    console.error('[premium-checkout]', { code: error.code || 'unknown' });
    return sendError(res, {
      status: error.status || 500,
      code: error.code || 'premium_checkout_failed',
      message: error.code ? error.message : 'Could not start the premium checkout.',
      requestId
    });
  }
}
