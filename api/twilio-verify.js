// Vercel Serverless Function — Twilio channel onboarding (W15, premium BYO).
//
// Each MERCHANT brings their own Twilio account. The dashboard form posts
// {storeId, accountSid, authToken, phone}; this endpoint validates the
// credentials DIRECTLY against api.twilio.com (account active + the number
// owned by that account) and, on success, stores the channel server-side with
// the auth token sealed in the same AES-256-GCM envelope machinery as payment
// credentials. Credentials never sit in client reach (twilio_channels is
// server-only in firestore.rules).
//
// After saving, the merchant pastes the webhook URL (twilioWebhookUrl()) into
// their Twilio console once — the same manual one-time step as Telegram.
import {
  checkCsrf, checkRateLimit, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth
} from './lib/auth-middleware.js';
import { requirePremiumStore } from './lib/premium.js';
import {
  normalizeTwilioPhone, sealTwilioCredentials, twilioWebhookUrl, verifyTwilioChannel
} from './lib/twilio.js';
import { FieldValue } from './lib/firebase-admin.js';

const CHANNEL_COLLECTION = 'twilio_channels';
const channelIdFor = storeId => `store-${String(storeId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)}`;

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }
  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 5, windowMs: 60_000, user, failClosed: true }))) return;

  try {
    const { storeId, action = 'connect', accountSid, authToken, phone } = req.body || {};
    const db = getFirestoreDb();
    // Premium gate + ownership in one read (requirePremiumStore).
    const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db });
    if (!gate) return;

    const channelId = channelIdFor(storeId);
    const channelRef = db.collection(CHANNEL_COLLECTION).doc(channelId);

    if (action === 'status') {
      const snap = await channelRef.get();
      if (!snap.exists) return sendOk(res, { connected: false, webhookUrl: twilioWebhookUrl() });
      const data = snap.data() || {};
      return sendOk(res, {
        connected: Boolean(data.active),
        phone: data.phone || '',
        connectedAt: data.createdAt || null,
        webhookUrl: twilioWebhookUrl()
      });
    }

    if (action === 'disconnect') {
      await channelRef.update({ active: false, updatedAt: FieldValue.serverTimestamp() }).catch(() => {});
      return sendOk(res, { connected: false });
    }

    // action 'connect' (default): validate with the merchant's OWN creds.
    if (!accountSid || !authToken || !phone) {
      return sendError(res, { status: 400, code: 'twilio_params_required', message: 'Account SID, Auth Token y número son obligatorios.', requestId });
    }
    const verification = await verifyTwilioChannel({ accountSid, authToken, phone });
    if (!verification.ok) {
      return sendError(res, {
        status: verification.code === 'twilio_unavailable' ? 502 : 400,
        code: verification.code,
        message: verification.code === 'twilio_credentials_rejected'
          ? 'Twilio rechazó las credenciales. Verifica el Account SID y el Auth Token.'
          : verification.code === 'twilio_phone_not_owned'
            ? 'Ese número no pertenece a esa cuenta de Twilio (o no es apto para WhatsApp).'
            : 'No pudimos validar las credenciales con Twilio. Inténtalo de nuevo.',
        requestId
      });
    }
    const nowDate = new Date();
    await channelRef.set({
      phone: verification.phone,
      storeId,
      ownerUid: user.uid,
      accountSid,
      credentials: sealTwilioCredentials({ accountSid, authToken, phone: verification.phone, storeId }),
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return sendOk(res, {
      connected: true,
      phone: verification.phone,
      webhookUrl: twilioWebhookUrl(),
      instructions: 'Pega esta URL como Webhook "WHEN A MESSAGE COMES IN" del número WhatsApp en tu consola de Twilio (una sola vez).'
    });
  } catch (error) {
    console.error('[twilio-verify]', { code: error.code || 'unknown' });
    return sendError(res, {
      status: error.status || 502,
      code: error.code || 'twilio_onboarding_failed',
      message: error.message || 'No pudimos conectar el canal de WhatsApp. Inténtalo de nuevo.',
      requestId
    });
  }
}
