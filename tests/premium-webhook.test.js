// W0 premium webhook: signature verification + atomic idempotent plan
// transition + immutable ledger. Zero real Stripe/network calls in CI.
// Firestore behaviour comes from the Timestamp-faithful transactional model
// (tests/helpers/mock-firestore.js): a renewal reads the previous
// premiumUntil back as a Timestamp, exactly as production does.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

process.env.RATE_LIMIT_BACKEND = 'memory';

const mocks = vi.hoisted(() => ({ db: null, ga4: vi.fn(async () => ({ status: 'sent' })) }));
vi.mock('../api/lib/firebase-admin.js', () => ({
  getFirestoreDb: vi.fn(() => mocks.db),
  FieldValue: { serverTimestamp: () => 'server-ts' }
}));
vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {});
});
vi.mock('../api/lib/ga4-measurement.js', () => ({ emitGa4PremiumPurchase: mocks.ga4 }));

const {
  default: handler, verifyPremiumWebhook, readPremiumWebhookBody, applyPremiumCheckoutEvent
} = await import('../api/premium/webhook.js');

const SECRET = 'whsec_premium_placeholder';
const DAY = 24 * 60 * 60 * 1000;
const YEAR = 365 * DAY;
const PRICE_MINOR = 99900; // $999 MXN, the only amount that grants the plan
// The handler verifies against the real clock; sign with the current time so
// the 5-minute freshness window always holds regardless of when CI runs.
const ts = String(Math.floor(Date.now() / 1000));

function signedRequest(raw, { secret = SECRET, at = ts } = {}) {
  const signature = createHmac('sha256', secret).update(`${at}.`).update(raw).digest('hex');
  return { headers: { 'stripe-signature': `t=${at},v1=${signature}` } };
}

function premiumEvent(overrides = {}) {
  return {
    id: 'evt_premium_1',
    type: 'checkout.session.completed',
    livemode: false,
    data: {
      object: {
        object: 'checkout.session', mode: 'payment', id: 'cs_premium_1',
        payment_status: 'paid', amount_total: PRICE_MINOR, currency: 'mxn',
        metadata: { purpose: 'premium_annual', store_id: 'st_1', owner_id: 'owner-1' },
        ...overrides
      }
    }
  };
}

async function deliver(event) {
  const raw = Buffer.from(JSON.stringify(event));
  const res = {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; }
  };
  await handler({ method: 'POST', ...signedRequest(raw), body: raw }, res);
  return res;
}

const DEFAULT_STORE = { userId: 'owner-1', name: 'Mi Tienda' };
const storeDoc = () => mocks.db.docs.get('stores/st_1');
const doc = (path) => mocks.db.docs.get(path);

