// W6/W8 + W10 cron segments — drives the REAL engagement cron handler.
//
// No suite ran the handler itself, which is how a segment that referenced a
// block-scoped variable shipped: on Mondays the whole daily run answered 500
// after doing its work. The daily retention segments are stubbed at their
// senders; the premium listing, the Monday gate, the time budget, the rotation
// cursor and the scheduled-campaign segment run for real against the
// Timestamp-faithful Firestore model.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

const mocks = vi.hoisted(() => ({
  db: null,
  sendWeeklyDigest: vi.fn(async () => ({ sent: true })),
  sendWeeklyOrdersExport: vi.fn(async () => ({ sent: true })),
  sendOpsDigest: vi.fn(async () => ({ status: 'sent' })),
  sendEmail: vi.fn(async () => ({ ok: true }))
}));

vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-ts', increment: (value) => ({ increment: value }), delete: () => ({ __delete: true })
  },
  getFirebaseAuth: () => ({ getUser: async () => ({ email: 'owner@example.com' }) }),
  getFirestoreDb: () => mocks.db
}));
vi.mock('../api/lib/email-sender.js', () => ({
  emailProviderConfigured: () => 'smtp',
  sendEmail: (...args) => mocks.sendEmail(...args)
}));
// The daily retention segments are not under test here.
vi.mock('../api/lib/engagement-emails.js', () => ({
  nudgeCount: () => 0,
  selectNudgeCandidates: () => [],
  // Synchronous in the source: an async stub returns a Promise and the
  // segment's `.slice` throws (swallowed by its own try, but noisy and blind).
  selectPendingOrderNudgeCandidates: () => [],
  selectShareCandidates: () => [],
  selectStripePilotInviteCandidates: () => [],
  sendPendingOrderNudge: vi.fn(),
  sendShareNudge: vi.fn(),
  sendStripePilotInvite: vi.fn(),
  sendUnpublishedNudge: vi.fn()
}));
vi.mock('../api/lib/owner-order-email.js', () => ({ resolveOwnerEmail: async () => 'owner@example.com' }));
vi.mock('../api/lib/ops-digest.js', () => ({ sendOpsDigest: mocks.sendOpsDigest }));
vi.mock('../api/lib/weekly-digest.js', async (importOriginal) => ({
  ...await importOriginal(), sendWeeklyDigest: mocks.sendWeeklyDigest
}));
vi.mock('../api/lib/order-export.js', async (importOriginal) => ({
  ...await importOriginal(), sendWeeklyOrdersExport: mocks.sendWeeklyOrdersExport
}));

const { default: cronHandler, isWeeklyDigestDay, rotateAfterLast } = await import('../api/crons/engagement.js');

const MINUTE = 60_000;
const DAY = 24 * 60 * 60 * 1000;
const MONDAY = Date.parse('2026-11-16T15:00:00.000Z');
const TUESDAY = MONDAY + DAY;
const CURSOR = '_notifications/weekly-premium';

function premiumStore(id, overrides = {}) {
  return {
    userId: 'owner-1', name: id, plan: 'premium',
    premiumUntil: new Date(MONDAY + 200 * DAY).toISOString(), createdAt: new Date(MONDAY - DAY), ...overrides
  };
}

function cronDb(stores = {}, extra = {}) {
  const initial = Object.fromEntries(Object.entries(stores).map(([id, store]) => [`stores/${id}`, store]));
  return mockFirestore({ ...initial, ...extra });
}

// A buyer who opted in at checkout + a campaign due at today's 14:00 UTC run.
function dueCampaign(storeId) {
  return {
    [`orders/${storeId}_o1`]: { storeId, customerEmail: 'buyer@example.com', customerName: 'Ana', marketingConsent: true,
      createdAt: new Date(MONDAY - DAY), status: 'completed' },
    'marketing_campaigns/campaign_1': { storeId, ownerId: 'owner-1', subject: 'Promo de la semana',
      body: 'Hola, esta semana hay descuento en todo el menú.', status: 'scheduled', scheduledFor: new Date(MONDAY - 60 * 60 * 1000) }
  };
}

function response() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

const run = () => cronHandler({ method: 'POST', headers: { authorization: 'Bearer cron-secret' } }, response());
// Both senders take (db, store, { storeId, now }).
const digestStoreIds = () => mocks.sendWeeklyDigest.mock.calls.map((call) => call[2].storeId);
const exportStoreIds = () => mocks.sendWeeklyOrdersExport.mock.calls.map((call) => call[2].storeId);

