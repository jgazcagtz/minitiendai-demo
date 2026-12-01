// Activation/retention email pipeline (api/lib/engagement-emails.js +
// api/crons/engagement.js). Pure module imports — no vm, no emulator.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  NUDGE_DELAY_MS,
  NUDGE_MAX_AGE_MS,
  NUDGE_STAGE2_DELAY_MS,
  NUDGE_SPACING_MS,
  PENDING_ORDER_NUDGE_DELAY_MS,
  SHARE_NUDGE_DELAY_MS,
  buildPendingOrderNudgeEmail,
  buildShareNudgeEmail,
  buildStripePilotInviteEmail,
  buildUnpublishedNudgeEmail,
  buildUnsubscribeToken,
  buildUnsubscribeUrl,
  buildWelcomeEmail,
  pickUntouchedPendingOrder,
  selectNudgeCandidates,
  selectPendingOrderNudgeCandidates,
  selectShareCandidates,
  selectStripePilotInviteCandidates,
  sendUnpublishedNudge
} from '../api/lib/engagement-emails.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function fakeFailureDb() {
  const calls = { failures: [] };
  return {
    calls,
    collection(name) {
      expect(name).toBe('notification_failures');
      return { add: async (doc) => { calls.failures.push(doc); } };
    }
  };
}

describe('engagement email templates', () => {
  it('escapes merchant content and rides the ?mode=login campaign link', () => {
    const welcome = buildWelcomeEmail('user@example.com');
    expect(welcome.subject).toContain('Bienvenido');
    expect(welcome.html).toContain('https://minitiendai.com/?mode=login&email=user%40example.com');

    const nudge = buildUnpublishedNudgeEmail({ storeName: '<b>Tacos & Más</b>', email: 'owner@example.com' });
    expect(nudge.html).toContain('&lt;b&gt;Tacos'); // store name is escaped
    expect(nudge.html).toContain('https://minitiendai.com/?mode=login&email=owner%40example.com');
    expect(nudge.html).toContain('Publicar');
  });
});

