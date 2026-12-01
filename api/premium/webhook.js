// Vercel Serverless Function — Premium tier Stripe webhook (W0).
//
// Verifies Stripe-signed notifications for MiniTiendAI Premium purchases and
// applies the plan transition atomically: idempotency burn + store plan
// fields + immutable premium_ledger doc + owner-visible purchase record all
// happen inside ONE Firestore transaction, so a replay can never double-apply
// and a crash can never half-apply.
//
// Activation (ASK-user list): create the Stripe dashboard webhook endpoint →
// https://minitiendai.com/api/premium/webhook and store its signing secret as
// STRIPE_PREMIUM_WEBHOOK_SECRET. Missing secret answers 503 — fail-closed.
// The premium charge is a flow SEPARATE from store payments: no store money
// path is touched here.
//
// A plan is granted ONLY for a session this platform created as a premium
// purchase: purpose premium_annual + store metadata + exactly the fixed
// price in MXN. Any other signed session (store payments, a stale price) is
// acknowledged without granting; real money at the wrong price lands in the
// ledger as 'rejected' so it is visible for a refund or a manual grant.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getFirestoreDb, FieldValue } from '../lib/firebase-admin.js';
import { checkRateLimit } from '../lib/auth-middleware.js';
import {
  nextPremiumUntil, PREMIUM_PLAN, PREMIUM_PRICE_MXN_MINOR, PREMIUM_PRODUCT_NAME
} from '../lib/premium.js';
import { emitGa4PremiumPurchase } from '../lib/ga4-measurement.js';

export const config = { api: { bodyParser: false } };
const MAX_BODY = 1024 * 1024;

function header(req, name) {
  const value = req.headers?.[name];
  return typeof value === 'string' ? value : '';
}

// Same raw-byte discipline as the store payment webhook (readPaymentWebhookBody
// there): signed bytes must be read before any lazy parsed-body getter runs.
export async function readPremiumWebhookBody(req) {
  if (req[Symbol.asyncIterator] && req.readableEnded !== true && req.readable !== false) {
    const chunks = []; let length = 0;
    for await (const chunk of req) {
      const value = Buffer.from(chunk); length += value.length;
      if (length > MAX_BODY) throw Object.assign(new Error('webhook_too_large'), { status: 413, code: 'webhook_too_large' });
      chunks.push(value);
    }
    if (length > 0) return Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
    const result = Buffer.from(req.body);
    if (result.length > MAX_BODY) throw Object.assign(new Error('webhook_too_large'), { status: 413, code: 'webhook_too_large' });
    return result;
  }
  throw Object.assign(new Error('webhook_raw_body_required'), { status: 400, code: 'webhook_raw_body_required' });
}

function signatureParts(value) {
  return value.split(',').map(part => part.trim().split('=')).filter(pair => pair.length === 2);
}