describe('premium webhook verification', () => {
  beforeEach(() => {
    vi.stubEnv('STRIPE_PREMIUM_WEBHOOK_SECRET', SECRET);
    vi.stubEnv('PAYMENT_MODE', 'test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('verifies the exact raw body and rejects byte changes, stale timestamps and mode mismatch', () => {
    const event = premiumEvent();
    const raw = Buffer.from(JSON.stringify(event));
    const req = signedRequest(raw);
    const verifyNow = Number(ts) * 1000;
    expect(verifyPremiumWebhook(req, raw, { secret: SECRET, mode: 'test', now: verifyNow })).toMatchObject({ id: 'evt_premium_1' });
    expect(() => verifyPremiumWebhook(req, Buffer.from(JSON.stringify({ ...event, id: 'evt_other' })), { secret: SECRET, mode: 'test', now: verifyNow }))
      .toThrow(expect.objectContaining({ code: 'webhook_signature_invalid' }));
    expect(() => verifyPremiumWebhook(req, raw, { secret: SECRET, mode: 'test', now: verifyNow + 301_000 }))
      .toThrow(expect.objectContaining({ code: 'webhook_timestamp_invalid' }));
    expect(() => verifyPremiumWebhook(req, raw, { secret: SECRET, mode: 'live', now: verifyNow }))
      .toThrow(expect.objectContaining({ code: 'webhook_mode_mismatch' }));
    // Missing secret: fail-closed before any signature work.
    expect(() => verifyPremiumWebhook(req, raw, { secret: '', mode: 'test', now: verifyNow }))
      .toThrow(expect.objectContaining({ code: 'webhook_unconfigured' }));
  });

  it('answers 503 fail-closed when STRIPE_PREMIUM_WEBHOOK_SECRET is not configured', async () => {
    vi.stubEnv('STRIPE_PREMIUM_WEBHOOK_SECRET', '');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await deliver(premiumEvent());
      expect(res.statusCode).toBe(503);
      expect(res.body.code).toBe('webhook_unconfigured');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('never grants premium from test mode on the production deployment, whatever the signature says', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    mocks.db = mockFirestore({ 'stores/st_1': DEFAULT_STORE });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await deliver(premiumEvent());
      expect(res.statusCode).toBe(503);
      expect(res.body.code).toBe('premium_webhook_mode_forbidden');
      expect(storeDoc().plan).toBeUndefined();
      expect(mocks.db.writes.transactions).toBe(0);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('reads signed bytes before any lazy parsed-body getter can run', async () => {
    const raw = Buffer.from('{"id":"evt"}');
    const req = { async *[Symbol.asyncIterator]() { yield raw; }, get body() { throw new Error('lazy getter ran'); } };
    expect(await readPremiumWebhookBody(req)).toEqual(raw);
    await expect(readPremiumWebhookBody({ body: { id: 'evt' } })).rejects.toMatchObject({ code: 'webhook_raw_body_required' });
  });
});

describe('premium webhook plan transition', () => {
  beforeEach(() => {
    vi.stubEnv('STRIPE_PREMIUM_WEBHOOK_SECRET', SECRET);
    vi.stubEnv('PAYMENT_MODE', 'test');
    mocks.db = mockFirestore({ 'stores/st_1': DEFAULT_STORE });
    mocks.ga4.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('activates premium atomically: plan fields + immutable ledger + purchase record + burn', async () => {
    const res = await deliver(premiumEvent());
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });

    const store = storeDoc();
    expect(store.plan).toBe('premium');
    expect(store.premiumSource).toBe('stripe');
    expect(store.premiumOrderId).toBe('cs_premium_1');
    // +1 year from now, with a small tolerance for clock drift inside the run.
    expect(Math.abs(store.premiumUntil.toMillis() - (Date.now() + YEAR))).toBeLessThan(1000);

    expect(doc('premium_ledger/cs_premium_1')).toMatchObject({ eventId: 'evt_premium_1', storeId: 'st_1', ownerId: 'owner-1',
      provider: 'stripe', amountMinor: PRICE_MINOR, currency: 'MXN', status: 'paid' });
    expect(doc('premium_store_purchases/owner-1')).toMatchObject({ plan: 'premium', lastSessionId: 'cs_premium_1', lastStoreId: 'st_1' });
    expect(mocks.db.docs.has('_idempotency/premium-evt_premium_1')).toBe(true);
    // The purchase event is emitted server-side, from the granted plan only.
    expect(mocks.ga4).toHaveBeenCalledTimes(1);
    expect(mocks.ga4.mock.calls[0][0]).toMatchObject({ sessionId: 'cs_premium_1', amountMinor: PRICE_MINOR });
  });

  it('is idempotent: a replay leaves the plan window untouched and emits nothing more', async () => {
    await deliver(premiumEvent());
    const afterFirst = storeDoc().premiumUntil.toMillis();
    const res = await deliver(premiumEvent());
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true, replay: true });
    expect(storeDoc().premiumUntil.toMillis()).toBe(afterFirst);
    expect(mocks.ga4).toHaveBeenCalledTimes(1);
  });

  it('stacks renewals from an active window (read back as a Timestamp) instead of now', async () => {
    const activeUntil = new Date(Date.now() + 100 * DAY);
    mocks.db = mockFirestore({ 'stores/st_1': { userId: 'owner-1', plan: 'premium', premiumUntil: activeUntil } });
    const res = await deliver(premiumEvent({ id: 'cs_premium_2' }));
    expect(res.statusCode).toBe(200);
    expect(storeDoc().premiumUntil.toMillis()).toBe(activeUntil.getTime() + YEAR);
  });

  it('binds the plan to store-document ownership truth, never metadata claims', async () => {
    mocks.db = mockFirestore({ 'stores/st_1': { userId: 'real-owner' } });
    await deliver(premiumEvent());
    expect(mocks.db.docs.has('premium_store_purchases/owner-1')).toBe(false);
    expect(mocks.db.docs.has('premium_store_purchases/real-owner')).toBe(true);
    expect(doc('premium_ledger/cs_premium_1').ownerId).toBe('real-owner');
  });

  it('still writes the immutable ledger when the store disappeared, without touching any plan', async () => {
    mocks.db = mockFirestore({});
    const res = await deliver(premiumEvent());
    expect(res.statusCode).toBe(200);
    expect(doc('premium_ledger/cs_premium_1').storeMissing).toBe(true);
    expect(mocks.db.docs.has('premium_store_purchases/owner-1')).toBe(false);
    expect(mocks.ga4).not.toHaveBeenCalled();
  });

  it('ignores non-premium events without burning idempotency: other kinds, unpaid, non-payment mode, other purposes', async () => {
    const cases = [
      { ...premiumEvent(), type: 'charge.refunded' },
      premiumEvent({ payment_status: 'unpaid' }),
      premiumEvent({ mode: 'setup' }),
      // A store-payment session carries order metadata, never a premium purpose.
      premiumEvent({ metadata: { payment_id: 'order-1', order_id: 'order-1' } }),
      premiumEvent({ metadata: {} })
    ];
    for (const event of cases) {
      const res = await deliver(event);
      expect(res.statusCode, JSON.stringify(event)).toBe(200);
      expect(res.body).toEqual({ ok: true });
    }
    expect(storeDoc().plan).toBeUndefined();
    expect(mocks.db.docs.has('_idempotency/premium-evt_premium_1')).toBe(false);
    expect(mocks.db.docs.has('premium_ledger/cs_premium_1')).toBe(false);
    expect(mocks.ga4).not.toHaveBeenCalled();
  });

  it('real money at the wrong price NEVER grants the plan: acknowledged once, recorded as rejected', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const [label, override] of [['amount', { amount_total: 100 }], ['amount', { amount_total: 9990 }], ['currency', { currency: 'usd' }]]) {
        mocks.db = mockFirestore({ 'stores/st_1': DEFAULT_STORE });
        mocks.ga4.mockClear();
        const res = await deliver(premiumEvent(override));
        // No retry loop (Stripe would retry a non-2xx), and no plan.
        expect(res.statusCode, label).toBe(200);
        expect(res.body, label).toEqual({ ok: true, rejected: 'price_mismatch' });
        expect(storeDoc().plan, label).toBeUndefined();
        expect(mocks.db.docs.has('premium_store_purchases/owner-1'), label).toBe(false);
        const ledger = doc('premium_ledger/cs_premium_1');
        expect(ledger, label).toMatchObject({ status: 'rejected', rejectReason: 'price_mismatch' });
        expect(ledger.amountMinor, label).toBe(override.amount_total ?? PRICE_MINOR);
        expect(ledger.currency, label).toBe((override.currency ?? 'mxn').toUpperCase());
        // Burned: a redelivery cannot record it twice either.
        expect(mocks.db.docs.has('_idempotency/premium-evt_premium_1'), label).toBe(true);
        expect(mocks.ga4, label).not.toHaveBeenCalled();
      }
      expect(consoleError).toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('answers 400 on a bad signature before touching Firestore', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const raw = Buffer.from(JSON.stringify(premiumEvent()));
      const res = {
        statusCode: 0, headers: {}, setHeader() {}, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; }
      };
      await handler({ method: 'POST', ...signedRequest(raw, { secret: 'whsec_wrong' }), body: raw }, res);
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe('webhook_signature_invalid');
      expect(storeDoc().plan).toBeUndefined();
      expect(mocks.db.writes.transactions).toBe(0);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('exposes applyPremiumCheckoutEvent for direct transaction reuse', async () => {
    const result = await applyPremiumCheckoutEvent(mocks.db, premiumEvent());
    expect(result).toMatchObject({ handled: true, storeId: 'st_1' });
    expect(result.replay).toBeUndefined();
    // Non-premium event kinds answer handled:false (200 ignored).
    const ignored = await applyPremiumCheckoutEvent(mocks.db, { id: 'evt_x', type: 'payout.paid', data: { object: {} } });
    expect(ignored).toEqual({ handled: false });
  });
});
