import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beginProviderConnection, getProviderDispute, getProviderPayment, refundProviderPayment } from '../api/lib/payment-providers.js';

vi.mock('../api/lib/firebase-admin.js', () => ({ getFirestoreDb: vi.fn() }));
const connection = { provider: 'paypal', mode: 'test', accountId: 'SELLER', currency: 'MXN' };
const unit = { custom_id: 'order1', payee: { merchant_id: 'SELLER' }, amount: { currency_code: 'MXN', value: '10.00' },
  payment_instruction: { platform_fees: [{ amount: { currency_code: 'MXN', value: '0.10' } }] }, payments: { captures: [{ id: 'CAPTURE' }] } };
const refundArgs = { provider: 'paypal', connection, providerPaymentId: 'CAPTURE', amountMinor: 100, feeRefundMinor: 1, idempotencyKey: 'operation1' };
const disputeArgs = { provider: 'paypal', connection, disputeId: 'PP-D-1', providerPaymentId: 'CAPTURE', amountMinor: 1000, currency: 'MXN' };
const dispute = { dispute_id: 'PP-D-1', update_time: '2026-09-19T12:00:00Z', status: 'RESOLVED',
  dispute_outcome: { outcome_code: 'RESOLVED_SELLER_FAVOUR' }, disputed_transactions: [{ seller_transaction_id: 'CAPTURE',
    seller: { merchant_id: 'SELLER' }, gross_amount: { currency_code: 'MXN', value: '10.00' } }] };
function queue(...values) {
  const fetch = vi.fn();
  for (const value of values) fetch.mockResolvedValueOnce(new Response(JSON.stringify(value), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
beforeEach(() => {
  vi.stubEnv('PAYMENT_MODE', 'test');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_CLIENT_ID', 'fixture_client');
  vi.stubEnv('PAYMENT_PAYPAL_TEST_CLIENT_SECRET', 'fixture_secret');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('PayPal captured payment risks', () => {
  it.each(['CHARGEBACK', 'BUYER_COMPLAINT'])('preserves capture identity and commission while holding %s', async reason => {
    queue({ access_token: 'fixture' }, { id: 'PP_ORDER', status: 'COMPLETED', purchase_units: [unit] },
      { id: 'CAPTURE', status: 'PENDING', status_details: { reason }, amount: unit.amount,
        seller_receivable_breakdown: { platform_fees: unit.payment_instruction.platform_fees } });
    expect(await getProviderPayment({ provider: 'paypal', connection, sessionId: 'PP_ORDER', providerPaymentId: 'CAPTURE' }))
      .toMatchObject({ status: 'disputed', riskReason: reason, providerPaymentId: 'CAPTURE', amountMinor: 1000, feeMinor: 10 });
  });
  it('does not turn an ordinary pending eCheck into a dispute', async () => {
    queue({ access_token: 'fixture' }, { id: 'PP_ORDER', status: 'COMPLETED', purchase_units: [unit] },
      { id: 'CAPTURE', status: 'PENDING', status_details: { reason: 'ECHECK' }, amount: unit.amount });
    expect(await getProviderPayment({ provider: 'paypal', connection, sessionId: 'PP_ORDER' })).toMatchObject({ status: 'pending' });
  });
});

describe('PayPal authenticated dispute resolution', () => {
  it('requests seller dispute read consent without requesting dispute mutation permissions', async () => {
    const fetch = queue({ access_token: 'fixture' }, { links: [{ rel: 'action_url', href: 'https://www.sandbox.paypal.com/onboarding' }] });
    await beginProviderConnection({ provider: 'paypal', mode: 'test', state: 'state1', trackingId: 'tracking1',
      returnUrl: 'https://sandbox.minitiendai.com/api/payments/callback' });
    expect(JSON.parse(fetch.mock.calls[1][1].body).operations[0].api_integration_preference.rest_api_integration.third_party_details.features)
      .toEqual(['PAYMENT', 'REFUND', 'PARTNER_FEE', 'READ_SELLER_DISPUTE']);
  });
  it('reads seller-scoped dispute truth and exposes only bound lifecycle metadata', async () => {
    const fetch = queue({ access_token: 'fixture' }, { ...dispute, messages: [{ content: 'private' }] });
    const result = await getProviderDispute(disputeArgs);
    expect(result).toEqual({ id: 'PP-D-1', providerPaymentId: 'CAPTURE', status: 'RESOLVED', outcome: 'RESOLVED_SELLER_FAVOUR', updatedAt: Date.parse(dispute.update_time) });
    expect(fetch.mock.calls[1][0]).toBe('https://api-m.sandbox.paypal.com/v1/customer/disputes/PP-D-1');
    expect(fetch.mock.calls[1][1].headers['PayPal-Auth-Assertion']).toBeTruthy();
  });
  it.each([
    { dispute_id: 'OTHER' }, { update_time: 'invalid' },
    { disputed_transactions: [{ seller_transaction_id: 'OTHER' }] },
    { disputed_transactions: [{ seller_transaction_id: 'CAPTURE', seller: { merchant_id: 'OTHER' } }] },
    { disputed_transactions: [{ seller_transaction_id: 'CAPTURE', gross_amount: { currency_code: 'USD', value: '10.00' } }] }
  ])('rejects mismatched identity, money or provider chronology: %j', async change => {
    queue({ access_token: 'fixture' }, { ...dispute, ...change });
    await expect(getProviderDispute(disputeArgs)).rejects.toHaveProperty('code');
  });
});

describe('PayPal durable refund receipts', () => {
  it.each(['FAILED', 'CANCELLED'])('returns terminal %s with the receipt so the caller can persist and stop', async providerStatus => {
    queue({ access_token: 'fixture' }, { id: 'REFUND', status: providerStatus, amount: { currency_code: 'MXN', value: '1.00' } });
    expect(await refundProviderPayment(refundArgs)).toEqual({ id: 'REFUND', status: 'failed', providerStatus, amountMinor: 100 });
  });
  it.each(['PENDING', 'COMPLETED'])('polls an existing %s receipt with GET even beyond idempotency retention', async providerStatus => {
    const fetch = queue({ access_token: 'fixture' }, { id: 'REFUND', status: providerStatus, amount: { currency_code: 'MXN', value: '1.00' } });
    expect(await refundProviderPayment({ ...refundArgs, providerRefundId: 'REFUND', requestedAt: 1 }))
      .toMatchObject({ id: 'REFUND', status: providerStatus === 'COMPLETED' ? 'succeeded' : 'pending' });
    expect(fetch.mock.calls[1][0]).toBe('https://api-m.sandbox.paypal.com/v2/payments/refunds/REFUND');
    expect(fetch.mock.calls[1][1].method).toBe('GET');
  });
  it.each([{ id: 'OTHER' }, { status: 'UNKNOWN' }, { amount: { currency_code: 'USD', value: '1.00' } },
    { amount: { currency_code: 'MXN', value: '2.00' } }])('rejects a substituted or invalid refund receipt: %j', async change => {
    queue({ access_token: 'fixture' }, { id: 'REFUND', status: 'COMPLETED', amount: { currency_code: 'MXN', value: '1.00' }, ...change });
    await expect(refundProviderPayment({ ...refundArgs, providerRefundId: 'REFUND' })).rejects.toMatchObject({ code: 'refund_response_invalid' });
  });
  it('does not replay an unknown refund past PayPal request-ID retention', async () => {
    const fetch = queue();
    await expect(refundProviderPayment({ ...refundArgs, requestedAt: Date.now() - 44 * 86_400_000 }))
      .rejects.toMatchObject({ code: 'payment_refund_manual_review' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
