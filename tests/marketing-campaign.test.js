// W10 — opt-in email campaigns against the Timestamp-faithful Firestore model.
//
// Consent truth (only marketingConsent === true with a real email), the
// unsubscribe HMAC and one-click endpoint, the weekly cap as an ATOMIC burn
// (racing requests cannot double-send) that is given back when nobody was
// reached, the time budget, day-granular scheduling (one daily cron run) and
// the scheduled send driven by that run. Zero real emails in CI.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthMiddlewareMock } from './helpers/auth-middleware-mock.js';
import { mockFirestore } from './helpers/mock-firestore.js';

// The export module shares this transport chain; its cipher needs a key at
// import time (a throwaway value, never a real credential).
process.env.PAYMENT_CREDENTIAL_KEY = Buffer.alloc(32, 7).toString('base64');

const mocks = vi.hoisted(() => ({
  db: null,
  uid: 'owner-1',
  emailConfigured: true,
  sendEmail: vi.fn(async () => ({ ok: true }))
}));

vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: { serverTimestamp: () => 'server-ts', delete: () => ({ __delete: true }) },
  getFirestoreDb: () => mocks.db
}));
vi.mock('../api/lib/email-sender.js', () => ({
  emailProviderConfigured: () => mocks.emailConfigured,
  sendEmail: (...args) => mocks.sendEmail(...args)
}));
vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => buildAuthMiddlewareMock(await importOriginal(), {
  verifyAuth: async () => ({ uid: mocks.uid }),
  getFirestoreDb: () => mocks.db
}));

const {
  CAMPAIGN_DAILY_RUN_UTC_HOUR, CAMPAIGN_MAX_LATENESS_MS, CAMPAIGN_MAX_RECIPIENTS,
  CAMPAIGN_MIN_SPACING_MS, CAMPAIGN_ORDERS_SCAN_LIMIT, CAMPAIGN_TIME_BUDGET_MS,
  buildCampaignUnsubscribeToken, campaignCapState, campaignHtml, default: handler,
  parseScheduledDate, selectCampaignAudience, sendDueScheduledCampaigns, validateCampaignContent
} = await import('../api/marketing-campaign.js');
const { default: unsubscribeHandler } = await import('../api/marketing/unsubscribe.js');

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;
const NOW = Date.parse('2026-11-24T10:00:00.000Z'); // a Tuesday, before the daily run
const RUN = Date.UTC(2026, 10, 25, CAMPAIGN_DAILY_RUN_UTC_HOUR, 0, 0); // next day's run
const SECRET = 'unit-test-secret-not-a-real-credential';
const CONTENT = { subject: '20% off this week', body: 'Hola, esta semana hay 20% de descuento en todo el menú.\nTe esperamos.' };

function premiumStore(overrides = {}) {
  return { userId: 'owner-1', name: 'Café Luna', plan: 'premium',
    premiumUntil: new Date(NOW + 200 * DAY).toISOString(), ...overrides };
}

function buyer(email, overrides = {}) {
  return { storeId: 'st_1', customerEmail: email, customerName: 'Ana', marketingConsent: true,
    createdAt: new Date(NOW - 5 * DAY), status: 'completed', total: 150, ...overrides };
}

function scheduled(id, overrides = {}) {
  return { storeId: 'st_1', ownerId: 'owner-1', ...CONTENT, status: 'scheduled', scheduledFor: new Date(RUN), ...overrides };
}

function campaignDb({ store = premiumStore(), orders = {}, extra = {} } = {}) {
  const initial = { 'stores/st_1': store, ...extra };
  for (const [id, order] of Object.entries(orders)) initial[`orders/${id}`] = order;
  return mockFirestore(initial);
}

function response() {
  return {
    statusCode: 0, body: null, html: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(page) { this.html = page; return this; }
  };
}

// The handler answers through `res` (and returns nothing when it refuses).
const call = async (body) => {
  const res = response();
  await handler({ method: 'POST', url: '/api/marketing-campaign', headers: {}, body }, res);
  return res;
};
const twoBuyers = () => ({ a1: buyer('Ana@Example.com'), a2: buyer('Luis@example.com') });
const sentTo = () => mocks.sendEmail.mock.calls.map(([payload]) => payload.to);
const storeDoc = () => mocks.db.docs.get('stores/st_1');
const failures = () => [...mocks.db.docs.values()].filter((doc) => doc?.kind === 'marketing_campaign');