describe('selectNudgeCandidates', () => {
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo);
  const base = { id: 's1', userId: 'u1', name: 'Café', createdAt: iso(NUDGE_DELAY_MS + 3600_000) };

  it('selects an unpublished, un-nudged, active store inside the 48h–14d window', () => {
    expect(selectNudgeCandidates([{ ...base }], now)).toHaveLength(1);
  });

  it('rejects fresh, published (canonical + legacy), archived, opted-out and >14d stores', () => {
    const cases = [
      { ...base, createdAt: iso(3600_000) },                     // younger than 48h
      { ...base, publicationStatus: 'published' },               // canonical published
      { ...base, deployed: true },                               // legacy published boolean
      { ...base, published: true },                              // other legacy boolean
      { ...base, archivedAt: iso(1000) },                        // archived
      { ...base, cleanupBatch: 'b1' },                           // scheduled for cleanup
      { ...base, ownerEmailOptOut: true },                       // opted out of owner email
      { ...base, createdAt: iso(NUDGE_MAX_AGE_MS + 86400_000) }  // older than 14d
    ];
    expect(selectNudgeCandidates(cases, now)).toEqual([]);
  });

  it('treats draft as unpublished and skips stores without a createdAt', () => {
    expect(selectNudgeCandidates([{ ...base, publicationStatus: 'draft' }], now)).toHaveLength(1);
    expect(selectNudgeCandidates([{ ...base, createdAt: undefined }], now)).toEqual([]);
  });

  it('runs a day-2 → day-7 cadence: legacy one-shot nudges map to slot 1', () => {
    // Already nudged once (legacy: sentAt, no count), age < 7d → not due yet.
    expect(selectNudgeCandidates([{ ...base, engagementNudgeSentAt: iso(NUDGE_DELAY_MS) }], now)).toEqual([]);
    // Same store a week old → due for the day-7 reminder.
    const weekOld = { ...base, createdAt: iso(NUDGE_STAGE2_DELAY_MS + 3600_000), engagementNudgeSentAt: iso(NUDGE_DELAY_MS + 3600_000), engagementNudgeCount: 1 };
    expect(selectNudgeCandidates([weekOld], now)).toHaveLength(1);
    // Sent within the last 24h → spacing guard blocks a second same-day send.
    expect(selectNudgeCandidates([{ ...weekOld, engagementNudgeSentAt: iso(2 * 3600_000) }], now)).toEqual([]);
    // Both slots consumed → cadence complete.
    expect(selectNudgeCandidates([{ ...weekOld, engagementNudgeCount: 2 }], now)).toEqual([]);
  });

  it('treats one send failure as a single-period retry deferral, not a lost cadence slot', () => {
    // Failed 2h ago → wait one period before retrying (no same-day re-spam).
    expect(selectNudgeCandidates([{ ...base, engagementNudgeFailedAt: iso(2 * 3600_000) }], now)).toEqual([]);
    // Failed 25h ago → the store is still due its day-2 slot: the failure did
    // NOT consume the cadence slot (no sentAt/count were written).
    expect(selectNudgeCandidates([{ ...base, engagementNudgeFailedAt: iso(NUDGE_SPACING_MS + 3600_000) }], now)).toHaveLength(1);
    // Day-7 slot: a recent failure spaces the retry by one period, an older
    // one leaves the slot available.
    const weekOld = { ...base, createdAt: iso(NUDGE_STAGE2_DELAY_MS + 3600_000), engagementNudgeSentAt: iso(NUDGE_DELAY_MS + 3600_000), engagementNudgeCount: 1 };
    expect(selectNudgeCandidates([{ ...weekOld, engagementNudgeFailedAt: iso(2 * 3600_000) }], now)).toEqual([]);
    expect(selectNudgeCandidates([{ ...weekOld, engagementNudgeFailedAt: iso(NUDGE_SPACING_MS + 3600_000) }], now)).toHaveLength(1);
  });

  it('extends the 14-day eligibility window by one period after a failure', () => {
    // A store that aged just past the window with a failed send keeps its
    // slot for one extra period — a transport failure must not age the store
    // out of cadence.
    const justOutside = { ...base, createdAt: iso(NUDGE_MAX_AGE_MS + 3600_000) };
    expect(selectNudgeCandidates([justOutside], now)).toEqual([]);
    expect(selectNudgeCandidates([{ ...justOutside, engagementNudgeFailedAt: iso(NUDGE_SPACING_MS + 2 * 3600_000) }], now)).toHaveLength(1);
    // More than one period past the window → out of scope even with a failure.
    const farOutside = { ...base, createdAt: iso(NUDGE_MAX_AGE_MS + NUDGE_SPACING_MS + 3600_000), engagementNudgeFailedAt: iso(NUDGE_SPACING_MS + 3600_000) };
    expect(selectNudgeCandidates([farOutside], now)).toEqual([]);
  });
});

