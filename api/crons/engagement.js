// GET/POST /api/crons/engagement — daily activation/retention run
// (vercel.json cron, 14:00 UTC = 8:00 AM Mexico City).
//
// Three segments, same run (no extra cron entries — plan cron limits):
//   1. unpublished cadence: day-2 publish nudge, then a day-7 reminder
//      (different copy) for stores still unpublished 48h–14d after creation;
//   2. share nudge: published ≥3 days with ZERO orders → QR/WhatsApp
//      sharing how-to (order count verified per candidate with one cheap
//      Firestore query);
//   3. pending-order nudge (2026-11 growth sprint): published stores with a
//      pending order untouched for >24h (createdAt≈updatedAt is the
//      verifiable "not attended" signal — the server has no dashboard-open
//      telemetry). One nudge per order, ≥24h apart.
//   4. premium weekly digest + weekly orders export (W6/W8), Mondays only,
//      for every premium store, inside a time budget;
//   5. scheduled buyer-email campaigns (W10), daily, due today — this one
//      runs FIRST with a reserved slice of the run (see CAMPAIGNS_TIME_BUDGET_MS).
// Owners are emailed via the shared email transport (SMTP
// hola@minitiendai.com today, Resend optional); while NO provider is
// configured the run records ONE aggregate _notifications doc for the day
// (observable, no per-store spam) and sends nothing.
import { timingSafeEqual } from 'node:crypto';
import { FieldValue, getFirebaseAuth, getFirestoreDb } from '../lib/firebase-admin.js';
import { emailProviderConfigured } from '../lib/email-sender.js';
import {
    nudgeCount,
    selectNudgeCandidates,
    selectPendingOrderNudgeCandidates,
    selectShareCandidates,
    selectStripePilotInviteCandidates,
    sendPendingOrderNudge,
    sendShareNudge,
    sendStripePilotInvite,
    sendUnpublishedNudge
} from '../lib/engagement-emails.js';
import { resolveOwnerEmail } from '../lib/owner-order-email.js';
import { sendOpsDigest } from '../lib/ops-digest.js';
import { selectPremiumStores, sendWeeklyDigest } from '../lib/weekly-digest.js';
import { sendWeeklyOrdersExport } from '../lib/order-export.js';
import { sendDueScheduledCampaigns } from '../marketing-campaign.js';

// W6/W8: the premium weekly digest and export ride the same daily run (no
// extra cron entry — plan cron limits) and fire only on Mondays (UTC).
const WEEKLY_MAX_STORES_PER_RUN = 2000;
// The function's maxDuration is 60s and the daily segments run first: stop
// starting new stores once this much of the run has elapsed.
const WEEKLY_TIME_BUDGET_MS = 40_000;
// Scheduled campaigns (W10) are a promise the merchant made to their buyers,
// so they run before the soft retention nudges and keep their own slice of
// the run instead of competing for what the nudges leave over.
const CAMPAIGNS_TIME_BUDGET_MS = 20_000;
// Rotation cursor: where the next Monday run continues.
const WEEKLY_CURSOR_DOC = 'weekly-premium';

export function isWeeklyDigestDay(now = Date.now()) {
    return new Date(now).getUTCDay() === 1;
}

// Reorders the listing so the run continues right after the store processed
// last week (wrapping around). A missing cursor keeps the natural order.
export function rotateAfterLast(stores, lastStoreId) {
    const index = stores.findIndex((store) => store.id === lastStoreId);
    return index === -1 ? stores : [...stores.slice(index + 1), ...stores.slice(0, index + 1)];
}

const MAX_NUDGES_PER_RUN = 25;
const MAX_SHARE_NUDGES_PER_RUN = 15;
const MAX_PENDING_ORDER_NUDGES_PER_RUN = 20;
// Global pending-orders scan: unlike segments 1–2 (creation-age window), an
// old dormant store can still hold a fresh pending order, so the pool comes
// from the orders side. Single-field equality stays on the automatic index.
const PENDING_SCAN_LIMIT = 200;
const CANDIDATE_SCAN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const CANDIDATE_SCAN_LIMIT = 500;