beforeEach(() => {
  mocks.sendEmail.mockReset();
  mocks.sendEmail.mockResolvedValue({ ok: true });
  mocks.uid = 'owner-1';
  mocks.emailConfigured = true;
  vi.stubEnv('OWNER_EMAIL_SECRET', SECRET);
  vi.stubEnv('CRON_SECRET', '');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('opt-in audience truth', () => {
  it('takes only the literal consent flag with a real email, once per buyer, minus unsubscribed', () => {
    const audience = selectCampaignAudience([
      buyer('ana@example.com'),
      buyer('ANA@example.com', { customerName: 'Dup' }),          // same buyer, upper case
      buyer('luis@example.com', { marketingConsent: undefined }), // never consented
      buyer('mali@example.com', { marketingConsent: 'true' }),    // a string is not consent
      buyer('no-reply@'),                                        // not an email
      buyer('', { marketingConsent: true }),
      { customerEmail: 'x@example.com' },                        // no flag at all
      buyer('out@example.com')
    ], { unsubscribed: new Set(['out@example.com']) });
    expect(audience).toEqual([{ email: 'ana@example.com', name: 'Ana' }]);
  });

  it('caps a campaign at the most recent opt-ins and says how many were left out', async () => {
    const orders = {};
    for (let index = 0; index < CAMPAIGN_MAX_RECIPIENTS + 25; index++) {
      orders[`o${String(index).padStart(4, '0')}`] = buyer(`buyer${index}@example.com`, { createdAt: new Date(NOW - index * MINUTE) });
    }
    mocks.db = campaignDb({ orders });
    const preview = await call({ storeId: 'st_1', action: 'preview' });
    expect(preview.body).toMatchObject({ audienceCount: CAMPAIGN_MAX_RECIPIENTS, totalOptIns: CAMPAIGN_MAX_RECIPIENTS + 25 });
    const sent = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(sent.body).toMatchObject({ status: 'sent', sent: CAMPAIGN_MAX_RECIPIENTS, skipped: 0, recipients: CAMPAIGN_MAX_RECIPIENTS });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(CAMPAIGN_MAX_RECIPIENTS);
    expect(sentTo()).toContain('buyer0@example.com');
    expect(sentTo()).not.toContain(`buyer${CAMPAIGN_MAX_RECIPIENTS + 24}@example.com`);
  });

  it('scans the store\'s NEWEST orders: a recent opt-in is never lost behind old ones', async () => {
    const orders = {};
    for (let index = 0; index < CAMPAIGN_ORDERS_SCAN_LIMIT + 5; index++) {
      orders[`old-${String(index).padStart(4, '0')}`] = buyer(`old${index}@example.com`, { createdAt: new Date(NOW - 400 * DAY - index * MINUTE) });
    }
    for (let index = 0; index < 5; index++) {
      orders[`recent-${index}`] = buyer(`recent${index}@example.com`, { createdAt: new Date(NOW - index * MINUTE) });
    }
    mocks.db = campaignDb({ orders });
    // 510 opted in; the scan reaches exactly the newest 500.
    const preview = await call({ storeId: 'st_1', action: 'preview' });
    expect(preview.body).toMatchObject({ audienceCount: CAMPAIGN_MAX_RECIPIENTS, totalOptIns: CAMPAIGN_ORDERS_SCAN_LIMIT });
    // Unordered (document-id) results would hold only "old-*" rows and the
    // five recent buyers would be missing from the most-recent slice.
    await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(sentTo()).toHaveLength(CAMPAIGN_MAX_RECIPIENTS);
    for (let index = 0; index < 5; index++) expect(sentTo()).toContain(`recent${index}@example.com`);
  });

  it('answers counts only — buyer addresses never travel to the dashboard', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    const preview = await call({ storeId: 'st_1', action: 'preview' });
    expect(JSON.stringify(preview.body)).not.toContain('@');
    expect(preview.body).toMatchObject({ dailyRunHourUtc: CAMPAIGN_DAILY_RUN_UTC_HOUR });
  });
});

describe('unsubscribe: HMAC link and one-click endpoint', () => {
  it('is an HMAC over store + lowercased email, keyed by a server secret, and nothing without one', () => {
    const expected = createHmac('sha256', SECRET).update('st_1:ana@example.com').digest('hex');
    expect(buildCampaignUnsubscribeToken('st_1', 'Ana@Example.com')).toBe(expected);
    // Falls back to CRON_SECRET, and mints no link at all without a secret.
    vi.stubEnv('OWNER_EMAIL_SECRET', '');
    vi.stubEnv('CRON_SECRET', 'fallback-unit-secret');
    expect(buildCampaignUnsubscribeToken('st_1', 'ana@example.com')).toBe(
      createHmac('sha256', 'fallback-unit-secret').update('st_1:ana@example.com').digest('hex'));
    vi.stubEnv('CRON_SECRET', '');
    expect(buildCampaignUnsubscribeToken('st_1', 'ana@example.com')).toBe('');
  });

  function click(query) {
    const res = response();
    return unsubscribeHandler({ method: 'GET', url: `/api/marketing/unsubscribe?${query}`, headers: { host: 'minitiendai.com' } }, res)
      .then(() => res);
  }

  it('opts the buyer out with one validated click and the next campaign skips them', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    const token = buildCampaignUnsubscribeToken('st_1', 'ana@example.com');
    const res = await click(`s=st_1&e=Ana%40Example.com&t=${token}`);
    expect(res.statusCode).toBe(200);
    expect(res.html).toContain('Suscripción cancelada');
    const unsubscribed = [...mocks.db.docs.values()].filter((doc) => doc?.storeId === 'st_1' && doc?.email === 'ana@example.com');
    expect(unsubscribed).toHaveLength(1);
    const sent = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(sent.body).toMatchObject({ status: 'sent', sent: 1, recipients: 1 });
    expect(sentTo()).toEqual(['luis@example.com']);
  });

  it('refuses a forged or tampered link before any write', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    const forged = createHmac('sha256', 'another-unit-key').update('st_1:ana@example.com').digest('hex');
    for (const query of [
      `s=st_1&e=ana%40example.com&t=${forged}`,
      `s=st_1&e=ana%40example.com&t=${'f'.repeat(64)}`,
      `s=st_2&e=ana%40example.com&t=${buildCampaignUnsubscribeToken('st_1', 'ana@example.com')}`,
      `s=st_1&e=luis%40example.com&t=${buildCampaignUnsubscribeToken('st_1', 'ana@example.com')}`,
      's=st_1&e=ana%40example.com'
    ]) {
      const res = await click(query);
      expect(res.statusCode, query).toBe(403);
      expect(res.html).toContain('Enlace no válido');
    }
    expect([...mocks.db.docs.values()].some((doc) => doc?.storeId && doc?.email && doc.unsubscribedAt !== undefined)).toBe(false);
  });
});