beforeEach(() => {
  mocks.sendWeeklyDigest.mockReset();
  mocks.sendWeeklyDigest.mockResolvedValue({ sent: true });
  mocks.sendWeeklyOrdersExport.mockReset();
  mocks.sendWeeklyOrdersExport.mockResolvedValue({ sent: true });
  mocks.sendOpsDigest.mockReset();
  mocks.sendOpsDigest.mockResolvedValue({ status: 'sent' });
  mocks.sendEmail.mockReset();
  mocks.sendEmail.mockResolvedValue({ ok: true });
  vi.stubEnv('CRON_SECRET', 'cron-secret');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(MONDAY);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('weekly gate', () => {
  it('fires on Mondays (UTC) only', () => {
    expect(isWeeklyDigestDay(MONDAY)).toBe(true);
    expect(isWeeklyDigestDay(TUESDAY)).toBe(false);
    expect(isWeeklyDigestDay(MONDAY - DAY)).toBe(false); // Sunday
  });

  it('rotates the listing after the cursor and keeps the natural order without one', () => {
    const stores = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
    expect(rotateAfterLast(stores, null)).toEqual(stores);
    expect(rotateAfterLast(stores, 'gone').map((store) => store.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(rotateAfterLast(stores, 'b').map((store) => store.id)).toEqual(['c', 'd', 'a', 'b']);
    expect(rotateAfterLast(stores, 'd').map((store) => store.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does nothing on other weekdays and never touches the premium senders', async () => {
    vi.setSystemTime(TUESDAY);
    mocks.db = cronDb({ p0000: premiumStore('p0000') });
    const res = await run();
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.weeklyDigest).toEqual({ day: 'not_monday' });
    expect(mocks.sendWeeklyDigest).not.toHaveBeenCalled();
    expect(mocks.sendWeeklyOrdersExport).not.toHaveBeenCalled();
  });

  it('refuses callers without the cron secret before any work', async () => {
    const res = response();
    await cronHandler({ method: 'POST', headers: {} }, res);
    expect(res.statusCode).toBe(401);
  });
});

describe('Monday run (digest + export for every premium store)', () => {
  it('completes with 200 and serves exactly the premium stores', async () => {
    mocks.db = cronDb({
      'p0000': premiumStore('p0000'),
      'p0001': premiumStore('p0001'),
      free1: { userId: 'owner-2', name: 'Free', plan: undefined },
      expired: premiumStore('expired', { premiumUntil: '2026-01-01T00:00:00.000Z' })
    });
    const res = await run();
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    expect(res.body.weeklyDigest).toEqual({
      day: 'monday', scanned: 3, sent: 3, exported: 3, failed: 0, deferred: 0, elapsedMs: 0
    });
    // Document-id order; free stores are filtered by the listing, and a lapsed
    // plan is refused by the senders themselves (plan === 'premium' on paper).
    expect(digestStoreIds()).toEqual(['expired', 'p0000', 'p0001']);
    expect(exportStoreIds()).toEqual(['expired', 'p0000', 'p0001']);
    for (const call of mocks.sendWeeklyDigest.mock.calls) {
      expect(call[0]).toBe(mocks.db);
      expect(call[2]).toEqual({ storeId: call[1].id, now: MONDAY });
    }
    // Everything fit: the next run starts over from the top.
    expect(mocks.db.docs.get(CURSOR)).toMatchObject({ lastStoreId: null, processed: 3, deferred: 0 });
  });

  it('one store failing never stops the others, and the failure is counted', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mocks.db = cronDb({ p0000: premiumStore('p0000'), p0001: premiumStore('p0001'), p0002: premiumStore('p0002') });
      mocks.sendWeeklyDigest.mockImplementation(async (_db, store) => {
        if (store.id === 'p0001') throw new Error('smtp down');
        return { sent: true };
      });
      mocks.sendWeeklyOrdersExport.mockImplementation(async (_db, store) => (
        store.id === 'p0002' ? { sent: false } : { sent: true }));
      const res = await run();
      expect(res.statusCode).toBe(200);
      expect(res.body.weeklyDigest).toMatchObject({ scanned: 3, sent: 2, exported: 2, failed: 1, deferred: 0 });
    } finally {
      error.mockRestore();
    }
  });

  it('pages past one listing page: a listing capped at the first page would starve the rest', async () => {
    const stores = {};
    for (let index = 0; index < 230; index++) stores[`p${String(index).padStart(4, '0')}`] = premiumStore(`p${String(index).padStart(4, '0')}`);
    mocks.db = cronDb(stores);
    const res = await run();
    expect(res.body.weeklyDigest).toMatchObject({ scanned: 230, sent: 230, exported: 230, deferred: 0 });
    expect(digestStoreIds()).toHaveLength(230);
    expect(new Set(digestStoreIds()).size).toBe(230);
  });
});

describe('Monday run against the time budget', () => {
  it('stops starting stores once the budget is spent and leaves the rest first in line', async () => {
    mocks.db = cronDb({ p0000: premiumStore('p0000'), p0001: premiumStore('p0001'), p0002: premiumStore('p0002') });
    // Each digest costs 45s of the 40s budget: the run fits exactly one store.
    mocks.sendWeeklyDigest.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 45_000);
      return { sent: true };
    });
    const first = await run();
    expect(first.statusCode).toBe(200);
    expect(first.body.weeklyDigest).toMatchObject({ scanned: 3, sent: 1, exported: 1, deferred: 2 });
    expect(digestStoreIds()).toEqual(['p0000']);
    expect(mocks.db.docs.get(CURSOR)).toMatchObject({ lastStoreId: 'p0000', processed: 1, deferred: 2 });

    // Next Monday: the cursor rotates the start, so the deferred stores run
    // FIRST this time.
    vi.setSystemTime(MONDAY + 7 * DAY);
    mocks.sendWeeklyDigest.mockReset();
    mocks.sendWeeklyDigest.mockResolvedValue({ sent: true });
    mocks.sendWeeklyOrdersExport.mockClear();
    const second = await run();
    expect(second.statusCode).toBe(200);
    expect(digestStoreIds()).toEqual(['p0001', 'p0002', 'p0000']);
    expect(second.body.weeklyDigest).toMatchObject({ sent: 3, deferred: 0 });
    expect(mocks.db.docs.get(CURSOR)).toMatchObject({ lastStoreId: null, processed: 3, deferred: 0 });
  });

  it('a store whose digest is slow but affordable still gets its export', async () => {
    mocks.db = cronDb({ p0000: premiumStore('p0000'), p0001: premiumStore('p0001') });
    mocks.sendWeeklyDigest.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 30_000);
      return { sent: true };
    });
    const res = await run();
    // 30s < 40s budget → both stores start; the second pushes the run to 60s.
    expect(res.body.weeklyDigest).toMatchObject({ scanned: 2, sent: 2, exported: 2, deferred: 0, elapsedMs: 60_000 });
    expect(exportStoreIds()).toEqual(['p0000', 'p0001']);
  });

  it('writes no cursor — and keeps the previous one — when the daily segments already spent the budget', async () => {
    mocks.db = cronDb({ p0000: premiumStore('p0000') });
    mocks.db.docs.set(CURSOR, { lastStoreId: 'p0000', processed: 1, deferred: 1 });
    // The daily segments (which run first) eat 45s of the 40s budget.
    mocks.sendOpsDigest.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 45_000);
      return { status: 'sent' };
    });
    const res = await run();
    expect(res.statusCode).toBe(200);
    expect(res.body.weeklyDigest).toMatchObject({ scanned: 1, sent: 0, exported: 0, deferred: 1 });
    expect(mocks.sendWeeklyDigest).not.toHaveBeenCalled();
    expect(mocks.sendWeeklyOrdersExport).not.toHaveBeenCalled();
    // An empty run must not move the cursor past stores that never ran.
    expect(mocks.db.docs.get(CURSOR)).toMatchObject({ lastStoreId: 'p0000', processed: 1, deferred: 1 });
  });
});

