import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentDb } from './helpers/payment-db.js';

const state = vi.hoisted(() => ({ db: null, connection: null, create: vi.fn(), ready: vi.fn(), mpRead: vi.fn() }));
vi.mock('../api/lib/firebase-admin.js', () => ({ FieldValue: {
  increment: value => ({ testIncrement: value }), serverTimestamp: () => 'server-time'
} }));
vi.mock('../api/lib/payment-providers.js', async importOriginal => ({
  ...(await importOriginal()),
  createProviderCheckout: (...args) => state.create(...args), loadReadyConnection: (...args) => state.ready(...args),
  loadLedgerConnection: async () => state.connection, getMercadoPagoTestCheckout: (...args) => state.mpRead(...args)
}));
vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    FieldValue: { increment: value => ({ testIncrement: value }), serverTimestamp: () => 'server-time' },
    getFirestoreDb: () => state.db,
    getRequestId: () => 'request-1',
    sendOk: (res, data) => res.status(200).json({ ok: true, ...data }),
    sendError: (res, { status, code, orderNotCreated }) => res.status(status).json({ ok: false,
      error: { code, ...(orderNotCreated === true ? { orderNotCreated: true } : {}) } })
  });
});
vi.mock('../api/lib/telegram.js', () => ({ formatNewOrderMessage: () => '', sendTelegramMessage: vi.fn() }));
import handler from '../api/create-order.js';
import { paymentAmounts, createPaymentLedger, ensurePaymentSession, validateHostedPaymentUrl } from '../api/lib/payment-checkout.js';
import { getPaymentConfig } from '../api/lib/payment-config.js';
import { paymentReportRow } from '../api/payments/status.js';

