import {
  checkCsrf,
  checkRateLimit,
  getFirestoreDb,
  getRequestId,
  handleCors,
  sanitizePrompt,
  sendError,
  sendOk,
  verifyAuth
} from './lib/auth-middleware.js';

const CLIENT_EVENT_NAMES = new Set(['affiliate_click', 'dns_instructions_viewed']);
const AFFILIATE_PLACEMENTS = new Set([
  'landing', 'blog_hub', 'blog_article', 'dashboard_sidebar',
  'dashboard_mobile_help', 'domain_center', 'kb_domain'
]);
const AFFILIATE_LOCALES = new Set(['es', 'en', 'pt']);

export function normalizeProductEvent(body = {}) {
  const event = sanitizePrompt(body.event, { maxLength: 64 });
  const storeId = sanitizePrompt(body.storeId, { maxLength: 128 });
  const partner = sanitizePrompt(body.partner, { maxLength: 64 });
  const placement = sanitizePrompt(body.placement, { maxLength: 64 });
  const locale = sanitizePrompt(body.locale, { maxLength: 8 }).toLowerCase();
  const validAffiliateClick = event !== 'affiliate_click' || (
    partner === 'hostinger'
    && AFFILIATE_PLACEMENTS.has(placement)
    && AFFILIATE_LOCALES.has(locale)
    && body.consent === true
  );
  return {
    event: CLIENT_EVENT_NAMES.has(event) && validAffiliateClick ? event : '',
    storeId: storeId && !storeId.includes('/') ? storeId : '',
    partner: partner === 'hostinger' ? partner : '',
    placement: AFFILIATE_PLACEMENTS.has(placement) ? placement : '',
    locale: AFFILIATE_LOCALES.has(locale) ? locale : ''
  };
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
  if (!(await checkRateLimit(req, res, { maxRequests: 30, windowMs: 60 * 60 * 1000, user }))) return;

  const event = normalizeProductEvent(req.body);
  if (!event.event) {
    return sendError(res, { status: 400, code: 'invalid_product_event', message: 'Unsupported event', requestId });
  }
  try {
    const db = getFirestoreDb();
    if (event.storeId) {
      const snapshot = await db.collection('stores').doc(event.storeId).get();
      const ownerId = snapshot.data()?.userId || snapshot.data()?.ownerId;
      if (!snapshot.exists || ownerId !== user.uid) {
        return sendError(res, { status: 404, code: 'store_not_found', message: 'Store not found', requestId });
      }
    }

    await db.collection('product_events').add({
      event: event.event,
      storeId: event.storeId || null,
      partner: event.partner || null,
      placement: event.placement || null,
      locale: event.locale || null,
      ownerId: user.uid,
      occurredAt: new Date()
    });
    console.info('[product-event]', JSON.stringify({
      event: event.event,
      storeId: event.storeId || null,
      partner: event.partner || null,
      placement: event.placement || null,
      locale: event.locale || null,
      requestId,
      timestamp: new Date().toISOString()
    }));
    res.setHeader('Cache-Control', 'no-store');
    return sendOk(res, { recorded: true });
  } catch (error) {
    console.error('[product-events]', error);
    return sendError(res, {
      status: 500,
      code: 'product_event_failed',
      message: 'Could not record event',
      requestId
    });
  }
}
