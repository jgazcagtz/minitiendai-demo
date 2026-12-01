// Vercel Serverless Function — Premium email marketing campaigns (W10).
//
// Opt-in list: buyers who explicitly consented at checkout
// (order.marketingConsent === true with a real email). A campaign is drafted
// in the dashboard (optionally AI-drafted through the existing
// /api/ai-marketing 'promotion' endpoint) and either sent now or scheduled.
// Every recipient gets a per-buyer one-click unsubscribe HMAC link.
//
// Scheduling truth: this plan has no cron entry to spare, so scheduled
// campaigns ride the ONE daily run (the engagement cron, 14:00 UTC). A
// campaign therefore goes out on the chosen DAY at that hour — never at an
// arbitrary minute — which is why the API takes a date and the dashboard only
// offers dates. One still unsent CAMPAIGN_MAX_LATENESS_MS after its time is
// dropped as 'expired' instead of arriving days late.
//
// Anti-spam contract:
//   - at most ONE campaign per store per ≥6.5-day window (store.marketing.lastSentAt)
//   - the window is burned in a TRANSACTION that re-reads the store before the
//     first send: racing requests cannot both pass, and a retry or a re-run
//     finds it closed
//   - if nobody was reached (transport down), the window is given back — an
//     email that was never sent must not lock the store out for a week
//   - a hard recipient cap and a time budget (the function's maxDuration is
//     60s): recipients the budget cannot reach are reported as `skipped`,
//     never silently dropped or reported as sent
//   - a scheduled campaign is claimed (scheduled → sending) in a transaction
//     before it runs, and is refused at send time if the plan lapsed
//   - every failed send is recorded in notification_failures
import { createHmac } from 'node:crypto';
import { FieldValue } from './lib/firebase-admin.js';
import {
  checkCsrf, checkRateLimit, escapeHtml, getFirestoreDb, getRequestId,
  handleCors, sanitizePrompt, sendError, sendOk, verifyAuth
} from './lib/auth-middleware.js';
import { requirePremiumStore } from './lib/premium.js';
import { isPremiumStore } from './lib/premium-plan.js';
import { emailProviderConfigured, sendEmail } from './lib/email-sender.js';
import { timestampMillis } from './lib/timestamp.js';
import { safeEmailSubject } from './lib/order-export.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * 60 * 1000;
export const CAMPAIGN_COLLECTION = 'marketing_campaigns';
export const CAMPAIGN_UNSUB_COLLECTION = 'marketing_unsubscribes';
export const CAMPAIGN_MIN_SPACING_MS = 6.5 * DAY;
// Recipients per campaign: the 150 most recent opt-ins. The cap also keeps a
// full-size list inside the time budget at the transport's concurrency.
export const CAMPAIGN_MAX_RECIPIENTS = 150;
// Newest first on the EXISTING composite index (storeId ASC, createdAt DESC):
// consent is stamped on orders at checkout, so it always lives on recent ones.
export const CAMPAIGN_ORDERS_SCAN_LIMIT = 500;
// Stop starting new sends once this much of the run has elapsed.
export const CAMPAIGN_TIME_BUDGET_MS = 40_000;
const SEND_CONCURRENCY = 4;
export const CAMPAIGN_MAX_SCHEDULED_PER_STORE = 3;
export const CAMPAIGN_MAX_SCHEDULE_AHEAD_DAYS = 60;
// The hour (UTC) of the daily run that delivers scheduled campaigns. Pinned to
// the engagement cron's schedule by tests/marketing-campaign.test.js.
export const CAMPAIGN_DAILY_RUN_UTC_HOUR = 14;
// A campaign nobody managed to send for this long after its time is dropped.
export const CAMPAIGN_MAX_LATENESS_MS = 36 * 60 * MINUTE;
export const CAMPAIGN_MAX_ATTEMPTS = 2;
// The scheduled (cron) send is deferred whole rather than started with a
// sliver of budget, which would deliver to a few buyers and skip the rest.
export const CAMPAIGN_MIN_SEND_BUDGET_MS = 10_000;
const CAMPAIGN_SUBJECT_MAX_CHARS = 120;
const CAMPAIGN_BODY_MAX_CHARS = 8000;
export const CAMPAIGN_DUE_SCAN_LIMIT = 200;