describe('W10 segment (daily): scheduled buyer-email campaigns', () => {
  it('delivers a campaign that is due and reports it in the run result', async () => {
    mocks.db = cronDb({ p0000: premiumStore('p0000') }, dueCampaign('p0000'));
    const res = await run();
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    expect(res.body.scheduledCampaigns).toEqual({ due: 1, sent: 1, failed: 0, skipped: 0, deferred: 0 });
    const payload = mocks.sendEmail.mock.calls[0][0];
    expect(payload.to).toBe('buyer@example.com');
    expect(payload.subject).toBe('Promo de la semana');
    expect(payload.html).toContain('/api/marketing/unsubscribe?s=p0000&amp;');
    expect(mocks.db.docs.get('marketing_campaigns/campaign_1')).toMatchObject({ status: 'sent', result: { sent: 1 } });
    // The weekly window is burned for the store, as a Timestamp.
    expect(mocks.db.docs.get('stores/p0000').marketing.lastSentAt.toMillis()).toBe(MONDAY);
  });

  it('runs FIRST: the campaign still goes out when the retention segments spend the whole budget', async () => {
    mocks.db = cronDb({ p0000: premiumStore('p0000') }, dueCampaign('p0000'));
    mocks.sendOpsDigest.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 45_000);
      return { status: 'sent' };
    });
    const res = await run();
    expect(res.body.scheduledCampaigns.sent).toBe(1);
    expect(res.body.weeklyDigest).toMatchObject({ sent: 0, deferred: 1 });
  });

  it('reports nothing due on a day with no scheduled campaign', async () => {
    mocks.db = cronDb({ p0000: premiumStore('p0000') });
    const res = await run();
    expect(res.body.scheduledCampaigns).toEqual({ due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('a campaign-segment crash never masks the retention segments or the weekly one', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mocks.db = cronDb({ p0000: premiumStore('p0000') }, dueCampaign('p0000'));
      const realCollection = mocks.db.collection;
      vi.spyOn(mocks.db, 'collection').mockImplementation((name) => {
        if (name === 'marketing_campaigns') throw new Error('index missing');
        return realCollection(name);
      });
      const res = await run();
      expect(res.statusCode).toBe(200);
      expect(res.body.scheduledCampaigns).toEqual({ due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 });
      expect(res.body.opsDigest).toBe('sent');
      expect(digestStoreIds()).toEqual(['p0000']);
      expect(mocks.sendEmail).not.toHaveBeenCalled();
      // Still queued for tomorrow's run.
      expect(mocks.db.docs.get('marketing_campaigns/campaign_1').status).toBe('scheduled');
    } finally {
      error.mockRestore();
    }
  });
});
