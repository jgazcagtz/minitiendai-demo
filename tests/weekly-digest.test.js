// W6 — premium weekly digest: stats truth, premium gate, anti-spam marker,
// silent empty fallback, unsubscribe HMAC in the email shell, Telegram text
// that Telegram's HTML mode can actually parse, and a newest-first order scan.
// Firestore behaviour comes from the Timestamp-faithful model: markers and
// order dates are read back as Timestamp objects, like production.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

const mocks = vi.hoisted(() => ({
  db: null,
  sendEmail: vi.fn(async () => ({ ok: true })),
  sendTelegramMessage: vi.fn(async () => ({ ok: true })),
  auth: { getUser: vi.fn(async () => ({ email: 'owner@example.com' })) }
}));

vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: { serverTimestamp: () => 'server-ts', increment: (v) => ({ increment: v }) },
  getFirebaseAuth: () => mocks.auth,
  getFirestoreDb: () => mocks.db
}));
vi.mock('../api/lib/email-sender.js', () => ({
  emailProviderConfigured: vi.fn(() => true),
  sendEmail: (...args) => mocks.sendEmail(...args)
}));
vi.mock('../api/lib/telegram.js', () => ({
  sendTelegramMessage: (...args) => mocks.sendTelegramMessage(...args)
}));

const {
  DIGEST_MIN_SPACING_MS, DIGEST_ORDERS_SCAN_LIMIT, digestEligible, computeWeeklyDigestStats,
  buildWeeklyDigestEmail, sendWeeklyDigest, selectPremiumStores
} = await import('../api/lib/weekly-digest.js');

const MINUTE = 60_000;
const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-11-16T15:00:00.000Z'); // a Monday
const future = new Date(now + 200 * DAY).toISOString();
const WEEK_ORDER_TOTAL = 150;

function premiumStore(overrides = {}) {
  return { userId: 'owner-1', name: 'Mi Tienda', defaultLocale: 'es', currency: 'MXN',
    plan: 'premium', premiumUntil: future, ...overrides };
}

const weekOrder = (overrides = {}) => ({
  createdAt: new Date(now - 2 * DAY), status: 'pending', total: WEEK_ORDER_TOTAL, currency: 'MXN',
  items: [{ name: 'Cafe de olla', quantity: 2 }], ...overrides
});

function digestDb({ store = premiumStore(), orders = {}, reviews = {}, extra = {} } = {}) {
  const initial = { 'stores/st_1': store, ...extra };
  for (const [id, order] of Object.entries(orders)) initial[`orders/${id}`] = { storeId: 'st_1', ...order };
  for (const [id, review] of Object.entries(reviews)) initial[`stores/st_1/reviews/${id}`] = review;
  return mockFirestore(initial);
}

describe('weekly digest stats (revenue truth from orders)', () => {
  it('counts orders, revenue, completed, top product and new reviews inside the window', () => {
    const stats = computeWeeklyDigestStats({
      now,
      orders: [
        weekOrder(), weekOrder({ total: 300, status: 'completed' }),
        weekOrder({ status: 'cancelled', total: 999 }),
        { createdAt: new Date(now - 10 * DAY), status: 'pending', total: 500, items: [] }, // before the week
        { createdAt: new Date(now + DAY), status: 'pending', total: 700, items: [] } // after (clock skew)
      ],
      reviews: [{ createdAt: new Date(now - 1 * DAY) }, { createdAt: new Date(now - 20 * DAY) }]
    });
    expect(stats).toEqual({ orders: 2, revenue: WEEK_ORDER_TOTAL + 300, topProduct: 'Cafe de olla', completed: 1, reviews: 1, currency: 'MXN' });
  });

  it('reads order and review dates written as real Timestamps', () => {
    const stats = computeWeeklyDigestStats({
      now,
      orders: [weekOrder(), weekOrder({ createdAt: new Date(now - 10 * DAY) })],
      reviews: [{ createdAt: new Date(now - DAY) }]
    });
    const stored = digestDb({ orders: { a: weekOrder() }, reviews: { r: { createdAt: new Date(now - DAY) } } });
    const fromDb = computeWeeklyDigestStats({
      now,
      orders: [stored.docs.get('orders/a')],
      reviews: [stored.docs.get('stores/st_1/reviews/r')]
    });
    expect(stored.docs.get('orders/a').createdAt instanceof Date).toBe(false);
    expect(fromDb).toEqual(stats);
  });
});

