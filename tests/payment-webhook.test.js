import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
// The handler meters requests before signature work; the mocked Firestore DB
// cannot run the distributed limiter, so tests use the memory backend.
process.env.RATE_LIMIT_BACKEND = 'memory';
vi.mock('../api/lib/payment-providers.js', () => ({ getProviderAccessToken: vi.fn(async () => 'provider-token'),
  getProviderPayment: vi.fn(), captureProviderPayment: vi.fn(), refundProviderPayment: vi.fn(), loadLedgerConnection: vi.fn(),
  reconcileProviderConnectionEvent: vi.fn() }));
vi.mock('../api/lib/firebase-admin.js', () => ({ getFirestoreDb: vi.fn(() => ({ database: 'test' })), FieldValue: {} }));
const { reconcileProviderConnectionEvent } = await import('../api/lib/payment-providers.js');
const { default: handler, verifyPaymentWebhook, readPaymentWebhookBody, paymentWebhookRisk } = await import('../api/payments/webhook.js');
const now = 1789214400000;
const ts = String(now / 1000);

describe('provider webhook authentication', () => {
  it('routes resolved PayPal disputes to authenticated lookup without trusting the notification outcome', () => {
    expect(paymentWebhookRisk('paypal', { event_type: 'CUSTOMER.DISPUTE.RESOLVED', create_time: new Date(now).toISOString(),
      resource: { dispute_id: 'PP-D-1', status: 'RESOLVED', dispute_outcome: { outcome_code: 'RESOLVED_SELLER_FAVOUR' } } }))
      .toEqual({ dispute: true, disputeId: 'PP-D-1', disputeAt: now });
  });
  it('holds reversed PayPal captures using the verified event time, but not ordinary capture events', () => {
    expect(paymentWebhookRisk('paypal', { event_type: 'PAYMENT.CAPTURE.REVERSED', create_time: new Date(now).toISOString() }))
      .toEqual({ dispute: true, reversalAt: now });
    expect(paymentWebhookRisk('paypal', { event_type: 'PAYMENT.CAPTURE.COMPLETED' })).toEqual({});
    expect(paymentWebhookRisk('stripe', { event_type: 'PAYMENT.CAPTURE.REVERSED' })).toEqual({});
  });
  it('rejects risk notifications without a valid dispute identity or provider time', () => {
    expect(() => paymentWebhookRisk('paypal', { event_type: 'CUSTOMER.DISPUTE.RESOLVED', resource: {} }))
      .toThrow(expect.objectContaining({ code: 'payment_dispute_mismatch' }));
    expect(() => paymentWebhookRisk('paypal', { event_type: 'PAYMENT.CAPTURE.REVERSED', create_time: 'invalid' }))
      .toThrow(expect.objectContaining({ code: 'payment_dispute_mismatch' }));
  });
  it('reads signed bytes before a runtime lazy JSON body getter can parse them', async () => {
    const raw = Buffer.from('{ "id": "event1" }');
    const req = { async *[Symbol.asyncIterator]() { yield raw.subarray(0, 5); yield raw.subarray(5); },
      get body() { throw new Error('lazy JSON getter must not run'); } };
    expect(await readPaymentWebhookBody(req)).toEqual(raw);
    await expect(readPaymentWebhookBody({ body: { id: 'event1' } })).rejects.toMatchObject({ code: 'webhook_raw_body_required' });
  });
  it('verifies the exact Stripe raw body, rejects byte changes, stale signatures and test/live mismatch', async () => {
    const settings = { provider: 'stripe', mode: 'test', webhookSecret: 'secret' };
    const raw = Buffer.from('{"id":"evt1","livemode":false}');
    const signature = createHmac('sha256', 'secret').update(`${ts}.`).update(raw).digest('hex');
    const req = { headers: { 'stripe-signature': `t=${ts},v1=${signature}` } };
    await expect(verifyPaymentWebhook(req, raw, settings, { now })).resolves.toMatchObject({ id: 'evt1' });
    await expect(verifyPaymentWebhook(req, Buffer.from('{ "id":"evt1","livemode":false}'), settings, { now }))
      .rejects.toMatchObject({ code: 'webhook_signature_invalid' });
    await expect(verifyPaymentWebhook(req, raw, settings, { now: now + 301000 }))
      .rejects.toMatchObject({ code: 'webhook_timestamp_invalid' });
    await expect(verifyPaymentWebhook(req, raw, { ...settings, mode: 'live' }, { now }))
      .rejects.toMatchObject({ code: 'webhook_mode_mismatch' });
  });
  it('authenticates Mercado Pago signed query ID and rejects a substituted body ID', async () => {
    const manifest = `id:123;request-id:req1;ts:${now};`;
    const signature = createHmac('sha256', 'secret').update(manifest).digest('hex');
    const req = { url: '/api/payments/webhook?provider=mercadopago&data.id=123',
      headers: { host: 'minitiendai.com', 'x-signature': `ts=${now},v1=${signature}`, 'x-request-id': 'req1' } };
    const settings = { provider: 'mercadopago', webhookSecret: 'secret' };
    await expect(verifyPaymentWebhook(req, Buffer.from('{"data":{"id":"123"}}'), settings, { now }))
      .resolves.toHaveProperty('id');
    await expect(verifyPaymentWebhook(req, Buffer.from('{"data":{"id":"999"}}'), settings, { now }))
      .rejects.toMatchObject({ code: 'webhook_signature_invalid' });
    await expect(verifyPaymentWebhook({ ...req, url: '/api/payments/webhook?data.id=999' },
      Buffer.from('{"data":{"id":"999"}}'), settings, { now })).rejects.toMatchObject({ code: 'webhook_signature_invalid' });
  });
  it('accepts PayPal only after its verification API returns SUCCESS', async () => {
    const req = { headers: { 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert',
      'paypal-transmission-id': 't1', 'paypal-transmission-sig': 'signature', 'paypal-transmission-time': 'time' } };
    const settings = { provider: 'paypal', mode: 'test', apiBase: 'https://api-m.sandbox.paypal.com', webhookId: 'wh1' };
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ verification_status: 'SUCCESS' }) }));
    await expect(verifyPaymentWebhook(req, Buffer.from('{"id":"evt1"}'), settings, { fetchImpl })).resolves.toMatchObject({ id: 'evt1' });
    const [url, request] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api-m.sandbox.paypal.com/v1/notifications/verify-webhook-signature');
    expect(JSON.parse(request.body)).toMatchObject({ webhook_id: 'wh1', webhook_event: { id: 'evt1' }, transmission_sig: 'signature' });
    fetchImpl.mockResolvedValue({ ok: true, json: async () => ({ verification_status: 'FAILURE' }) });
    await expect(verifyPaymentWebhook(req, Buffer.from('{"id":"evt1"}'), settings, { fetchImpl }))
      .rejects.toMatchObject({ code: 'webhook_signature_invalid' });
  });
  it('routes merchant lifecycle events only after signature verification, without requiring a payment ledger', async () => {
    vi.stubEnv('PAYMENT_PAYPAL_TEST_WEBHOOK_ID', 'wh1');
    const event = { id: 'merchant-event1', event_type: 'MERCHANT.ONBOARDING.COMPLETED', create_time: new Date(now).toISOString(), resource: { merchant_id: 'merchant1' } };
    const req = { method: 'POST', url: '/api/payments/webhook?provider=paypal&mode=test', body: Buffer.from(JSON.stringify(event)), headers: {
      'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert', 'paypal-transmission-id': 't1',
      'paypal-transmission-sig': 'signature', 'paypal-transmission-time': 'time' } };
    const res = { setHeader() {}, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ verification_status: 'SUCCESS' })));
    vi.stubGlobal('fetch', fetch);
    reconcileProviderConnectionEvent.mockResolvedValueOnce({ handled: true });
    try {
      await handler(req, res);
      expect(res.statusCode).toBe(200);
      expect(reconcileProviderConnectionEvent).toHaveBeenCalledWith({ database: 'test' }, 'paypal', event, 'test');
      reconcileProviderConnectionEvent.mockClear();
      fetch.mockResolvedValue(new Response(JSON.stringify({ verification_status: 'FAILURE' })));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try { await handler(req, res); } finally { log.mockRestore(); }
      expect(res.statusCode).toBe(400);
      expect(reconcileProviderConnectionEvent).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });
});