describe('selectShareCandidates + share nudge copy', () => {
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo);
  const published = { id: 's2', userId: 'u2', name: 'Tacos', publicationStatus: 'published', publishedAt: iso(SHARE_NUDGE_DELAY_MS + 3600_000) };

  it('selects published ≥3d stores that were never share-nudged', () => {
    expect(selectShareCandidates([published], now)).toHaveLength(1);
    const rejections = [
      { ...published, publishedAt: iso(3600_000) },              // published < 3d
      { ...published, publicationStatus: 'draft' },              // not published
      { ...published, deployed: true, publishedAt: undefined },  // legacy boolean fallback uses createdAt below
      { ...published, shareNudgeSentAt: iso(1000) },             // already share-nudged
      { ...published, ownerEmailOptOut: true },                  // opted out
      { ...published, archivedAt: iso(1000) }                    // archived
    ];
    expect(selectShareCandidates(rejections, now)).toEqual([]);
    // Legacy published boolean with an old createdAt qualifies (no
    // publicationStatus key at all, like a pre-registry document).
    const legacy = { ...published };
    delete legacy.publicationStatus;
    delete legacy.publishedAt;
    legacy.deployed = true;
    legacy.createdAt = iso(10 * 86400_000);
    expect(selectShareCandidates([legacy], now)).toHaveLength(1);
  });

  it('share nudge points at the QR/share tools with UTM', () => {
    const email = buildShareNudgeEmail({ storeName: '<b>Malicious</b>' });
    // Subjects are plain text by convention (no escaping needed there); the
    // HTML body must never carry the raw markup.
    expect(email.html).not.toContain('<b>Malicious');
    expect(email.html).toContain('&lt;b&gt;Malicious');
    expect(email.html).toContain('código QR');
    expect(email.html).toContain('utm_campaign=share_nudge');
    expect(email.html).toContain('#deploy');
  });

  it('day-7 unpublished copy differs from day-2 and mentions sharing', () => {
    const day2 = buildUnpublishedNudgeEmail({ storeName: 'X', email: 'o@example.com' });
    const day7 = buildUnpublishedNudgeEmail({ storeName: 'X', email: 'o@example.com', stage: 'day7' });
    expect(day7.subject).not.toBe(day2.subject);
    expect(day7.html).toContain('Publicar y ver mi QR');
    expect(day7.html).toContain('utm_campaign=nudge_unpublished_day7');
    expect(day2.html).toContain('utm_campaign=nudge_unpublished_day2');
  });

  it('UTM-tags the welcome CTA', () => {
    const welcome = buildWelcomeEmail('o@example.com');
    expect(welcome.html).toContain('utm_campaign=welcome');
  });
});

describe('owner unsubscribe links', () => {
  beforeEach(() => {
    process.env.OWNER_EMAIL_SECRET = 'test-unsubscribe-secret';
  });
  afterEach(() => {
    delete process.env.OWNER_EMAIL_SECRET;
  });

  it('builds a verifiable HMAC token and URL', () => {
    const url = buildUnsubscribeUrl('store-1', 'uid-1', 'pt');
    expect(url).toContain('/api/owner/unsubscribe?s=store-1&t=');
    expect(url.endsWith('&lang=pt')).toBe(true);
    const token = buildUnsubscribeToken('store-1', 'uid-1');
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(buildUnsubscribeToken('store-1', 'uid-2')).not.toBe(token);
    // Different secret → different token (the endpoint re-derives it).
    process.env.OWNER_EMAIL_SECRET = 'other';
    expect(buildUnsubscribeToken('store-1', 'uid-1')).not.toBe(token);
  });

  it('renders the footer link on every owner email shell', () => {
    const nudge = buildUnpublishedNudgeEmail({ storeName: 'X', email: 'o@example.com', unsubscribeUrl: 'https://x.test/out' });
    expect(nudge.html).toContain('https://x.test/out');
    expect(nudge.html).toContain('Dejar de recibir estos correos');
  });
});

describe('sendUnpublishedNudge honesty', () => {
  beforeEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
  });

  it('records a notification_failure and reports unavailable with no provider configured', async () => {
    const db = fakeFailureDb();
    const result = await sendUnpublishedNudge(db, { id: 's1', name: 'Café' }, 'owner@example.com');
    expect(result).toEqual({ status: 'unavailable', reason: 'email_provider_missing' });
    expect(db.calls.failures).toHaveLength(1);
    expect(db.calls.failures[0].kind).toBe('unpublished_nudge');
    expect(db.calls.failures[0].error).toBe('email_provider_missing');
    expect(db.calls.failures[0].storeId).toBe('s1');
  });

  it('skips without recording when there is no reachable recipient', async () => {
    const db = fakeFailureDb();
    const result = await sendUnpublishedNudge(db, { id: 's1', name: 'X' }, 'not-an-email');
    expect(result.status).toBe('skipped');
    expect(db.calls.failures).toHaveLength(0);
  });
});

