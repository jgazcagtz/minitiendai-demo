import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getFirestoreDb } from '../lib/firebase-admin.js';
import { checkRateLimit } from '../lib/auth-middleware.js';
import { getRequestUrl } from '../lib/request-url.js';
import { getPaymentConfig } from '../lib/payment-config.js';
import { getProviderAccessToken, reconcileProviderConnectionEvent } from '../lib/payment-providers.js';
import { paymentError, reconcilePayment, validPaymentId } from '../lib/payment-state.js';

export const config = { api: { bodyParser: false } };
const MAX_BODY = 1024 * 1024;
function header(req, name) { const value = req.headers?.[name]; return typeof value === 'string' ? value : ''; }
function sameHex(a, b) {
  return /^[a-f0-9]{64}$/i.test(a || '') && /^[a-f0-9]{64}$/i.test(b || '') &&
    timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
export async function readPaymentWebhookBody(req) {
  // Do not touch Vercel's lazy parsed-body getter before reading signed bytes.
  if (req[Symbol.asyncIterator] && req.readableEnded !== true && req.readable !== false) {
    const chunks = []; let length = 0;
    for await (const chunk of req) {
      const value = Buffer.from(chunk); length += value.length;
      if (length > MAX_BODY) throw paymentError(413, 'webhook_too_large', 'Payload too large');
      chunks.push(value);
    }
    if (length > 0) return Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
    const result = Buffer.from(req.body);
    if (result.length > MAX_BODY) throw paymentError(413, 'webhook_too_large', 'Payload too large');
    return result;
  }
  throw paymentError(400, 'webhook_raw_body_required', 'The unmodified webhook body is required');
}
function signatureParts(value) {
  return value.split(',').map(part => part.trim().split('=')).filter(pair => pair.length === 2);
}
function requireFresh(value, now, milliseconds = false) {
  const instant = Number(value) * (milliseconds ? 1 : 1000);
  if (!Number.isFinite(instant) || Math.abs(now - instant) > 5 * 60_000) {
    throw paymentError(400, 'webhook_timestamp_invalid', 'Webhook timestamp outside allowed tolerance');
  }
}

export async function verifyPaymentWebhook(req, raw, settings, { now = Date.now(), fetchImpl = fetch } = {}) {
  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { throw paymentError(400, 'webhook_json_invalid', 'Invalid JSON'); }
  if (settings.provider === 'stripe') {
    const parts = signatureParts(header(req, 'stripe-signature'));
    const ts = parts.find(([key]) => key === 't')?.[1];
    requireFresh(ts, now);
    if (!settings.webhookSecret) throw paymentError(503, 'webhook_unconfigured', 'Webhook not configured');
    const expected = createHmac('sha256', settings.webhookSecret).update(`${ts}.`).update(raw).digest('hex');
    if (!parts.some(([key, value]) => key === 'v1' && sameHex(value, expected))) {
      throw paymentError(400, 'webhook_signature_invalid', 'Invalid signature');
    }
    if (typeof event.livemode !== 'boolean' || event.livemode !== (settings.mode === 'live')) {
      throw paymentError(400, 'webhook_mode_mismatch', 'Webhook mode mismatch');
    }
  } else if (settings.provider === 'mercadopago') {
    const parts = signatureParts(header(req, 'x-signature'));
    const ts = parts.find(([key]) => key === 'ts')?.[1];
    // Mercado Pago currently sends milliseconds; tolerate their documented
    // seconds representation without weakening the same five-minute window.
    requireFresh(ts, now, String(ts).length > 10);
    const requestId = header(req, 'x-request-id');
    const dataId = getRequestUrl(req).searchParams.get('data.id');
    if (!requestId || !dataId || String(event.data?.id) !== dataId || !settings.webhookSecret) {
      throw paymentError(400, 'webhook_signature_invalid', 'Missing signed notification identifiers');
    }
    const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
    const expected = createHmac('sha256', settings.webhookSecret).update(manifest).digest('hex');
    if (!parts.some(([key, value]) => key === 'v1' && sameHex(value, expected))) {
      throw paymentError(400, 'webhook_signature_invalid', 'Invalid signature');
    }
    // Only these identifiers are signed. Never use mutable MP body metadata as
    // payment/account truth; reconciliation fetches the resource with seller auth.
    event = { ...event, id: createHash('sha256').update(manifest).digest('hex') };
  } else if (settings.provider === 'paypal') {
    if (!settings.webhookId) throw paymentError(503, 'webhook_unconfigured', 'Webhook not configured');
    const names = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
    if (names.some(name => !header(req, name))) throw paymentError(400, 'webhook_signature_invalid', 'Missing signature headers');
    const token = await getProviderAccessToken('paypal', { mode: settings.mode });
    const response = await fetchImpl(`${settings.apiBase}/v1/notifications/verify-webhook-signature`, {
      method: 'POST', signal: globalThis.AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_algo: header(req, 'paypal-auth-algo'), cert_url: header(req, 'paypal-cert-url'),
        transmission_id: header(req, 'paypal-transmission-id'), transmission_sig: header(req, 'paypal-transmission-sig'),
        transmission_time: header(req, 'paypal-transmission-time'), webhook_id: settings.webhookId, webhook_event: event })
    });
    if (!response.ok) throw paymentError(502, 'webhook_verification_unavailable', 'Provider verification unavailable');
    if ((await response.json()).verification_status !== 'SUCCESS') throw paymentError(400, 'webhook_signature_invalid', 'Invalid signature');
  } else throw paymentError(400, 'invalid_payment_provider', 'Unknown provider');
  if (!event.id) throw paymentError(400, 'webhook_id_missing', 'Missing event identifier');
  return event;
}

