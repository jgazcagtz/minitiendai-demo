// Vercel Serverless Function — Twilio WhatsApp webhook (W15, premium BYO).
//
// Twilio posts form-urlencoded updates here when a buyer writes to the
// merchant's WhatsApp number. Adapted from the Zentix pattern with three
// hardening changes: signature validation FAILS CLOSED (403), the signed URL
// is the constant public origin (proxy-proof), and each MessageSid is claimed
// once in a transaction so a Twilio redelivery can never run a checkout twice.
//
// Always answers 200 (TwiML empty) once authenticated — anti-retry — and
// records processing failures in notification_failures.
import { FieldValue, getFirestoreDb } from './lib/firebase-admin.js';
import { checkRateLimit } from './lib/auth-middleware.js';
import {
  normalizeTwilioPhone, sendTwilioWhatsApp, twilioSignatureMatches
} from './lib/twilio.js';
import { decryptCredentials } from './lib/payment-config.js';
import { isPremiumStore } from './lib/premium-plan.js';
import { getActiveAgentSession, runAgentTurn } from './lib/agent-runtime.js';
import { claimWebhookEvent } from './lib/webhook-claim.js';

const CHANNEL_COLLECTION = 'twilio_channels';

function stringParams(body) {
  const params = {};
  for (const [key, value] of Object.entries(body || {})) {
    if (typeof value === 'string') params[key] = value;
    else if (value !== undefined && value !== null) params[key] = String(value);
  }
  return params;
}

async function recordFailure(db, { storeId, error }) {
  try {
    await db.collection('notification_failures').add({
      type: 'whatsapp',
      kind: 'twilio_agent',
      error: String(error || 'Unknown error').slice(0, 300),
      ...(storeId ? { storeId } : {}),
      createdAt: FieldValue.serverTimestamp()
    });
  } catch (logError) {
    console.warn('[twilio-webhook] failure log error:', logError?.message);
  }
}

function twiml(res) {
  res.setHeader('Content-Type', 'text/xml');
  // Outbound replies go through the REST API (the agent may take longer than
  // Twilio's in-band window), so the in-band answer is always empty.
  return res.status(200).send('<Response></Response>');
}

// One channel per store: the dashboard lets a merchant point exactly one
// Twilio WhatsApp number at one store. The lookup stays on the automatic
// single-field index (phone); `active` is checked in code.
async function resolveChannel(db, businessPhone) {
  const candidates = [businessPhone, businessPhone.startsWith('+') ? businessPhone.slice(1) : `+${businessPhone}`];
  for (const phone of candidates) {
    const snap = await db.collection(CHANNEL_COLLECTION).where('phone', '==', phone).limit(5).get();
    const active = (snap.docs || []).find((doc) => (doc.data() || {}).active === true);
    if (active) return active;
  }
  return null;
}

async function handleBuyerMessage(db, channel, { from, body }) {
  const storeId = String(channel.storeId || '');
  const storeSnap = await db.collection('stores').doc(storeId).get();
  if (!storeSnap.exists) return;
  const store = storeSnap.data() || {};
  // Premium gate on every message: a lapsed plan cannot be ridden via the
  // still-configured channel.
  if (!isPremiumStore(store)) {
    await sendTwilioWhatsApp({
      accountSid: channel.accountSid,
      authToken: channel.authToken,
      from: channel.phone,
      to: from,
      text: 'Esta tienda no tiene su agente activo en este momento.'
    });
    return;
  }
  // The runtime resumes a live session or starts a fresh (archived) one; it
  // also re-checks the 2h TTL, so a lapsed conversation never carries over.
  const session = await getActiveAgentSession(db, { channel: 'whatsapp', chatKey: from, now: Date.now() });
  await runAgentTurn(db, {
    store,
    storeId,
    channel: 'whatsapp',
    chatKey: from,
    text: body,
    session,
    sendMessage: async (text) => {
      const result = await sendTwilioWhatsApp({
        accountSid: channel.accountSid,
        authToken: channel.authToken,
        from: channel.phone,
        to: from,
        text
      });
      if (!result.ok) throw new Error(result.error || 'twilio_send_failed');
      return result;
    }
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).send('Method Not Allowed');
  }

  // Cheap gate before any signature work (same shape as the payment webhook).
  const limited = await checkRateLimit(req, res, {
    maxRequests: 120, windowMs: 60_000, scope: 'twilio:webhook', failClosed: true
  });
  if (!limited) return;

  const params = stringParams(req.body);
  const from = normalizeTwilioPhone(params.From || '');
  const to = normalizeTwilioPhone(params.To || '');
  const body = String(params.Body || '');
  const messageSid = String(params.MessageSid || '');
  const numMedia = Number.parseInt(params.NumMedia || '0', 10);

  // Status callbacks and empty messages: acknowledge silently.
  if (!from || !to || (!body && numMedia === 0)) {
    return twiml(res);
  }

  try {
    const db = getFirestoreDb();
    const channelDoc = await resolveChannel(db, to);
    if (!channelDoc) {
      // Unrecognized number: acknowledge without echoing the sender.
      return twiml(res);
    }
    const channelData = channelDoc.data() || {};
    let credentials;
    try {
      credentials = decryptCredentials(channelData.credentials, `twilio_channel:${channelData.storeId}:${channelData.phone}`);
    } catch {
      await recordFailure(db, { storeId: channelData.storeId, error: 'twilio_credentials_unreadable' });
      return twiml(res);
    }
    const authToken = credentials.authToken;

    // Fail-closed signature validation with THIS channel's auth token, over
    // the constant public URL (proxy-proof).
    const signatureHeader = typeof req.headers?.['x-twilio-signature'] === 'string' ? req.headers['x-twilio-signature'] : '';
    if (!twilioSignatureMatches(authToken, params, signatureHeader)) {
      console.warn('[twilio-webhook] invalid signature — possible spoofing attempt');
      return res.status(403).send('Forbidden');
    }

    // Once-only: Twilio redelivers after a timeout, and an agent turn can
    // outlast it. If the claim itself cannot be written, the anti-retry
    // contract wins (always 200): the turn still runs, and every checkout
    // carries its own idempotency key inside create-order.
    if (messageSid) {
      try {
        if (!(await claimWebhookEvent(db, `twilio-${messageSid}`))) return twiml(res);
      } catch (error) {
        console.warn('[twilio-webhook] message claim failed; processing without dedupe:', error?.message);
      }
    }

    // Media-only messages: text-only agent for v1.
    if (!body.trim()) {
      await sendTwilioWhatsApp({
        accountSid: credentials.accountSid || channelData.accountSid,
        authToken,
        from: channelData.phone,
        to: from,
        text: '📎 Por ahora solo puedo procesar mensajes de texto. ¿En qué puedo ayudarte?'
      });
      return twiml(res);
    }

    await handleBuyerMessage(db, { ...channelData, accountSid: credentials.accountSid || channelData.accountSid, authToken },
      { from, body });
    return twiml(res);
  } catch (error) {
    console.error('[twilio-webhook]', { code: String(error?.code || error?.message || 'unknown').slice(0, 120) });
    try {
      const db = getFirestoreDb();
      const channelDoc = await resolveChannel(db, to);
      await recordFailure(db, { storeId: channelDoc?.data()?.storeId, error: error?.message || 'twilio_agent_error' });
    } catch { /* failure recording must never mask the ack */ }
    // Anti-retry: acknowledge even on processing failure.
    return twiml(res);
  }
}