describe('weekly cap (one campaign per store per window)', () => {
  it('reads the marker the way Firestore returns it — as a Timestamp', () => {
    const asStored = (date) => campaignDb({ store: premiumStore({ marketing: { lastSentAt: date } }) }).docs.get('stores/st_1').marketing.lastSentAt;
    expect(asStored(new Date(NOW - 2 * DAY)) instanceof Date).toBe(false);
    expect(campaignCapState({ marketing: { lastSentAt: asStored(new Date(NOW - 2 * DAY)) } }, NOW))
      .toEqual({ allowed: false, retryAfterMs: CAMPAIGN_MIN_SPACING_MS - 2 * DAY });
    expect(campaignCapState({ marketing: { lastSentAt: asStored(new Date(NOW - CAMPAIGN_MIN_SPACING_MS)) } }, NOW).allowed).toBe(true);
    expect(campaignCapState({}, NOW)).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(campaignCapState({ marketing: { lastSentAt: 'garbage' } }, NOW).allowed).toBe(true);
  });

  it('a second send inside the window is refused with Retry-After and sends nothing', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    expect((await call({ storeId: 'st_1', action: 'send', ...CONTENT })).body.status).toBe('sent');
    mocks.sendEmail.mockClear();
    const again = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(again.statusCode).toBe(429);
    expect(again.body.error.code).toBe('campaign_rate_limited');
    expect(Number(again.headers['Retry-After'])).toBeGreaterThan(6 * DAY / 1000);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(storeDoc().marketing.lastSentAt.toMillis()).toBe(NOW);
  });

  it('is atomic: two sends racing on the same store deliver the list ONCE', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    const [first, second] = await Promise.all([
      call({ storeId: 'st_1', action: 'send', ...CONTENT }),
      call({ storeId: 'st_1', action: 'send', ...CONTENT })
    ]);
    expect([first.body.status, second.body.status].sort()).toEqual(['rate_limited', 'sent']);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(new Set(sentTo()).size).toBe(2);
  });

  it('gives the window back when nobody was reached, so a failed send does not lock the store for a week', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    mocks.sendEmail.mockRejectedValue(new Error('smtp down'));
    const failed = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(failed.body).toMatchObject({ status: 'failed', sent: 0, failed: 2, recipients: 2 });
    expect(storeDoc().marketing).toBeUndefined();
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).toMatchObject({ kind: 'marketing_campaign', storeId: 'st_1', error: 'failed=2 skipped=0 of 2' });
    // The retry goes through immediately.
    mocks.sendEmail.mockResolvedValue({ ok: true });
    expect((await call({ storeId: 'st_1', action: 'send', ...CONTENT })).body).toMatchObject({ status: 'sent', sent: 2 });
    expect(storeDoc().marketing.lastSentAt.toMillis()).toBe(NOW);
  });

  it('a transport that answers without ok:true is a failure, never a phantom delivery', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    mocks.sendEmail.mockResolvedValue(undefined);
    expect((await call({ storeId: 'st_1', action: 'send', ...CONTENT })).body).toMatchObject({ status: 'failed', sent: 0, failed: 2 });
    expect(storeDoc().marketing).toBeUndefined();
  });

  it('a partial delivery keeps the window and reports both counts', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    mocks.sendEmail.mockImplementation(async (payload) => (payload.to === 'ana@example.com' ? { ok: true } : { ok: false, error: 'mailbox full' }));
    const result = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(result.body).toMatchObject({ status: 'sent', sent: 1, failed: 1, recipients: 2 });
    expect(storeDoc().marketing.lastSentAt.toMillis()).toBe(NOW);
    expect(failures()[0].error).toBe('failed=1 skipped=0 of 2');
  });
});