async function locateLedger(db, provider, event, req) {
  const resource = provider === 'stripe' ? event.data?.object : event.resource;
  let ledgerId = resource?.metadata?.payment_id || resource?.custom_id || resource?.purchase_units?.[0]?.custom_id;
  let sessionId = provider === 'stripe' && resource?.object === 'checkout.session' ? resource.id :
    resource?.supplementary_data?.related_ids?.order_id;
  if (provider === 'paypal' && String(event.event_type).startsWith('CHECKOUT.ORDER.')) sessionId = resource?.id;
  let providerPaymentId = provider === 'stripe' ?
    (resource?.object === 'payment_intent' ? resource.id : resource?.payment_intent) :
    provider === 'mercadopago' ? String(event.data?.id || '') :
      String(event.event_type).startsWith('PAYMENT.CAPTURE.') && event.event_type !== 'PAYMENT.CAPTURE.REFUNDED' ? resource?.id : null;
  if (provider === 'paypal' && String(event.event_type).startsWith('CUSTOMER.DISPUTE.')) {
    providerPaymentId = resource?.disputed_transactions?.[0]?.seller_transaction_id;
  }
  if (provider === 'paypal' && event.event_type === 'PAYMENT.CAPTURE.REFUNDED') {
    const upstream = resource?.links?.find(link => link.rel === 'up')?.href;
    try {
      const url = new URL(upstream);
      if (['api.paypal.com', 'api.sandbox.paypal.com', 'api-m.paypal.com', 'api-m.sandbox.paypal.com'].includes(url.hostname)) {
        providerPaymentId = /^\/v2\/payments\/captures\/([a-zA-Z0-9_-]+)$/.exec(url.pathname)?.[1];
      }
    } catch { /* Use another verified identifier if the resource has no capture link. */ }
  }
  if (providerPaymentId && typeof providerPaymentId === 'object') providerPaymentId = providerPaymentId.id;
  if (provider === 'mercadopago') ledgerId = getRequestUrl(req).searchParams.get('paymentId');
  if (validPaymentId(ledgerId)) return { ledgerId, providerPaymentId };
  for (const [field, value] of [['sessionId', sessionId], ['providerPaymentId', providerPaymentId]]) {
    if (!value || typeof value !== 'string') continue;
    const found = await db.collection('paymentLedger').where(field, '==', value).limit(2).get();
    const docs = found.docs.filter(doc => doc.data().provider === provider);
    if (docs.length === 1) return { ledgerId: docs[0].id, providerPaymentId };
  }
  return null;
}

