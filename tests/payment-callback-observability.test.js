import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import handler from '../api/payments/callback.js';
import { getFirestoreDb } from '../api/lib/auth-middleware.js';
import { completeProviderConnection } from '../api/lib/payment-providers.js';
import { getPaymentConfig, MP_TEST_OAUTH_PROBE } from '../api/lib/payment-config.js';

vi.mock('../api/lib/auth-middleware.js', () => ({
  getFirestoreDb: vi.fn(), checkRateLimit: vi.fn().mockResolvedValue(true),
  getRequestId: vi.fn((_req, res) => { res.setHeader('x-request-id', 'callback_request_1'); return 'callback_request_1'; }),
  sendError: vi.fn((res, value) => res.status(value.status).json({ error: { code: value.code } }))
}));
vi.mock('../api/lib/payment-providers.js', () => ({
  completeProviderConnection: vi.fn(), paymentMillis: value => value.getTime()
}));
vi.mock('../api/lib/payment-config.js', async () => ({
  ...await vi.importActual('../api/lib/payment-config.js'),
  getPaymentConfig: vi.fn(() => ({ mode: 'test', origin: 'https://sandbox.minitiendai.com' })),
  requirePaymentOnboardingAvailability: vi.fn(), decryptCredentials: vi.fn(() => ({ verifier: 'private_verifier' }))
}));
vi.mock('../api/payments/connect.js', () => ({
  paymentRouteError: (res, error) => res.status(error.status || 500).json({ error: { code: error.status ? error.code : 'payment_unavailable' } })
}));

const state = 'x'.repeat(43);
const nonce = 'private_cookie_nonce';
const hash = value => createHash('sha256').update(value).digest('hex');
function request({ validCookie = true } = {}) {
  const req = { method: 'GET', url: `/api/payments/callback?state=${state}&code=private_authorization_code&provider=attacker`,
    headers: { cookie: validCookie ? `payment_connect_${hash(state).slice(0, 16)}=${nonce}` : 'private_unrelated_cookie' } };
  const res = { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; }, end() {} };
  return { req, res };
}

let stateRecord;
beforeEach(() => {
  vi.clearAllMocks();
  stateRecord = { provider: 'paypal', mode: 'test', storeId: 'store1', ownerId: 'seller1',
    nonceHash: hash(nonce), expiresAt: new Date(Date.now() + 600_000), verifier: { private: 'encrypted' } };
  getFirestoreDb.mockReturnValue({ collection: name => ({ doc: id => ({ path: `${name}/${id}`, get: async () => ({ exists: false, data: () => undefined }) }) }),
    runTransaction: callback => callback({ update: vi.fn(), get: async ref => ({ exists: true,
      data: () => ref.path.startsWith('_payment_oauth/') ? stateRecord : { userId: 'seller1' } }) }) });
});
afterEach(() => vi.restoreAllMocks());