describe('send now', () => {
  it('is premium-only and bound to the owner', async () => {
    mocks.db = campaignDb({ store: { userId: 'owner-1', name: 'Free' }, orders: twoBuyers() });
    const free = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(free.statusCode).toBe(403);
    expect(free.body.error.code).toBe('premium_required');

    mocks.db = campaignDb({ orders: twoBuyers() });
    mocks.uid = 'someone-else';
    const stranger = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(stranger.statusCode).toBe(403);
    expect(stranger.body.error.code).toBe('store_forbidden');

    mocks.uid = 'owner-1';
    mocks.db = campaignDb({ store: premiumStore({ premiumUntil: '2026-01-01T00:00:00.000Z' }), orders: twoBuyers() });
    const lapsed = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(lapsed.body.error.code).toBe('premium_required');
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses an empty opt-in list honestly and burns nothing', async () => {
    mocks.db = campaignDb({ orders: { a1: buyer('ana@example.com', { marketingConsent: false }) } });
    const res = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('campaign_audience_empty');
    expect(storeDoc().marketing).toBeUndefined();
  });

  it('requires real content', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    for (const bad of [{ subject: 'ab', body: CONTENT.body }, { subject: CONTENT.subject, body: 'corto' }, { subject: '   ', body: 'x'.repeat(30) }]) {
      const res = await call({ storeId: 'st_1', action: 'send', ...CONTENT, ...bad });
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.body.error.code).toBe('campaign_content_required');
    }
    expect((await call({ storeId: 'st_1', action: 'send' })).body.error.code).toBe('campaign_content_required');
    expect(validateCampaignContent({ subject: 'Hi\r\nBcc: x@y.z', body: 'a'.repeat(25) })).toEqual({ ok: true, subject: 'Hi Bcc: x@y.z', body: 'a'.repeat(25) });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses before sending when the email transport is not configured', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    mocks.emailConfigured = false;
    const res = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(res.statusCode).toBe(503);
    expect(res.body.error.code).toBe('campaign_unavailable');
    mocks.emailConfigured = true;
    vi.stubEnv('OWNER_EMAIL_SECRET', '');
    vi.stubEnv('CRON_SECRET', '');
    expect((await call({ storeId: 'st_1', action: 'send', ...CONTENT })).body.error.code).toBe('campaign_unavailable');
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(storeDoc().marketing).toBeUndefined();
  });

  it('sends escaped content with a per-buyer unsubscribe link', async () => {
    mocks.db = campaignDb({ store: premiumStore({ name: 'Café <Luna>' }), orders: twoBuyers() });
    const res = await call({ storeId: 'st_1', action: 'send', subject: 'Oferta <b>especial</b>',
      body: 'Hola Ana, hoy 2x1 en <script>alert(1)</script>.\nVen & prueba lo nuevo.' });
    expect(res.body).toMatchObject({ ok: true, status: 'sent', sent: 2, failed: 0, skipped: 0, recipients: 2 });
    const [first, second] = mocks.sendEmail.mock.calls.map(([payload]) => payload);
    for (const [payload, email] of [[first, 'ana@example.com'], [second, 'luis@example.com']]) {
      expect(payload.subject).toBe('Oferta <b>especial</b>');
      expect(payload.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(payload.html).not.toContain('<script>');
      expect(payload.html).toContain('<br>Ven &amp; prueba lo nuevo.');
      expect(payload.html).toContain('Café &lt;Luna&gt;');
      expect(payload.html).toContain(
        `https://minitiendai.com/api/marketing/unsubscribe?s=st_1&amp;e=${encodeURIComponent(email)}&amp;t=${buildCampaignUnsubscribeToken('st_1', email)}`);
    }
    // Each buyer's link is theirs alone.
    expect(first.html).not.toContain(buildCampaignUnsubscribeToken('st_1', 'luis@example.com'));
    const generic = campaignHtml({ storeName: 'x', subject: 's', body: 'line1\r\nline2', unsubscribeUrl: 'https://a.example/u?a=1&b=2' });
    expect(generic).toContain('line1<br>line2');
    expect(generic).toContain('href="https://a.example/u?a=1&amp;b=2"');
  });

  it('stops at the time budget and reports who was not reached as skipped — never as sent', async () => {
    const orders = {};
    for (let index = 0; index < 10; index++) orders[`o${index}`] = buyer(`buyer${index}@example.com`);
    mocks.db = campaignDb({ orders });
    // Every send costs 11s of the 40s budget at a concurrency of 4.
    mocks.sendEmail.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 11_000);
      return { ok: true };
    });
    const res = await call({ storeId: 'st_1', action: 'send', ...CONTENT });
    expect(res.body).toMatchObject({ status: 'sent', sent: 4, skipped: 6, recipients: 10 });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(4);
    expect(CAMPAIGN_TIME_BUDGET_MS).toBeLessThan(60_000);
    expect(failures()[0].error).toBe('failed=0 skipped=6 of 10');
  });
});