describe('engagement cron wiring', () => {
  it('is scheduled daily (08:00 Mexico City) in vercel.json', () => {
    const vercel = JSON.parse(readFileSync(join(repoRoot, 'vercel.json'), 'utf8'));
    const cron = (vercel.crons || []).find((entry) => entry.path === '/api/crons/engagement');
    expect(cron?.schedule).toBe('0 14 * * *');
    expect(vercel.functions?.['api/crons/*.js']?.maxDuration).toBeGreaterThanOrEqual(60);
  });

  it('guards the run with CRON_SECRET and the canonical publication filter', () => {
    const source = readFileSync(join(repoRoot, 'api/crons/engagement.js'), 'utf8');
    expect(source).toContain('CRON_SECRET');
    expect(source).toContain('timingSafeEqual');
    expect(source).toContain('selectNudgeCandidates');
    expect(source).toContain('engagementNudgeSentAt');
    // One aggregate record per day while email is unconfigured — no per-store spam.
    expect(source).toContain("doc(`engagement-${day}`)");
  });

  it('rejects unauthenticated invocations before touching Firestore', async () => {
    const { default: handler } = await import('../api/crons/engagement.js');
    const makeRes = () => ({
      statusCode: 0,
      body: null,
      setHeader() {},
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; }
    });
    const anonymous = makeRes();
    await handler({ method: 'GET', headers: {} }, anonymous);
    expect(anonymous.statusCode).toBe(401);

    const wrongBearer = makeRes();
    await handler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, wrongBearer);
    expect(wrongBearer.statusCode).toBe(401);
  });

  it('marks failed unpublished-nudge sends so selection can space the retry', () => {
    const source = readFileSync(join(repoRoot, 'api/crons/engagement.js'), 'utf8');
    // A failed send writes engagementNudgeFailedAt (never sentAt/count: the
    // failure must not consume a cadence slot) — the selector reads it to
    // defer the retry by one period and extend the window by the same period.
    expect(source).toContain('engagementNudgeFailedAt');
    expect(source).not.toMatch(/failed[^\n]*engagementNudgeSentAt/);
  });

  it('wires the pending-order nudge segment (orders-side pool, one nudge per order)', () => {
    const source = readFileSync(join(repoRoot, 'api/crons/engagement.js'), 'utf8');
    // Pool from the orders side: a dormant store older than the creation
    // window can still hold a fresh pending order.
    expect(source).toContain(".where('status', '==', 'pending')");
    expect(source).toContain('selectPendingOrderNudgeCandidates');
    expect(source).toContain('sendPendingOrderNudge');
    // Idempotent per order + capped per run; a segment-3 failure cannot take
    // down segments 1–2.
    expect(source).toContain('pendingOrderNudgeOrderId: order.id');
    expect(source).toContain('MAX_PENDING_ORDER_NUDGES_PER_RUN');
    expect(source).toContain('[engagement-cron-pending-batch]');
  });
});