function campaignUnsubscribeSecret() {
  return process.env.OWNER_EMAIL_SECRET || process.env.CRON_SECRET || '';
}

export function buildCampaignUnsubscribeToken(storeId, email) {
  const secret = campaignUnsubscribeSecret();
  if (!storeId || !email || !secret) return '';
  return createHmac('sha256', secret).update(`${storeId}:${String(email).toLowerCase()}`).digest('hex');
}

function campaignUnsubscribeUrl(storeId, email) {
  const token = buildCampaignUnsubscribeToken(storeId, email);
  const origin = String(process.env.PUBLIC_SITE_ORIGIN || 'https://minitiendai.com').replace(/\/$/, '');
  return `${origin}/api/marketing/unsubscribe?s=${encodeURIComponent(storeId)}&e=${encodeURIComponent(email)}&t=${token}`;
}

function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

// One buyer = one email, deduplicated; only explicit opt-ins; unsubscribed
// emails are filtered.
export function selectCampaignAudience(orders, { unsubscribed = new Set() } = {}) {
  const seen = new Map();
  for (const order of Array.isArray(orders) ? orders : []) {
    const email = normalizeEmail(order?.customerEmail);
    if (!/^[^\s@<>"'\\]+@[^\s@<>"'\\]+\.[^\s@<>"'\\]+$/.test(email)) continue;
    // Only the literal boolean true is a consent — never a missing flag or
    // some truthy value a client could send.
    if (order?.marketingConsent !== true) continue;
    if (unsubscribed.has(email)) continue;
    if (!seen.has(email)) seen.set(email, String(order.customerName || '').trim().slice(0, 100));
  }
  return [...seen.entries()].map(([email, name]) => ({ email, name }));
}

async function loadAudience(db, storeId) {
  const [ordersSnap, unsubSnap] = await Promise.all([
    db.collection('orders').where('storeId', '==', storeId)
      .orderBy('createdAt', 'desc').limit(CAMPAIGN_ORDERS_SCAN_LIMIT).get(),
    db.collection(CAMPAIGN_UNSUB_COLLECTION).where('storeId', '==', storeId).limit(1000).get()
  ]);
  const unsubscribed = new Set((unsubSnap.docs || []).map((doc) => normalizeEmail((doc.data() || {}).email)));
  const audience = selectCampaignAudience((ordersSnap.docs || []).map((doc) => doc.data() || {}), { unsubscribed });
  return { audience };
}

// Firestore hands lastSentAt back as a Timestamp; reading it through Date
// paths yields NaN and `NaN < window` is false — the cap would never apply.
export function campaignCapState(store, now = Date.now()) {
  const last = timestampMillis(store?.marketing?.lastSentAt);
  if (!last || now - last >= CAMPAIGN_MIN_SPACING_MS) return { allowed: true, retryAfterMs: 0 };
  return { allowed: false, retryAfterMs: last + CAMPAIGN_MIN_SPACING_MS - now };
}

function retryAfterDays(retryAfterMs) {
  return Math.max(1, Math.ceil(retryAfterMs / DAY));
}

export function validateCampaignContent({ subject, body }) {
  const cleanSubject = safeEmailSubject(sanitizePrompt(String(subject ?? ''), { maxLength: CAMPAIGN_SUBJECT_MAX_CHARS }));
  const cleanBody = sanitizePrompt(String(body ?? ''), { maxLength: CAMPAIGN_BODY_MAX_CHARS }).trim();
  if (cleanSubject.length < 3 || cleanBody.length < 20) {
    return { ok: false, code: 'campaign_content_required' };
  }
  return { ok: true, subject: cleanSubject, body: cleanBody };
}

// 'YYYY-MM-DD' → the instant of that day's daily run. Null for a malformed or
// impossible date, a run that already passed, or one beyond the horizon.
export function parseScheduledDate(value, now) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const millis = Date.UTC(year, month - 1, day, CAMPAIGN_DAILY_RUN_UTC_HOUR, 0, 0);
  const check = new Date(millis);
  // 2026-02-31 rolls over to March instead of failing: catch it.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  if (millis <= now || millis > now + CAMPAIGN_MAX_SCHEDULE_AHEAD_DAYS * DAY) return null;
  return millis;
}