describe('scheduling (one daily run, so by the DAY)', () => {
  it('the run hour the API promises is the engagement cron\'s schedule', () => {
    const { crons } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    const entry = crons.find((cron) => cron.path === '/api/crons/engagement');
    const match = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(entry?.schedule || '');
    expect(match, entry?.schedule).not.toBeNull();
    expect(Number(match[2])).toBe(CAMPAIGN_DAILY_RUN_UTC_HOUR);
    expect(Number(match[1])).toBe(0);
  });

  it('maps a date to that day\'s run and refuses the past, impossible dates and the far future', () => {
    expect(parseScheduledDate('2026-11-25', NOW)).toBe(RUN);
    expect(parseScheduledDate('2027-02-31', NOW)).toBeNull(); // rolls over to March
    expect(parseScheduledDate('2026-13-01', NOW)).toBeNull();
    expect(parseScheduledDate('2026-02-30', NOW)).toBeNull();
    // At 10:00 UTC today's run is still ahead, so today is a valid day…
    expect(parseScheduledDate('2026-11-24', NOW)).toBe(Date.UTC(2026, 10, 24, CAMPAIGN_DAILY_RUN_UTC_HOUR));
    // …and it stops being one the moment that run has passed.
    expect(parseScheduledDate('2026-11-24', Date.UTC(2026, 10, 24, CAMPAIGN_DAILY_RUN_UTC_HOUR, 0, 1))).toBeNull();
    expect(parseScheduledDate('2026-11-23', NOW)).toBeNull();
    // NOW + 60 days is 2027-01-23T10:00Z, so Jan 22's run is the last valid one.
    expect(parseScheduledDate('2027-01-22', NOW)).toBe(Date.UTC(2027, 0, 22, CAMPAIGN_DAILY_RUN_UTC_HOUR));
    expect(parseScheduledDate('2027-01-23', NOW)).toBeNull();
    expect(parseScheduledDate('2027-02-22', NOW)).toBeNull(); // 90 days out
    for (const bad of ['', null, undefined, 'mañana', '2026-11-25T10:00:00Z', '25/11/2026', 20261125, '2026-11-25junk']) {
      expect(parseScheduledDate(bad, NOW), String(bad)).toBeNull();
    }
    // Surrounding whitespace is tolerated; the format itself is not.
    expect(parseScheduledDate(' 2026-11-25 ', NOW)).toBe(RUN);
  });

  it('schedules without sending and without touching the weekly cap', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    const res = await call({ storeId: 'st_1', action: 'schedule', ...CONTENT, scheduledDate: '2026-11-25' });
    expect(res.body).toMatchObject({ scheduled: true, scheduledFor: RUN, audienceCount: 2 });
    const doc = mocks.db.docs.get(`marketing_campaigns/${res.body.campaignId}`);
    expect(doc).toMatchObject({ storeId: 'st_1', ownerId: 'owner-1', status: 'scheduled', audienceAtSchedule: 2 });
    expect(doc.scheduledFor.toMillis()).toBe(RUN);
    expect(doc.body).toBe(CONTENT.body);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(storeDoc().marketing).toBeUndefined();
  });

  it('validates content and the date, and keeps at most 3 campaigns queued per store', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    expect((await call({ storeId: 'st_1', action: 'schedule', ...CONTENT, scheduledDate: '2026-11-20' })).body.error.code).toBe('campaign_schedule_invalid');
    expect((await call({ storeId: 'st_1', action: 'schedule', subject: 'x', body: 'y', scheduledDate: '2026-11-25' })).body.error.code).toBe('campaign_content_required');
    expect((await call({ storeId: 'st_1', action: 'schedule', ...CONTENT })).statusCode).toBe(400);
    for (const date of ['2026-11-25', '2026-11-26', '2026-11-27']) {
      expect((await call({ storeId: 'st_1', action: 'schedule', ...CONTENT, scheduledDate: date })).body.scheduled).toBe(true);
    }
    const fourth = await call({ storeId: 'st_1', action: 'schedule', ...CONTENT, scheduledDate: '2026-11-28' });
    expect(fourth.statusCode).toBe(409);
    expect(fourth.body.error.code).toBe('campaign_schedule_limit');
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('lists scheduled first and never leaks buyer addresses', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: {
      'marketing_campaigns/b_done': { storeId: 'st_1', subject: 'Old news', status: 'sent', createdAt: new Date(NOW - 9 * DAY), result: { sent: 2 } },
      'marketing_campaigns/c_later': scheduled('c_later', { scheduledFor: new Date(RUN + 3 * DAY) }),
      'marketing_campaigns/a_soon': scheduled('a_soon'),
      'marketing_campaigns/x_other': scheduled('x_other', { storeId: 'st_2' })
    } });
    const res = await call({ storeId: 'st_1', action: 'list' });
    expect(res.body.campaigns.map((campaign) => campaign.id)).toEqual(['a_soon', 'c_later', 'b_done']);
    expect(res.body.campaigns[0].scheduledFor).toBe(RUN);
    expect(res.body.cap).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(JSON.stringify(res.body)).not.toContain('@');
  });

  it('cancels a queued campaign of this store, nothing else', async () => {
    mocks.db = campaignDb({ extra: {
      'marketing_campaigns/mine': scheduled('mine'),
      'marketing_campaigns/theirs': scheduled('theirs', { storeId: 'st_2', scheduledFor: new Date(RUN + 5 * DAY) }),
      'marketing_campaigns/done': scheduled('done', { status: 'sent' })
    } });
    for (const campaignId of ['theirs', 'done', 'missing', 'bad id', '']) {
      const res = await call({ storeId: 'st_1', action: 'cancel', campaignId });
      expect(res.statusCode, campaignId || '(empty)').toBeGreaterThanOrEqual(400);
    }
    expect(mocks.db.docs.get('marketing_campaigns/mine').status).toBe('scheduled');
    expect((await call({ storeId: 'st_1', action: 'cancel', campaignId: 'mine' })).body.cancelled).toBe(true);
    expect(mocks.db.docs.get('marketing_campaigns/mine').status).toBe('cancelled');
    // The daily run no longer considers it.
    vi.setSystemTime(RUN + MINUTE);
    expect(await sendDueScheduledCampaigns(mocks.db, { now: Date.now() })).toEqual({ due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 });
  });
});