function sameHex(a, b) {
  return /^[a-f0-9]{64}$/i.test(a || '') && /^[a-f0-9]{64}$/i.test(b || '') &&
    timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function verifyPremiumWebhook(req, raw, { secret, mode, now = Date.now() }) {
  if (mode === 'test' && process.env.VERCEL_ENV === 'production') {
    // A test-mode key/secret in production would let anyone "pay" with a test
    // card and receive the plan. Nothing in test mode ever grants premium there.
    throw Object.assign(new Error('premium_webhook_mode_forbidden'), { status: 503, code: 'premium_webhook_mode_forbidden' });
  }
  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch {
    throw Object.assign(new Error('webhook_json_invalid'), { status: 400, code: 'webhook_json_invalid' });
  }
  if (!secret) throw Object.assign(new Error('webhook_unconfigured'), { status: 503, code: 'webhook_unconfigured' });
  const parts = signatureParts(header(req, 'stripe-signature'));
  const ts = parts.find(([key]) => key === 't')?.[1];
  const instant = Number(ts) * 1000;
  if (!Number.isFinite(instant) || Math.abs(now - instant) > 5 * 60_000) {
    throw Object.assign(new Error('webhook_timestamp_invalid'), { status: 400, code: 'webhook_timestamp_invalid' });
  }
  const expected = createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex');
  if (!parts.some(([key, value]) => key === 'v1' && sameHex(value, expected))) {
    throw Object.assign(new Error('webhook_signature_invalid'), { status: 400, code: 'webhook_signature_invalid' });
  }
  if (typeof event.livemode !== 'boolean' || event.livemode !== (mode === 'live')) {
    throw Object.assign(new Error('webhook_mode_mismatch'), { status: 400, code: 'webhook_mode_mismatch' });
  }
  if (!event.id) throw Object.assign(new Error('webhook_id_missing'), { status: 400, code: 'webhook_id_missing' });
  return event;
}

// Only a session THIS platform created for a premium purchase can grant the
// plan. /api/premium/checkout stamps the purpose and the store, and charges
// the fixed price; anything else (a store-payment session, a session made
// with other metadata, a future price change racing an old event) is not a
// premium purchase — even though the event itself is authentically Stripe's.
function premiumSessionPurchase(event) {
  const session = event.data?.object;
  if (event.type !== 'checkout.session.completed' || session?.object !== 'checkout.session') return null;
  if (session.mode !== 'payment' || session.payment_status !== 'paid') return null;
  if (session.metadata?.purpose !== 'premium_annual') return null;
  const storeId = String(session.metadata?.store_id || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(storeId)) return null;
  const amountMinor = Number(session.amount_total);
  const currency = String(session.currency || '').toLowerCase();
  const priceMatches = amountMinor === PREMIUM_PRICE_MXN_MINOR && currency === 'mxn';
  return { session, storeId, amountMinor, currency, priceMatches };
}

// One transaction = atomic idempotency + plan transition + immutable ledger.
// Callers only reach here after full signature verification.
export async function applyPremiumCheckoutEvent(db, event, { now = Date.now() } = {}) {
  const purchase = premiumSessionPurchase(event);
  if (!purchase) return { handled: false };
  const { session, storeId, amountMinor, currency, priceMatches } = purchase;
  const idemRef = db.collection('_idempotency').doc(`premium-${event.id}`);
  const storeRef = db.collection('stores').doc(storeId);
  return db.runTransaction(async tx => {
    const burned = await tx.get(idemRef);
    if (burned.exists) return { handled: true, replay: true };
    if (!priceMatches) {
      // Real money, wrong purchase: never grant the plan, never ask Stripe to
      // retry forever. The immutable row keeps it visible for a refund or a
      // manual grant (premiumSource 'manual').
      console.error('[premium-webhook] amount or currency does not match the premium price', { currency, amountMinor });
      tx.set(db.collection('premium_ledger').doc(session.id), {
        eventId: event.id, event: event.type, storeId, provider: 'stripe', sessionId: session.id,
        amountMinor, currency: currency.toUpperCase(), status: 'rejected', rejectReason: 'price_mismatch',
        createdAt: FieldValue.serverTimestamp()
      });
      tx.set(idemRef, { kind: 'premium_webhook', eventId: event.id, storeId, createdAt: null,
        rejected: 'price_mismatch', processedAt: FieldValue.serverTimestamp() });
      return { handled: true, rejected: 'price_mismatch' };
    }
    const storeSnap = await tx.get(storeRef);
    // A store deleted between checkout and webhook still gets its immutable
    // ledger row (truth), but there is no plan to activate.
    if (!storeSnap.exists) {
      tx.set(db.collection('premium_ledger').doc(session.id), {
        eventId: event.id, event: event.type, storeId, provider: 'stripe',
        sessionId: session.id, amountMinor: session.amount_total ?? null,
        currency: String(session.currency || 'mxn').toUpperCase(),
        status: 'paid', storeMissing: true,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.set(idemRef, { kind: 'premium_webhook', eventId: event.id, createdAt: null,
        processedAt: FieldValue.serverTimestamp() });
      return { handled: true, storeMissing: true };
    }
    const store = storeSnap.data();
    const ownerId = store.userId; // Store document truth, never metadata claims.
    const premiumUntil = nextPremiumUntil(store.premiumUntil, now);
    tx.update(storeRef, {
      plan: PREMIUM_PLAN, premiumUntil, premiumSource: 'stripe',
      premiumOrderId: session.id, updatedAt: FieldValue.serverTimestamp()
    });
    tx.set(db.collection('premium_ledger').doc(session.id), {
      eventId: event.id, event: event.type, storeId, ownerId, provider: 'stripe',
      sessionId: session.id, amountMinor: session.amount_total ?? null,
      currency: String(session.currency || 'mxn').toUpperCase(),
      status: 'paid', productName: PREMIUM_PRODUCT_NAME,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.set(db.collection('premium_store_purchases').doc(ownerId), {
      plan: PREMIUM_PLAN, premiumUntil, lastSessionId: session.id, lastStoreId: storeId,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.set(idemRef, { kind: 'premium_webhook', eventId: event.id, storeId, createdAt: null,
      processedAt: FieldValue.serverTimestamp() });
    return { handled: true, storeId, ownerId, premiumUntil };
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  try {
    // Same shape as the store payment webhook: an unauthenticated flood must
    // not burn verification work; legitimate volume stays far below this.
    const limited = await checkRateLimit(req, res, {
      maxRequests: 60, windowMs: 60_000, scope: 'premium:webhook', failClosed: true
    });
    if (!limited) return;
    const secret = process.env.STRIPE_PREMIUM_WEBHOOK_SECRET;
    const mode = process.env.PAYMENT_MODE || 'test';
    const raw = await readPremiumWebhookBody(req);
    const event = verifyPremiumWebhook(req, raw, { secret, mode });
    const db = getFirestoreDb();
    const result = await applyPremiumCheckoutEvent(db, event);
    if (result.handled && !result.replay && result.storeId && !result.storeMissing) {
      // Best-effort, server-only: emitted from the transaction outcome, never
      // inferred client-side. A GA4 hiccup never fails the webhook.
      try {
        await emitGa4PremiumPurchase({ sessionId: event.data?.object?.id, amountMinor: event.data?.object?.amount_total });
      } catch { /* GA4 emission is deliberately non-fatal */ }
    }
    return res.status(200).json({
      ok: true,
      ...(result.replay ? { replay: true } : {}),
      ...(result.rejected ? { rejected: result.rejected } : {})
    });
  } catch (error) {
    console.error('[premium-webhook]', { code: error.code || 'unknown' });
    return res.status(error.status || 500).json({ ok: false, code: error.code || 'webhook_failed' });
  }
}