function request(overrides = {}) {
  return { method: 'POST', headers: {}, body: {
    storeId: 'store-1', items: [{ id: 'product-1', quantity: 2, price: 0.01 }],
    paymentMethod: 'stripe_checkout', deliveryType: 'pickup', customerName: 'Buyer',
    customerPhone: '5512345678', idempotencyKey: '550e8400-e29b-41d4-a716-446655440000', ...overrides
  } };
}
async function call(body) {
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, getHeader(name) { return this.headers[name]; }, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await handler(request(body), res);
  return res;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', '');
  vi.stubEnv('PAYMENT_ORIGIN', 'https://minitiendai.com');
  state.connection = { storeId: 'store-1', ownerId: 'owner-1', provider: 'stripe', accountId: 'acct_merchant',
    status: 'ready', enabled: true, country: 'MX', currency: 'MXN', mode: 'test' };
  state.db = paymentDb({
    'stores/store-1': { name: 'Store', userId: 'owner-1', currency: 'MXN', publicationStatus: 'published', shipping: { enabled: true, flatRate: 30 } },
    'products/product-1': { storeId: 'store-1', price: 100, stock: 5, name: 'Product', available: true },
    'paymentConnections/store-1_stripe': state.connection
  });
  state.ready.mockImplementation(async () => state.connection);
  state.create.mockImplementation(async args => ({ sessionId: 'cs_test_session', url: 'https://checkout.stripe.com/c/pay/session', expiresAt: args.order.expiresAt }));
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('integrated order creation', () => {
  it.each([
    { customerEmail: '"><img src=x onerror=alert(1)>@example.com' },
    { customerPhone: '5512345678"><img src=x>' },
    { customerEmail: 'buyer@example.com\r\nBcc:other@example.com' },
    { customerEmail: 123 }
  ])('rejects unsafe contact input before creating an order: %j', async input => {
    const result = await call(input);
    expect(result.statusCode).toBe(400);
    expect(result.body.error.orderNotCreated).toBe(true);
    expect([...state.db.docs.keys()].filter(key => key.startsWith('orders/'))).toHaveLength(0);
    expect(state.create).not.toHaveBeenCalled();
  });

  it('keeps optional email and stores a normalized international phone', async () => {
    const result = await call({ customerPhone: '+52 (55) 1234-5678', customerEmail: '' });
    expect(result.statusCode).toBe(200);
    expect(state.db.docs.get(`orders/${result.body.orderId}`)).toMatchObject({ customerPhone: '525512345678', customerEmail: '' });
  });

  it('seals a rejected key so corrected checkout can safely use a new key', async () => {
    const rejected = await call({ items: [{ id: 'product-1', quantity: 6 }] });
    expect(rejected.body.error).toEqual({ code: 'insufficient_stock', orderNotCreated: true });
    state.db.docs.get('products/product-1').stock = 10;
    const replay = await call({ items: [{ id: 'product-1', quantity: 6 }] });
    expect(replay.body.error).toEqual({ code: 'insufficient_stock', orderNotCreated: true });
    expect((await call()).body.error.code).toBe('order_idempotency_conflict');
    const corrected = await call({ idempotencyKey: '550e8400-e29b-41d4-a716-446655440001' });
    expect(corrected.statusCode).toBe(200);
    expect(state.db.docs.get('products/product-1').stock).toBe(8);
    expect([...state.db.docs.keys()].filter(key => key.startsWith('orders/'))).toHaveLength(1);
  });

  it('never tells the buyer to rotate a key belonging to a durable order', async () => {
    expect((await call()).statusCode).toBe(200);
    const invalidRetry = await call({ customerEmail: '<invalid>' });
    expect(invalidRetry.statusCode).toBe(400);
    expect(invalidRetry.body.error.orderNotCreated).toBeUndefined();
    expect([...state.db.docs.keys()].filter(key => key.startsWith('orders/'))).toHaveLength(1);
  });

  it('preserves the recovery key when rejection persistence is uncertain', async () => {
    state.db.runTransaction = vi.fn().mockRejectedValue(new Error('transport interrupted'));
    const result = await call({ customerEmail: '<invalid>' });
    expect(result.body.error.orderNotCreated).toBeUndefined();
    expect(state.create).not.toHaveBeenCalled();
  });

  it('prevents an earlier in-flight request from creating after a rejected key was released', async () => {
    let resume;
    let entered;
    const readyEntered = new Promise(resolve => { entered = resolve; });
    state.ready.mockImplementationOnce(() => new Promise(resolve => { resume = () => resolve(state.connection); entered(); }));
    const earlier = call();
    await readyEntered;
    const rejection = await call({ items: [{ id: 'product-1', quantity: 6 }] });
    expect(rejection.body.error.orderNotCreated).toBe(true);
    resume();
    expect((await earlier).body.error.code).toBe('order_idempotency_conflict');
    expect([...state.db.docs.keys()].filter(key => key.startsWith('orders/'))).toHaveLength(0);
    expect(state.db.docs.get('products/product-1').stock).toBe(5);
  });
  it('never creates a preference for a legacy no-session ledger using the newly active same-account model', async () => {
    state.connection = { ...state.connection, provider: 'mercadopago', accountId: '3682619025', connectionVersionId: 'new_version',
      credentialModel: 'mercadopago_checkout_pro_test_user_v1' };
    const ledger = { orderId: 'old_order', provider: 'mercadopago', mode: 'test', storeId: 'store-1', ownerId: 'owner-1',
      accountId: '3682619025', connectionVersionId: 'old_version', status: 'creation_retry', expiresAt: Date.now() + 600000,
      amountMinor: 10000, feeMinor: 100, currency: 'MXN', creationAttempted: false };
    state.db.docs.set('paymentLedger/old_order', ledger);
    await expect(ensurePaymentSession(state.db, 'old_order')).rejects.toMatchObject({ code: 'payment_connection_changed' });
    expect(state.create).not.toHaveBeenCalled(); expect(state.mpRead).not.toHaveBeenCalled();
    expect(state.db.docs.get('paymentLedger/old_order')).toMatchObject(ledger);
  });
  it.each(['', 'https://obsolete-origin.example'])('uses the canonical public base with legacy alias %s', async legacy => {
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://checkout-preview.example');
    vi.stubEnv('PAYMENT_ORIGIN', legacy);
    const result = await call();
    expect(result.statusCode).toBe(200);
    const args = state.create.mock.calls[0][0];
    expect(new URL(args.successUrl).origin).toBe(getPaymentConfig('stripe').origin);
    expect(new URL(args.cancelUrl).origin).toBe('https://checkout-preview.example');
    expect(state.db.docs.get(`paymentLedger/${result.body.orderId}`).returnUrls.successUrl).toBe(args.successUrl);
  });
  it.each(['http://bad.example', 'https://user:pass@bad.example', 'https://bad.example/path', 'https://bad.example/?redirect=1', 'https://bad.example/#return'])('fails closed for invalid canonical origin %s without falling back', value => {
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', value);
    expect(getPaymentConfig('stripe').origin).toBe('');
    expect(() => createPaymentLedger({ orderId: 'order1', order: { total: 10, storeId: 'store-1', ownerId: 'owner-1', orderNumber: 'PED-1' }, connection: state.connection }))
      .toThrow(expect.objectContaining({ code: 'payment_configuration_invalid' }));
  });

  // Custom-domain shoppers must return to their own origin: cart/last-order/
  // payment-resume state lives there (2026-11 retention audit).
  it('returns to the verified custom-domain origin root with the payment params', () => {
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://checkout-preview.example');
    const ledger = createPaymentLedger({
      orderId: 'order-cd', order: { total: 10, storeId: 'store-1', ownerId: 'owner-1', orderNumber: 'PED-CD-1' },
      connection: state.connection, storefrontHostname: 'Shop.Example.MX '
    });
    expect(ledger.returnUrls.successUrl).toBe('https://shop.example.mx/?orderNumber=PED-CD-1&payment=return');
    expect(ledger.returnUrls.cancelUrl).toBe('https://shop.example.mx/?orderNumber=PED-CD-1&payment=cancel');
  });

  it.each(['not a host', 'https://evil.example', 'localhost', 'single'])('ignores malformed storefront hostnames and keeps the canonical origin', value => {
    vi.stubEnv('PAYMENT_PUBLIC_BASE_URL', 'https://checkout-preview.example');
    const ledger = createPaymentLedger({
      orderId: 'order-x', order: { total: 10, storeId: 'store-1', ownerId: 'owner-1', orderNumber: 'PED-X' },
      connection: state.connection, storefrontHostname: value
    });
    expect(new URL(ledger.returnUrls.successUrl).origin).toBe('https://checkout-preview.example');
  });
  it('charges server prices and 1% of total including delivery, ignoring forged totals and payment IDs', async () => {
    const result = await call({ total: 0.01, platformFeeMinor: 0, paymentId: 'forged', deliveryType: 'delivery', customerAddress: 'Address' });
    expect(result.statusCode).toBe(200);
    expect(result.body.total).toBe(230);
    const ledger = state.db.docs.get(`paymentLedger/${result.body.orderId}`);
    expect(ledger).toMatchObject({ amountMinor: 23000, feeMinor: 230, currency: 'MXN', status: 'pending', inventoryBalances: { 'product-1': 2 } });
    expect(state.db.docs.get(`orders/${result.body.orderId}`)).toMatchObject({ integratedPayment: true, paymentStatus: 'pending', total: 230 });
    expect(state.db.docs.get(`orders/${result.body.orderId}`).paymentId).toBeUndefined();
    expect(state.db.docs.get('products/product-1').stock).toBe(3);
  });
  it('replays the same order/session without charging or reserving twice', async () => {
    const first = await call(); const again = await call();
    expect(first.statusCode).toBe(200); expect(again.statusCode).toBe(200);
    expect(again.body.orderId).toBe(first.body.orderId);
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.db.docs.get('products/product-1').stock).toBe(3);
    expect([...state.db.docs.entries()].find(([key]) => key.startsWith('_idempotency/'))[1].createdAt).toBeNull();
  });
  it('reserves coupon quota with the immutable discounted payment ledger', async () => {
    state.db.docs.set('stores/store-1/coupons/coupon-1', { code: 'SAVE10', active: true,
      discountType: 'percentage', discountValue: 10, maxUses: 1, usedCount: 0 });
    const result = await call({ couponCode: 'SAVE10' });
    expect(result.statusCode).toBe(200);
    expect(state.db.docs.get(`paymentLedger/${result.body.orderId}`)).toMatchObject({
      amountMinor: 18000, feeMinor: 180, couponReservation: { couponId: 'coupon-1', quantity: 1 }, couponState: 'reserved' });
    expect(state.db.docs.get('stores/store-1/coupons/coupon-1').usedCount).toBe(1);
    const replay = await call({ couponCode: 'SAVE10' });
    expect(replay.body.orderId).toBe(result.body.orderId);
    expect(state.db.docs.get('stores/store-1/coupons/coupon-1').usedCount).toBe(1);
  });
  it('recovers a durable receipt with no checkout URL after a provider is paused', async () => {
    const first = await call();
    state.ready.mockRejectedValue(Object.assign(new Error('disabled'), { status: 503, code: 'provider_disabled' }));
    const replay = await call();
    expect(replay.statusCode).toBe(200);
    expect(replay.body).toMatchObject({ orderId: first.body.orderId, orderNumber: first.body.orderNumber,
      deduplicated: true, paymentSession: { url: null, status: 'pending', errorCode: 'provider_disabled' } });
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.db.docs.get('products/product-1').stock).toBe(3);
  });
  it('refuses reuse of the key for changed cart or payment method', async () => {
    await call();
    expect((await call({ items: [{ id: 'product-1', quantity: 1 }] })).body.error.code).toBe('order_idempotency_conflict');
    expect((await call({ paymentMethod: 'whatsapp' })).body.error.code).toBe('order_idempotency_conflict');
  });
  it('persists one reservation on provider timeout and retries the identical provider key and amount', async () => {
    state.create.mockRejectedValueOnce(new Error('timeout'));
    const pending = await call();
    expect(pending.statusCode).toBe(200);
    expect(pending.body.orderNumber).toMatch(/^PED-/);
    expect(pending.body.paymentSession).toMatchObject({ url: null, status: 'creation_retry' });
    const result = await call();
    expect(result.statusCode).toBe(200);
    expect(state.create).toHaveBeenCalledTimes(2);
    expect(state.create.mock.calls[0][0].idempotencyKey).toBe(state.create.mock.calls[1][0].idempotencyKey);
    expect(state.create.mock.calls[0][0].order.expiresAt).toBe(state.create.mock.calls[1][0].order.expiresAt);
    expect(state.db.docs.get('products/product-1').stock).toBe(3);
  });
  it('does not reserve stock when provider is disabled or idempotency is missing', async () => {
    expect((await call({ idempotencyKey: '' })).statusCode).toBe(400);
    state.ready.mockRejectedValue(Object.assign(new Error('disabled'), { status: 503, code: 'provider_disabled' }));
    expect((await call()).body.error.code).toBe('provider_disabled');
    expect(state.db.docs.get('products/product-1').stock).toBe(5);
    expect(state.create).not.toHaveBeenCalled();
  });
  it('rechecks connection identity inside the stock transaction', async () => {
    state.db.docs.set('paymentConnections/store-1_stripe', { ...state.connection, accountId: 'acct_other' });
    expect((await call()).body.error.code).toBe('payment_connection_changed');
    expect(state.db.docs.get('products/product-1').stock).toBe(5);
  });
  it('refuses unsupported currencies and fractional quantities', async () => {
    state.db.docs.get('stores/store-1').currency = 'BRL';
    expect((await call()).body.error.code).toBe('payment_currency_unavailable');
    expect((await call({ items: [{ id: 'product-1', quantity: 1.1 }], idempotencyKey: '550e8400-e29b-41d4-a716-446655440001' })).body.error.code).toBe('invalid_payment_items');
  });
  it('checks switch and connection before returning an existing checkout URL', async () => {
    const result = await call();
    state.ready.mockRejectedValue(Object.assign(new Error('disabled'), { status: 503 }));
    await expect(ensurePaymentSession(state.db, result.body.orderId)).rejects.toThrow('disabled');
  });
  it('does not downgrade a payment when its webhook arrives before the session response', async () => {
    state.create.mockImplementationOnce(async args => {
      const key = `paymentLedger/${args.orderId}`;
      state.db.docs.set(key, { ...state.db.docs.get(key), status: 'paid', providerPaymentId: 'pi_verified' });
      return { sessionId: 'cs_test_session', url: 'https://checkout.stripe.com/c/pay/session', expiresAt: args.order.expiresAt };
    });
    const result = await call();
    expect(result.body.paymentSession).toMatchObject({ status: 'paid', url: null });
    expect(state.db.docs.get(`paymentLedger/${result.body.orderId}`).providerPaymentId).toBe('pi_verified');
  });
  it.each(['paid', 'expired', 'refunded'])('preserves verified %s when provider creation throws after reconciliation', async status => {
    state.create.mockImplementationOnce(async args => {
      const key = `paymentLedger/${args.orderId}`;
      state.db.docs.set(key, { ...state.db.docs.get(key), status });
      throw new Error('response lost');
    });
    const result = await call();
    expect(result.body.paymentSession).toMatchObject({ status, url: null });
    expect(state.db.docs.get(`paymentLedger/${result.body.orderId}`).status).toBe(status);
  });
  it('allows creation after explicit proof that only preflight failed, while retaining one reservation', async () => {
    state.create.mockRejectedValueOnce(Object.assign(new Error('preflight failed'), { definitelyNotSubmitted: true }));
    const first = await call();
    expect(state.db.docs.get(`paymentLedger/${first.body.orderId}`).creationAttempted).toBe(false);
    const result = await call();
    expect(result.body.orderId).toBe(first.body.orderId);
    expect(state.create.mock.calls[1][0].recoverOnly).toBe(false);
    expect(state.db.docs.get('products/product-1').stock).toBe(3);
  });
  it('recovers an uncertain old request despite a provider switch and preserves its frozen return URLs', async () => {
    state.create.mockRejectedValueOnce(new Error('timeout'));
    await call();
    const ledger = [...state.db.docs.entries()].find(([key]) => key.startsWith('paymentLedger/'))[1];
    state.ready.mockRejectedValue(new Error('disabled'));
    process.env.PAYMENT_ORIGIN = 'https://new-origin.example';
    await ensurePaymentSession(state.db, ledger.orderId, { reconciliation: true });
    const args = state.create.mock.calls[1][0];
    expect(args.recoverOnly).toBe(true);
    expect(args.successUrl).toContain('https://minitiendai.com/');
    expect(state.db.docs.get('products/product-1').stock).toBe(3);
  });
});