// Pending-order nudge (2026-11 growth sprint): pending >24h and verifiably
// untouched (createdAt≈updatedAt) is the honest "not attended" signal — the
// server has no dashboard-open telemetry, so order edits count as attendance.
describe('pending order nudge selection', () => {
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo);
  const DAY = 24 * 3600_000;
  const untouched = (id, ageMs) => ({
    id, storeId: 's1', status: 'pending', orderNumber: `ORD-${id}`,
    createdAt: iso(ageMs), updatedAt: iso(ageMs)
  });
  const publishedStore = { id: 's1', userId: 'u1', name: 'Tacos', publicationStatus: 'published' };

  it('picks the oldest pending order older than 24h that was never edited', () => {
    const orders = [
      untouched('new', 2 * 3600_000),                          // too fresh
      { ...untouched('touched', 2 * DAY), updatedAt: iso(3600_000) }, // attended (edited an hour ago)
      { ...untouched('archived', 2 * DAY), orderLifecycleStatus: 'archived' },
      untouched('oldest', 3 * DAY),
      untouched('middle', 2 * DAY)
    ];
    const order = pickUntouchedPendingOrder(orders, now);
    expect(order.id).toBe('oldest');
    expect(pickUntouchedPendingOrder([], now)).toBeNull();
  });

  it('selects published stores once per order, spaced a day apart', () => {
    const orders = [untouched('o1', 2 * DAY)];
    const byStore = { s1: orders };
    expect(selectPendingOrderNudgeCandidates([publishedStore], byStore, now)).toHaveLength(1);
    // Already nudged for THIS order → out.
    const nudgedSameOrder = { ...publishedStore, pendingOrderNudgeOrderId: 'o1' };
    expect(selectPendingOrderNudgeCandidates([nudgedSameOrder], byStore, now)).toHaveLength(0);
    // A different, NEW order can nudge again — but only ≥24h after the last one.
    const recentNudge = { ...publishedStore, pendingOrderNudgeOrderId: 'o0', pendingOrderNudgeSentAt: iso(2 * 3600_000) };
    expect(selectPendingOrderNudgeCandidates([recentNudge], byStore, now)).toHaveLength(0);
    const spacedNudge = { ...publishedStore, pendingOrderNudgeOrderId: 'o0', pendingOrderNudgeSentAt: iso(2 * DAY) };
    expect(selectPendingOrderNudgeCandidates([spacedNudge], byStore, now)).toHaveLength(1);
  });

  it('rejects unpublished, archived, opted-out stores and orders without an untouched pending', () => {
    const byStore = { s1: [untouched('o1', 2 * DAY)] };
    expect(selectPendingOrderNudgeCandidates([{ ...publishedStore, publicationStatus: 'draft' }], byStore, now)).toHaveLength(0);
    expect(selectPendingOrderNudgeCandidates([{ ...publishedStore, archivedAt: iso(DAY) }], byStore, now)).toHaveLength(0);
    expect(selectPendingOrderNudgeCandidates([{ ...publishedStore, ownerEmailOptOut: true }], byStore, now)).toHaveLength(0);
    expect(selectPendingOrderNudgeCandidates([publishedStore], { s1: [untouched('fresh', 3600_000)] }, now)).toHaveLength(0);
  });

  it('renders trilingual copy landing on #orders with the unsubscribe footer', () => {
    const base = { storeName: 'Tacos <El Güero>', orderNumber: 'ORD-77', ageHours: 30 };
    const es = buildPendingOrderNudgeEmail({ ...base, locale: 'es', unsubscribeUrl: 'https://minitiendai.com/api/owner/unsubscribe?s=1&t=2' });
    expect(es.subject).toContain('pedido por atender');
    expect(es.html).toContain('ORD-77');
    expect(es.html).toContain('30 horas');
    expect(es.html).toContain('&lt;El Güero&gt;');
    expect(es.html).toContain('#orders');
    expect(es.html).toContain('Dejar de recibir estos correos');
    const en = buildPendingOrderNudgeEmail({ ...base, locale: 'en' });
    expect(en.subject).toContain('order waiting');
    expect(en.html).toContain('30 hours');
    const pt = buildPendingOrderNudgeEmail({ ...base, locale: 'pt' });
    expect(pt.subject).toContain('pedido pendente');
    expect(pt.html).toContain('30 horas');
    // Unknown locale falls back to es, never to a missing-copy crash.
    const fallback = buildPendingOrderNudgeEmail({ ...base, locale: 'fr' });
    expect(fallback.subject).toContain('pedido por atender');
  });

  it('exposes the 24h threshold as an exported constant used by the picker', () => {
    expect(PENDING_ORDER_NUDGE_DELAY_MS).toBe(24 * 3600_000);
  });
});