describe('digest eligibility (premium + anti-spam marker)', () => {
  it('rejects free and expired-premium stores', () => {
    expect(digestEligible({ userId: 'u' }, now)).toBe(false);
    expect(digestEligible({ plan: 'premium', premiumUntil: '2026-01-01T00:00:00.000Z' }, now)).toBe(false);
  });

  it('accepts an active premium store without a marker', () => {
    expect(digestEligible(premiumStore(), now)).toBe(true);
  });

  it('blocks re-sends inside the window and allows after it — with the marker read back as a Timestamp', () => {
    const recent = new Date(now - 3 * DAY);
    const old = new Date(now - DIGEST_MIN_SPACING_MS - MINUTE);
    // What the sender wrote last time, as Firestore hands it back.
    const asStored = (date) => mockFirestore({ 'stores/st_1': { digest: { lastSentAt: date } } }).docs.get('stores/st_1').digest.lastSentAt;
    expect(digestEligible({ ...premiumStore(), digest: { lastSentAt: asStored(recent) } }, now)).toBe(false);
    expect(digestEligible({ ...premiumStore(), digest: { lastSentAt: asStored(old) } }, now)).toBe(true);
  });
});

describe('email build', () => {
  it('renders the unsubscribe HMAC footer and honest stats rows', () => {
    const unsubscribeUrl = 'https://minitiendai.com/api/owner/unsubscribe?s=st_1&t=hmac&lang=es';
    const { subject, html } = buildWeeklyDigestEmail({
      storeName: 'Mi Tienda', stats: computeWeeklyDigestStats({ now, orders: [weekOrder()], reviews: [] }), unsubscribeUrl
    });
    expect(subject).toBe('Tu semana en Mi Tienda');
    expect(html).toContain(unsubscribeUrl);
    expect(html).toContain('1 pedido nuevo');
    expect(html).toContain('Producto estrella');
    expect(html).toContain('Abrir mi panel');
  });

  it('speaks the store language, money formatting included', () => {
    const stats = computeWeeklyDigestStats({ now, orders: [weekOrder({ currency: 'BRL' })], reviews: [] });
    const pt = buildWeeklyDigestEmail({ storeName: 'Loja', stats, locale: 'pt' });
    expect(pt.subject).toBe('Sua semana na Loja');
    expect(pt.html).toContain('Abrir meu painel');
    expect(pt.html).toContain('Produto destaque');
    const en = buildWeeklyDigestEmail({ storeName: 'Shop', stats, locale: 'en' });
    expect(en.subject).toBe('Your week at Shop');
    expect(en.html).toContain('Open my dashboard');
    // Not forced through the Mexican locale: BRL formats with R$.
    expect(en.html).toMatch(/R\$/);
    expect(en.html).not.toMatch(/MXN/);
  });

  it('never lets a store name break the email header or the HTML', () => {
    const stats = computeWeeklyDigestStats({ now, orders: [{ ...weekOrder(), items: [{ name: '<script>alert(1)</script>', quantity: 1 }] }], reviews: [] });
    const { subject, html } = buildWeeklyDigestEmail({
      storeName: 'Mi\nTienda\r\nBcc: victim@example.com' + 'x'.repeat(300), stats
    });
    // The injection vector is the line break that would start a new header:
    // it is collapsed, and the subject stays a single bounded line.
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject.length).toBeLessThan(150);
    expect(subject.startsWith('Tu semana en Mi Tienda Bcc: victim@example.com')).toBe(true);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('falls back when the store name is empty', () => {
    const stats = computeWeeklyDigestStats({ now, orders: [weekOrder()], reviews: [] });
    expect(buildWeeklyDigestEmail({ storeName: '  ', stats }).subject).toBe('Tu semana en tu negocio');
    expect(buildWeeklyDigestEmail({ storeName: '  ', stats, locale: 'en' }).subject).toBe('Your week at your business');
  });
});

describe('digest send', () => {
  beforeEach(() => {
    mocks.sendEmail.mockClear();
    mocks.sendTelegramMessage.mockClear();
    mocks.sendTelegramMessage.mockResolvedValue({ ok: true });
    mocks.auth.getUser.mockClear();
    mocks.auth.getUser.mockResolvedValue({ email: 'owner@example.com' });
    vi.stubEnv('CRON_SECRET', 'cron-secret-placeholder');
    vi.stubEnv('OWNER_EMAIL_SECRET', 'owner-unsubscribe-placeholder');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends email + telegram for a premium store with data and marks the anti-spam window', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token-placeholder');
    mocks.db = digestDb({ store: premiumStore({ telegramChatId: '12345' }),
      orders: { o1: weekOrder() }, reviews: { r1: { createdAt: new Date(now - DAY) } } });
    const result = await sendWeeklyDigest(mocks.db, premiumStore({ telegramChatId: '12345' }), { storeId: 'st_1', now });
    expect(result.sent).toBe(true);
    expect(result.results).toEqual({ email: 'sent', telegram: 'sent' });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledTimes(1);
    // Unsubscribe HMAC footer + HTML-mode-safe Telegram text.
    expect(mocks.sendEmail.mock.calls[0][0].html).toContain('/api/owner/unsubscribe?s=st_1&');
    expect(mocks.sendTelegramMessage.mock.calls[0][0]).toMatchObject({ botToken: 'token-placeholder', chatId: '12345' });
    expect(mocks.sendTelegramMessage.mock.calls[0][0].text).toContain('resumen semanal: 1 pedidos');
    // The marker is what the next eligibility check reads back.
    expect(mocks.db.docs.get('stores/st_1').digest.lastSentAt.toMillis()).toBe(now);
  });

  it('writes Telegram text its HTML mode accepts, in every language (no &#39;, no raw <)', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token-placeholder');
    for (const [defaultLocale, expected] of [['es', /resumen semanal/], ['en', /weekly summary/], ['pt', /resumo semanal/]]) {
      mocks.sendTelegramMessage.mockClear();
      const store = premiumStore({ name: "Tacos El Güero's <b>\"fiesta\"</b>", defaultLocale, telegramChatId: '12345' });
      mocks.db = digestDb({ store, orders: { o1: weekOrder({ items: [{ name: 'Café & leche <3', quantity: 1 }] }) } });
      await sendWeeklyDigest(mocks.db, store, { storeId: 'st_1', now });
      const text = mocks.sendTelegramMessage.mock.calls[0][0].text;
      expect(text).toMatch(expected);
      // Telegram HTML entities are exactly &amp; &lt; &gt; &quot; — anything else
      // fails to parse. The apostrophe stays plain; quotes need no entity.
      expect(text).toContain("Tacos El Güero's &lt;b&gt;\"fiesta\"&lt;/b&gt;");
      expect(text).toContain('Café &amp; leche &lt;3');
      for (const entity of text.match(/&[a-zA-Z#0-9]+;/g) || []) {
        expect(['&amp;', '&lt;', '&gt;', '&quot;']).toContain(entity);
      }
    }
  });

  it('stays silent when the week had no orders and no reviews', async () => {
    mocks.db = digestDb();
    const result = await sendWeeklyDigest(mocks.db, premiumStore(), { storeId: 'st_1', now });
    expect(result).toEqual({ sent: false, reason: 'no_data' });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    // No marker is written either — an empty week does not burn the window.
    expect(mocks.db.docs.get('stores/st_1').digest).toBeUndefined();
  });

  it('records the anti-spam marker even when no channel could send', async () => {
    mocks.auth.getUser.mockResolvedValue({ email: '' });
    const store = premiumStore();
    mocks.db = digestDb({ store, orders: { o1: weekOrder() } });
    const result = await sendWeeklyDigest(mocks.db, store, { storeId: 'st_1', now });
    expect(result).toEqual({ sent: false, results: { email: 'skipped', telegram: 'skipped' }, stats: result.stats });
    // The marker still lands: a re-run cannot spam the merchant.
    expect(mocks.db.docs.get('stores/st_1').digest.lastSentAt.toMillis()).toBe(now);
  });

  it('refuses non-premium stores before any read or send', async () => {
    const store = { userId: 'owner-1', name: 'Free', email: 'o@x.com' };
    mocks.db = digestDb({ store, orders: { o1: weekOrder() } });
    expect(await sendWeeklyDigest(mocks.db, store, { storeId: 'st_1', now })).toEqual({ sent: false, reason: 'not_eligible' });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.auth.getUser).not.toHaveBeenCalled();
  });

  it('records a failed Telegram delivery instead of reporting success', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'token-placeholder');
    mocks.sendTelegramMessage.mockResolvedValue({ ok: false, description: "Bad Request: can't parse entities" });
    const store = premiumStore({ telegramChatId: '12345' });
    mocks.db = digestDb({ store, orders: { o1: weekOrder() } });
    const result = await sendWeeklyDigest(mocks.db, store, { storeId: 'st_1', now });
    expect(result.results.telegram).toBe('failed');
    expect([...mocks.db.docs.values()].some((doc) => doc?.kind === 'weekly_digest' && String(doc.error).includes("can't parse entities"))).toBe(true);
  });

  it('scans the store\'s NEWEST orders: a store with more lifetime orders than the scan limit still gets its week', async () => {
    // 550 old orders whose ids sort BEFORE the week's orders. Ordered by id
    // (Firestore's default) the scan would return only old ones → "no data".
    const orders = {};
    for (let index = 0; index < DIGEST_ORDERS_SCAN_LIMIT + 50; index++) {
      orders[`a${String(index).padStart(4, '0')}`] = weekOrder({ createdAt: new Date(now - (30 + index % 200) * DAY), total: 1 });
    }
    for (let index = 0; index < 3; index++) orders[`z${index}`] = weekOrder();
    mocks.db = digestDb({ orders });
    const result = await sendWeeklyDigest(mocks.db, premiumStore(), { storeId: 'st_1', now });
    expect(result.stats.orders).toBe(3);
    expect(result.stats.revenue).toBe(3 * WEEK_ORDER_TOTAL);
  });
});