// The body comes from a plain textarea: it is escaped, and line breaks become
// <br>. The merchant's text never reaches the email as markup.
export function campaignHtml({ storeName, subject, body, unsubscribeUrl }) {
  const safeBody = escapeHtml(body).replace(/\r?\n/g, '<br>');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;font-family:'Segoe UI',sans-serif;background:#f4f4f4;"><table style="width:100%;border-collapse:collapse;"><tr><td align="center" style="padding:32px 0;"><table style="width:600px;max-width:100%;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.1);"><tr><td style="background:linear-gradient(135deg,#667eea,#764ba2);padding:24px 40px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">${escapeHtml(subject)}</h1></td></tr><tr><td style="padding:28px 40px;color:#333;font-size:15px;line-height:1.7;">${safeBody}</td></tr><tr><td style="background:#f8f9fa;padding:14px 40px;text-align:center;border-top:1px solid #eee;"><p style="color:#999;font-size:12px;margin:0;">${escapeHtml(storeName)}<br><a href="${escapeHtml(unsubscribeUrl)}" style="color:#999;">Cancelar suscripción</a></p></td></tr></table></td></tr></table></body></html>`;
}

async function recordCampaignFailure(db, { storeId, campaignId = null, error }) {
  try {
    await db.collection('notification_failures').add({
      type: 'email', kind: 'marketing_campaign', error: String(error || 'Unknown error').slice(0, 300),
      storeId, ...(campaignId ? { campaignId } : {}), createdAt: FieldValue.serverTimestamp()
    });
  } catch (logError) {
    console.warn('[marketing-campaign] failed to log failure:', logError?.message);
  }
}

async function sendInParallel(items, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index]);
    }
  }));
}

// Shared by the immediate send and the scheduled (cron) send, so both obey
// the same audience, cap, marker and budget rules.
export async function deliverCampaign(db, {
  store, storeId, campaign, now = Date.now(),
  audience = null, timeBudgetMs = CAMPAIGN_TIME_BUDGET_MS
}) {
  // The immediate send already loaded the audience.
  const resolved = audience || (await loadAudience(db, storeId)).audience;
  const recipients = resolved.slice(0, CAMPAIGN_MAX_RECIPIENTS);
  if (!recipients.length) return { status: 'no_audience', sent: 0, failed: 0, skipped: 0, recipients: 0 };
  if (!emailProviderConfigured() || !campaignUnsubscribeSecret()) {
    await recordCampaignFailure(db, { storeId, campaignId: campaign.id, error: 'campaign_transport_unavailable' });
    return { status: 'unavailable', sent: 0, failed: 0, skipped: 0, recipients: recipients.length };
  }

  // Burn the weekly window FIRST, re-reading the store inside the transaction:
  // two requests racing on the same store cannot both pass the cap, and a
  // retry of this request (or a re-run) finds the window closed and can never
  // send the whole list a second time.
  const storeRef = db.collection('stores').doc(storeId);
  const refused = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(storeRef);
    const cap = campaignCapState(snapshot.data() || {}, now);
    if (!cap.allowed) return cap;
    transaction.set(storeRef, {
      marketing: { lastSentAt: new Date(now), recipients: recipients.length },
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return null;
  });
  if (refused) {
    return { status: 'rate_limited', sent: 0, failed: 0, skipped: 0, recipients: recipients.length, retryAfterMs: refused.retryAfterMs };
  }

  const startedAt = Date.now();
  const outcome = { sent: 0, failed: 0, skipped: 0 };
  const storeName = String(store.name || '').trim().slice(0, 120);
  await sendInParallel(recipients, async (buyer) => {
    if (Date.now() - startedAt > timeBudgetMs) {
      outcome.skipped++;
      return;
    }
    let result;
    try {
      result = await sendEmail({
        to: buyer.email,
        subject: campaign.subject,
        html: campaignHtml({ storeName, subject: campaign.subject, body: campaign.body, unsubscribeUrl: campaignUnsubscribeUrl(storeId, buyer.email) })
      });
    } catch (error) {
      result = { ok: false, error: error?.message };
    }
    // Only an explicit `ok: true` is a delivery: a transport that answers
    // without it is a failure, never a phantom "sent".
    if (result?.ok === true) outcome.sent++;
    else outcome.failed++;
  });
  if (outcome.sent === 0) {
    // Nobody was reached, so nothing was spammed: give the window back.
    await storeRef.update({ marketing: FieldValue.delete() }).catch((error) => {
      console.error('[marketing-campaign] cap rollback failed', { storeId, code: String(error?.message || error).slice(0, 80) });
    });
  }
  if (outcome.failed || outcome.skipped) {
    await recordCampaignFailure(db, { storeId, campaignId: campaign.id,
      error: `failed=${outcome.failed} skipped=${outcome.skipped} of ${recipients.length}` });
  }
  return { status: outcome.sent > 0 ? 'sent' : 'failed', ...outcome, recipients: recipients.length };
}

