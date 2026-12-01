import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPaymentConfig, encryptCredentials, decryptCredentials } from '../api/lib/payment-config.js';
import { completeProviderConnection, getProviderConnection, getProviderAccessToken, createProviderCheckout, paymentConnectionVersionId,
  getMercadoPagoTestCheckout } from '../api/lib/payment-providers.js';
import { validateHostedPaymentUrl } from '../api/lib/payment-checkout.js';
import { paymentDb } from './helpers/payment-db.js';

vi.mock('../api/lib/firebase-admin.js', () => ({ getFirestoreDb: vi.fn(), FieldValue: {} }));
const accountId = '3682619025';
const origin = 'https://sandbox.minitiendai.com';
const proofMethod = 'mercadopago_authenticated_test_user';
const token = () => ({ user_id: Number(accountId), access_token: 'private_access', refresh_token: 'private_refresh', expires_in: 3600 });
const profile = () => ({ id: Number(accountId), country_id: 'MX', site_id: 'MLM', tags: ['normal', 'test_user'],
  status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: true } }, email: 'private_profile@example.test' });
const connect = overrides => completeProviderConnection({ provider: 'mercadopago', mode: 'test', code: 'private_code', verifier: 'private_verifier',
  returnUrl: `${origin}/api/payments/callback`, storeId: 'store1', ...overrides });
function queue(...responses) {
  const mock = vi.fn();
  for (const value of responses) mock.mockResolvedValueOnce(value instanceof Response ? value : new Response(JSON.stringify(value), { status: 200 }));
  vi.stubGlobal('fetch', mock); return mock;
}
function savedConnection({ expired = false, proof = true, mode = 'test' } = {}) {
  const connection = { provider: 'mercadopago', accountId, storeId: 'store1', ownerId: 'owner1', mode };
  connection.connectionVersionId = paymentConnectionVersionId(connection);
  connection.credentials = encryptCredentials({ accessToken: 'cached_private', refreshToken: 'old_private_refresh',
    expiresAt: Date.now() + (expired ? -1000 : 3600000),
    ...(proof ? { modeVerification: { method: proofMethod, accountId } } : {}) }, `connection:${connection.connectionVersionId}`);
  return connection;
}
function checkout(connection, extra = {}) {
  return { provider: 'mercadopago', connection, orderId: 'order1', paymentId: 'order1', idempotencyKey: 'checkout-order1',
    successUrl: `${origin}/store.html?payment=return`, cancelUrl: `${origin}/store.html?payment=cancel`,
    order: { amountMinor: 10000, feeMinor: 100, currency: 'MXN', expiresAt: Date.now() + 35 * 60000 }, ...extra };
}
function preferenceFor(args, overrides = {}) {
  return { id: 'pref1', collector_id: Number(accountId), external_reference: args.paymentId, marketplace_fee: args.order.feeMinor / 100,
    items: [{ unit_price: args.order.amountMinor / 100, quantity: 1, currency_id: 'MXN' }], expires: true,
    expiration_date_to: new Date(args.order.expiresAt).toISOString(), ...overrides };
}

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.stubEnv('PAYMENT_MODE', 'test'); vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', origin); vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'store1');
  vi.stubEnv('PAYMENT_CREDENTIAL_KEY', Buffer.alloc(32, 9).toString('base64'));
  vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', accountId);
  vi.stubEnv('PAYMENT_MERCADOPAGO_CLIENT_ID', 'private_client'); vi.stubEnv('PAYMENT_MERCADOPAGO_CLIENT_SECRET', 'private_secret');
  vi.stubEnv('PAYMENT_MERCADOPAGO_WEBHOOK_SECRET', 'private_webhook'); vi.stubEnv('PAYMENT_MERCADOPAGO_ENABLED', 'true');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('MP authenticated test credential diagnostic', () => {
  it.each([['TEST-private-token', 'static_test'], ['APP_USR-private-token', 'app_usr'], ['private-token', 'other']])(
    'reports only a fixed family enum after successful readiness proof', async (accessToken, credentialFamily) => {
      const saved = savedConnection();
      saved.credentials = encryptCredentials({ accessToken, refreshToken: 'private-refresh', expiresAt: Date.now() + 3600000,
        modeVerification: { method: proofMethod, accountId } }, `connection:${saved.connectionVersionId}`);
      queue(profile());
      await expect(getProviderConnection('mercadopago', saved)).resolves.toMatchObject({ ready: true, accountId, country: 'MX', currency: 'MXN' });
      expect(console.info).toHaveBeenCalledExactlyOnceWith('[payment-mercadopago-test]', { stage: 'authenticated_test_account', credentialFamily });
      expect(JSON.stringify(console.info.mock.calls)).not.toMatch(/private|TEST-|APP_USR-|https:|@|3682619025|access_token|refresh_token/);
    });
  it.each([
    { tags: [] }, { id: 999 }, { tags: 'test_user' }, { country_id: 'US' }, { site_id: 'MLA' },
    { status: { site_status: 'active', mercadopago_tc_accepted: false, sell: { allow: true } } }
  ])('never logs a family for unverified or real account data %j', async overrides => {
    queue({ ...profile(), ...overrides });
    await expect(getProviderConnection('mercadopago', savedConnection())).rejects.toBeDefined();
    expect(console.info).not.toHaveBeenCalled();
  });
  it('never logs a family when authenticated profile access fails', async () => {
    queue(new Response(JSON.stringify({ message: 'private-token' }), { status: 403 }));
    await expect(getProviderConnection('mercadopago', savedConnection())).rejects.toBeDefined();
    expect(console.info).not.toHaveBeenCalled();
  });
  it.each([['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production'], ['VERCEL_ENV', 'development'], ['PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', '']])(
    'never logs a family outside approved test scope: %s=%s', async (key, value) => {
      const saved = savedConnection(); vi.stubEnv(key, value); const fetch = queue(profile());
      await expect(getProviderConnection('mercadopago', saved)).rejects.toBeDefined();
      expect(fetch).not.toHaveBeenCalled(); expect(console.info).not.toHaveBeenCalled();
    });
  it('does not log or add a test proof call to ordinary live readiness', async () => {
    const saved = savedConnection({ proof: false, mode: 'live' });
    vi.stubEnv('PAYMENT_MODE', 'live'); vi.stubEnv('VERCEL_ENV', 'production');
    const fetch = queue(profile());
    await expect(getProviderConnection('mercadopago', saved)).resolves.toMatchObject({ ready: true });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.mercadopago.com/users/me']);
    expect(console.info).not.toHaveBeenCalled();
  });
});

