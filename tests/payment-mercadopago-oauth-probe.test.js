import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { getPaymentConfig, MP_TEST_OAUTH_PROBE, MP_TEST_USER_CONNECT, MP_TEST_USER_MODEL, encryptCredentials, decryptCredentials } from '../api/lib/payment-config.js';
import { completeProviderConnection, getProviderAccessToken, paymentConnectionVersionId, loadReadyConnection, loadLedgerConnection,
  getMercadoPagoTestCheckout, getProviderPayment, createProviderCheckout } from '../api/lib/payment-providers.js';
import connectHandler from '../api/payments/connect.js';
import callbackHandler from '../api/payments/callback.js';
import { getFirestoreDb } from '../api/lib/auth-middleware.js';
import { paymentDb } from './helpers/payment-db.js';
vi.mock('../api/lib/firebase-admin.js', () => ({ getFirestoreDb: vi.fn(), FieldValue: {} }));
vi.mock('../api/lib/auth-middleware.js', () => ({ getFirestoreDb: vi.fn(), handleCors: vi.fn(() => false), checkCsrf: vi.fn(() => true),
  verifyAuth: vi.fn(async () => ({ uid: 'owner1' })), checkRateLimit: vi.fn(async () => true), getRequestId: vi.fn(() => 'safe_request'),
  sendOk: vi.fn((res, value) => res.status(200).json({ ok: true, ...value })),
  sendError: vi.fn((res, value) => res.status(value.status).json({ error: { code: value.code, message: value.message } })) }));
const accountId = '3682619025', version = 'a'.repeat(64), origin = 'https://sandbox.minitiendai.com';
const account = () => ({ id: Number(accountId), country_id: 'MX', site_id: 'MLM', tags: ['test_user'],
  status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } }, email: 'private@example.test' });
const token = () => ({ user_id: Number(accountId), access_token: 'APP_USR-private-token', refresh_token: 'private-refresh', expires_in: 3600 });
const connection = () => ({ storeId: 'store1', ownerId: 'owner1', provider: 'mercadopago', mode: 'test', accountId,
  connectionVersionId: version, country: 'MX', currency: 'MXN', status: 'ready', enabled: true, credentials: 'retained_private_ciphertext' });
const grant = extra => ({ provider: 'mercadopago', mode: 'test', storeId: 'store1', returnUrl: `${origin}/api/payments/callback`,
  code: 'private-code', verifier: 'private-verifier', oauthPurpose: MP_TEST_OAUTH_PROBE, probeAccountId: accountId, probeConnectionVersionId: version, ...extra });
function queue(...values) { const fetch = vi.fn(); values.forEach(value => fetch.mockResolvedValueOnce(value instanceof Response ? value : new Response(JSON.stringify(value)))); vi.stubGlobal('fetch', fetch); return fetch; }
function http(method = 'GET', body) { return { req: { method, body, headers: {}, url: '/api/payments/callback' },
  res: { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; }, status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; }, end() {} } }; }