async function countScheduled(db, storeId) {
  const snap = await db.collection(CAMPAIGN_COLLECTION).where('storeId', '==', storeId).limit(100).get();
  return (snap.docs || []).filter((doc) => (doc.data() || {}).status === 'scheduled').length;
}

// What the dashboard may see about a campaign — never recipient addresses.
function campaignSummary(doc) {
  const data = doc.data() || {};
  return {
    id: doc.id, status: data.status, subject: String(data.subject || '').slice(0, CAMPAIGN_SUBJECT_MAX_CHARS),
    scheduledFor: timestampMillis(data.scheduledFor) || null,
    createdAt: timestampMillis(data.createdAt) || null,
    result: data.result || null
  };
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  if (!checkCsrf(req, res)) return;
  const requestId = getRequestId(req, res);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  if (req.method !== 'POST') {
    return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
  }
  const user = await verifyAuth(req, res, { required: true });
  if (!user) return;
  if (!(await checkRateLimit(req, res, { maxRequests: 4, windowMs: MINUTE, user, failClosed: true }))) return;

  try {
    const { storeId, action = 'preview' } = req.body || {};
    const db = getFirestoreDb();
    // The premium gate also binds ownership of the store.
    const gate = await requirePremiumStore(res, { storeId, ownerId: user.uid, requestId, db });
    if (!gate) return;
    const store = gate.store;
    const now = Date.now();

    if (action === 'list') {
      const snap = await db.collection(CAMPAIGN_COLLECTION).where('storeId', '==', storeId).limit(50).get();
      // Scheduled first (soonest first), then the most recent outcomes.
      const campaigns = (snap.docs || []).map(campaignSummary).sort((a, b) => {
        if ((a.status === 'scheduled') !== (b.status === 'scheduled')) return a.status === 'scheduled' ? -1 : 1;
        return (a.status === 'scheduled' ? (a.scheduledFor ?? 0) - (b.scheduledFor ?? 0) : (b.createdAt ?? 0) - (a.createdAt ?? 0));
      });
      return sendOk(res, { campaigns: campaigns.slice(0, 10), cap: campaignCapState(store, now) });
    }

    if (action === 'cancel') {
      const campaignId = String(req.body?.campaignId || '');
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(campaignId)) {
        return sendError(res, { status: 400, code: 'invalid_campaign', message: 'Campaña no válida.', requestId });
      }
      const ref = db.collection(CAMPAIGN_COLLECTION).doc(campaignId);
      const cancelled = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const data = snapshot.data() || {};
        if (!snapshot.exists || data.storeId !== storeId || data.status !== 'scheduled') return false;
        transaction.update(ref, { status: 'cancelled', cancelledAt: new Date(now), updatedAt: FieldValue.serverTimestamp() });
        return true;
      });
      if (!cancelled) return sendError(res, { status: 409, code: 'campaign_not_cancellable', message: 'Esa campaña ya no está programada.', requestId });
      return sendOk(res, { cancelled: true });
    }

    const { audience } = await loadAudience(db, storeId);
    const audienceCount = Math.min(audience.length, CAMPAIGN_MAX_RECIPIENTS);

    if (action === 'audience' || action === 'preview') {
      // Counts only: buyer addresses never travel to the dashboard.
      return sendOk(res, {
        audienceCount, totalOptIns: audience.length, cap: campaignCapState(store, now),
        dailyRunHourUtc: CAMPAIGN_DAILY_RUN_UTC_HOUR, maxScheduleDays: CAMPAIGN_MAX_SCHEDULE_AHEAD_DAYS,
        maxScheduled: CAMPAIGN_MAX_SCHEDULED_PER_STORE
      });
    }

    if (action === 'schedule') {
      const content = validateCampaignContent(req.body || {});
      if (!content.ok) {
        return sendError(res, { status: 400, code: content.code, message: 'Escribe un asunto (mín. 3) y un mensaje (mín. 20 caracteres).', requestId });
      }
      const scheduledFor = parseScheduledDate(req.body?.scheduledDate, now);
      if (!scheduledFor) {
        return sendError(res, { status: 400, code: 'campaign_schedule_invalid', message: 'Elige una fecha futura (hasta 60 días).', requestId });
      }
      if (await countScheduled(db, storeId) >= CAMPAIGN_MAX_SCHEDULED_PER_STORE) {
        return sendError(res, { status: 409, code: 'campaign_schedule_limit', message: `Ya tienes ${CAMPAIGN_MAX_SCHEDULED_PER_STORE} campañas programadas. Envía o cancela una primero.`, requestId });
      }
      // The cap and the audience are checked again at send time: a campaign
      // scheduled now may be refused then, and that outcome is recorded.
      const ref = await db.collection(CAMPAIGN_COLLECTION).add({
        storeId, ownerId: user.uid, subject: content.subject, body: content.body,
        status: 'scheduled', scheduledFor: new Date(scheduledFor), audienceAtSchedule: audienceCount,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
      return sendOk(res, { scheduled: true, campaignId: ref.id, scheduledFor, audienceCount });
    }

    // action 'send': send now.
    const content = validateCampaignContent(req.body || {});
    if (!content.ok) {
      return sendError(res, { status: 400, code: content.code, message: 'Escribe un asunto (mín. 3) y un mensaje (mín. 20 caracteres).', requestId });
    }
    if (!audience.length) {
      return sendError(res, { status: 409, code: 'campaign_audience_empty', message: 'Todavía no hay compradores suscritos. El opt-in se activa en el checkout de tu tienda.', requestId });
    }
    const cap = campaignCapState(store, now);
    if (!cap.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(cap.retryAfterMs / 1000)));
      return sendError(res, { status: 429, code: 'campaign_rate_limited',
        message: `Solo una campaña por semana por tienda. Podrás enviar de nuevo en ${retryAfterDays(cap.retryAfterMs)} día(s).`, requestId });
    }
    if (!emailProviderConfigured() || !campaignUnsubscribeSecret()) {
      return sendError(res, { status: 503, code: 'campaign_unavailable', message: 'El envío de email no está configurado todavía.', requestId });
    }
    const result = await deliverCampaign(db, { store, storeId, campaign: { id: null, ...content }, now, audience });
    return sendOk(res, { ...result });
  } catch (error) {
    console.error('[marketing-campaign]', { code: error?.code || 'unknown', message: String(error?.message || error).slice(0, 120) });
    return sendError(res, {
      status: error?.status || 500,
      code: error?.code || 'campaign_failed',
      message: error?.status ? error.message : 'No se pudo completar la campaña.',
      requestId
    });
  }
}

