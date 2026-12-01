import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeProviderConnection } from '../api/lib/payment-providers.js';

vi.mock('../api/lib/firebase-admin.js', () => ({ getFirestoreDb: vi.fn() }));

// PayPal's reference schema omits country/primary_currency, while its official
// third-party Postman response supplies both. Neither omission nor callback
// claims can substitute for seller-account truth in the MX/MXN pilot.
// https://developer.paypal.com/api/deprecated/partner-referrals/v1/merchant-integration-status
// https://www.postman.com/paypal/paypal-public-api-workspace/documentation/gvcj5ak/paypal-partner-apis
const merchant = {
  merchant_id: 'SELLER_MX', tracking_id: 'server_tracking', payments_receivable: true, primary_email_confirmed: true,
  products: [{ name: 'EXPRESS_CHECKOUT', status: 'ACTIVE' }],
  oauth_integrations: [{ integration_type: 'OAUTH_THIRD_PARTY', integration_method: 'PAYPAL', oauth_third_party: [{
    partner_client_id: 'partner_client', scopes: [
      'https://uri.paypal.com/services/payments/realtimepayment',
      'https://uri.paypal.com/services/payments/refund',
      'https://uri.paypal.com/services/payments/partnerfee',
      'https://uri.paypal.com/services/disputes/read-seller'
    ]
  }] }]
};
function setup(account) {
  vi.stubEnv('PAYMENT_MODE', 'test');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('PAYMENT_CREDENTIAL_KEY', Buffer.alloc(32, 7).toString('base64'));
  vi.stubEnv('PAYMENT_PAYPAL_TEST_CLIENT_ID', 'partner_client');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_CLIENT_SECRET', 'private_secret');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_PARTNER_ID', 'PARTNER');
  const fetch = vi.fn();
  for (const response of [{ access_token: 'private_token' }, { merchant_id: merchant.merchant_id, tracking_id: merchant.tracking_id },
    { access_token: 'private_token' }, account]) {
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(response), { status: 200 }));
  }
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const args = { provider: 'paypal', mode: 'test', trackingId: merchant.tracking_id, storeId: 'store1',
  returnUrl: 'https://sandbox.minitiendai.com/api/payments/callback' };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('PayPal account country and currency proof', () => {
  it('classifies only authenticated pilot sandbox fields without exposing the provider response', async () => {
    setup({ ...merchant, country: 'MX', privateField: 'private_response_payload' });
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://sandbox.minitiendai.com');
    vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'store1');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    await expect(completeProviderConnection(args)).rejects.toMatchObject({ code: 'payment_account_country_unsupported' });
    expect(log).toHaveBeenCalledExactlyOnceWith('[payment-paypal-test]', { stage: 'authenticated_account',
      account: 'matched', country: 'expected', currency: 'missing', paymentsReceivable: true, emailConfirmed: true,
      feePermission: true, paymentPermission: true, refundPermission: true, disputeReadPermission: true, expressCheckoutActive: true });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|SELLER|server_tracking|https:|partner_client/);
  });

  it.each([
    ['PAYMENT_MODE', 'live'], ['VERCEL_ENV', 'production'], ['VERCEL_ENV', 'development'],
    ['PAYMENT_PUBLIC_BASE_URL', 'https://minitiendai.com'], ['PAYMENT_PILOT_STORE_IDS', 'other_store']
  ])('does not emit sandbox classifications outside the exact scope: %s=%s', async (key, value) => {
    setup({ ...merchant, country: 'MX', primary_currency: 'MXN' });
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://sandbox.minitiendai.com');
    vi.stubEnv('PAYMENT_PILOT_STORE_IDS', 'store1'); vi.stubEnv(key, value);
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    await completeProviderConnection(args);
    expect(log).not.toHaveBeenCalled();
  });

  it('uses authenticated seller-status geography and currency when PayPal returns them', async () => {
    const fetch = setup({ ...merchant, country: 'MX', primary_currency: 'MXN' });
    expect(await completeProviderConnection(args)).toMatchObject({
      accountId: 'SELLER_MX', country: 'MX', currency: 'MXN', mode: 'test', status: 'ready', enabled: true
    });
    expect(fetch.mock.calls[1][0]).toBe('https://api-m.sandbox.paypal.com/v1/customer/partners/PARTNER/merchant-integrations?tracking_id=server_tracking');
    expect(fetch.mock.calls[3][0]).toBe('https://api-m.sandbox.paypal.com/v1/customer/partners/PARTNER/merchant-integrations/SELLER_MX');
  });

  it.each([
    ['the documented schema with no geography fields', {}],
    ['country alone', { country: 'MX' }],
    ['currency alone', { primary_currency: 'MXN' }],
    ['a Mexican account with a different primary currency', { country: 'MX', primary_currency: 'USD' }],
    ['a different country holding MXN', { country: 'US', primary_currency: 'MXN' }]
  ])('fails closed for %s despite an otherwise completed consent', async (_name, accountFields) => {
    setup({ ...merchant, ...accountFields });
    await expect(completeProviderConnection({ ...args, country: 'MX', currency: 'MXN', merchantIdInPayPal: 'CALLBACK_CLAIM' }))
      .rejects.toMatchObject({ status: 409, code: 'payment_account_country_unsupported' });
  });

  it('does not bind a different seller returned by the status endpoint', async () => {
    setup({ ...merchant, merchant_id: 'OTHER_SELLER', country: 'MX', primary_currency: 'MXN' });
    await expect(completeProviderConnection(args)).rejects.toMatchObject({ status: 409, code: 'payment_account_country_unsupported' });
  });
});
