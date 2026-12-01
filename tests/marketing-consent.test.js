// W10 — the marketing opt-in at checkout, end to end and premium-only.
//
// The free tier stays exactly as it was: the checkbox is hidden in the markup,
// only the server's public-store flag reveals it, and create-order records a
// consent only where the buyer could actually have given one. A store that
// never showed the checkbox can never end up with a "consented" buyer.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

const mocks = vi.hoisted(() => ({ db: null }));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    FieldValue: {
      increment: (value) => ({ increment: value }),
      serverTimestamp: () => 'server-ts',
      arrayUnion: (...values) => ({ union: values })
    },
    getFirestoreDb: () => mocks.db
  });
});
vi.mock('../api/lib/order-notifications.js', () => ({ sendOrderNotifications: vi.fn(async () => undefined) }));
vi.mock('../api/lib/ai-providers.js', () => ({ streamChat: vi.fn(), callChat: vi.fn() }));

const { sanitizeStorefrontStore } = await import('../api/lib/storefront-dto.js');
const { createOrderInProcess } = await import('../api/lib/agent-runtime.js');

const DAY = 24 * 60 * 60 * 1000;
const PRODUCT = { storeId: 'st_1', ownerId: 'owner-1', name: 'Taco de suadero', price: 25, stock: 40, available: true, variants: [] };

function store(overrides = {}) {
  return {
    userId: 'owner-1', name: 'Tacos El Güero', defaultLocale: 'es', storeType: 'store', currency: 'MXN',
    phone: '+525500000000', publicationStatus: 'published', ...overrides
  };
}
const premium = (overrides = {}) => store({ plan: 'premium', premiumUntil: new Date(Date.now() + 200 * DAY).toISOString(), ...overrides });

function orderDb(storeData) {
  return mockFirestore({
    'stores/st_1': storeData,
    'products/prod-1': PRODUCT,
    'categories/cat-1': { storeId: 'st_1', name: 'Tacos' }
  });
}

const place = (overrides = {}) => createOrderInProcess({
  storeId: 'st_1', items: [{ id: 'prod-1', quantity: 2 }], paymentMethod: 'whatsapp', deliveryType: 'pickup',
  customerName: 'Ana', customerPhone: '5512345678', customerEmail: 'ana@example.com',
  idempotencyKey: 'consent-1', ...overrides
});
const orderDoc = (db) => [...db.docs.values()].find((doc) => doc?.storeId === 'st_1' && doc?.items);
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

beforeEach(() => {
  vi.stubEnv('PAYMENT_MODE', 'live');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('public storefront flag', () => {
  it('ships marketingOptIn (with hideBranding) for an active premium store only, and never the plan fields', () => {
    const active = sanitizeStorefrontStore('st_1', premium());
    expect(active).toMatchObject({ hideBranding: true, marketingOptIn: true });
    // W0 contract: a plan with no expiry window is premium for life.
    expect(sanitizeStorefrontStore('st_1', premium({ premiumUntil: null }))).toMatchObject({ marketingOptIn: true });
    for (const [label, data] of Object.entries({
      free: store(),
      lapsed: premium({ premiumUntil: '2026-01-01T00:00:00.000Z' }),
      'unreadable expiry': premium({ premiumUntil: 'garbage' }),
      'unknown plan': store({ plan: 'pro' })
    })) {
      const dto = sanitizeStorefrontStore('st_1', data);
      expect(dto.hideBranding, label).toBeUndefined();
      expect(dto.marketingOptIn, label).toBeUndefined();
    }
    for (const dto of [active, sanitizeStorefrontStore('st_1', store())]) {
      expect(dto).not.toHaveProperty('plan');
      expect(dto).not.toHaveProperty('premiumUntil');
      expect(dto).not.toHaveProperty('premiumSource');
    }
  });
});

describe('create-order records a consent only where the checkbox exists', () => {
  it('premium store: the explicit opt-in lands on the order', async () => {
    mocks.db = orderDb(premium());
    expect((await place({ marketingConsent: true })).ok).toBe(true);
    expect(orderDoc(mocks.db).marketingConsent).toBe(true);
  });

  it('free store: the same request stores the order and no consent at all', async () => {
    mocks.db = orderDb(store());
    expect((await place({ marketingConsent: true })).ok).toBe(true);
    expect(orderDoc(mocks.db)).not.toHaveProperty('marketingConsent');
  });

  it('premium store: only the literal true, and only with an email', async () => {
    for (const overrides of [
      { marketingConsent: false }, { marketingConsent: 'true' }, { marketingConsent: 1 }, {},
      { marketingConsent: true, customerEmail: undefined }, { marketingConsent: true, customerEmail: '   ' }
    ]) {
      mocks.db = orderDb(premium());
      const result = await place(overrides);
      expect(result.ok, JSON.stringify(overrides)).toBe(true);
      const doc = orderDoc(mocks.db);
      expect(doc, JSON.stringify(overrides)).not.toHaveProperty('marketingConsent');
      expect(doc, JSON.stringify(overrides)).not.toHaveProperty('marketingConsent', false);
    }
  });
});

describe('checkout markup and payload (free stores see no checkbox)', () => {
  it('the consent row ships hidden and only the server flag reveals it', () => {
    const html = source('store.html');
    const row = /<label[^>]*id="marketing-consent-row"[^>]*>/.exec(html);
    expect(row, 'consent row').not.toBeNull();
    expect(row[0]).toMatch(/\shidden[\s>]/);
    expect(row[0]).not.toMatch(/display\s*:\s*flex/);
    expect(html).toMatch(/data-store-i18n="marketingConsent"/);
    const storeJs = source('js/store.js');
    expect(storeJs).toMatch(/payload\.store\?\.marketingOptIn === true[\s\S]{0,260}getElementById\('marketing-consent-row'\)/);
    // Nothing else in the storefront reveals the row.
    expect(storeJs.match(/marketing-consent-row/g)).toHaveLength(1);
  });

  it('the cart sends the flag only when the buyer ticked it, with an email', () => {
    expect(source('js/cart.js')).toMatch(
      /getElementById\('marketing-consent'\)\?\.checked === true && customerInfo\.email\s*\?\s*\{ marketingConsent: true \} : \{\}/
    );
  });

  it('the label exists in all three storefront languages', () => {
    const i18n = source('js/store-i18n.js');
    const labels = [...i18n.matchAll(/marketingConsent:\s*'([^']+)'/g)].map((match) => match[1]);
    expect(labels).toHaveLength(3);
    expect(new Set(labels).size).toBe(3);
    for (const label of labels) expect(label).toMatch(/\(opcional\)|\(optional\)/);
  });
});