describe('MP missing-mode test-account proof', () => {
  it('binds the missing-mode token to an authenticated allowlisted MX test seller without manufacturing a mode value', async () => {
    const fetch = queue(token(), profile());
    const result = await connect();
    expect(result).toMatchObject({ provider: 'mercadopago', accountId, mode: 'test', country: 'MX', currency: 'MXN', status: 'ready', enabled: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe('https://api.mercadolibre.com/users/me');
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer private_access');
    expect(JSON.parse(fetch.mock.calls[0][1].body).test_token).toBe('true');
    const credentials = decryptCredentials(result.credentials, `connection:${result.connectionVersionId}`);
    expect(credentials.modeVerification).toEqual({ method: proofMethod, accountId });
    expect(credentials).not.toHaveProperty('live_mode');
    expect(JSON.stringify(result)).not.toMatch(/private_|test_user|modeVerification|email/);
  });

  it.each(['', '  ', '0', '03682619025', `${accountId},invalid`, `${accountId},`, '999'])('fails closed for unavailable or invalid allowlist %s before account lookup', async ids => {
    vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', ids);
    const fetch = queue(token(), profile());
    await expect(connect()).rejects.toMatchObject({ code: 'payment_mode_mismatch', providerDiagnostic: 'mp_live_mode_missing' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([['live', 'test', 'preview'], ['test', 'live', 'preview'], ['test', 'test', 'production'], ['test', 'test', 'development']])(
    'cannot activate through runtime %s, override %s, environment %s', async (activeMode, mode, environment) => {
      vi.stubEnv('PAYMENT_MODE', activeMode); vi.stubEnv('VERCEL_ENV', environment);
      expect(getPaymentConfig('mercadopago', mode).testSellerIds).toEqual([]);
      const fetch = queue(token(), profile());
      await expect(connect({ mode })).rejects.toMatchObject({ code: 'payment_mode_mismatch' });
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  it.each([true, 'false', 'true', null, 0, {}])('never replaces explicit live_mode %j with account-tag proof', async live_mode => {
    const fetch = queue({ ...token(), live_mode }, profile());
    await expect(connect()).rejects.toMatchObject({ code: 'payment_mode_mismatch' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('requires own-field absence, not an own undefined value', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...token(), live_mode: undefined }) });
    vi.stubGlobal('fetch', fetch);
    await expect(connect()).rejects.toMatchObject({ code: 'payment_mode_mismatch' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([0, -1, null, '3600', undefined, Number.MAX_VALUE])('rejects invalid expires_in %j before profile access or persistence', async expires_in => {
    const fetch = queue({ ...token(), expires_in }, profile());
    await expect(connect()).rejects.toMatchObject({ providerDiagnostic: 'mp_test_expiry_invalid' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([{ access_token: ' ' }, { refresh_token: ' ' }, { access_token: {} }, { refresh_token: {} }])('rejects malformed token strings %j', async overrides => {
    const fetch = queue({ ...token(), ...overrides });
    await expect(connect()).rejects.toMatchObject({ providerDiagnostic: 'mp_test_token_invalid' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    [{ id: 999 }, 'mp_test_account_id_mismatch'],
    [{ id: '03682619025' }, 'mp_test_account_id_mismatch'],
    [{ tags: 'test_user' }, 'mp_test_tags_invalid'],
    [{ tags: undefined, is_test_user: true }, 'mp_test_tags_invalid'],
    [{ tags: ['normal'], nickname: 'TESTUSER123' }, 'mp_test_tag_missing'],
    [{ tags: ['TEST_USER'] }, 'mp_test_tag_missing'],
    [{ country_id: 'US' }, 'mp_test_country_site_mismatch'],
    [{ site_id: 'MLA' }, 'mp_test_country_site_mismatch'],
    [{ country_id: undefined }, 'mp_test_country_site_mismatch'],
    [{ status: { site_status: 'active', mercadopago_tc_accepted: true, sell: { allow: false } } }, 'mp_test_account_not_ready']
  ])('rejects unverified account response %j with a fixed redacted diagnostic', async (overrides, diagnostic) => {
    queue(token(), { ...profile(), ...overrides });
    const error = await connect().catch(value => value);
    expect(error).toMatchObject({ code: 'payment_mode_mismatch', providerDiagnostic: diagnostic });
    expect(JSON.stringify(error)).not.toMatch(/private|https:|user_id|@|3682619025/);
  });
  it.each([401, 403, 500])('maps profile HTTP %i to a fixed diagnostic without forwarding its body', async status => {
    queue(token(), new Response(JSON.stringify({ message: 'private_profile_failure', access_token: 'private' }), { status }));
    await expect(connect()).rejects.toMatchObject({ providerDiagnostic: 'mp_test_profile_rejected' });
  });
  it('maps profile network failure to a fixed diagnostic', async () => {
    const fetch = queue(token()); fetch.mockRejectedValueOnce(new Error('private https://secret.test'));
    await expect(connect()).rejects.toMatchObject({ providerDiagnostic: 'mp_test_profile_unavailable' });
  });
});

describe('test-account proof throughout token lifetime', () => {
  it.each([['PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', ''], ['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production']])(
    'rejects cached proof when %s changes, before any provider request', async (key, value) => {
      const saved = savedConnection(); vi.stubEnv(key, value); const fetch = queue(profile());
      await expect(getProviderAccessToken('mercadopago', saved)).rejects.toMatchObject({ providerDiagnostic: 'mp_test_scope_unavailable' });
      expect(fetch).not.toHaveBeenCalled();
    });
  it('rechecks cached account proof before preference creation and refuses a lost test tag', async () => {
    const fetch = queue({ ...profile(), tags: ['normal'] });
    await expect(createProviderCheckout(checkout(savedConnection()))).rejects.toMatchObject({ providerDiagnostic: 'mp_test_tag_missing' });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.mercadolibre.com/users/me']);
  });
  it('refuses preference recovery when the cached proof is outside the current allowlist', async () => {
    const saved = savedConnection(); vi.stubEnv('PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', ''); const fetch = queue(profile());
    await expect(createProviderCheckout(checkout(saved, { recoverOnly: true }))).rejects.toMatchObject({ providerDiagnostic: 'mp_test_scope_unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('proves a missing-mode refresh using its NEW token and updates only the original account version', async () => {
    const saved = savedConnection({ expired: true }); const versionPath = `paymentConnectionVersions/${saved.connectionVersionId}`;
    const replacement = { ...saved, accountId: '999', connectionVersionId: 'new_version' };
    const db = paymentDb({ [versionPath]: saved, 'paymentConnections/store1_mercadopago': replacement }); saved._db = db;
    const fetch = queue(token(), profile());
    expect(await getProviderAccessToken('mercadopago', saved)).toBe('private_access');
    const request = JSON.parse(fetch.mock.calls[0][1].body);
    expect(request).toMatchObject({ grant_type: 'refresh_token', test_token: 'true', refresh_token: 'old_private_refresh' });
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer private_access');
    expect(decryptCredentials(db.docs.get(versionPath).credentials)).toMatchObject({ refreshToken: 'private_refresh', modeVerification: { method: proofMethod, accountId } });
    expect(db.docs.get('paymentConnections/store1_mercadopago')).toBe(replacement);
  });
  it.each([{ user_id: 999 }, { live_mode: true }, { live_mode: 'false' }, { live_mode: null }, { expires_in: 0 }])(
    'does not persist rejected refresh response %j', async overrides => {
      const saved = savedConnection({ expired: true }); const versionPath = `paymentConnectionVersions/${saved.connectionVersionId}`;
      const original = saved.credentials; const db = paymentDb({ [versionPath]: saved }); saved._db = db;
      const fetch = queue({ ...token(), ...overrides }, profile());
      await expect(getProviderAccessToken('mercadopago', saved)).rejects.toBeDefined();
      expect(db.docs.get(versionPath).credentials).toEqual(original);
      expect(db.docs.get(versionPath).refreshLease).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  it('leaves old encrypted credentials and clears the lease when refreshed account proof fails', async () => {
    const saved = savedConnection({ expired: true }); const versionPath = `paymentConnectionVersions/${saved.connectionVersionId}`;
    const original = saved.credentials; const db = paymentDb({ [versionPath]: saved }); saved._db = db;
    queue(token(), { ...profile(), tags: [] });
    await expect(getProviderAccessToken('mercadopago', saved)).rejects.toMatchObject({ providerDiagnostic: 'mp_test_tag_missing' });
    expect(db.docs.get(versionPath).credentials).toEqual(original);
    expect(db.docs.get(versionPath).refreshLease).toBeNull();
  });
  it('keeps live refresh unchanged without a test flag or account-proof request', async () => {
    vi.stubEnv('PAYMENT_MODE', 'live'); vi.stubEnv('VERCEL_ENV', 'production');
    const saved = savedConnection({ expired: true, proof: false, mode: 'live' });
    const db = paymentDb({ [`paymentConnectionVersions/${saved.connectionVersionId}`]: saved }); saved._db = db;
    const fetch = queue({ ...token(), live_mode: true });
    expect(await getProviderAccessToken('mercadopago', saved)).toBe('private_access');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty('test_token');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('MP test checkout host enforcement', () => {
  const testUrl = 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1';
  it.each(['https://sandbox.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1',
    'https://www.mercadopago.com.mx.evil.test/pay', 'https://user:private@www.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1',
    'https://www.mercadopago.com.mx:444/pay', 'http://www.mercadopago.com.mx/pay',
    'https://www.mercadopago.com.mx/pay?pref_id=pref1', 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=other',
    `${testUrl}&pref_id=pref1`, `${testUrl}&redirect=https://evil.test`, `${testUrl}#secret`,
    'https://www.mercadopago.com.mx/checkout/v1/redirect'])('rejects %s in both URL-validation paths', async url => {
    expect(validateHostedPaymentUrl('mercadopago', url, 'test', 'pref1')).toBeNull();
    const args = checkout(savedConnection());
    queue(profile(), { total: 0, elements: [] }, preferenceFor(args, { init_point: url }));
    await expect(createProviderCheckout(args)).rejects.toMatchObject({ code: 'provider_checkout_invalid' });
  });
  it.each([true, false])('uses returned init_point after fresh synthetic proof, including provenance=%s', async proof => {
    expect(validateHostedPaymentUrl('mercadopago', testUrl, 'test', 'pref1')).toBe(testUrl);
    expect(validateHostedPaymentUrl('mercadopago', testUrl, 'test')).toBeNull();
    expect(validateHostedPaymentUrl('mercadopago', testUrl)).toBeNull();
    expect(validateHostedPaymentUrl('mercadopago', 'https://www.mercadopago.com.mx/pay', 'live')).toBeTruthy();
    const args = checkout(savedConnection({ proof }));
    const fetch = queue(profile(), { total: 0, elements: [] }, preferenceFor(args, {
      init_point: testUrl, sandbox_init_point: 'https://sandbox.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1' }));
    expect(await createProviderCheckout(args)).toMatchObject({ sessionId: 'pref1', url: testUrl });
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/users/me', '/checkout/preferences/search', '/checkout/preferences']);
    expect(fetch.mock.calls[0][1].method).toBe('GET');
    expect(fetch.mock.calls[2][1].method).toBe('POST');
  });
  it.each([['PAYMENT_MERCADOPAGO_TEST_SELLER_IDS', ''], ['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production']])(
    'cannot open the test init_point using legacy boolean-mode credentials after %s changes', async (key, value) => {
      const saved = savedConnection({ proof: false }); vi.stubEnv(key, value); const fetch = queue();
      await expect(createProviderCheckout(checkout(saved, { recoverOnly: true }))).rejects.toMatchObject({ providerDiagnostic: 'mp_test_scope_unavailable' });
      expect(fetch).not.toHaveBeenCalled();
    });
  it('does not fall back to sandbox_init_point or invent init_point when it is missing', async () => {
    const args = checkout(savedConnection());
    queue(profile(), { total: 0, elements: [] }, preferenceFor(args, {
      sandbox_init_point: 'https://sandbox.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1' }));
    await expect(createProviderCheckout(args)).rejects.toMatchObject({ code: 'provider_checkout_invalid' });
  });
  it.each([{ external_reference: 'other' }, { marketplace_fee: 0 }, { items: [{ unit_price: 99, quantity: 1, currency_id: 'MXN' }] },
    { items: [{ unit_price: 100, quantity: 1, currency_id: 'USD' }] }, { expires: false }, { expiration_date_to: '2099-01-01T00:00:00Z' }])(
    'rejects a newly created preference with changed binding %j before exposing its URL', async changed => {
      const args = checkout(savedConnection());
      const fetch = queue(profile(), { total: 0, elements: [] }, preferenceFor(args, { init_point: testUrl, ...changed }));
      await expect(createProviderCheckout(args)).rejects.toMatchObject({ code: 'payment_reference_mismatch' });
      expect(fetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
    });
});

describe('existing MP test checkout recovery', () => {
  function existing() {
    const connection = savedConnection();
    const order = { ...checkout(connection).order, orderId: 'order1', sessionId: 'pref1' };
    const preference = { id: 'pref1', external_reference: 'order1', collector_id: Number(accountId), marketplace_fee: 1,
      items: [{ unit_price: 100, quantity: 1, currency_id: 'MXN' }], expires: true,
      expiration_date_to: new Date(order.expiresAt).toISOString(),
      init_point: 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1' };
    return { connection, order, preference };
  }
  it('fetches only the known preference after authenticated proof, with no search or POST', async () => {
    const args = existing(); const fetch = queue(profile(), args.preference);
    expect(await getMercadoPagoTestCheckout(args)).toEqual({ sessionId: 'pref1', url: args.preference.init_point, expiresAt: args.order.expiresAt });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.mercadolibre.com/users/me', 'https://api.mercadopago.com/checkout/preferences/pref1']);
    expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });
  it.each([{ id: 'other' }, { collector_id: 999 }, { external_reference: 'other' }, { marketplace_fee: 0 },
    { items: [{ unit_price: 99, quantity: 1, currency_id: 'MXN' }] }, { items: [{ unit_price: 100, quantity: 1, currency_id: 'USD' }] },
    { expires: false }, { expiration_date_to: '2099-01-01T00:00:00Z' }])('rejects changed preference %j without creating anything', async changed => {
      const args = existing(); const fetch = queue(profile(), { ...args.preference, ...changed });
      await expect(getMercadoPagoTestCheckout(args)).rejects.toMatchObject({ code: 'payment_reference_mismatch' });
      expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    });
  it('does not refresh a URL after reservation expiry', async () => {
    const args = existing(); args.order.expiresAt = Date.now() - 1; const fetch = queue();
    await expect(getMercadoPagoTestCheckout(args)).rejects.toMatchObject({ code: 'payment_checkout_expired' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('still rejects a real account before querying the stored preference', async () => {
    const args = existing(); args.connection = savedConnection({ proof: false }); const fetch = queue({ ...profile(), tags: ['normal'] });
    await expect(getMercadoPagoTestCheckout(args)).rejects.toMatchObject({ providerDiagnostic: 'mp_test_tag_missing' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