// ─── Scheduled campaigns (driven by the daily engagement cron) ───────────────

// Single-field query on status (automatic index); due-ness is filtered in
// memory. A due campaign is CLAIMED in a transaction before it runs, so two
// overlapping runs can never send it twice.
export async function sendDueScheduledCampaigns(db, { now = Date.now(), timeBudgetMs = CAMPAIGN_TIME_BUDGET_MS } = {}) {
  const counts = { due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 };
  const snap = await db.collection(CAMPAIGN_COLLECTION).where('status', '==', 'scheduled').limit(CAMPAIGN_DUE_SCAN_LIMIT).get();
  const due = (snap.docs || [])
    .map((doc) => ({ doc, scheduledFor: timestampMillis((doc.data() || {}).scheduledFor) }))
    .filter((entry) => entry.scheduledFor > 0 && entry.scheduledFor <= now)
    .sort((a, b) => a.scheduledFor - b.scheduledFor);
  counts.due = due.length;

  const finish = (ref, status, result) => ref.set({
    status, result, finishedAt: new Date(), updatedAt: FieldValue.serverTimestamp()
  }, { merge: true }).catch(() => {});

  for (const [index, entry] of due.entries()) {
    // Deferred whole, not started with a sliver of budget.
    if (timeBudgetMs - (Date.now() - now) < CAMPAIGN_MIN_SEND_BUDGET_MS) {
      counts.deferred = due.length - index;
      break;
    }
    const { doc, scheduledFor } = entry;
    let attempts = 0;
    try {
      const claimed = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(doc.ref);
        const data = snapshot.data() || {};
        if (!snapshot.exists || data.status !== 'scheduled') return null;
        attempts = (Number(data.attempts) || 0) + 1;
        transaction.update(doc.ref, { status: 'sending', attempts, startedAt: new Date(), updatedAt: FieldValue.serverTimestamp() });
        return attempts;
      });
      if (claimed === null || claimed === undefined) continue; // another run owns it
      attempts = claimed;
    } catch (error) {
      console.error('[marketing-campaign] claim failed', { campaignId: doc.id, code: String(error?.message || error).slice(0, 80) });
      continue; // stays 'scheduled' for the next run
    }

    // A campaign nobody could send for days must not arrive that late.
    if (now - scheduledFor > CAMPAIGN_MAX_LATENESS_MS) {
      counts.skipped++;
      await finish(doc.ref, 'skipped', { reason: 'expired', scheduledFor });
      continue;
    }
    const campaign = { id: doc.id, ...(doc.data() || {}) };
    const storeId = String(campaign.storeId || '');
    const content = validateCampaignContent(campaign);
    const storeSnap = content.ok ? await db.collection('stores').doc(storeId).get().catch(() => null) : null;
    // The premium gate runs at SEND time: a plan that lapsed after scheduling
    // never gets the campaign.
    if (!content.ok || !storeSnap?.exists || !isPremiumStore(storeSnap.data() || {})) {
      counts.skipped++;
      await finish(doc.ref, 'skipped', { reason: content.ok ? 'premium_required' : 'campaign_content_required' });
      continue;
    }
    let result;
    try {
      result = await deliverCampaign(db, {
        store: storeSnap.data(), storeId, campaign, now: Date.now(),
        timeBudgetMs: timeBudgetMs - (Date.now() - now)
      });
    } catch (error) {
      console.error('[marketing-campaign] scheduled send failed', { campaignId: doc.id, code: String(error?.message || error).slice(0, 80) });
      result = { status: 'failed', sent: 0, failed: 0, skipped: 0 };
      await recordCampaignFailure(db, { storeId, campaignId: doc.id, error: error?.message || 'scheduled_send_failed' });
    }
    if (result.status === 'sent') {
      counts.sent++;
      await finish(doc.ref, 'sent', result);
      continue;
    }
    // Nothing was delivered by a transport problem: leave it for the next
    // daily run (its weekly window was rolled back), once, and only while it
    // would still not arrive late.
    const retryable = result.status === 'failed' || result.status === 'unavailable';
    if (retryable && attempts < CAMPAIGN_MAX_ATTEMPTS && now - scheduledFor + DAY <= CAMPAIGN_MAX_LATENESS_MS) {
      counts.deferred++;
      await doc.ref.set({ status: 'scheduled', lastAttempt: result, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
      continue;
    }
    // 'failed' reached nobody; 'no_audience', 'rate_limited' and the rest
    // were refused for a recorded reason.
    if (result.status === 'failed') counts.failed++;
    else counts.skipped++;
    await finish(doc.ref, result.status, result);
  }
  return counts;
}
