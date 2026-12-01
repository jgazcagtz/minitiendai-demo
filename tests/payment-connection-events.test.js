import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcileProviderConnectionEvent } from '../api/lib/payment-providers.js';
import { paymentDb } from './helpers/payment-db.js';

const instant = Date.parse('2026-09-12T12:00:00Z');
const completed = { id: 'event1', event_type: 'MERCHANT.ONBOARDING.COMPLETED', create_time: new Date(instant).toISOString(), resource: { merchant_id: 'MERCHANT1' } };
const revoked = { ...completed, id: 'event2', event_type: 'MERCHANT.PARTNER-CONSENT.REVOKED' };
const stored = { provider: 'paypal', mode: 'test', storeId: 'store1', ownerId: 'owner1', accountId: 'MERCHANT1', connectionVersionId: 'version1',
  country: 'MX', currency: 'MXN', enabled: false, status: 'requirements_due', agreementVersion: '2026-09-12-v1', agreementAcceptedAt: new Date(instant - 60000),
  authorizationGrantedAt: new Date(instant - 30000), credentials: { encrypted: 'keep-credentials' } };
const merchant = { merchant_id: 'MERCHANT1', country: 'MX', primary_currency: 'MXN', payments_receivable: true, primary_email_confirmed: true,
  products: [{ name: 'EXPRESS_CHECKOUT', status: 'ACTIVE' }], oauth_integrations: [{ oauth_third_party: [{ partner_client_id: 'client1', scopes: ['PAYMENT', 'REFUND', 'PARTNER_FEE', 'READ_SELLER_DISPUTE'] }] }] };
function database(extra = {}) { return paymentDb({ 'stores/store1': { userId: 'owner1' }, 'paymentConnections/store1_paypal': structuredClone(stored),
  'paymentConnectionVersions/version1': structuredClone(stored), ...extra }); }
function queue(account = merchant) {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'token' })))
    .mockResolvedValueOnce(new Response(JSON.stringify(account)));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
beforeEach(() => {
  vi.stubEnv('PAYMENT_MODE', 'test');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_CLIENT_ID', 'client1');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_CLIENT_SECRET', 'secret1');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_PARTNER_ID', 'partner1');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_BN_CODE', 'BN1');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('verified PayPal account events', () => {
  it('refreshes incomplete onboarding from current permissions and keeps account archives intact', async () => {
    const db = database(); const fetch = queue();
    expect(await reconcileProviderConnectionEvent(db, 'paypal', completed, 'test')).toEqual({ handled: true, updated: 1 });
    expect(fetch.mock.calls[1][0]).toContain('/partners/partner1/merchant-integrations/MERCHANT1');
    for (const path of ['paymentConnections/store1_paypal', 'paymentConnectionVersions/version1']) {
      expect(db.docs.get(path)).toMatchObject({ status: 'ready', enabled: true, credentials: stored.credentials, lastConnectionEventId: 'event1' });
    }
    expect(await reconcileProviderConnectionEvent(db, 'paypal', completed, 'test')).toEqual({ handled: true, ignored: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('does not enable a seller missing refund permission despite a completed event', async () => {
    const db = database(); queue({ ...merchant, oauth_integrations: [{ oauth_third_party: [{ partner_client_id: 'client1', scopes: ['PAYMENT', 'PARTNER_FEE'] }] }] });
    await reconcileProviderConnectionEvent(db, 'paypal', completed, 'test');
    expect(db.docs.get('paymentConnections/store1_paypal')).toMatchObject({ enabled: false, status: 'requirements_due', statusReason: 'payment_account_not_ready' });
  });
  it('disables revoked authorization without calling inaccessible APIs and preserves other modes/accounts', async () => {
    const db = database({ 'paymentConnections/store2_paypal': { ...stored, storeId: 'store2', mode: 'live', enabled: true, status: 'ready' },
      'paymentConnections/store3_paypal': { ...stored, storeId: 'store3', accountId: 'OTHER', enabled: true, status: 'ready' } });
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    await reconcileProviderConnectionEvent(db, 'paypal', revoked, 'test');
    expect(fetch).not.toHaveBeenCalled();
    expect(db.docs.get('paymentConnections/store1_paypal')).toMatchObject({ enabled: false, status: 'disconnected', statusReason: 'payment_consent_revoked', credentials: stored.credentials });
    expect(db.docs.get('paymentConnectionVersions/version1')).toMatchObject({ enabled: false, credentials: stored.credentials });
    expect(db.docs.get('paymentConnections/store2_paypal').enabled).toBe(true);
    expect(db.docs.get('paymentConnections/store3_paypal').enabled).toBe(true);
  });
  it('does not undo manual disconnects or apply revocation from an earlier authorization', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const disconnected = database({ 'paymentConnections/store1_paypal': { ...stored, status: 'disconnected', disabledAt: new Date(instant - 1000) } });
    await reconcileProviderConnectionEvent(disconnected, 'paypal', completed, 'test');
    expect(disconnected.docs.get('paymentConnections/store1_paypal').status).toBe('disconnected');
    const renewed = database({ 'paymentConnections/store1_paypal': { ...stored, enabled: true, status: 'ready', authorizationGrantedAt: new Date(instant + 1000) } });
    await reconcileProviderConnectionEvent(renewed, 'paypal', revoked, 'test');
    expect(renewed.docs.get('paymentConnections/store1_paypal').enabled).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('gives revocation precedence over completion with the same timestamp', async () => {
    const db = database(); queue();
    await reconcileProviderConnectionEvent(db, 'paypal', completed, 'test');
    await reconcileProviderConnectionEvent(db, 'paypal', revoked, 'test');
    await reconcileProviderConnectionEvent(db, 'paypal', completed, 'test');
    expect(db.docs.get('paymentConnections/store1_paypal')).toMatchObject({ enabled: false, lastConnectionEventId: 'event2' });
  });
  it('rejects ownership or country changes and ignores unrelated events', async () => {
    const db = database({ 'stores/store1': { userId: 'newOwner' } }); queue();
    await reconcileProviderConnectionEvent(db, 'paypal', completed, 'test');
    expect(db.docs.get('paymentConnections/store1_paypal')).toMatchObject({ enabled: false, statusReason: 'payment_owner_changed' });
    const foreign = database(); queue({ ...merchant, country: 'US' });
    await reconcileProviderConnectionEvent(foreign, 'paypal', completed, 'test');
    expect(foreign.docs.get('paymentConnections/store1_paypal')).toMatchObject({ enabled: false, statusReason: 'payment_account_country_unsupported' });
    expect(await reconcileProviderConnectionEvent(db, 'stripe', completed, 'test')).toEqual({ handled: false });
    expect(await reconcileProviderConnectionEvent(db, 'paypal', { ...completed, resource: { merchant_id: 'MERCHANT1', partner_client_id: 'otherApp' } }, 'test')).toEqual({ handled: true, ignored: true });
  });
  it('leaves readiness unchanged if PayPal cannot verify a completion event', async () => {
    const db = database(); vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(reconcileProviderConnectionEvent(db, 'paypal', completed, 'test')).rejects.toMatchObject({ code: 'payment_provider_unavailable' });
    expect(db.docs.get('paymentConnections/store1_paypal')).toEqual(stored);
  });
});