// Stripe pilot invitation (2026-11-16 GO): one-shot notice to the stores
// newly added to PAYMENT_PILOT_STORE_IDS. Honest copy: 1% + provider fees,
// WhatsApp unchanged, opt-out footer.
describe('stripe pilot invitation', () => {
  const pilot = ['s1', 's2'];

  it('selects only allowlisted, published, opted-in, never-invited stores', () => {
    const stores = [
      { id: 's1', publicationStatus: 'published' },
      { id: 's2', publicationStatus: 'published', stripePilotInviteSentAt: new Date() }, // already invited
      { id: 's3', publicationStatus: 'published' },                                     // not in pilot
      { id: 's4', publicationStatus: 'draft' },                                         // unpublished
      { id: 's5', publicationStatus: 'published', ownerEmailOptOut: true },
      { id: 's6', publicationStatus: 'published', archivedAt: new Date() }
    ];
    const selected = selectStripePilotInviteCandidates(stores, pilot);
    expect(selected.map(store => store.id)).toEqual(['s1']);
  });

  it('renders trilingual copy with the 1% truth, WhatsApp-unchanged note and unsubscribe', () => {
    const base = { storeName: 'La Herencia <de México>' };
    const es = buildStripePilotInviteEmail({ ...base, locale: 'es', unsubscribeUrl: 'https://minitiendai.com/api/owner/unsubscribe?s=1&t=2' });
    expect(es.subject).toContain('pagos con tarjeta');
    expect(es.html).toContain('1%');
    expect(es.html).toContain('WhatsApp siguen funcionando');
    expect(es.html).toContain('&lt;de México&gt;');
    expect(es.html).toContain('#payments');
    expect(es.html).toContain('Dejar de recibir estos correos');
    const en = buildStripePilotInviteEmail({ ...base, locale: 'en' });
    expect(en.subject).toContain('card payments');
    expect(en.html).toContain('keep working exactly as before');
    const pt = buildStripePilotInviteEmail({ ...base, locale: 'pt' });
    expect(pt.subject).toContain('pagamentos com cartão');
    expect(pt.html).toContain('continuam exatamente como antes');
    expect(buildStripePilotInviteEmail({ ...base, locale: 'xx' }).subject).toContain('pagos con tarjeta');
  });

  it('is wired as a config-driven cron segment that only completes when nothing failed', () => {
    const source = readFileSync(join(repoRoot, 'api/crons/engagement.js'), 'utf8');
    expect(source).toContain("doc('stripe-pilot-invite')");
    // 'pending' AND 'partial' re-open the segment: a run with failures must
    // leave the doc retryable, never burn the one-shot invites.
    expect(source).toContain("['pending', 'partial'].includes(inviteConfig.status)");
    // Double-gated by the environment allowlist AND the config doc.
    expect(source).toContain('PAYMENT_PILOT_STORE_IDS');
    expect(source).toContain('selectStripePilotInviteCandidates');
    expect(source).toContain('stripePilotInviteSentAt');
    // done only with zero failures; otherwise 'partial' so the next run
    // retries the stores still missing stripePilotInviteSentAt.
    expect(source).toContain("inviteCounts.failed === 0 ? 'done' : 'partial'");
  });

  it('retries only the failed invites on the next run (selector filters sent markers)', () => {
    // After a partial run: s1 was sent (marked), s2's send failed (unmarked).
    // The selector re-admits ONLY s2, so the retry cannot double-invite s1.
    const pool = [
      { id: 's1', publicationStatus: 'published', stripePilotInviteSentAt: new Date() },
      { id: 's2', publicationStatus: 'published' }
    ];
    expect(selectStripePilotInviteCandidates(pool, ['s1', 's2']).map(store => store.id)).toEqual(['s2']);
  });
});