describe('scheduled campaigns, delivered by the daily run', () => {
  const run = (options = {}) => sendDueScheduledCampaigns(mocks.db, { now: NOW, ...options });
  const DUE = { scheduledFor: new Date(NOW - 5 * MINUTE) };

  it('sends a due campaign once, and claims it so a second run cannot', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: { 'marketing_campaigns/c1': scheduled('c1', DUE) } });
    expect(await run()).toEqual({ due: 1, sent: 1, failed: 0, skipped: 0, deferred: 0 });
    expect(sentTo().sort()).toEqual(['ana@example.com', 'luis@example.com']);
    expect(mocks.db.docs.get('marketing_campaigns/c1')).toMatchObject({ status: 'sent', result: { sent: 2, failed: 0, skipped: 0 } });
    expect(storeDoc().marketing.lastSentAt.toMillis()).toBe(NOW);
    mocks.sendEmail.mockClear();
    expect(await run()).toEqual({ due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('is not touched before its day, and a campaign another run owns is left alone', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: {
      'marketing_campaigns/early': scheduled('early', { scheduledFor: new Date(NOW + MINUTE) }),
      'marketing_campaigns/owned': scheduled('owned', { status: 'sending' })
    } });
    expect(await run()).toEqual({ due: 0, sent: 0, failed: 0, skipped: 0, deferred: 0 });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.db.docs.get('marketing_campaigns/early').status).toBe('scheduled');
  });

  it('end to end: scheduled from the API on day D, delivered by the run of day D', async () => {
    mocks.db = campaignDb({ orders: twoBuyers() });
    const { campaignId } = (await call({ storeId: 'st_1', action: 'schedule', ...CONTENT, scheduledDate: '2026-11-25' })).body;
    vi.setSystemTime(RUN + 20_000);
    expect(await sendDueScheduledCampaigns(mocks.db, { now: Date.now() })).toMatchObject({ due: 1, sent: 1 });
    const payload = mocks.sendEmail.mock.calls[0][0];
    expect(payload.subject).toBe(CONTENT.subject);
    expect(payload.html).toContain(CONTENT.body.replace('\n', '<br>'));
    expect(mocks.db.docs.get(`marketing_campaigns/${campaignId}`).status).toBe('sent');
  });

  it('re-checks the plan at send time: a lapsed store is refused, with no email and no marker', async () => {
    mocks.db = campaignDb({ store: premiumStore({ premiumUntil: new Date(NOW - DAY).toISOString() }), orders: twoBuyers(),
      extra: { 'marketing_campaigns/c1': scheduled('c1', DUE) } });
    expect(await run()).toEqual({ due: 1, sent: 0, failed: 0, skipped: 1, deferred: 0 });
    expect(mocks.db.docs.get('marketing_campaigns/c1')).toMatchObject({ status: 'skipped', result: { reason: 'premium_required' } });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(storeDoc().marketing).toBeUndefined();
  });

  it('drops a campaign nobody could send in time instead of delivering it days late', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: {
      'marketing_campaigns/c1': scheduled('c1', { scheduledFor: new Date(NOW - CAMPAIGN_MAX_LATENESS_MS - MINUTE) })
    } });
    expect(await run()).toEqual({ due: 1, sent: 0, failed: 0, skipped: 1, deferred: 0 });
    expect(mocks.db.docs.get('marketing_campaigns/c1')).toMatchObject({ status: 'skipped', result: { reason: 'expired' } });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('records a refusal for a store already inside its weekly window, or with nobody opted in', async () => {
    mocks.db = campaignDb({
      store: premiumStore({ marketing: { lastSentAt: new Date(NOW - DAY) } }), orders: twoBuyers(),
      extra: { 'marketing_campaigns/c1': scheduled('c1', DUE) }
    });
    expect(await run()).toMatchObject({ due: 1, skipped: 1 });
    expect(mocks.db.docs.get('marketing_campaigns/c1').status).toBe('rate_limited');
    mocks.db = campaignDb({ extra: { 'marketing_campaigns/c2': scheduled('c2', DUE) } });
    expect(await run()).toMatchObject({ skipped: 1 });
    expect(mocks.db.docs.get('marketing_campaigns/c2').status).toBe('no_audience');
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('a transport outage leaves it queued for the next run — once — and never locks the weekly window', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: { 'marketing_campaigns/c1': scheduled('c1', DUE) } });
    mocks.sendEmail.mockRejectedValue(new Error('smtp down'));
    expect(await run()).toEqual({ due: 1, sent: 0, failed: 0, skipped: 0, deferred: 1 });
    expect(mocks.db.docs.get('marketing_campaigns/c1')).toMatchObject({ status: 'scheduled', attempts: 1, lastAttempt: { status: 'failed' } });
    expect(storeDoc().marketing).toBeUndefined();
    // Next day with the transport back: delivered (one day late is inside the limit).
    vi.setSystemTime(NOW + DAY);
    mocks.sendEmail.mockResolvedValue({ ok: true });
    expect(await sendDueScheduledCampaigns(mocks.db, { now: Date.now() })).toEqual({ due: 1, sent: 1, failed: 0, skipped: 0, deferred: 0 });
    expect(mocks.db.docs.get('marketing_campaigns/c1')).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('gives up after the second failed attempt and says so', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: { 'marketing_campaigns/c1': scheduled('c1', DUE) } });
    mocks.sendEmail.mockRejectedValue(new Error('smtp down'));
    await run();
    vi.setSystemTime(NOW + DAY);
    expect(await sendDueScheduledCampaigns(mocks.db, { now: Date.now() })).toEqual({ due: 1, sent: 0, failed: 1, skipped: 0, deferred: 0 });
    expect(mocks.db.docs.get('marketing_campaigns/c1')).toMatchObject({ status: 'failed', attempts: 2 });
    expect(storeDoc().marketing).toBeUndefined();
  });

  it('is deferred whole when the run has too little budget left — never half-delivered', async () => {
    mocks.db = campaignDb({ orders: twoBuyers(), extra: { 'marketing_campaigns/c1': scheduled('c1', DUE) } });
    // 15s of the run's reserved slice were already spent elsewhere.
    vi.setSystemTime(NOW + 15_000);
    expect(await run({ timeBudgetMs: 20_000 })).toEqual({ due: 1, sent: 0, failed: 0, skipped: 0, deferred: 1 });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.db.docs.get('marketing_campaigns/c1').status).toBe('scheduled');
    expect(storeDoc().marketing).toBeUndefined();
  });
});