describe('pending MP test URL recovery', () => {
  const oldUrl = 'https://sandbox.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1';
  const newUrl = 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=pref1';
  function pending(url = oldUrl) {
    state.connection = { ...state.connection, provider: 'mercadopago', accountId: '3682619025', connectionVersionId: 'version1' };
    state.db.docs.set('paymentConnections/store-1_mercadopago', state.connection);
    const ledger = { ...createPaymentLedger({ orderId: 'mp-order', connection: state.connection,
      order: { orderNumber: 'PED-MP', storeId: 'store-1', ownerId: 'owner-1', total: 100 }, inventoryBalances: { 'product-1': 1 } }),
      sessionId: 'pref1', status: 'pending', url, creationAttempted: true };
    state.db.docs.set('paymentLedger/mp-order', ledger);
    state.mpRead.mockImplementation(async () => ({ sessionId: 'pref1', url: newUrl, expiresAt: ledger.expiresAt }));
    return ledger;
  }
  it.each([oldUrl, newUrl])('freshly proves and reads the original preference even when the cached URL is %s', async cached => {
    const before = structuredClone(pending(cached)); const product = structuredClone(state.db.docs.get('products/product-1'));
    expect(await ensurePaymentSession(state.db, 'mp-order')).toEqual({ url: newUrl, status: 'pending', expiresAt: before.expiresAt });
    expect(state.mpRead).toHaveBeenCalledTimes(1);
    expect(state.mpRead.mock.calls[0][0].order.sessionId).toBe('pref1');
    expect(state.create).not.toHaveBeenCalled();
    expect(state.db.docs.get('paymentLedger/mp-order')).toEqual({ ...before, url: newUrl });
    expect(state.db.docs.get('products/product-1')).toEqual(product);
  });
  it('keeps the old URL private when fresh synthetic proof fails', async () => {
    const before = structuredClone(pending(newUrl));
    state.mpRead.mockRejectedValueOnce(Object.assign(new Error('proof revoked'), { code: 'payment_mode_mismatch' }));
    await expect(ensurePaymentSession(state.db, 'mp-order')).rejects.toMatchObject({ code: 'payment_mode_mismatch' });
    expect(state.db.docs.get('paymentLedger/mp-order')).toEqual(before);
    expect(state.create).not.toHaveBeenCalled();
  });
  it.each([{ enabled: false }, { connectionVersionId: 'version2' }, { accountId: '999' }, { mode: 'live' }])(
    'refuses URL migration when the active connection changes during GET: %j', async changed => {
      const before = structuredClone(pending());
      state.mpRead.mockImplementationOnce(async () => {
        state.db.docs.set('paymentConnections/store-1_mercadopago', { ...state.connection, ...changed });
        return { sessionId: 'pref1', url: newUrl, expiresAt: before.expiresAt };
      });
      await expect(ensurePaymentSession(state.db, 'mp-order')).rejects.toMatchObject({ code: 'payment_connection_changed' });
      expect(state.db.docs.get('paymentLedger/mp-order')).toEqual(before);
      expect(state.create).not.toHaveBeenCalled();
    });
  it('does not return a URL or overwrite financial state when a paid webhook arrives during GET', async () => {
    const before = structuredClone(pending());
    state.mpRead.mockImplementationOnce(async () => {
      state.db.docs.set('paymentLedger/mp-order', { ...before, status: 'paid', providerPaymentId: '123456' });
      return { sessionId: 'pref1', url: newUrl, expiresAt: before.expiresAt };
    });
    expect(await ensurePaymentSession(state.db, 'mp-order')).toMatchObject({ url: null, status: 'paid' });
    expect(state.db.docs.get('paymentLedger/mp-order')).toEqual({ ...before, status: 'paid', providerPaymentId: '123456' });
  });
  it.each([{ sessionId: 'another' }, { url: `${newUrl}&pref_id=another` }, { expiresAt: 9999999999999 }])(
    'does not persist a mismatched returned checkout %j', async changed => {
      const before = structuredClone(pending());
      state.mpRead.mockResolvedValueOnce({ sessionId: 'pref1', url: newUrl, expiresAt: before.expiresAt, ...changed });
      await expect(ensurePaymentSession(state.db, 'mp-order')).rejects.toMatchObject({ code: 'invalid_provider_checkout' });
      expect(state.db.docs.get('paymentLedger/mp-order')).toEqual(before);
    });
  it('does not reopen or extend an expired reservation', async () => {
    const ledger = pending(); ledger.expiresAt = Date.now() - 1;
    expect(await ensurePaymentSession(state.db, 'mp-order')).toEqual({ url: null, status: 'pending', expiresAt: ledger.expiresAt });
    expect(state.mpRead).not.toHaveBeenCalled(); expect(state.create).not.toHaveBeenCalled();
  });
});

