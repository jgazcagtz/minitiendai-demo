import { createHash } from 'node:crypto';
import {
  checkCsrf,
  checkRateLimit,
  FieldValue,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk
} from './lib/auth-middleware.js';
import { isStorePublished } from './lib/store-publication.js';
import { resolveStoreRequestTenant } from './lib/custom-domain.js';

export function normalizeViewedStoreId(value) {
  const id = sanitizePrompt(value, { maxLength: 128 });
  return id && !id.includes('/') ? id : '';
}

export function normalizeViewSessionId(value) {
  const id = sanitizePrompt(value, { maxLength: 128 });
  return /^[a-zA-Z0-9_-]{8,128}$/.test(id) ? id : '';
}

// Automated traffic must never inflate merchant reporting: known crawler and
// headless agents are recognized but not counted.
const BOT_USER_AGENT_PATTERN = /(bot|crawler|spider|slurp|monitor|uptime|lighthouse|pagespeed|headless|puppeteer|playwright|curl|wget|python-requests|axios\/|okhttp|java\/|go-http)/i;

function clientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '';
}

function isInternalTraffic(req) {
  const allowlist = String(process.env.MINTIENDAI_INTERNAL_IPS || '')
    .split(',')
    .map(ip => ip.trim())
    .filter(Boolean);
  if (!allowlist.length) return false;
  const ip = clientIp(req);
  return Boolean(ip) && allowlist.includes(ip);
}

function isBotRequest(req) {
  const userAgent = String(req.headers?.['user-agent'] || '');
  // No user agent at all is treated as automated traffic.
  return !userAgent.trim() || BOT_USER_AGENT_PATTERN.test(userAgent);
}

function sessionFingerprint({ storeId, day, req, sessionId }) {
  const salt = String(process.env.MINTIENDAI_VIEW_SALT || 'minitiendai-view');
  // Anonymous visitors send a random per-session id (no PII). Requests without
  // one fall back to a coarse IP+UA hash so legacy clients still deduplicate.
  const identity = sessionId || `${clientIp(req)}|${String(req.headers?.['user-agent'] || '')}`;
  return createHash('sha256').update(`${salt}|${storeId}|${day}|${identity}`).digest('hex').slice(0, 32);
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Origin, Host');

  if (req.method !== 'POST') {
    return sendError(res, {
      status: 405,
      code: 'method_not_allowed',
      message: 'Method not allowed',
      requestId
    });
  }

  const requestedStoreId = normalizeViewedStoreId(req.body?.storeId);
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60_000 }))) return;

  const sessionId = normalizeViewSessionId(req.headers?.['x-mt-session'] || req.body?.sessionId);
  if (isBotRequest(req) || isInternalTraffic(req)) {
    // Recognized but never counted: bots and internal traffic stay out of views.
    return sendOk(res, { recorded: false, counted: false, reason: 'not_counted_traffic' });
  }

  try {
    const db = getFirestoreDb();
    const tenant = await resolveStoreRequestTenant(db, req, requestedStoreId);
    if (!tenant) {
      return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
    }
    const storeId = tenant.storeId;
    if (!storeId) {
      return sendError(res, {
        status: 400,
        code: 'invalid_store_id',
        message: 'A valid store is required',
        requestId
      });
    }
    const storeRef = db.collection('stores').doc(storeId);
    const day = new Date().toISOString().slice(0, 10);
    const dailyRef = storeRef.collection('metricsDaily').doc(day);
    // A store counts at most one view per session per day: the first request
    // creates the fingerprint doc, and any repeat is a duplicate, not a view.
    const fingerprintRef = dailyRef.collection('viewFingerprints').doc(
      sessionFingerprint({ storeId, day, req, sessionId })
    );
    let counted = false;
    await db.runTransaction(async (transaction) => {
      const [snapshot, fingerprintSnapshot] = await Promise.all([
        transaction.get(storeRef),
        transaction.get(fingerprintRef)
      ]);
      if (!snapshot.exists || !isStorePublished(snapshot.data() || {})) {
        const error = new Error('Store not found');
        error.code = 'store_not_found';
        error.status = 404;
        throw error;
      }
      if (fingerprintSnapshot.exists) return;
      transaction.create(fingerprintRef, { day, createdAt: FieldValue.serverTimestamp() });
      counted = true;
      transaction.update(storeRef, {
        views: FieldValue.increment(1),
        lastViewedAt: FieldValue.serverTimestamp(),
        ...(!snapshot.data()?.metricsStartedAt ? { metricsStartedAt: FieldValue.serverTimestamp() } : {})
      });
      transaction.set(dailyRef, { date: day, timeZone: 'UTC', views: FieldValue.increment(1) }, { merge: true });
    });
    return sendOk(res, { recorded: true, counted });
  } catch (error) {
    if (error?.status === 404) {
      return sendError(res, {
        status: 404,
        code: 'store_not_found',
        message: 'Store not found',
        requestId
      });
    }
    console.error('[store-view]', error);
    return sendError(res, {
      status: 500,
      code: 'view_record_failed',
      message: 'Could not record storefront view',
      requestId
    });
  }
}
