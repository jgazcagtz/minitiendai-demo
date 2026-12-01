import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeProviderConnection } from '../api/lib/payment-providers.js';

vi.mock('../api/lib/firebase-admin.js', () => ({ getFirestoreDb: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const validToken = { access_token: 'private_access', refresh_token: 'private_refresh', live_mode: false,
  user_id: 123, expires_in: 15552000, extra_private: 'provider_data' };
const args = { provider: 'mercadopago', mode: 'test', code: 'private_oauth_code', verifier: 'private_verifier',
  returnUrl: 'https://sandbox.minitiendai.com/api/payments/callback', storeId: 'store1' };

describe('Mercado Pago rejected-token diagnostics', () => {
  it.each([
    ['missing access token', { access_token: undefined }, 'test', 'mp_access_token_missing'],
    ['missing refresh token', { refresh_token: undefined }, 'test', 'mp_refresh_token_missing'],
    ['live token in test mode', { live_mode: true }, 'test', 'mp_live_mode_true'],
    ['absent mode', { live_mode: undefined }, 'test', 'mp_live_mode_missing'],
    ['string false in test mode', { live_mode: 'false' }, 'test', 'mp_live_mode_string_false'],
    ['string true in test mode', { live_mode: 'true' }, 'test', 'mp_live_mode_string_true'],
    ['string false in live mode', { live_mode: 'false' }, 'live', 'mp_live_mode_string_false'],
    ['string true in live mode', { live_mode: 'true' }, 'live', 'mp_live_mode_string_true'],
    ['null mode', { live_mode: null }, 'test', 'mp_live_mode_invalid'],
    ['numeric mode', { live_mode: 0 }, 'test', 'mp_live_mode_invalid'],
    ['arbitrary string mode', { live_mode: 'private_provider_value' }, 'test', 'mp_live_mode_invalid'],
    ['object mode', { live_mode: { private: 'provider_data' } }, 'test', 'mp_live_mode_invalid'],
    ['test token in live mode', { live_mode: false }, 'live', 'mp_live_mode_false'],
    ['multiple invalid fields', { access_token: undefined, refresh_token: undefined, live_mode: true }, 'test', 'mp_access_token_missing']
  ])('preserves rejection for %s without attaching secret values', async (_name, overrides, mode, diagnostic) => {
    vi.stubEnv('PAYMENT_MODE', mode);
    vi.stubEnv('VERCEL_ENV', 'preview');
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...validToken, ...overrides }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const error = await completeProviderConnection({ ...args, mode }).catch(value => value);
    expect(error).toMatchObject({ status: 409, code: 'payment_mode_mismatch', providerDiagnostic: diagnostic });
    expect(error.message).toBe('Connect the correct Mercado Pago account mode.');
    expect(Object.keys(error).sort()).toEqual(['code', 'providerDiagnostic', 'status']);
    expect(JSON.stringify(error)).not.toMatch(/private|provider_data|user_id|https:/);
    expect(fetch).toHaveBeenCalledTimes(1); // No account lookup or connection creation after rejected token.
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.grant_type).toBe('authorization_code');
    if (mode === 'test') expect(payload.test_token).toBe('true');
    else expect(payload).not.toHaveProperty('test_token');
  });
});
