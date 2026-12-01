import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { getPaymentConfig, requirePaymentAvailability, requirePaymentOnboardingAvailability, encryptCredentials, decryptCredentials, connectionId } from '../api/lib/payment-config.js';
import { beginProviderConnection, completeProviderConnection, createProviderCheckout, getProviderPayment, getProviderAccessToken, loadReadyConnection,
  loadLedgerConnection, refreshProviderConnection, refundProviderPayment, paymentConnectionVersionId } from '../api/lib/payment-providers.js';
import callbackHandler, { consumeConnectionState } from '../api/payments/callback.js';
import connectHandler, { paymentRouteError } from '../api/payments/connect.js';
import connectionsHandler from '../api/payments/connections.js';
import { getFirestoreDb, getFirebaseAuth } from '../api/lib/firebase-admin.js';

vi.mock('../api/lib/firebase-admin.js', () => ({
  getFirestoreDb: vi.fn(), getFirebaseAuth: vi.fn(), getFirebaseApp: vi.fn(), probeFirebase: vi.fn(), FieldValue: {}
}));

function database(seed = {}) {
  const docs = new Map(Object.entries(seed));
  const snapshot = (path) => ({ exists: docs.has(path), data: () => structuredClone(docs.get(path)) });
  const ref = (path) => ({ path, id: path.split('/').at(-1), get: async () => snapshot(path),
    create: async (value) => { if (docs.has(path)) throw new Error('exists'); docs.set(path, structuredClone(value)); },
    update: async (value) => docs.set(path, { ...docs.get(path), ...structuredClone(value) }) });
  const db = { collection: (name) => ({ doc: (value) => ref(`${name}/${value}`) }),
    runTransaction: async (callback) => callback({ get: async (value) => snapshot(value.path),
      set: (value, data) => docs.set(value.path, structuredClone(data)),
      update: (value, data) => docs.set(value.path, { ...docs.get(value.path), ...structuredClone(data) }) }) };
  return { db, docs };
}

function enable(provider = 'stripe') {
  const prefix = `PAYMENT_${provider.toUpperCase()}`;
  vi.stubEnv('PAYMENT_MODE', 'test');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://www.minitiendai.com');
  vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'store1');
  vi.stubEnv('PAYMENT_CREDENTIAL_KEY', Buffer.alloc(32, 7).toString('base64'));
  vi.stubEnv(`${prefix}_ENABLED`, 'true');
  vi.stubEnv(`${prefix}_ONBOARDING_ENABLED`, 'true');
  vi.stubEnv(`${prefix}_SECRET_KEY`, 'sk_test_fixture');
  vi.stubEnv(`${prefix}_CLIENT_ID`, 'client_fixture');
  vi.stubEnv(`${prefix}_CLIENT_SECRET`, 'secret_fixture');
  vi.stubEnv(`${prefix}_PARTNER_ID`, 'partner_fixture');
  vi.stubEnv(`${prefix}_BN_CODE`, 'BN_fixture');
  vi.stubEnv(`${prefix}_WEBHOOK_SECRET`, 'wh_fixture');
  vi.stubEnv(`${prefix}_WEBHOOK_ID`, 'WH_fixture');
}

function connection(provider = 'stripe', extra = {}) {
  const result = { storeId: 'store1', ownerId: 'seller1', provider, mode: 'test', accountId: provider === 'mercadopago' ? '123' : 'acct_seller',
    country: 'MX', currency: 'MXN', status: 'ready', enabled: true, agreementVersion: '2026-09-12-v1', agreementAcceptedAt: new Date(), ...extra };
  result.credentials = encryptCredentials({ accessToken: 'seller_token', refreshToken: 'refresh_token', expiresAt: Date.now() + 86_400_000 }, connectionId(result.storeId, provider));
  return result;
}

function checkout(provider = 'stripe', extra = {}) {
  return { provider, connection: connection(provider), orderId: 'order1', paymentId: 'order1', idempotencyKey: 'session_order1',
    successUrl: 'https://www.minitiendai.com/payment-return.html?order=order1', cancelUrl: 'https://www.minitiendai.com/payment-return.html?order=order1&cancel=1',
    order: { amountMinor: 12500, feeMinor: 100, currency: 'MXN', expiresAt: Date.now() + 35 * 60_000 }, ...extra };
}

function queue(...responses) {
  const mock = vi.fn();
  for (const item of responses) mock.mockResolvedValueOnce(new Response(JSON.stringify(item), { status: 200 }));
  vi.stubGlobal('fetch', mock);
  return mock;
}

function enableMpCheckout() {
  enable('mercadopago'); vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', '123');
}
const mpTestProfile = () => ({ id: 123, tags: ['test_user'], country_id: 'MX', site_id: 'MLM',
  status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } } });

function http(method, body = {}, headers = {}) {
  const req = { method, body, url: '/api/payments/connections?storeId=store1', headers: { authorization: 'Bearer fixture', 'x-requested-with': 'XMLHttpRequest', ...headers } };
  const res = { headers: {}, statusCode: 200, setHeader(key, value) { this.headers[key] = value; }, getHeader(key) { return this.headers[key]; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; }, end() { return this; } };
  return { req, res };
}