function authorized(req) {
    const secret = process.env.CRON_SECRET;
    const expected = secret ? Buffer.from(`Bearer ${secret}`) : null;
    const actual = Buffer.from(typeof req.headers?.authorization === 'string' ? req.headers.authorization : '');
    return Boolean(expected) && expected.length === actual.length && timingSafeEqual(expected, actual);
}

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ ok: false });
    if (!authorized(req)) return res.status(401).json({ ok: false, code: 'unauthorized' });
    try {
        const db = getFirestoreDb();
        const emailReady = Boolean(emailProviderConfigured());
        const now = Date.now();

        // W10 segment (daily), first: scheduled buyer-email campaigns that are
        // due. Each is claimed before it runs and re-gated against the plan,
        // the opt-in audience and the weekly cap at send time. Its own try so
        // a campaign problem never masks the retention segments.
        let scheduledCampaigns = { due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 };
        try {
            scheduledCampaigns = await sendDueScheduledCampaigns(db, { now, timeBudgetMs: CAMPAIGNS_TIME_BUDGET_MS });
        } catch (error) {
            console.error('[engagement-cron-campaigns]', { code: String(error?.code || error?.message || 'campaign_batch_failed').slice(0, 80) });
        }

        // createdAt range on a single field keeps this on the automatic index.
        const snapshot = await db.collection('stores')
            .where('createdAt', '>=', new Date(now - CANDIDATE_SCAN_WINDOW_MS))
            .orderBy('createdAt', 'asc')
            .limit(CANDIDATE_SCAN_LIMIT)
            .get();
        const stores = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() || {}) }));
        const candidates = selectNudgeCandidates(stores, now).slice(0, MAX_NUDGES_PER_RUN);
        const shareCandidates = selectShareCandidates(stores, now).slice(0, MAX_SHARE_NUDGES_PER_RUN);

        if (!emailReady) {
            const day = new Date().toISOString().slice(0, 10);
            await db.collection('_notifications').doc(`engagement-${day}`).set({
                type: 'engagement',
                status: 'unavailable',
                reason: 'email_provider_missing',
                candidates: candidates.length,
                shareCandidates: shareCandidates.length,
                updatedAt: FieldValue.serverTimestamp()
            }, { merge: true }).catch(() => {});
            console.warn('[engagement-cron] skipped: no email provider configured', { candidates: candidates.length, shareCandidates: shareCandidates.length });
            // The ops digest records its own skip reason (ADMIN_EMAIL/provider)
            // even when it cannot be emailed — fail-silent stays forbidden.
            const digest = await sendOpsDigest(db, new Date(now)).catch(error => {
                console.error('[engagement-cron-digest]', { code: String(error?.code || error?.message || 'digest_failed').slice(0, 80) });
                return { status: 'error' };
            });
            return res.status(200).json({ ok: true, skipped: 'email_provider_missing', candidates: candidates.length, shareCandidates: shareCandidates.length, sent: 0, opsDigest: digest.status, scheduledCampaigns });
        }

        const auth = getFirebaseAuth();
        const counts = { sent: 0, failed: 0, skipped: 0, shareSent: 0, shareFailed: 0, shareSkipped: 0 };
        for (const store of candidates) {
            try {
                const email = await resolveOwnerEmail(auth, store);
                if (!email) {
                    counts.skipped++;
                    // No reachable address: mark anyway so it is not retried
                    // forever.
                    await db.collection('stores').doc(store.id)
                        .update({
                            engagementNudgeSentAt: FieldValue.serverTimestamp(),
                            engagementNudgeCount: FieldValue.increment(1)
                        })
                        .catch(() => {});
                    continue;
                }
                const stage = nudgeCount(store) >= 1 ? 'day7' : 'day2';
                const result = await sendUnpublishedNudge(db, store, email, { stage });
                if (result.status === 'sent') {
                    counts.sent++;
                    await db.collection('stores').doc(store.id)
                        .update({
                            engagementNudgeSentAt: FieldValue.serverTimestamp(),
                            engagementNudgeCount: FieldValue.increment(1)
                        });
                } else if (result.status === 'skipped') {
                    counts.skipped++;
                } else {
                    counts.failed++; // recorded in notification_failures; retried next run
                    // Mark the failure so selection can space the retry by one
                    // period and extend the eligibility window (a transport
                    // failure must not consume a cadence slot or age the store
                    // out of the nudge window).
                    await db.collection('stores').doc(store.id)
                        .update({ engagementNudgeFailedAt: FieldValue.serverTimestamp() })
                        .catch(() => {});
                }
            } catch (error) {
                counts.failed++;
                await db.collection('stores').doc(store.id)
                    .update({ engagementNudgeFailedAt: FieldValue.serverTimestamp() })
                    .catch(() => {});
                console.error('[engagement-cron]', { storeId: store.id, code: String(error?.code || error?.message || 'send_failed').slice(0, 80) });
            }
        }

        // Segment 2: published ≥3d with zero orders → share how-to. One cheap
        // orders query per candidate decides "zero orders".
        for (const store of shareCandidates) {
            try {
                const ordersSnap = await db.collection('orders')
                    .where('storeId', '==', store.id).limit(1).get();
                if (!ordersSnap.empty) {
                    counts.shareSkipped++;
                    await db.collection('stores').doc(store.id)
                        .update({ shareNudgeSentAt: FieldValue.serverTimestamp() })
                        .catch(() => {});
                    continue;
                }
                const email = await resolveOwnerEmail(auth, store);
                if (!email) {
                    counts.shareSkipped++;
                    await db.collection('stores').doc(store.id)
                        .update({ shareNudgeSentAt: FieldValue.serverTimestamp() })
                        .catch(() => {});
                    continue;
                }
                const result = await sendShareNudge(db, store, email);
                if (result.status === 'sent') {
                    counts.shareSent++;
                    await db.collection('stores').doc(store.id)
                        .update({ shareNudgeSentAt: FieldValue.serverTimestamp() });
                } else if (result.status === 'skipped') {
                    counts.shareSkipped++;
                } else {
                    counts.shareFailed++;
                }
            } catch (error) {
                counts.shareFailed++;
                console.error('[engagement-cron-share]', { storeId: store.id, code: String(error?.code || error?.message || 'send_failed').slice(0, 80) });
            }
        }
        // Segment 3: pending order untouched >24h → attend-it nudge. Pool from
        // the orders side so stores older than the creation window still count.
        const pendingCounts = { sent: 0, failed: 0, skipped: 0, pool: 0 };
        try {
            const pendingSnapshot = await db.collection('orders')
                .where('status', '==', 'pending')
                .limit(PENDING_SCAN_LIMIT)
                .get();
            const pendingByStore = {};
            for (const doc of pendingSnapshot.docs) {
                const order = { id: doc.id, ...(doc.data() || {}) };
                (pendingByStore[order.storeId] = pendingByStore[order.storeId] || []).push(order);
            }
            const storeIds = Object.keys(pendingByStore);
            const storeDocs = await Promise.all(storeIds.map(id =>
                db.collection('stores').doc(id).get().catch(() => null)));
            const poolStores = storeDocs
                .filter(snap => snap && snap.exists)
                .map(snap => ({ id: snap.id, ...(snap.data() || {}) }));
            const pendingCandidates = selectPendingOrderNudgeCandidates(poolStores, pendingByStore, now)
                .slice(0, MAX_PENDING_ORDER_NUDGES_PER_RUN);
            pendingCounts.pool = pendingCandidates.length;
            for (const { store, order } of pendingCandidates) {
                try {
                    const markNudged = () => db.collection('stores').doc(store.id)
                        .update({
                            pendingOrderNudgeOrderId: order.id,
                            pendingOrderNudgeSentAt: FieldValue.serverTimestamp()
                        })
                        .catch(() => {});
                    const email = await resolveOwnerEmail(auth, store);
                    if (!email) {
                        pendingCounts.skipped++;
                        // No reachable address: mark anyway so the same order
                        // is not retried every day.
                        await markNudged();
                        continue;
                    }
                    const result = await sendPendingOrderNudge(db, store, email, { order });
                    if (result.status === 'sent') {
                        pendingCounts.sent++;
                        await markNudged();
                    } else if (result.status === 'skipped') {
                        pendingCounts.skipped++;
                    } else {
                        pendingCounts.failed++; // recorded in notification_failures; retried next run
                    }
                } catch (error) {
                    pendingCounts.failed++;
                    console.error('[engagement-cron-pending]', { storeId: store.id, code: String(error?.code || error?.message || 'send_failed').slice(0, 80) });
                }
            }
        } catch (error) {
            // A segment-3 failure must never take down segments 1–2's results.
            pendingCounts.failed++;
            console.error('[engagement-cron-pending-batch]', { code: String(error?.code || error?.message || 'batch_failed').slice(0, 80) });
        }
        // Segment 4 (2026-11-16 GO): one-shot Stripe pilot invitations, driven
        // by the _notifications/stripe-pilot-invite config doc. The doc lists
        // the invited storeIds and flips to done after the run — it cannot
        // re-fire, and every send/failure is recorded like any other segment.
        const inviteCounts = { sent: 0, skipped: 0, failed: 0, pool: 0 };
        try {
            const inviteDoc = await db.collection('_notifications').doc('stripe-pilot-invite').get();
            const inviteConfig = inviteDoc.exists ? inviteDoc.data() : null;
            // 'partial' (some invites failed) re-opens the segment on the next
            // run: the selector skips stores already marked with
            // stripePilotInviteSentAt, so only the failed invites replay.
            if (inviteConfig && ['pending', 'partial'].includes(inviteConfig.status) && Array.isArray(inviteConfig.storeIds)) {
                const pilotList = String(process.env.PAYMENT_PILOT_STORE_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
                const inviteStores = await Promise.all(inviteConfig.storeIds
                    .map(id => db.collection('stores').doc(String(id)).get().catch(() => null)));
                const pool = inviteStores
                    .filter(snap => snap && snap.exists)
                    .map(snap => ({ id: snap.id, ...(snap.data() || {}) }));
                const inviteCandidates = selectStripePilotInviteCandidates(pool, pilotList);
                inviteCounts.pool = inviteCandidates.length;
                for (const store of inviteCandidates) {
                    try {
                        const markInvited = () => db.collection('stores').doc(store.id)
                            .update({ stripePilotInviteSentAt: FieldValue.serverTimestamp() })
                            .catch(() => {});
                        const email = await resolveOwnerEmail(auth, store);
                        if (!email) {
                            inviteCounts.skipped++;
                            await markInvited();
                            continue;
                        }
                        const result = await sendStripePilotInvite(db, store, email);
                        if (result.status === 'sent') {
                            inviteCounts.sent++;
                            await markInvited();
                        } else if (result.status === 'skipped') {
                            inviteCounts.skipped++;
                        } else {
                            inviteCounts.failed++;
                        }
                    } catch (error) {
                        inviteCounts.failed++;
                        console.error('[engagement-cron-stripe-invite]', { storeId: store.id, code: String(error?.code || error?.message || 'send_failed').slice(0, 80) });
                    }
                }
                // 'done' only when nothing failed: a run with failures must
                // leave the doc retryable ('partial'), never burn the one-shot
                // invites for stores whose send failed.
                const inviteStatus = inviteCounts.failed === 0 ? 'done' : 'partial';
                await db.collection('_notifications').doc('stripe-pilot-invite')
                    .set({ status: inviteStatus, ...inviteCounts, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
                    .catch(() => {});
            }
        } catch (error) {
            inviteCounts.failed++;
            console.error('[engagement-cron-stripe-invite-batch]', { code: String(error?.code || error?.message || 'batch_failed').slice(0, 80) });
        }
        // Ops digest (2026-11 growth sprint): notification_failures 7d, email
        // transport state and metrics-writer liveness to ADMIN_EMAIL. Runs in
        // its own try so a digest problem never masks segment results.
        let opsDigest = 'not_run';
        try {
            opsDigest = (await sendOpsDigest(db, new Date(now))).status;
        } catch (error) {
            opsDigest = 'error';
            console.error('[engagement-cron-digest]', { code: String(error?.code || error?.message || 'digest_failed').slice(0, 80) });
        }

        // W6 + W8 segment (Mondays only): premium weekly digest and weekly
        // orders export over ONE paged listing of premium stores. Its own try
        // so a weekly problem never masks segment results. Anti-spam markers
        // and the silent empty fallback live inside the senders.
        let weeklyDigest = { day: 'not_monday' };
        if (isWeeklyDigestDay(now)) {
            weeklyDigest = { day: 'monday', scanned: 0, sent: 0, exported: 0, failed: 0, deferred: 0 };
            try {
                const premiumStores = await selectPremiumStores(db, { limit: WEEKLY_MAX_STORES_PER_RUN });
                weeklyDigest.scanned = premiumStores.length;
                // The run has a time budget (the function's maxDuration is
                // 60s). Stores that do not fit keep their markers and come
                // FIRST next week: the cursor rotates the start so no paying
                // store is starved behind stores that sort before it.
                const cursorSnap = await db.collection('_notifications').doc(WEEKLY_CURSOR_DOC).get().catch(() => null);
                const ordered = rotateAfterLast(premiumStores, cursorSnap?.exists ? cursorSnap.data()?.lastStoreId : null);
                let lastStoreId = cursorSnap?.exists ? cursorSnap.data()?.lastStoreId : null;
                let processed = 0;
                for (const store of ordered) {
                    if (Date.now() - now > WEEKLY_TIME_BUDGET_MS) {
                        weeklyDigest.deferred = ordered.length - processed;
                        break;
                    }
                    processed++;
                    lastStoreId = store.id;
                    try {
                        const digest = await sendWeeklyDigest(db, store, { storeId: store.id, now });
                        if (digest.sent) weeklyDigest.sent++;
                    } catch (error) {
                        weeklyDigest.failed++;
                        console.error('[engagement-cron-weekly-digest]', { storeId: store.id, code: String(error?.code || error?.message || 'digest_failed').slice(0, 80) });
                    }
                    try {
                        const exported = await sendWeeklyOrdersExport(db, store, { storeId: store.id, now });
                        if (exported.sent) weeklyDigest.exported++;
                    } catch (error) {
                        weeklyDigest.failed++;
                        console.error('[engagement-cron-weekly-export]', { storeId: store.id, code: String(error?.code || error?.message || 'export_failed').slice(0, 80) });
                    }
                }
                weeklyDigest.elapsedMs = Date.now() - now;
                if (processed > 0) {
                    // Everything fit: start over from the top next week.
                    await db.collection('_notifications').doc(WEEKLY_CURSOR_DOC).set({
                        lastStoreId: weeklyDigest.deferred > 0 ? lastStoreId : null,
                        runAt: new Date(now), processed, deferred: weeklyDigest.deferred
                    }, { merge: true }).catch(() => {});
                }
            } catch (error) {
                console.error('[engagement-cron-weekly-batch]', { code: String(error?.code || error?.message || 'weekly_batch_failed').slice(0, 80) });
            }
        }

        return res.status(200).json({
            ok: true,
            ...counts,
            pending: pendingCounts,
            stripeInvite: inviteCounts,
            opsDigest,
            weeklyDigest,
            scheduledCampaigns,
            candidates: candidates.length,
            shareCandidates: shareCandidates.length
        });
    } catch (error) {
        console.error('[engagement-cron-batch]', { code: error?.code || 'batch_failed' });
        return res.status(500).json({ ok: false, code: 'engagement_failed' });
    }
}