// Call only after signature verification. Resolution payload fields never
// clear a hold here; reconciliation fetches the seller's current dispute.
export function paymentWebhookRisk(provider, event) {
  if (provider !== 'paypal') return {};
  if (String(event.event_type).startsWith('CUSTOMER.DISPUTE.')) {
    const disputeId = event.resource?.dispute_id;
    const disputeAt = Date.parse(event.create_time);
    if (!/^[A-Za-z0-9-]{1,128}$/.test(disputeId || '') || !Number.isSafeInteger(disputeAt) || disputeAt < 0) {
      throw paymentError(400, 'payment_dispute_mismatch', 'Missing dispute reference or time');
    }
    return { dispute: true, disputeId, disputeAt };
  }
  if (event.event_type === 'PAYMENT.CAPTURE.REVERSED') {
    const reversalAt = Date.parse(event.create_time);
    if (!Number.isSafeInteger(reversalAt) || reversalAt < 0) throw paymentError(400, 'payment_dispute_mismatch', 'Missing reversal time');
    return { dispute: true, reversalAt };
  }
  return {};
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  try {
    // Cheap gate before any signature work: an unauthenticated flood must not
    // burn provider OAuth/verify API calls. Legitimate webhook volume stays far
    // below this, and the 5-minute reconcile cron re-derives anything a 429 drops.
    const limited = await checkRateLimit(req, res, {
      maxRequests: 60,
      windowMs: 60_000,
      scope: 'payments:webhook',
      failClosed: true
    });
    if (!limited) return;
    const url = getRequestUrl(req);
    const provider = url.searchParams.get('provider');
    const settings = getPaymentConfig(provider, url.searchParams.get('mode') || undefined);
    const raw = await readPaymentWebhookBody(req);
    const event = await verifyPaymentWebhook(req, raw, settings);
    const db = getFirestoreDb();
    const connectionEvent = await reconcileProviderConnectionEvent(db, provider, event, settings.mode);
    if (connectionEvent.handled) return res.status(200).json({ ok: true });
    const located = await locateLedger(db, provider, event, req);
    if (!located) {
      // Retry relevant payment notifications: creation may be finishing in a
      // different function. Irrelevant account notifications can be acknowledged.
      const kind = event.type || event.event_type || '';
      if (/^(checkout\.session\.|payment_intent\.|charge\.|payment$|CHECKOUT\.ORDER\.|PAYMENT\.CAPTURE\.|CUSTOMER\.DISPUTE\.)/.test(kind)) {
        throw paymentError(503, 'webhook_payment_not_ready', 'Payment reference not ready');
      }
      return res.status(200).json({ ok: true, ignored: true });
    }
    const ledger = await db.collection('paymentLedger').doc(located.ledgerId).get();
    if (!ledger.exists || ledger.data().provider !== provider || ledger.data().mode !== settings.mode) {
      throw paymentError(409, 'webhook_payment_mismatch', 'Payment provider/mode mismatch');
    }
    await reconcilePayment(db, located.ledgerId, { provider, eventId: `${settings.mode}:${event.id}`,
      providerPaymentId: located.providerPaymentId || undefined, emailRequest: req, ...paymentWebhookRisk(provider, event) });
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('[payment-webhook]', { code: error.code || 'unknown' });
    return res.status(error.status || 500).json({ ok: false, code: error.code || 'webhook_failed' });
  }
}
