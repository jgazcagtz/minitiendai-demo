import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPublicationReadiness, publishStore } from '../api/stores/publish.js';
import { paymentDb } from './helpers/payment-db.js';

const owner = { uid: 'owner' };
const account = { id: 'acct_fixture', type: 'standard', country: 'MX', default_currency: 'mxn',
  charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active' } };

function fixture(store = {}, connection = {}) {
  const db = paymentDb({
    'stores/store': { userId: 'owner', name: 'Shop', description: 'Local grocery', currency: 'MXN', publicationStatus: 'draft', ...store },
    'products/product': { storeId: 'store', name: 'Rice', price: 100, stock: 2 },
    'paymentConnections/store_stripe': { storeId: 'store', ownerId: 'owner', provider: 'stripe', mode: 'test',
      accountId: 'acct_fixture', country: 'MX', currency: 'MXN', status: 'ready', enabled: true,
      agreementVersion: '2026-09-12-v1', agreementAcceptedAt: new Date('2026-09-12'),
      connectionVersionId: 'a'.repeat(64), credentials: { data: 'PRIVATE_ENCRYPTED_FIXTURE' }, ...connection }
  });
  const transaction = db.runTransaction.bind(db);
  db.runTransaction = work => transaction(tx => work({ ...tx, get: target => target.get() }));
  return db;
}

beforeEach(() => {
  vi.stubEnv('PAYMENT_MODE', 'test');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://sandbox.minitiendai.com');
  vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'store');
  vi.stubEnv('PAYMENT_CREDENTIAL_KEY', Buffer.alloc(32, 7).toString('base64'));
  vi.stubEnv('PAYMENT_STRIPE_ENABLED', 'true');
  vi.stubEnv('PAYMENT_STRIPE_ONBOARDING_ENABLED', 'true');
  vi.stubEnv('PAYMENT_STRIPE_SECRET_KEY', 'sk_test_fixture');
  vi.stubEnv('PAYMENT_STRIPE_CLIENT_ID', 'ca_fixture');
  vi.stubEnv('PAYMENT_STRIPE_WEBHOOK_SECRET', 'wh_fixture');
  vi.stubEnv('PAYMENT_MERCADOPAGO_ENABLED', 'false');
  vi.stubEnv('PAYMENT_PAYPAL_ENABLED', 'false');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(account))));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('publication with verified integrated payments', () => {
  it('verifies a draft without a manual channel and exposes only readiness booleans', async () => {
    const db = fixture();
    expect(await getPublicationReadiness(db, owner, 'store')).toEqual({
      storeId: 'store', ready: true, integratedPaymentsReady: true,
      aiReview: { required: false, factsConfirmed: false, reasons: [] }
    });
    expect(db.docs.get('stores/store').publicationStatus).toBe('draft');
    expect(await publishStore(db, owner, 'store', true)).toMatchObject({ publicationStatus: 'published', changed: true });
    expect(fetch.mock.calls.every(([, options]) => !options.method || options.method === 'GET')).toBe(true);
    expect(fetch.mock.calls.every(([url]) => url.endsWith('/v1/accounts/acct_fixture'))).toBe(true);
  });

  it.each([
    ['onboarding without checkout', () => vi.stubEnv('PAYMENT_STRIPE_ENABLED', 'false')],
    ['store outside pilot', () => vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'another-store')],
    ['missing provider configuration', () => vi.stubEnv('PAYMENT_STRIPE_WEBHOOK_SECRET', '')]
  ])('rejects %s', async (_label, setup) => {
    setup();
    const db = fixture();
    expect(await getPublicationReadiness(db, owner, 'store')).toMatchObject({ ready: false, integratedPaymentsReady: false });
    await expect(publishStore(db, owner, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong owner', { ownerId: 'other' }], ['disconnected', { status: 'disconnected', enabled: false }],
    ['disabled authorization', { disabledAt: new Date() }], ['revoked consent', { statusReason: 'payment_consent_revoked' }],
    ['old agreement', { agreementVersion: 'old' }], ['missing agreement acceptance', { agreementAcceptedAt: null }],
    ['wrong payment mode', { mode: 'live' }]
  ])('rejects %s connections', async (_label, connection) => {
    const db = fixture({}, connection);
    await expect(publishStore(db, owner, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
    expect(db.docs.get('stores/store').publicationStatus).toBe('draft');
  });

  it('rejects unavailable provider truth even when the stored account claims ready', async () => {
    fetch.mockResolvedValue(new Response(JSON.stringify({ ...account, charges_enabled: false })));
    await expect(publishStore(fixture(), owner, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
  });

  it.each([
    ['disconnect', { status: 'disconnected', enabled: false }],
    ['new authorization', { connectionVersionId: 'b'.repeat(64) }],
    ['changed agreement', { agreementAcceptedAt: null }]
  ])('rejects a %s while provider verification is in flight', async (_label, patch) => {
    const db = fixture();
    fetch.mockImplementation(async () => {
      db.docs.set('paymentConnections/store_stripe', { ...db.docs.get('paymentConnections/store_stripe'), ...patch });
      return new Response(JSON.stringify(account));
    });
    await expect(publishStore(db, owner, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
  });

  it('requires MXN for an integrated-only store and refuses client payment claims', async () => {
    const db = fixture({ currency: 'USD', integratedPaymentsReady: true, paymentProviders: ['stripe'] });
    await expect(publishStore(db, owner, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves manual publication and unpublication through a provider outage', async () => {
    fetch.mockRejectedValue(new Error('provider unavailable'));
    const manual = fixture({ phone: '5215551234567' });
    expect((await publishStore(manual, owner, 'store', true)).publicationStatus).toBe('published');
    const integrated = fixture({ publicationStatus: 'published' });
    expect((await publishStore(integrated, owner, 'store', false)).publicationStatus).toBe('draft');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('denies cross-owner readiness before asking the provider', async () => {
    await expect(getPublicationReadiness(fixture(), { uid: 'stranger' }, 'store')).rejects.toMatchObject({ status: 403 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('still requires products and identity when integrated checkout is verified', async () => {
    const db = fixture({ description: '' });
    expect(await getPublicationReadiness(db, owner, 'store')).toMatchObject({ ready: false, integratedPaymentsReady: true });
    db.docs.set('stores/store', { ...db.docs.get('stores/store'), description: 'Local grocery' });
    db.docs.set('products/product', { ...db.docs.get('products/product'), stock: 0 });
    await expect(publishStore(db, owner, 'store', true)).rejects.toMatchObject({ code: 'publish_readiness_incomplete' });
  });
});