describe('callback failure observability', () => {
  it('never persists a probe state even if its adapter unexpectedly returns a connection', async () => {
    stateRecord = { ...stateRecord, provider: 'mercadopago', oauthPurpose: MP_TEST_OAUTH_PROBE,
      probeAccountId: '3682619025', probeConnectionVersionId: 'a'.repeat(64) };
    getPaymentConfig.mockReturnValueOnce({ mode: 'test', origin: 'https://sandbox.minitiendai.com', testOAuthProbeEnabled: true,
      pilotStoreIds: ['store1'], testSellerIds: ['3682619025'] });
    const set = vi.fn();
    const saved = { storeId: 'store1', ownerId: 'seller1', provider: 'mercadopago', mode: 'test', country: 'MX', currency: 'MXN',
      accountId: '3682619025', connectionVersionId: 'a'.repeat(64), status: 'ready', enabled: true };
    getFirestoreDb.mockReturnValue({ collection: name => ({ doc: id => ({ path: `${name}/${id}`, get: async () => ({ exists: true, data: () => saved }) }) }),
      runTransaction: callback => callback({ update: vi.fn(), set, get: async ref => ({ exists: true,
        data: () => ref.path.startsWith('_payment_oauth/') ? stateRecord : { userId: 'seller1' } }) }) });
    completeProviderConnection.mockResolvedValueOnce({ ...saved });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { req, res } = request(); await handler(req, res);
    expect(completeProviderConnection).toHaveBeenCalledOnce();
    expect(res.body.error.code).toBe('payment_oauth_probe_unavailable'); expect(set).not.toHaveBeenCalled();
    expect(res.headers).not.toHaveProperty('Location');
  });
  it.each(['mp_access_token_missing', 'mp_refresh_token_missing', 'mp_live_mode_true', 'mp_live_mode_false',
    'mp_live_mode_missing', 'mp_live_mode_string_false', 'mp_live_mode_string_true', 'mp_live_mode_invalid',
    'mp_test_scope_unavailable', 'mp_test_token_invalid', 'mp_test_expiry_invalid', 'mp_test_profile_rejected',
    'mp_test_profile_unavailable', 'mp_test_account_id_mismatch', 'mp_test_tags_invalid', 'mp_test_tag_missing',
    'mp_test_country_site_mismatch', 'mp_test_account_not_ready'])(
    'logs only the fixed MP token diagnostic %s', async providerDiagnostic => {
      stateRecord.provider = 'mercadopago';
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      completeProviderConnection.mockRejectedValue(Object.assign(new Error('private_token_body'), {
        status: 409, code: 'payment_mode_mismatch', providerDiagnostic,
        access_token: 'private_access_token', refresh_token: 'private_refresh_token', user_id: 'private_user_id',
        url: 'https://private.invalid?code=private_oauth'
      }));
      const { req, res } = request();
      await handler(req, res);
      expect(res.statusCode).toBe(409);
      expect(res.body.error.code).toBe('payment_mode_mismatch');
      expect(log).toHaveBeenCalledExactlyOnceWith('[payment-callback]', {
        code: 'payment_mode_mismatch', requestId: 'callback_request_1', provider: 'mercadopago', mode: 'test', providerDiagnostic
      });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|https:|state=|code=/);
      expect(JSON.stringify(res.body)).not.toContain(providerDiagnostic);
    });

  it.each([
    ['mercadopago', 'payment_mode_mismatch', 'private_arbitrary_diagnostic'],
    ['mercadopago', 'payment_mode_mismatch', 'mp_live_mode_string_false_private'],
    ['paypal', 'payment_mode_mismatch', 'mp_live_mode_true'],
    ['mercadopago', 'payment_provider_rejected', 'mp_live_mode_true']
  ])('excludes untrusted or unrelated diagnostic values for %s/%s', async (provider, code, providerDiagnostic) => {
    stateRecord.provider = provider;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    completeProviderConnection.mockRejectedValue(Object.assign(new Error('private'), { status: 409, code, providerDiagnostic }));
    const { req, res } = request();
    await handler(req, res);
    expect(log.mock.calls[0][1]).not.toHaveProperty('providerDiagnostic');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('records the exact known post-consumption code and trusted context without OAuth material', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    completeProviderConnection.mockRejectedValue(Object.assign(new Error('private provider body https://secret.invalid?token=private_token'),
      { status: 409, code: 'payment_account_country_unsupported', response: { secret: 'private_client_secret' } }));
    const { req, res } = request();
    await handler(req, res);
    expect(res.statusCode).toBe(409);
    expect(log).toHaveBeenCalledExactlyOnceWith('[payment-callback]', {
      code: 'payment_account_country_unsupported', requestId: 'callback_request_1', provider: 'paypal', mode: 'test'
    });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|https:|attacker|state=|code=/);
  });

  it('does not infer provider or mode from an unauthenticated callback URL', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { req, res } = request({ validCookie: false });
    await handler(req, res);
    expect(res.statusCode).toBe(403);
    expect(completeProviderConnection).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith('[payment-callback]', {
      code: 'payment_state_invalid', requestId: 'callback_request_1', provider: null, mode: null
    });
  });

  it('collapses an unknown SDK error code instead of logging error-supplied content', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    completeProviderConnection.mockRejectedValue(Object.assign(new Error('private_password'), { code: 'private_lowercase_secret' }));
    const { req, res } = request();
    await handler(req, res);
    expect(res.statusCode).toBe(500);
    expect(log).toHaveBeenCalledExactlyOnceWith('[payment-callback]', {
      code: 'payment_unavailable', requestId: 'callback_request_1', provider: 'paypal', mode: 'test'
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });
});