describe('money and public payment output', () => {
  it('rounds fee once in minor units and rejects unsafe totals', () => {
    expect(paymentAmounts(1000)).toMatchObject({ amountMinor: 100000, feeMinor: 1000 });
    expect(paymentAmounts(10.5).feeMinor).toBe(11);
    for (const value of [NaN, Infinity, -5, 0, 9, 1000001]) expect(() => paymentAmounts(value)).toThrow();
  });
  it('rejects hosted checkout URL credential and hostname tricks', () => {
    expect(validateHostedPaymentUrl('stripe', 'https://checkout.stripe.com/c/pay/abc')).toBeTruthy();
    for (const url of ['https://checkout.stripe.com.evil.com', 'https://evil@checkout.stripe.com', 'javascript:alert(1)', 'http://checkout.stripe.com']) {
      expect(validateHostedPaymentUrl('stripe', url)).toBeNull();
    }
  });
  it('does not leak account identifiers, tokens, customer data or invented settlement from reports', () => {
    const row = paymentReportRow('order', { amountMinor: 100000, feeMinor: 1000, accountId: 'secret',
      credentials: { token: 'secret' }, customerEmail: 'private', status: 'paid' });
    expect(JSON.stringify(row)).not.toMatch(/secret|private/);
    expect(row.providerFeeMinor).toBeNull();
    expect(row.settlementStatus).toBe('unverified');
  });
});