describe('premium store listing for the Monday run', () => {
  it('pages through EVERY premium store — never the same first page forever', async () => {
    const initial = {};
    for (let index = 0; index < 250; index++) {
      initial[`stores/p${String(index).padStart(4, '0')}`] = premiumStore({ name: `P${index}` });
    }
    // Free stores and stores with another plan value never enter the listing.
    initial['stores/free1'] = { userId: 'u', name: 'Free' };
    initial['stores/old'] = { userId: 'u', plan: 'pilot' };
    const db = mockFirestore(initial);
    const stores = await selectPremiumStores(db);
    expect(stores).toHaveLength(250);
    expect(new Set(stores.map((store) => store.id)).size).toBe(250);
    expect(stores.every((store) => store.plan === 'premium')).toBe(true);
    // Id order, so a cursor can continue where a run stopped.
    expect(stores[0].id).toBe('p0000');
    expect(stores.at(-1).id).toBe('p0249');
  });

  it('honors the limit and continues after a cursor document', async () => {
    const initial = {};
    for (let index = 0; index < 30; index++) initial[`stores/s${String(index).padStart(2, '0')}`] = premiumStore();
    const db = mockFirestore(initial);
    expect(await selectPremiumStores(db, { limit: 12 })).toHaveLength(12);
    const query = db.collection('stores').where('plan', '==', 'premium').orderBy('__name__', 'asc').limit(10);
    const firstPage = await query.get();
    const secondPage = await query.startAfter(firstPage.docs.at(-1)).get();
    expect(firstPage.docs.at(-1).id).toBe('s09');
    expect(secondPage.docs[0].id).toBe('s10');
    expect(secondPage.docs).toHaveLength(10);
  });
});