beforeEach(() => { vi.clearAllMocks(); getFirebaseAuth.mockReturnValue({ verifyIdToken: vi.fn().mockResolvedValue({ uid: 'seller1' }) }); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('payment configuration and credential boundaries', () => {
  it.each(['stripe', 'mercadopago', 'paypal'])('keeps %s onboarding separately opt-in and checkout pilot-gated', provider => {
    enable(provider);
    const prefix = `PAYMENT_${provider.toUpperCase()}`;
    vi.stubEnv(`${prefix}_ONBOARDING_ENABLED`, '');
    expect(getPaymentConfig(provider).onboardingAvailable).toBe(false);
    expect(getPaymentConfig(provider).available).toBe(true);
    vi.stubEnv(`${prefix}_ONBOARDING_ENABLED`, 'true');
    vi.stubEnv(`${prefix}_ENABLED`, 'false');
    vi.stubEnv('PAYMENT_PILOT_STORE_IDS', '');
    const config = getPaymentConfig(provider);
    expect(config.onboardingAvailable).toBe(true);
    expect(() => requirePaymentOnboardingAvailability(config)).not.toThrow();
    expect(() => requirePaymentAvailability(config, 'any_store')).toThrow();
    vi.stubEnv(`${prefix}_ENABLED`, 'true');
    expect(getPaymentConfig(provider).reason).toBe('payment_pilot_required');
    expect(getPaymentConfig(provider).onboardingAvailable).toBe(true);
    vi.stubEnv(`${prefix}_CLIENT_ID`, '');
    expect(getPaymentConfig(provider).onboardingReason).toBe('provider_credentials_unconfigured');
  });

  it('requires live approval and correctly scoped credentials before public onboarding', () => {
    enable(); vi.stubEnv('PAYMENT_MODE', 'live'); vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('PAYMENT_STRIPE_ENABLED', 'false'); vi.stubEnv('PAYMENT_PILOT_STORE_IDS', '');
    expect(getPaymentConfig('stripe').onboardingReason).toBe('provider_approval_required');
    vi.stubEnv('PAYMENT_STRIPE_LIVE_APPROVED', 'true');
    expect(getPaymentConfig('stripe').onboardingReason).toBe('provider_credentials_unconfigured');
    vi.stubEnv('PAYMENT_STRIPE_SECRET_KEY', 'sk_live_fixture');
    expect(getPaymentConfig('stripe')).toMatchObject({ onboardingAvailable: true, available: false });
    vi.stubEnv('PAYMENT_MODE', 'test');
    expect(getPaymentConfig('stripe').onboardingReason).toBe('test_payments_forbidden_in_production');
  });

  it('defaults every provider off, including an invalid mode', () => {
    for (const provider of ['stripe', 'mercadopago', 'paypal']) {
      vi.stubEnv(`PAYMENT_${provider.toUpperCase()}_ENABLED`, 'false');
      expect(getPaymentConfig(provider).available).toBe(false);
    }
    enable(); vi.stubEnv('PAYMENT_MODE', 'arbitrary');
    expect(getPaymentConfig('stripe').reason).toBe('invalid_payment_mode');
  });

  it('requires approval and store allowlisting for live; forbids sandbox in production', () => {
    enable(); vi.stubEnv('VERCEL_ENV', 'production');
    expect(getPaymentConfig('stripe').reason).toBe('test_payments_forbidden_in_production');
    vi.stubEnv('PAYMENT_MODE', 'live');
    expect(getPaymentConfig('stripe').reason).toBe('provider_approval_required');
    vi.stubEnv('PAYMENT_STRIPE_LIVE_APPROVED', 'true');
    vi.stubEnv('PAYMENT_STRIPE_SECRET_KEY', 'rk_live_fixture');
    expect(getPaymentConfig('stripe').available).toBe(true);
    expect(() => requirePaymentAvailability(getPaymentConfig('stripe'), 'otherStore')).toThrow(/pilot/);
    vi.stubEnv('PAYMENT_MODE', 'test'); vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('PAYMENT_PILOT_STORE_IDS', '');
    vi.stubEnv('PAYMENT_STRIPE_SECRET_KEY', 'rk_test_fixture');
    expect(getPaymentConfig('stripe').reason).toBe('payment_pilot_required');
  });

  it('uses mode-specific credentials for historical reconciliation', () => {
    enable(); vi.stubEnv('PAYMENT_MODE', 'live'); vi.stubEnv('PAYMENT_STRIPE_TEST_SECRET_KEY', 'sk_test_archived');
    expect(getPaymentConfig('stripe', 'test').secretKey).toBe('sk_test_archived');
    expect(getPaymentConfig('stripe', 'live').secretKey).toBe('sk_test_fixture');
  });

  it('authenticates encryption context, ciphertext and key without exposing plaintext', () => {
    enable();
    const secret = { accessToken: 'sensitive_value', refreshToken: 'refresh_secret' };
    const envelope = encryptCredentials(secret, 'store1_stripe');
    expect(JSON.stringify(envelope)).not.toContain('sensitive_value');
    expect(decryptCredentials(envelope, 'store1_stripe')).toEqual(secret);
    expect(() => decryptCredentials(envelope, 'other_store')).toThrow(/Reconnect/);
    expect(() => decryptCredentials({ ...envelope, data: Buffer.from('tampered').toString('base64') })).toThrow(/Reconnect/);
    vi.stubEnv('PAYMENT_CREDENTIAL_KEY', Buffer.alloc(32, 8).toString('base64'));
    expect(() => decryptCredentials(envelope)).toThrow(/Reconnect/);
  });

  it('never exposes unexpected database or network error bodies', () => {
    const { res } = http('GET');
    paymentRouteError(res, Object.assign(new Error('internal credential sensitive_value'), { code: 13 }));
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('sensitive_value');
    expect(res.body.error.code).toBe('payment_unavailable');
  });
});

describe('connection authorization and account history', () => {
  it('authorizes a nonpilot seller on the sandbox callback without making checkout available', async () => {
    enable(); vi.stubEnv('PAYMENT_STRIPE_ENABLED', 'false'); vi.stubEnv('PAYMENT_PILOT_STORE_IDS', '');
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://sandbox.minitiendai.com');
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' } }); getFirestoreDb.mockReturnValue(db);
    const begin = http('POST', { provider: 'stripe', storeId: 'store1', country: 'MX', acceptAgreement: true });
    await connectHandler(begin.req, begin.res);
    expect(begin.res.statusCode).toBe(200);
    const authorization = new URL(begin.res.body.url);
    expect(authorization.searchParams.get('redirect_uri')).toBe('https://sandbox.minitiendai.com/api/payments/callback');
    expect(authorization.searchParams.get('scope')).toBe('read_write');
    const finish = http('GET', {}, { cookie: begin.res.headers['Set-Cookie'].split(';')[0] });
    finish.req.url = `/api/payments/callback?state=${authorization.searchParams.get('state')}&code=approved`;
    queue({ livemode: false, scope: 'read_write', stripe_user_id: 'acct_seller' },
      { id: 'acct_seller', type: 'standard', country: 'MX', default_currency: 'mxn', charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active' } });
    await callbackHandler(finish.req, finish.res);
    expect(finish.res.statusCode).toBe(303);
    expect(finish.res.headers.Location).toContain('https://sandbox.minitiendai.com/dashboard.html?');
    expect(docs.get('paymentConnections/store1_stripe')).toMatchObject({ status: 'ready', enabled: true });
    await expect(loadReadyConnection(db, 'store1', 'stripe', 'seller1')).rejects.toMatchObject({ code: 'provider_disabled' });
    expect([...docs.keys()].some(path => path.startsWith('paymentLedger/'))).toBe(false);
  });

  it.each(['stripe', 'mercadopago', 'paypal'])('refreshes incomplete %s authorization while checkout remains disabled', async provider => {
    enable(provider); vi.stubEnv(`PAYMENT_${provider.toUpperCase()}_ENABLED`, 'false'); vi.stubEnv('PAYMENT_PILOT_STORE_IDS', '');
    const saved = connection(provider, { status: 'requirements_due', enabled: false });
    saved.connectionVersionId = paymentConnectionVersionId(saved);
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' },
      [`paymentConnections/store1_${provider}`]: saved, [`paymentConnectionVersions/${saved.connectionVersionId}`]: saved });
    getFirestoreDb.mockReturnValue(db);
    if (provider === 'paypal') queue({ access_token: 'platform_token' }, {
      merchant_id: 'acct_seller', country: 'MX', primary_currency: 'MXN', payments_receivable: true, primary_email_confirmed: true,
      products: [{ name: 'EXPRESS_CHECKOUT', status: 'ACTIVE' }],
      oauth_integrations: [{ oauth_third_party: [{ partner_client_id: 'client_fixture', scopes: ['PAYMENT', 'REFUND', 'PARTNER_FEE', 'READ_SELLER_DISPUTE'] }] }]
    });
    else queue(provider === 'stripe'
      ? { id: 'acct_seller', type: 'standard', country: 'MX', default_currency: 'mxn', charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active' } }
      : { id: 123, site_id: 'MLM', status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } } });
    // The versioned fixture must use the same authenticated encryption context.
    const credentials = decryptCredentials(saved.credentials, connectionId('store1', provider));
    saved.credentials = encryptCredentials(credentials, `connection:${saved.connectionVersionId}`);
    docs.set(`paymentConnections/store1_${provider}`, saved); docs.set(`paymentConnectionVersions/${saved.connectionVersionId}`, saved);
    // Audit A4: provider verification on GET is opt-in via ?refresh=1.
    const get = http('GET'); get.req.url = '/api/payments/connections?storeId=store1&refresh=1'; await connectionsHandler(get.req, get.res);
    expect(get.res.statusCode).toBe(200);
    expect(get.res.body.providers.find(item => item.provider === provider)).toMatchObject({
      onboardingAvailable: true, checkoutAvailable: false, accountReady: true, enabled: false, status: 'ready', checkoutReason: 'provider_disabled'
    });
    expect(docs.get(`paymentConnectionVersions/${saved.connectionVersionId}`)).toMatchObject({ status: 'ready', enabled: true });
    await expect(loadReadyConnection(db, 'store1', provider, 'seller1')).rejects.toMatchObject({ code: 'provider_disabled' });
    expect(JSON.stringify(get.res.body)).not.toMatch(/credentials|seller_token|acct_seller|refresh_token/);
  });

  it('keeps verified pilot checkout usable when new authorizations are paused', async () => {
    enable(); vi.stubEnv('PAYMENT_STRIPE_ONBOARDING_ENABLED', 'false');
    const saved = connection();
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' }, 'paymentConnections/store1_stripe': saved });
    getFirestoreDb.mockReturnValue(db);
    const fetch = queue({ id: 'acct_seller', type: 'standard', country: 'MX', default_currency: 'mxn', charges_enabled: true,
      payouts_enabled: true, capabilities: { card_payments: 'active' } });
    // Audit A4: the still-ready verdict is only re-verified on an explicit refresh.
    const get = http('GET'); get.req.url = '/api/payments/connections?storeId=store1&refresh=1'; await connectionsHandler(get.req, get.res);
    expect(get.res.body.providers.find(item => item.provider === 'stripe')).toMatchObject({
      available: false, onboardingAvailable: false, onboardingReason: 'provider_onboarding_disabled',
      checkoutAvailable: true, accountReady: true, enabled: true, status: 'ready'
    });
    expect(get.res.body.providers.find(item => item.provider === 'stripe')).not.toHaveProperty('reason');
    const begin = http('POST', { provider: 'stripe', storeId: 'store1', country: 'MX', acceptAgreement: true });
    await connectHandler(begin.req, begin.res);
    expect(begin.res.statusCode).toBe(503);
    expect(begin.res.body.error.code).toBe('provider_onboarding_disabled');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect([...docs.keys()].some(path => path.startsWith('_payment_oauth/'))).toBe(false);
  });

  it.each(['disconnected', 'consent_revoked', 'new_authorization', 'owner_changed'])('does not overwrite %s while provider readiness is in flight', async change => {
    enable(); const saved = connection('stripe', { status: 'requirements_due', enabled: false, authorizationGrantedAt: new Date(1000) });
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' }, 'paymentConnections/store1_stripe': saved });
    let finish;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { finish = resolve; })));
    const pending = refreshProviderConnection(db, 'store1', 'stripe', 'seller1');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    if (change === 'owner_changed') docs.set('stores/store1', { userId: 'new_owner' });
    else docs.set('paymentConnections/store1_stripe', { ...saved,
      ...(change === 'new_authorization' ? { authorizationGrantedAt: new Date(2000) }
        : { status: 'disconnected', disabledAt: new Date(), ...(change === 'consent_revoked' ? { statusReason: 'payment_consent_revoked' } : {}) }) });
    finish(new Response(JSON.stringify({ id: 'acct_seller', type: 'standard', country: 'MX', default_currency: 'mxn', charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active' } })));
    if (change === 'owner_changed') await expect(pending).rejects.toMatchObject({ code: 'payment_store_forbidden' });
    else expect(await pending).toMatchObject({ enabled: false, status: change === 'new_authorization' ? 'requirements_due' : 'disconnected' });
    expect(docs.get('paymentConnections/store1_stripe').enabled).toBe(false);
  });

  it('never contacts the provider or reenables a connection already disconnected', async () => {
    enable(); const saved = connection('stripe', { status: 'disconnected', enabled: false, disabledAt: new Date() });
    const { db } = database({ 'stores/store1': { userId: 'seller1' }, 'paymentConnections/store1_stripe': saved });
    const fetch = queue();
    expect(await refreshProviderConnection(db, 'store1', 'stripe', 'seller1')).toMatchObject({ status: 'disconnected', enabled: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires current ownership and remote account capability checks', async () => {
    enable(); const saved = connection();
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' }, 'paymentConnections/store1_stripe': saved });
    const fetch = queue({ id: 'acct_seller', country: 'MX', default_currency: 'mxn', type: 'standard', charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active' } });
    expect((await loadReadyConnection(db, 'store1', 'stripe', 'seller1')).accountId).toBe('acct_seller');
    expect(fetch).toHaveBeenCalledTimes(1);
    docs.set('stores/store1', { userId: 'new_owner' });
    await expect(loadReadyConnection(db, 'store1', 'stripe', 'seller1')).rejects.toMatchObject({ code: 'payment_owner_changed' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retains the original account after provider mode/account changes', async () => {
    enable(); const old = connection();
    old.provider = 'stripe'; old.connectionVersionId = paymentConnectionVersionId(old);
    const { db } = database({ [`paymentConnectionVersions/${old.connectionVersionId}`]: old,
      'paymentConnections/store1_stripe': { ...old, accountId: 'acct_new', mode: 'live' } });
    const ledger = { ...old, connectionVersionId: old.connectionVersionId };
    expect((await loadLedgerConnection(db, ledger)).accountId).toBe('acct_seller');
    await expect(loadLedgerConnection(db, { ...ledger, accountId: 'acct_attacker' })).rejects.toMatchObject({ code: 'payment_connection_history_unavailable' });
  });

  it('binds OAuth to the starting browser, owner, expiry, and a single use', async () => {
    enable(); const state = randomBytes(32).toString('base64url'); const nonce = 'browser_nonce';
    const stateId = createHash('sha256').update(state).digest('hex');
    const record = { storeId: 'store1', ownerId: 'seller1', nonceHash: createHash('sha256').update(nonce).digest('hex'), expiresAt: new Date(Date.now() + 60_000), usedAt: null };
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' }, [`_payment_oauth/${stateId}`]: record });
    const cookie = `payment_connect_${stateId.slice(0, 16)}=${nonce}`;
    await expect(consumeConnectionState(db, state, '')).rejects.toMatchObject({ code: 'payment_state_invalid' });
    expect(docs.get(`_payment_oauth/${stateId}`).usedAt).toBeNull();
    await expect(consumeConnectionState(db, state, cookie)).resolves.toMatchObject({ stateId });
    await expect(consumeConnectionState(db, state, cookie)).rejects.toMatchObject({ code: 'payment_state_invalid' });
  });

  it('rejects expired OAuth state and changed ownership', async () => {
    enable(); const state = randomBytes(32).toString('base64url'); const hash = createHash('sha256').update(state).digest('hex');
    const nonceHash = createHash('sha256').update('nonce').digest('hex');
    const record = { storeId: 'store1', ownerId: 'seller1', nonceHash, expiresAt: new Date(Date.now() - 1) };
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' }, [`_payment_oauth/${hash}`]: record });
    const cookie = `payment_connect_${hash.slice(0, 16)}=nonce`;
    await expect(consumeConnectionState(db, state, cookie)).rejects.toMatchObject({ code: 'payment_state_invalid' });
    docs.set(`_payment_oauth/${hash}`, { ...record, expiresAt: new Date(Date.now() + 60_000) });
    docs.set('stores/store1', { userId: 'new_owner' });
    await expect(consumeConnectionState(db, state, cookie)).rejects.toMatchObject({ code: 'payment_store_forbidden' });
  });

  it('Stripe OAuth verifies mode and capabilities then binds the encrypted archive to its account', async () => {
    enable();
    queue({ livemode: false, scope: 'read_write', stripe_user_id: 'acct_seller' },
      { id: 'acct_seller', type: 'standard', country: 'MX', default_currency: 'mxn', charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active' } });
    const result = await completeProviderConnection({ provider: 'stripe', mode: 'test', code: 'authcode', returnUrl: 'https://www.minitiendai.com/api/payments/callback', storeId: 'store1' });
    expect(result).toMatchObject({ status: 'ready', enabled: true, accountId: 'acct_seller', country: 'MX', currency: 'MXN' });
    expect(result.connectionVersionId).toBe(paymentConnectionVersionId(result));
    expect(decryptCredentials(result.credentials, `connection:${result.connectionVersionId}`)).toEqual({});
    queue({ livemode: true, scope: 'read_write', stripe_user_id: 'acct_live' });
    await expect(completeProviderConnection({ provider: 'stripe', mode: 'test', code: 'badmode', returnUrl: 'https://www.minitiendai.com/api/payments/callback', storeId: 'store1' }))
      .rejects.toMatchObject({ code: 'payment_mode_mismatch' });
  });

  it.each(['test', 'live'])('MP OAuth sends the documented JSON token request in %s mode', async mode => {
    enable('mercadopago');
    vi.stubEnv('PAYMENT_MODE', mode);
    const returnUrl = 'https://sandbox.minitiendai.com/api/payments/callback';
    const fetch = queue({ user_id: 123, live_mode: mode === 'live', access_token: 'seller_token', refresh_token: 'rotating', expires_in: 15552000 },
      { id: 123, site_id: 'MLM', status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } } });
    await expect(completeProviderConnection({ provider: 'mercadopago', mode, code: 'authcode', verifier: 'saved_verifier', returnUrl, storeId: 'store1' }))
      .resolves.toMatchObject({ enabled: true, mode, accountId: '123' });
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe('https://api.mercadopago.com/oauth/token');
    expect(request.method).toBe('POST');
    expect(request.headers['Content-Type']).toBe('application/json');
    expect(typeof request.body).toBe('string');
    const body = JSON.parse(request.body);
    expect(body).toMatchObject({ grant_type: 'authorization_code', code: 'authcode', code_verifier: 'saved_verifier', redirect_uri: returnUrl });
    if (mode === 'test') {
      // Mercado Pago's OAuth schema requires a string, even in a JSON body.
      expect(body.test_token).toBe('true');
      expect(request.body).toContain('"test_token":"true"');
    } else {
      expect(body).not.toHaveProperty('test_token');
      expect(request.body).not.toContain('"test_token"');
    }
  });

  it('MP OAuth uses its verifier and rejects non-Mexican account truth', async () => {
    enable('mercadopago');
    const fetch = queue({ user_id: 123, live_mode: false, access_token: 'seller_token', refresh_token: 'rotating', expires_in: 15552000 },
      { id: 123, site_id: 'MLM', status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } } });
    expect(await completeProviderConnection({ provider: 'mercadopago', mode: 'test', code: 'authcode', verifier: 'saved_verifier', returnUrl: 'https://www.minitiendai.com/api/payments/callback', storeId: 'store1' }))
      .toMatchObject({ enabled: true, country: 'MX', accountId: '123' });
    expect(JSON.parse(fetch.mock.calls[0][1].body).code_verifier).toBe('saved_verifier');
    expect(JSON.parse(fetch.mock.calls[0][1].body).test_token).toBe('true');
    queue({ user_id: 123, live_mode: false, access_token: 'seller_token', refresh_token: 'rotating', expires_in: 15552000 },
      { id: 123, site_id: 'MLB', country_id: 'BR', status: { site_status: 'active' } });
    await expect(completeProviderConnection({ provider: 'mercadopago', mode: 'test', code: 'authcode', verifier: 'saved', returnUrl: 'https://www.minitiendai.com/api/payments/callback', storeId: 'store1' }))
      .rejects.toMatchObject({ code: 'payment_account_country_unsupported' });
    vi.stubEnv('PAYMENT_MODE', 'live');
    const live = queue({ user_id: 123, live_mode: true, access_token: 'live_seller_token', refresh_token: 'rotating', expires_in: 15552000 },
      { id: 123, site_id: 'MLM', status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } } });
    await expect(completeProviderConnection({ provider: 'mercadopago', mode: 'live', code: 'authcode', verifier: 'saved', returnUrl: 'https://www.minitiendai.com/api/payments/callback', storeId: 'store1' }))
      .resolves.toMatchObject({ enabled: true, mode: 'live' });
    expect(JSON.parse(live.mock.calls[0][1].body)).not.toHaveProperty('test_token');
  });

  it('PayPal resolves server tracking and requires the partner fee permission', async () => {
    enable('paypal');
    const merchant = { merchant_id: 'PP_SELLER', tracking_id: 'tracking1', country: 'MX', primary_currency: 'MXN', payments_receivable: true,
      primary_email_confirmed: true, products: [{ name: 'EXPRESS_CHECKOUT', status: 'ACTIVE' }],
      oauth_integrations: [{ oauth_third_party: [{ partner_client_id: 'client_fixture', scopes: ['https://uri.paypal.com/services/payments/partnerfee', 'https://uri.paypal.com/services/payments/realtimepayment', 'https://uri.paypal.com/services/payments/refund', 'https://uri.paypal.com/services/disputes/read-seller'] }] }] };
    const fetch = queue({ access_token: 'platform_token' }, merchant, { access_token: 'platform_token' }, merchant);
    const args = { provider: 'paypal', mode: 'test', trackingId: 'tracking1', returnUrl: 'https://www.minitiendai.com/api/payments/callback', storeId: 'store1' };
    expect(await completeProviderConnection(args)).toMatchObject({ enabled: true, accountId: 'PP_SELLER' });
    expect(fetch.mock.calls[1][0]).toContain('tracking_id=tracking1');
    queue({ access_token: 'platform_token' }, merchant, { access_token: 'platform_token' }, { ...merchant, oauth_integrations: [] });
    expect(await completeProviderConnection(args)).toMatchObject({ status: 'requirements_due', enabled: false });
    const withoutRefund = structuredClone(merchant);
    withoutRefund.oauth_integrations[0].oauth_third_party[0].scopes = ['PARTNER_FEE', 'PAYMENT'];
    queue({ access_token: 'platform_token' }, merchant, { access_token: 'platform_token' }, withoutRefund);
    expect(await completeProviderConnection(args)).toMatchObject({ status: 'requirements_due', enabled: false });
    const withoutDisputeRead = structuredClone(merchant);
    withoutDisputeRead.oauth_integrations[0].oauth_third_party[0].scopes = ['PARTNER_FEE', 'PAYMENT', 'REFUND'];
    queue({ access_token: 'platform_token' }, merchant, { access_token: 'platform_token' }, withoutDisputeRead);
    expect(await completeProviderConnection(args)).toMatchObject({ status: 'requirements_due', enabled: false });
    queue({ access_token: 'platform_token' }, { ...merchant, tracking_id: 'attacker' });
    await expect(completeProviderConnection(args)).rejects.toMatchObject({ code: 'payment_onboarding_incomplete' });
  });

  it('enforces authentication and CSRF before starting provider authorization', async () => {
    enable(); const { db } = database({ 'stores/store1': { userId: 'seller1' } }); getFirestoreDb.mockReturnValue(db);
    const unauthorized = http('POST', { provider: 'stripe', storeId: 'store1', country: 'MX', acceptAgreement: true }, { authorization: '' });
    await connectHandler(unauthorized.req, unauthorized.res); expect(unauthorized.res.statusCode).toBe(401);
    const csrf = http('POST', {}, { 'x-requested-with': '' });
    await connectHandler(csrf.req, csrf.res); expect(csrf.res.statusCode).toBe(403);
    const other = http('POST', { provider: 'stripe', storeId: 'other', country: 'MX', acceptAgreement: true });
    await connectHandler(other.req, other.res); expect(other.res.statusCode).toBe(403);
  });

  it('disconnects only new sessions and never returns stored credentials', async () => {
    enable(); const saved = connection();
    const { db, docs } = database({ 'stores/store1': { userId: 'seller1' }, 'paymentConnections/store1_stripe': saved }); getFirestoreDb.mockReturnValue(db);
    const post = http('POST', { storeId: 'store1', provider: 'stripe', action: 'disconnect' });
    await connectionsHandler(post.req, post.res); expect(post.res.statusCode).toBe(200);
    expect(docs.get('paymentConnections/store1_stripe').credentials).toEqual(saved.credentials);
    expect(docs.get('paymentConnections/store1_stripe').enabled).toBe(false);
    const get = http('GET'); await connectionsHandler(get.req, get.res);
    expect(JSON.stringify(get.res.body)).not.toMatch(/credentials|seller_token|acct_seller|refresh_token/);
    expect(get.res.body.providers[0]).toMatchObject({ status: 'disconnected', enabled: false });
  });
});

describe('provider checkout and reconciliation contracts', () => {
  it('Stripe direct charge freezes account, totals, fee, metadata and retry payload', async () => {
    enable(); const args = checkout(); const expiresAt = Math.floor(args.order.expiresAt / 1000);
    const fetch = queue(...Array.from({ length: 2 }, () => ({ id: 'cs_test_session', url: 'https://checkout.stripe.com/c/pay/test', expires_at: expiresAt })));
    await createProviderCheckout(args); await createProviderCheckout(args);
    const first = fetch.mock.calls[0][1]; const body = new URLSearchParams(first.body);
    expect(first.headers['Stripe-Account']).toBe('acct_seller');
    expect(first.headers['Stripe-Version']).toBe('2026-08-26.dahlia');
    expect(first.headers['Idempotency-Key']).toBe(args.idempotencyKey);
    expect(body.get('payment_intent_data[application_fee_amount]')).toBe('100');
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('12500');
    expect(body.get('payment_method_types[0]')).toBe('card');
    expect(body.get('metadata[fee_minor]')).toBe('100');
    expect(fetch.mock.calls[1][1].body).toBe(first.body);
  });

  it('rejects provider checkout URLs and caller-controlled return hosts', async () => {
    enable(); const args = checkout();
    queue({ id: 'cs_test_session', url: 'https://attacker.example/checkout', expires_at: args.order.expiresAt / 1000 });
    await expect(createProviderCheckout(args)).rejects.toMatchObject({ code: 'provider_checkout_invalid' });
    await expect(createProviderCheckout({ ...args, successUrl: 'https://attacker.example' })).rejects.toMatchObject({ code: 'invalid_payment_return_url' });
  });

  it.each([['stripe', 24], ['paypal', 6]])('%s stops ambiguous replay before its %ih idempotency retention boundary', async (provider, hours) => {
    enable(provider); const args = checkout(provider);
    const cutoff = args.order.expiresAt - 35 * 60_000 + hours * 3_600_000 - 5 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(cutoff - 1);
    try {
      // Historical recovery remains possible after a provider is disabled, but
      // only while the original idempotency key is still guaranteed to exist.
      vi.stubEnv(`PAYMENT_${provider.toUpperCase()}_ENABLED`, 'false');
      const fetch = provider === 'stripe'
        ? queue({ id: 'cs_original', url: 'https://checkout.stripe.com/c/pay/original', expires_at: args.order.expiresAt / 1000 })
        : queue({ access_token: 'platform_token' }, { id: 'PP_ORIGINAL', links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=PP_ORIGINAL' }] });
      await expect(createProviderCheckout({ ...args, recoverOnly: true })).resolves.toHaveProperty('sessionId');
      expect(fetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(provider === 'stripe' ? 1 : 2);
      fetch.mockClear();
      for (const now of [cutoff, cutoff + 1, cutoff + 7 * 86_400_000]) {
        clock.mockReturnValue(now);
        const error = await createProviderCheckout({ ...args, recoverOnly: true }).catch(value => value);
        expect(error).toMatchObject({ status: 409, code: 'payment_creation_manual_review', manualReviewRequired: true });
        expect(error).not.toHaveProperty('definitelyNotSubmitted');
      }
      expect(fetch).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });

  it('MP uses PKCE, explicit split fee and immediate methods with stable expiration', async () => {
    enableMpCheckout(); const args = checkout('mercadopago');
    const url = new URL(await beginProviderConnection({ provider: 'mercadopago', state: 'nonce', verifier: 'verifier', mode: 'test', returnUrl: 'https://www.minitiendai.com/api/payments/callback' }));
    expect(url.searchParams.get('code_challenge')).toBe(createHash('sha256').update('verifier').digest('base64url'));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const fetch = queue(mpTestProfile(), { total: 0, elements: [] }, { id: '123_pref', collector_id: 123, external_reference: 'order1',
      marketplace_fee: 1, items: [{ unit_price: 125, quantity: 1, currency_id: 'MXN' }], expires: true,
      expiration_date_to: new Date(args.order.expiresAt).toISOString(), init_point: 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=123_pref' });
    await createProviderCheckout(args);
    const body = JSON.parse(fetch.mock.calls[2][1].body);
    expect(body).toMatchObject({ marketplace_fee: 1, external_reference: 'order1', expires: true, binary_mode: true });
    expect(body.expiration_date_to).toBe(new Date(args.order.expiresAt).toISOString());
    expect(Date.parse(body.expiration_date_from)).toBeLessThanOrEqual(Date.now());
    expect(body.notification_url).toContain('paymentId=order1');
    expect(body.payment_methods.excluded_payment_types).toContainEqual({ id: 'ticket' });
    expect(body.payment_methods.excluded_payment_types).toContainEqual({ id: 'bank_transfer' });
  });

  it('MP recovery never creates another preference when a timeout is unresolved', async () => {
    enableMpCheckout(); const args = checkout('mercadopago');
    const fetch = queue(mpTestProfile(), { total: 0, elements: [] });
    await expect(createProviderCheckout({ ...args, recoverOnly: true })).rejects.toMatchObject({ code: 'payment_creation_unresolved' });
    expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('MP distinguishes a first preflight failure from ambiguous creation and later recovery failures', async () => {
    enableMpCheckout(); const args = checkout('mercadopago');
    const preflight = vi.fn().mockRejectedValue(new Error('network unavailable')); vi.stubGlobal('fetch', preflight);
    await expect(createProviderCheckout(args)).rejects.toMatchObject({ definitelyNotSubmitted: true });
    expect(preflight.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    const recoveryError = await createProviderCheckout({ ...args, recoverOnly: true }).catch(error => error);
    expect(recoveryError).toMatchObject({ code: 'payment_mode_mismatch', providerDiagnostic: 'mp_test_profile_unavailable' });
    expect(recoveryError).not.toHaveProperty('definitelyNotSubmitted');
    const submission = queue(mpTestProfile(), { total: 0, elements: [] });
    submission.mockRejectedValueOnce(new Error('response lost after submission'));
    const ambiguous = await createProviderCheckout(args).catch(error => error);
    expect(submission.mock.calls[2][1].method).toBe('POST');
    expect(ambiguous).not.toHaveProperty('definitelyNotSubmitted');
  });

  it('MP first token-preflight failure proves no preference was submitted', async () => {
    enableMpCheckout(); const args = checkout('mercadopago');
    args.connection.credentials.data = Buffer.from('invalid envelope').toString('base64');
    const fetch = queue();
    await expect(createProviderCheckout(args)).rejects.toMatchObject({ code: 'payment_credentials_unavailable', definitelyNotSubmitted: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('MP recovery validates existing preference before returning its original session', async () => {
    enableMpCheckout(); const args = checkout('mercadopago');
    queue(mpTestProfile(), { total: 1, elements: [{ id: '123_pref' }] }, { id: '123_pref', external_reference: 'order1', collector_id: 123, expires: true,
      marketplace_fee: 1, items: [{ unit_price: 125, quantity: 1, currency_id: 'MXN' }], expiration_date_to: new Date(args.order.expiresAt).toISOString(), init_point: 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=123_pref' });
    expect(await createProviderCheckout({ ...args, recoverOnly: true })).toMatchObject({ sessionId: '123_pref' });
  });

  it('Stripe pending retains fee identity and captured refund totals come from provider records', async () => {
    enable(); const saved = connection();
    queue({ id: 'cs_session', livemode: false, payment_status: 'unpaid', status: 'open', client_reference_id: 'order1', metadata: { fee_minor: '100' }, amount_total: 12500, currency: 'mxn', payment_intent: null });
    expect(await getProviderPayment({ provider: 'stripe', connection: saved, sessionId: 'cs_session' })).toMatchObject({ status: 'pending', feeMinor: 100, ledgerId: 'order1' });
    queue({ id: 'cs_session', livemode: false, payment_status: 'paid', client_reference_id: 'order1', amount_total: 12500, currency: 'mxn',
      payment_intent: { id: 'pi_payment', application_fee_amount: 100, latest_charge: { amount_refunded: 4000, disputed: true, application_fee: 'fee_1' } } }, { amount: 100, amount_refunded: 32 });
    expect(await getProviderPayment({ provider: 'stripe', connection: saved, sessionId: 'cs_session' })).toMatchObject({ status: 'disputed', refundedMinor: 4000, feeRefundedMinor: 32 });
  });

  it('MP keeps declined attempts retryable until its documented preference expiry', async () => {
    enable('mercadopago'); const args = checkout('mercadopago');
    const preference = { id: '123_pref', external_reference: 'order1', collector_id: 123, expires: true,
      expiration_date_to: new Date(Date.now() + 60_000).toISOString(), marketplace_fee: 1, items: [{ quantity: 1, unit_price: 125, currency_id: 'MXN' }] };
    const rejected = { id: 1, external_reference: 'order1', collector_id: 123, live_mode: false, status: 'rejected' };
    queue(preference, { results: [rejected] });
    expect(await getProviderPayment({ provider: 'mercadopago', connection: args.connection, sessionId: preference.id })).toMatchObject({ status: 'pending', feeMinor: 100 });
    queue({ ...preference, expiration_date_to: new Date(Date.now() - 1).toISOString() }, { results: [rejected] });
    expect(await getProviderPayment({ provider: 'mercadopago', connection: args.connection, sessionId: preference.id })).toMatchObject({ status: 'expired' });
  });

  it('MP replaces a declined attempt with paid truth, verifies actual fees and detects duplicate receipts', async () => {
    enable('mercadopago'); const args = checkout('mercadopago');
    const preference = { id: '123_pref', external_reference: 'order1', collector_id: 123, marketplace_fee: 1 };
    const rejected = { id: 1, external_reference: 'order1', collector_id: 123, live_mode: false, status: 'rejected' };
    const paid = { ...rejected, id: 2, status: 'approved', transaction_amount: 125, currency_id: 'MXN', fee_details: [{ type: 'application_fee', amount: 0.5 }] };
    queue(preference, rejected, { results: [paid, rejected] });
    expect(await getProviderPayment({ provider: 'mercadopago', connection: args.connection, sessionId: preference.id, providerPaymentId: '1' }))
      .toMatchObject({ status: 'paid', providerPaymentId: '2', feeMinor: 50 });
    queue(preference, { results: [paid, { ...paid, id: 3 }] });
    await expect(getProviderPayment({ provider: 'mercadopago', connection: args.connection, sessionId: preference.id }))
      .rejects.toMatchObject({ code: 'payment_multiple_captures' });
  });

  it('Stripe refunds the exact requested commission cents with an independent idempotency key', async () => {
    enable(); const fetch = queue({ id: 're_refund', status: 'succeeded', amount: 333 }, { latest_charge: { application_fee: 'fee_original' } }, { id: 'fr_fee' });
    await refundProviderPayment({ provider: 'stripe', connection: connection(), providerPaymentId: 'pi_1', amountMinor: 333, feeRefundMinor: 4, idempotencyKey: 'refund_two' });
    expect(new URLSearchParams(fetch.mock.calls[0][1].body).get('refund_application_fee')).toBe('false');
    expect(fetch.mock.calls[2][0]).toContain('/application_fees/fee_original/refunds');
    expect(new URLSearchParams(fetch.mock.calls[2][1].body).get('amount')).toBe('4');
    expect(fetch.mock.calls[2][1].headers['Stripe-Account']).toBeUndefined();
    expect(fetch.mock.calls[2][1].headers['Idempotency-Key']).toBe('refund_two:fee');
  });

  it('Stripe retry never repeats a verified principal and skips an already refunded fee beyond key retention', async () => {
    enable(); const fetch = queue({ latest_charge: { application_fee: 'fee_original' } }, { amount_refunded: 7 });
    expect(await refundProviderPayment({ provider: 'stripe', connection: connection(), providerPaymentId: 'pi_1', amountMinor: 333,
      feeRefundMinor: 4, feeRefundTargetMinor: 7, idempotencyKey: 'refund_two', skipPrincipal: true, providerRefundId: 're_first' }))
      .toMatchObject({ id: 're_first', status: 'succeeded' });
    expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('MP fee recovery never issues another principal and PayPal requires explicit fee review', async () => {
    enable('mercadopago'); const fetch = queue();
    expect(await refundProviderPayment({ provider: 'mercadopago', connection: connection('mercadopago'), providerPaymentId: '123', amountMinor: 333,
      feeRefundMinor: 4, idempotencyKey: 'refund_two', skipPrincipal: true })).toMatchObject({ feeRefundStatus: 'provider_managed_unverified' });
    enable('paypal');
    await expect(refundProviderPayment({ provider: 'paypal', connection: connection('paypal'), providerPaymentId: 'PP_CAPTURE', amountMinor: 333,
      feeRefundMinor: 4, idempotencyKey: 'refund_two', skipPrincipal: true })).rejects.toMatchObject({ code: 'payment_fee_refund_manual_review' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('PayPal checkout identifies the seller and fee while approval is never marked paid', async () => {
    enable('paypal'); const args = checkout('paypal');
    const fetch = queue({ access_token: 'platform_token' }, { id: 'PP_ORDER', links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=PP_ORDER' }] });
    await createProviderCheckout(args);
    expect(JSON.parse(fetch.mock.calls[1][1].body).purchase_units[0]).toMatchObject({ custom_id: 'order1', payee: { merchant_id: 'acct_seller' }, payment_instruction: { platform_fees: [{ amount: { value: '1.00', currency_code: 'MXN' } }] } });
    queue({ access_token: 'platform_token' }, { id: 'PP_ORDER', status: 'APPROVED', purchase_units: [{ custom_id: 'order1', payee: { merchant_id: 'acct_seller' }, amount: { value: '125.00', currency_code: 'MXN' }, payment_instruction: { platform_fees: [{ amount: { value: '1.00' } }] } }] });
    expect(await getProviderPayment({ provider: 'paypal', connection: args.connection, sessionId: 'PP_ORDER' })).toMatchObject({ status: 'approved', ledgerId: 'order1', amountMinor: 12500, feeMinor: 100 });
  });

  it('PayPal paid truth uses actual collected fee and rejects a captured amount differing from its order', async () => {
    enable('paypal'); const saved = connection('paypal');
    const order = { id: 'PP_ORDER', status: 'COMPLETED', purchase_units: [{ custom_id: 'order1', payee: { merchant_id: 'acct_seller' },
      amount: { value: '125.00', currency_code: 'MXN' }, payment_instruction: { platform_fees: [{ amount: { value: '1.00' } }] }, payments: { captures: [{ id: 'PP_CAPTURE' }] } }] };
    const capture = { id: 'PP_CAPTURE', status: 'COMPLETED', amount: { value: '125.00', currency_code: 'MXN' }, seller_receivable_breakdown: { platform_fees: [{ amount: { value: '0.50', currency_code: 'MXN' } }] } };
    queue({ access_token: 'platform_token' }, order, capture);
    expect(await getProviderPayment({ provider: 'paypal', connection: saved, sessionId: order.id })).toMatchObject({ status: 'paid', feeMinor: 50 });
    queue({ access_token: 'platform_token' }, order, { ...capture, seller_receivable_breakdown: {} });
    expect(await getProviderPayment({ provider: 'paypal', connection: saved, sessionId: order.id })).toMatchObject({ status: 'paid', feeMinor: 0 });
    queue({ access_token: 'platform_token' }, order, { ...capture, amount: { value: '124.00', currency_code: 'MXN' } });
    await expect(getProviderPayment({ provider: 'paypal', connection: saved, sessionId: order.id })).rejects.toMatchObject({ code: 'payment_reference_mismatch' });
  });

  it('renews archived MP credentials without replacing a newly connected active account', async () => {
    enable('mercadopago'); const saved = connection('mercadopago'); saved.connectionVersionId = paymentConnectionVersionId(saved);
    saved.credentials = encryptCredentials({ accessToken: 'expired', refreshToken: 'old_refresh', expiresAt: Date.now() - 1 }, `connection:${saved.connectionVersionId}`);
    const { db, docs } = database({ [`paymentConnectionVersions/${saved.connectionVersionId}`]: saved, 'paymentConnections/store1_mercadopago': { ...saved, accountId: '999', connectionVersionId: 'new_version' } });
    getFirestoreDb.mockReturnValue(db);
    queue({ user_id: 123, live_mode: false, access_token: 'fresh', refresh_token: 'new_refresh', expires_in: 15552000 });
    expect(await getProviderAccessToken('mercadopago', saved)).toBe('fresh');
    expect(docs.get('paymentConnections/store1_mercadopago').accountId).toBe('999');
    expect(decryptCredentials(docs.get(`paymentConnectionVersions/${saved.connectionVersionId}`).credentials).refreshToken).toBe('new_refresh');
  });

  it('MP refresh uses the latest stored rotating token instead of a stale in-memory snapshot', async () => {
    enable('mercadopago'); const saved = connection('mercadopago');
    saved.connectionVersionId = paymentConnectionVersionId(saved);
    const context = `connection:${saved.connectionVersionId}`;
    saved.credentials = encryptCredentials({ accessToken: 'expired', refreshToken: 'obsolete', expiresAt: Date.now() - 1 }, context);
    const current = { ...saved, credentials: encryptCredentials({ accessToken: 'expired_newer', refreshToken: 'current_rotation', expiresAt: Date.now() - 1 }, context) };
    const { db } = database({ [`paymentConnectionVersions/${saved.connectionVersionId}`]: current }); getFirestoreDb.mockReturnValue(db);
    const fetch = queue({ user_id: 123, live_mode: false, access_token: 'fresh', refresh_token: 'next_rotation', expires_in: 15552000 });
    expect(await getProviderAccessToken('mercadopago', saved)).toBe('fresh');
    expect(JSON.parse(fetch.mock.calls[0][1].body).refresh_token).toBe('current_rotation');
  });
});
