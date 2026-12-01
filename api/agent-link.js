// Vercel Serverless Function — Telegram buyer-agent link (W14, premium-only).
//
// Returns the deep link t.me/<bot>?start=st-<storeId> for the merchant's
// dashboard card. The bot username stays server-side (TELEGRAM_BOT_USERNAME
// env); the client only displays, copies and QRs the returned URL.
import {
  checkRateLimit, getFirestoreDb, getRequestId,
  handleCors, sendError, sendOk, verifyAuth
} from './lib/auth-middleware.js';
import { botUsernameFromEnv } from './telegram-bind-start.js';
import { isPremiumStore } from './lib/premium-plan.js';

export function buildAgentLink(botUsername, storeId, origin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '')) {
  const user = botUsernameFromEnv(botUsername);
  if (!user || !/^[a-zA-Z0-9_-]{1,80}$/.test(String(storeId || ''))) return '';
  return `https://t.me/${user}?start=st-${storeId}`;
}

export default async function handler(req, res) {
  if (handleCors(req, res, { methods: 'GET, OPTIONS' })) return;
  const requestId = getRequestId(req, res);
  if (req.method !== 'GET') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }
  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000, user }))) return;

  const url = new URL(req.url || '/api/agent-link', 'https://minitiendai.com');
  const storeId = String(url.searchParams.get('storeId') || '');
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(storeId)) {
    return sendError(res, { status: 400, code: 'invalid_store', message: 'A valid store is required', requestId });
  }
  const db = getFirestoreDb();
  const snap = await db.collection('stores').doc(storeId).get();
  if (!snap.exists) {
    return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
  }
  const store = snap.data() || {};
  if (store.userId !== user.uid) {
    return sendError(res, { status: 403, code: 'store_forbidden', message: 'You do not own this store', requestId });
  }
  // Premium gate: the agent link only exists for premium stores.
  if (!isPremiumStore(store)) {
    return sendError(res, { status: 403, code: 'premium_required', message: 'El agente es parte de MiniTiendAI Premium.', requestId });
  }
  const link = buildAgentLink(process.env.TELEGRAM_BOT_USERNAME, storeId);
  if (!link) {
    return sendError(res, { status: 503, code: 'agent_link_unconfigured', message: 'El agente de Telegram no está configurado todavía.', requestId });
  }
  return sendOk(res, { url: link, active: true });
}