function fixture() {
  const db = paymentDb({ 'stores/store1': { userId: 'owner1' }, 'paymentConnections/store1_mercadopago': connection(), [`paymentConnectionVersions/${version}`]: connection() });
  const collection = db.collection.bind(db);
  db.collection = name => { const result = collection(name); const doc = result.doc.bind(result); result.doc = id => {
    const ref = doc(id); ref.create = async data => { if (db.docs.has(ref.path)) throw new Error('exists'); db.docs.set(ref.path, data); }; return ref;
  }; return result; };
  getFirestoreDb.mockReturnValue(db); return db;
}
function callback(db, overrides = {}) {
  const state = 's'.repeat(43), stateId = createHash('sha256').update(state).digest('hex'), nonce = 'private_nonce';
  const record = { ...grant(), ownerId: 'owner1', nonceHash: createHash('sha256').update(nonce).digest('hex'), expiresAt: new Date(Date.now() + 600000),
    verifier: encryptCredentials({ verifier: 'private_verifier' }, `oauth:${stateId}`), usedAt: null, ...overrides };
  db.docs.set(`_payment_oauth/${stateId}`, record);
  const result = http(); result.req.url += `?state=${state}&code=private_code`;
  result.req.headers.cookie = `payment_connect_${stateId.slice(0, 16)}=${nonce}`;
  return { ...result, record, stateId };
}
beforeEach(() => {
  vi.stubEnv('PAYMENT_MODE', 'test'); vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', origin);
  vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED', 'true'); vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', accountId);
  vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'store1'); vi.stubEnv('PAYMENT_CREDENTIAL_KEY', Buffer.alloc(32, 8).toString('base64'));
  vi.stubEnv('PAYMENT_MERCADOPAGO_ONBOARDING_ENABLED', 'true'); vi.stubEnv('PAYMENT_MERCADOPAGO_ENABLED', 'false');
  vi.stubEnv('PAYMENT_MERCADOPAGO_CLIENT_ID', 'private-client'); vi.stubEnv('PAYMENT_MERCADOPAGO_CLIENT_SECRET', 'private-secret');
  vi.stubEnv('PAYMENT_MERCADOPAGO_WEBHOOK_SECRET', 'private-webhook');
  vi.spyOn(console, 'info').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('explicit non-persisting OAuth probe', () => {
  it.each([['TEST-private', 'static_test'], ['APP_USR-private', 'app_usr'], ['private', 'other']])('classifies a proved test credential and always terminates', async (access_token, family) => {
    const fetch = queue({ ...token(), access_token }, account());
    await expect(completeProviderConnection(grant())).rejects.toMatchObject({ code: 'payment_oauth_probe_complete' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ grant_type: 'authorization_code', test_token: 'false' });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.mercadopago.com/oauth/token', 'https://api.mercadolibre.com/users/me']);
    expect(console.info).toHaveBeenLastCalledWith('[payment-mercadopago-oauth-probe]', { stage: 'oauth_probe', credentialFamily: family, tokenMode: 'missing', proof: 'verified' });
    expect(JSON.stringify(console.info.mock.calls)).not.toMatch(/private|TEST-|APP_USR-|3682619025|https:|@/);
  });
  it.each([[true, 'boolean_true'], [false, 'boolean_false'], ['true', 'string_true'], ['false', 'string_false'], [null, 'invalid'], [42, 'invalid']])(
    'observes token mode %j without authorizing or saving it', async (live_mode, tokenMode) => {
      queue({ ...token(), live_mode }, account());
      await expect(completeProviderConnection(grant())).rejects.toMatchObject({ code: 'payment_oauth_probe_complete' });
      expect(console.info).toHaveBeenLastCalledWith('[payment-mercadopago-oauth-probe]', { stage: 'oauth_probe', credentialFamily: 'app_usr', tokenMode, proof: 'verified' });
    });
  it.each([{ access_token: '' }, { refresh_token: ' ' }, { expires_in: 0 }, { expires_in: '3600' }, { expires_in: Number.MAX_VALUE }, { user_id: 999 }])(
    'does not log token metadata or fetch profile with malformed token proof %j', async overrides => {
      const fetch = queue({ ...token(), ...overrides }, account());
      await expect(completeProviderConnection(grant())).rejects.toBeDefined();
      expect(fetch).toHaveBeenCalledTimes(1); expect(console.info).not.toHaveBeenCalled();
    });
  it.each([{ id: 999 }, { tags: [] }, { tags: 'test_user' }, { country_id: 'US' }, { site_id: 'MLA' }, { status: {} }])(
    'withholds all token metadata when fresh account proof fails %j', async overrides => {
      queue(token(), { ...account(), ...overrides });
      await expect(completeProviderConnection(grant())).rejects.toBeDefined(); expect(console.info).not.toHaveBeenCalled();
    });
  it.each([['PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED', ''], ['PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED', 'false'],
    ['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production'], ['VERCEL_ENV', 'development'], ['PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', ''],
    ['PAYMENT_PUBLIC_BASE_URL', 'https://minitiendai.com'], ['PAYMENT_PUBLIC_BASE_URL', 'https://sandbox.minitiendai.com:444']])(
    'fails closed before OAuth for a probe outside %s=%s', async (key, value) => {
      vi.stubEnv(key, value); const fetch = queue(token());
      expect(getPaymentConfig('mercadopago', 'test').testOAuthProbeEnabled).toBe(false);
      await expect(completeProviderConnection(grant())).rejects.toMatchObject({ code: 'payment_oauth_probe_unavailable' });
      expect(fetch).not.toHaveBeenCalled(); expect(console.info).not.toHaveBeenCalled();
    });
  it('leaves an ordinary in-flight test grant unchanged when the flag becomes active', async () => {
    const fetch = queue(token(), account());
    await expect(completeProviderConnection(grant({ oauthPurpose: 'connection', probeAccountId: undefined, probeConnectionVersionId: undefined }))).resolves.toMatchObject({ status: 'ready' });
    expect(JSON.parse(fetch.mock.calls[0][1].body).test_token).toBe('true');
    expect(console.info.mock.calls.some(([tag]) => tag === '[payment-mercadopago-oauth-probe]')).toBe(false);
  });
  it('requires explicit test mode on the probe grant rather than inferring it from runtime defaults', async () => {
    const fetch = queue(token());
    await expect(completeProviderConnection(grant({ mode: undefined }))).rejects.toMatchObject({ code: 'payment_oauth_probe_unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('leaves ordinary live grants unchanged even when the flag is set', async () => {
    vi.stubEnv('PAYMENT_MODE', 'live'); vi.stubEnv('VERCEL_ENV', 'production');
    const fetch = queue({ ...token(), live_mode: true }, account());
    await expect(completeProviderConnection(grant({ mode: 'live', oauthPurpose: 'connection', probeAccountId: undefined, probeConnectionVersionId: undefined }))).resolves.toMatchObject({ mode: 'live' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty('test_token'); expect(console.info).not.toHaveBeenCalled();
  });
  it('does not alter the existing test refresh protocol while probe mode is active', async () => {
    const saved = connection(); saved.credentials = encryptCredentials({ accessToken: 'old_private', refreshToken: 'refresh_private', expiresAt: Date.now() - 1000 }, `connection:${version}`);
    const db = paymentDb({ [`paymentConnectionVersions/${version}`]: saved }); saved._db = db;
    const fetch = queue({ ...token(), live_mode: false });
    await expect(getProviderAccessToken('mercadopago', saved)).resolves.toBe('APP_USR-private-token');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ grant_type: 'refresh_token', test_token: 'true' });
    expect(console.info).not.toHaveBeenCalled();
  });
});

describe('server-created probe state and callback isolation', () => {
  it('binds the probe to the existing owned synthetic account and version', async () => {
    const db = fixture(); const request = http('POST', { provider: 'mercadopago', storeId: 'store1', country: 'MX', acceptAgreement: true,
      oauthPurpose: 'attacker', probeAccountId: '999' });
    const fetch = queue(); await connectHandler(request.req, request.res);
    expect(request.res.statusCode).toBe(200); expect(fetch).not.toHaveBeenCalled();
    const state = [...db.docs].find(([key]) => key.startsWith('_payment_oauth/'))[1];
    expect(state).toMatchObject({ oauthPurpose: MP_TEST_OAUTH_PROBE, probeAccountId: accountId, probeConnectionVersionId: version });
    expect(db.docs.get('paymentConnections/store1_mercadopago')).toEqual(connection());
  });
  it('refuses to start a probe for a different owner or missing existing connection', async () => {
    const db = fixture(); db.docs.delete('paymentConnections/store1_mercadopago');
    const request = http('POST', { provider: 'mercadopago', storeId: 'store1', country: 'MX', acceptAgreement: true });
    await connectHandler(request.req, request.res); expect(request.res.statusCode).toBe(409);
    expect([...db.docs.keys()].some(key => key.startsWith('_payment_oauth/'))).toBe(false);
  });
  it('consumes a proved probe once and never changes connection/version or creates payment records', async () => {
    const db = fixture(), request = callback(db), before = [...db.docs].filter(([key]) => !key.startsWith('_payment_oauth/'));
    const fetch = queue(token(), account()); await callbackHandler(request.req, request.res);
    expect(request.res.statusCode).toBe(409); expect(request.res.body.error.code).toBe('payment_oauth_probe_complete');
    expect([...db.docs].filter(([key]) => !key.startsWith('_payment_oauth/'))).toEqual(before);
    expect(db.docs.get(`_payment_oauth/${request.stateId}`).usedAt).toBeInstanceOf(Date);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.stringify([request.res.body, console.error.mock.calls, console.info.mock.calls])).not.toMatch(/private|APP_USR-|3682619025|https:/);
    await callbackHandler(request.req, request.res); expect(request.res.body.error.code).toBe('payment_state_invalid');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([['disabled flag', _db => vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED', 'false')],
    ['changed version', db => db.docs.get('paymentConnections/store1_mercadopago').connectionVersionId = 'b'.repeat(64)],
    ['disconnected', db => db.docs.get('paymentConnections/store1_mercadopago').enabled = false]])(
    'cannot fall through to normal onboarding after %s', async (_name, change) => {
      const db = fixture(), request = callback(db); change(db); const fetch = queue(token());
      await callbackHandler(request.req, request.res);
      expect(request.res.body.error.code).toBe('payment_oauth_probe_unavailable'); expect(fetch).not.toHaveBeenCalled();
    });
  it.each([null, false, {}, 'unknown', 'connection', undefined])('does not reinterpret malformed probe purpose %j as a normal grant', async oauthPurpose => {
    const db = fixture(), request = callback(db, { oauthPurpose }), fetch = queue(token());
    await callbackHandler(request.req, request.res);
    expect(request.res.body.error.code).toBe('payment_oauth_probe_unavailable'); expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Checkout Pro synthetic test-user authorization model', () => {
  beforeEach(() => { vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED', 'false'); vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED', 'true'); });
  const args = extra => grant({ oauthPurpose: MP_TEST_USER_CONNECT, probeAccountId: undefined, probeConnectionVersionId: undefined,
    expectedAccountId: accountId, expectedConnectionVersionId: version, ...extra });
  const stateFields = () => ({ oauthPurpose: MP_TEST_USER_CONNECT, probeAccountId: undefined, probeConnectionVersionId: undefined,
    expectedAccountId: accountId, expectedConnectionVersionId: version });
  function saved({ expired = false, model = true } = {}) {
    const value = { ...connection(), agreementVersion: '2026-09-12-v1', agreementAcceptedAt: new Date(), ...(model ? { credentialModel: MP_TEST_USER_MODEL } : {}) };
    value.connectionVersionId = paymentConnectionVersionId(value);
    value.credentials = encryptCredentials({ accessToken: model ? 'APP_USR-private_saved' : 'TEST-private_legacy', refreshToken: 'private_refresh',
      expiresAt: Date.now() + (expired ? -1000 : 3600000), modeVerification: { method: 'mercadopago_authenticated_test_user', accountId },
      ...(model ? { credentialModel: MP_TEST_USER_MODEL, oauthLiveMode: true } : {}) }, `connection:${value.connectionVersionId}`);
    return value;
  }
  function modelCallback(db) {
    const result = callback(db, stateFields());
    delete result.record.probeAccountId; delete result.record.probeConnectionVersionId;
    return result;
  }
  it('preserves the exact legacy hash and adds a separate model version with bound encrypted provenance', async () => {
    const expectedLegacy = createHash('sha256').update(JSON.stringify(['store1', 'mercadopago', 'test', accountId])).digest('hex');
    expect(paymentConnectionVersionId(connection())).toBe(expectedLegacy);
    queue({ ...token(), live_mode: true }, account());
    const result = await completeProviderConnection(args());
    expect(result).toMatchObject({ mode: 'test', credentialModel: MP_TEST_USER_MODEL, country: 'MX', currency: 'MXN', status: 'ready' });
    expect(result.connectionVersionId).not.toBe(expectedLegacy);
    expect(decryptCredentials(result.credentials, `connection:${result.connectionVersionId}`)).toMatchObject({ credentialModel: MP_TEST_USER_MODEL,
      oauthLiveMode: true, modeVerification: { method: 'mercadopago_authenticated_test_user', accountId } });
    expect(() => decryptCredentials(result.credentials, `connection:${expectedLegacy}`)).toThrow();
    expect(() => paymentConnectionVersionId({ ...result, credentialModel: 'unknown' })).toThrow();
    expect(() => paymentConnectionVersionId({ ...result, mode: 'live' })).toThrow();
  });
  it.each([undefined, false, 'true', 'false', null])('requires the observed boolean true token mode, rejecting %j before account proof', async live_mode => {
    const fetch = queue({ ...token(), live_mode }, account());
    await expect(completeProviderConnection(args())).rejects.toMatchObject({ providerDiagnostic: 'mp_test_user_token_mode_mismatch' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([{ access_token: 'TEST-private' }, { user_id: 999 }, { refresh_token: '' }, { expires_in: 0 }])('rejects wrong new-model token evidence %j', async overrides => {
    const fetch = queue({ ...token(), live_mode: true, ...overrides }, account());
    await expect(completeProviderConnection(args())).rejects.toBeDefined(); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([{ tags: [] }, { id: 999 }, { country_id: 'US' }, { site_id: 'MLA' }, { status: {} }])('never accepts real/unready account proof %j', async overrides => {
    queue({ ...token(), live_mode: true }, { ...account(), ...overrides });
    await expect(completeProviderConnection(args())).rejects.toBeDefined(); expect(console.info).not.toHaveBeenCalled();
  });
  it.each([['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production'], ['PAYMENT_PUBLIC_BASE_URL', 'https://other.example'],
    ['PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED', 'false'], ['PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', '']])(
    'blocks new grants outside %s=%s before token exchange', async (key, value) => {
      vi.stubEnv(key, value); const fetch = queue(token());
      await expect(completeProviderConnection(args())).rejects.toBeDefined(); expect(fetch).not.toHaveBeenCalled();
    });
  it('does not reinterpret an ordinary or probe grant when new-model admission is active', async () => {
    const fetch = queue(token());
    await expect(completeProviderConnection(grant({ oauthPurpose: 'connection', probeAccountId: undefined, probeConnectionVersionId: undefined }))).rejects.toBeDefined();
    await expect(completeProviderConnection(grant())).rejects.toBeDefined(); expect(fetch).not.toHaveBeenCalled();
  });
  it('records only a server-selected purpose and existing connection binding at initiation', async () => {
    const db = fixture(), request = http('POST', { provider: 'mercadopago', storeId: 'store1', country: 'MX', acceptAgreement: true,
      oauthPurpose: 'connection', expectedAccountId: '999' });
    await connectHandler(request.req, request.res); expect(request.res.statusCode).toBe(200);
    const record = [...db.docs].find(([key]) => key.startsWith('_payment_oauth/'))[1];
    expect(record).toMatchObject({ oauthPurpose: MP_TEST_USER_CONNECT, expectedAccountId: accountId, expectedConnectionVersionId: version });
    expect(record).not.toHaveProperty('probeAccountId');
  });
  it('saves the new version while preserving legacy ciphertext and financial records exactly', async () => {
    const db = fixture(); db.docs.set('paymentLedger/old_order', { connectionVersionId: version, status: 'expired', amountMinor: 10000 });
    const beforeVersion = db.docs.get(`paymentConnectionVersions/${version}`), request = modelCallback(db);
    const fetch = queue({ ...token(), live_mode: true }, account()); await callbackHandler(request.req, request.res);
    expect(request.res.statusCode).toBe(303);
    const current = db.docs.get('paymentConnections/store1_mercadopago');
    expect(current.credentialModel).toBe(MP_TEST_USER_MODEL); expect(current.connectionVersionId).not.toBe(version);
    expect(db.docs.get(`paymentConnectionVersions/${current.connectionVersionId}`)).toEqual(current);
    expect(db.docs.get(`paymentConnectionVersions/${version}`)).toBe(beforeVersion);
    expect(db.docs.get('paymentLedger/old_order')).toEqual({ connectionVersionId: version, status: 'expired', amountMinor: 10000 });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.mercadopago.com/oauth/token', 'https://api.mercadolibre.com/users/me']);
  });
  it.each(['flag', 'version', 'disabled'])('does not persist if %s changes during fresh provider proof', async change => {
    const db = fixture(), request = modelCallback(db), original = db.docs.get(`paymentConnectionVersions/${version}`);
    const fetch = queue({ ...token(), live_mode: true });
    fetch.mockImplementationOnce(async () => {
      if (change === 'flag') vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED', 'false');
      else if (change === 'version') db.docs.get('paymentConnections/store1_mercadopago').connectionVersionId = 'b'.repeat(64);
      else db.docs.get('paymentConnections/store1_mercadopago').enabled = false;
      return new Response(JSON.stringify(account()));
    });
    await callbackHandler(request.req, request.res); expect(request.res.body.error.code).toBe('payment_connection_changed');
    expect(db.docs.get(`paymentConnectionVersions/${version}`)).toBe(original);
    expect([...db.docs.keys()].filter(key => key.startsWith('paymentConnectionVersions/'))).toHaveLength(1);
  });
  it('rejects a stale ordinary callback after installing the model even if the admission flag is now off', async () => {
    const db = fixture(); db.docs.set('paymentConnections/store1_mercadopago', saved());
    const request = callback(db, { oauthPurpose: 'connection' }); delete request.record.probeAccountId; delete request.record.probeConnectionVersionId;
    vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED', 'false'); const fetch = queue(token());
    await callbackHandler(request.req, request.res); expect(request.res.body.error.code).toBe('payment_connection_changed'); expect(fetch).not.toHaveBeenCalled();
  });
  it('re-proves cached synthetic identity and rejects mismatched encrypted model metadata', async () => {
    const value = saved(); const fetch = queue(account());
    await expect(getProviderAccessToken('mercadopago', value)).resolves.toBe('APP_USR-private_saved'); expect(fetch).toHaveBeenCalledTimes(1);
    const bad = { ...value }; delete bad.credentialModel;
    await expect(getProviderAccessToken('mercadopago', bad)).rejects.toMatchObject({ code: 'payment_credential_model_mismatch' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production'], ['PAYMENT_PUBLIC_BASE_URL', 'https://other.example'],
    ['PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', '']])('blocks cached model outside permanent scope %s', async (key, value) => {
    const stored = saved(); vi.stubEnv(key, value); const fetch = queue(account());
    await expect(getProviderAccessToken('mercadopago', stored)).rejects.toBeDefined(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each([true, false])('refreshes by stored new model even with admission flag %s, preserving old archives', async enabled => {
    const value = saved({ expired: true }), legacy = saved({ model: false });
    vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED', String(enabled));
    const db = paymentDb({ [`paymentConnectionVersions/${value.connectionVersionId}`]: value,
      [`paymentConnectionVersions/${legacy.connectionVersionId}`]: legacy, 'paymentConnections/store1_mercadopago': value }); value._db = db;
    const oldCiphertext = legacy.credentials, fetch = queue({ ...token(), live_mode: true }, account());
    await expect(getProviderAccessToken('mercadopago', value)).resolves.toBe('APP_USR-private-token');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ grant_type: 'refresh_token', test_token: 'false' });
    expect(decryptCredentials(db.docs.get(`paymentConnectionVersions/${value.connectionVersionId}`).credentials)).toMatchObject({ credentialModel: MP_TEST_USER_MODEL, oauthLiveMode: true });
    expect(db.docs.get(`paymentConnectionVersions/${legacy.connectionVersionId}`).credentials).toEqual(oldCiphertext);
  });
  it('refreshes archived legacy authorization with true while the new-model flag is enabled', async () => {
    const legacy = saved({ model: false, expired: true }), active = saved(), db = paymentDb({
      [`paymentConnectionVersions/${legacy.connectionVersionId}`]: legacy, 'paymentConnections/store1_mercadopago': active });
    const ledger = { ...legacy, connectionVersionId: legacy.connectionVersionId };
    const loaded = await loadLedgerConnection(db, ledger); const activeCiphertext = active.credentials;
    const fetch = queue({ ...token(), access_token: 'TEST-private_refreshed', live_mode: false }, account());
    await getProviderAccessToken('mercadopago', loaded);
    expect(JSON.parse(fetch.mock.calls[0][1].body).test_token).toBe('true');
    expect(db.docs.get('paymentConnections/store1_mercadopago').credentials).toEqual(activeCiphertext);
  });
  it.each([{ live_mode: false }, { live_mode: 'true' }, { access_token: 'TEST-private' }, { expires_in: 0 }, { user_id: 999 }])(
    'never saves an invalid new-model refresh %j', async overrides => {
      const value = saved({ expired: true }), original = value.credentials, db = paymentDb({ [`paymentConnectionVersions/${value.connectionVersionId}`]: value }); value._db = db;
      queue({ ...token(), live_mode: true, ...overrides }, account());
      await expect(getProviderAccessToken('mercadopago', value)).rejects.toBeDefined();
      expect(db.docs.get(`paymentConnectionVersions/${value.connectionVersionId}`).credentials).toEqual(original);
    });
  it('blocks legacy new checkout during migration and blocks chargeable new-model recovery when its flag is off', async () => {
    vi.stubEnv('PAYMENT_MERCADOPAGO_ENABLED', 'true');
    const legacy = saved({ model: false }), value = saved(), db = paymentDb({ 'stores/store1': { userId: 'owner1' }, 'paymentConnections/store1_mercadopago': legacy });
    const fetch = queue(account());
    await expect(loadReadyConnection(db, 'store1', 'mercadopago', 'owner1')).rejects.toMatchObject({ code: 'payment_reconnect_required' });
    vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED', 'false');
    await expect(getMercadoPagoTestCheckout({ connection: value, order: { orderId: 'old_order', sessionId: 'pref1', expiresAt: Date.now() + 60000 } })).rejects.toMatchObject({ code: 'payment_reconnect_required' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps payment live_mode false mandatory despite a boolean-true synthetic OAuth token', async () => {
    const value = saved(); queue(account(), { id: 'pref1', external_reference: 'order1', collector_id: Number(accountId) },
      { results: [{ id: 1, collector_id: Number(accountId), external_reference: 'order1', live_mode: true, status: 'approved', transaction_amount: 100, currency_id: 'MXN' }] });
    await expect(getProviderPayment({ provider: 'mercadopago', connection: value, sessionId: 'pref1' })).rejects.toMatchObject({ code: 'payment_reference_mismatch' });
  });
  it('requires mutually exclusive probe and new-model flags', async () => {
    vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED', 'true');
    expect(getPaymentConfig('mercadopago').configurationReason).toBe('payment_test_configuration_conflict');
    const fetch = queue(token()); await expect(completeProviderConnection(args())).rejects.toBeDefined(); expect(fetch).not.toHaveBeenCalled();
  });
  it('creates the unchanged 1% test preference only after fresh new-model synthetic proof', async () => {
    vi.stubEnv('PAYMENT_MERCADOPAGO_ENABLED', 'true');
    const value = saved(), expiresAt = Date.now() + 35 * 60000;
    const fetch = queue(account(), { total: 0, elements: [] }, { id: 'pref1', collector_id: Number(accountId), external_reference: 'order1',
      items: [{ quantity: 1, unit_price: 100, currency_id: 'MXN' }], marketplace_fee: 1, expires: true,
      expiration_date_to: new Date(expiresAt).toISOString(), init_point: 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1' });
    const result = await createProviderCheckout({ provider: 'mercadopago', connection: value, orderId: 'order1', paymentId: 'order1',
      order: { amountMinor: 10000, feeMinor: 100, currency: 'MXN', expiresAt }, idempotencyKey: 'test_order_1',
      successUrl: `${origin}/store.html`, cancelUrl: `${origin}/store.html` });
    expect(result).toMatchObject({ sessionId: 'pref1', expiresAt });
    expect(fetch.mock.calls[0][0]).toBe('https://api.mercadolibre.com/users/me');
    expect(fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer APP_USR-private_saved');
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ marketplace_fee: 1, external_reference: 'order1' });
  });
});
