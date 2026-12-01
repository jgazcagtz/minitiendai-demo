import { createHash } from 'node:crypto';
import { getFirestoreDb } from './firebase-admin.js';
import {
  connectionId, decryptCredentials, encryptCredentials, getPaymentConfig,
  paymentError, paymentIdentifier, requirePaymentAvailability, MP_TEST_OAUTH_PROBE, MP_TEST_USER_CONNECT, MP_TEST_USER_MODEL
} from './payment-config.js';

const id = (value) => encodeURIComponent(paymentIdentifier(String(value), 'provider reference'));
const requestKey = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 32);
const contextFor = (connection) => connection.connectionVersionId ? `connection:${connection.connectionVersionId}` : connectionId(connection.storeId, connection.provider);
export function paymentConnectionVersionId(connection) {
  const identity = [connection.storeId, connection.provider, connection.mode, connection.accountId];
  if (connection.credentialModel !== undefined) {
    if (connection.credentialModel !== MP_TEST_USER_MODEL || connection.provider !== 'mercadopago' || connection.mode !== 'test') {
      throw paymentError(409, 'payment_credential_model_mismatch', 'The payment authorization model is unavailable.');
    }
    identity.push(MP_TEST_USER_MODEL);
  }
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
export function paymentMillis(value) {
  const millis = typeof value?.toMillis === 'function' ? value.toMillis()
    : value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(millis)) throw paymentError(400, 'invalid_payment_expiry', 'Invalid payment expiration.');
  return millis;
}

export function moneyMinor(value) {
  const text = typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : String(value ?? '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw paymentError(502, 'invalid_provider_amount', 'The provider returned an invalid amount.');
  const [whole, decimals = ''] = text.split('.');
  const minor = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) throw paymentError(502, 'invalid_provider_amount', 'The provider amount exceeds the supported range.');
  return minor;
}

function amountText(minor) {
  if (!Number.isSafeInteger(minor) || minor < 0) throw paymentError(400, 'invalid_payment_amount', 'Invalid payment amount.');
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

async function request(url, { method = 'GET', headers = {}, body, form = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      method, redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...headers },
      ...(body ? { body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) } : {})
    });
    let data;
    try { data = await response.json(); } catch { throw paymentError(502, 'provider_response_invalid', 'The payment provider returned an invalid response.'); }
    if (!response.ok) {
      // Never forward provider bodies: they can contain credentials, customer data, or URLs.
      throw Object.assign(paymentError(502, 'payment_provider_rejected', 'The payment provider could not complete the request.'), { providerStatus: response.status });
    }
    return data;
  } catch (error) {
    if (Number.isInteger(error.status) && typeof error.code === 'string') throw error;
    throw paymentError(502, 'payment_provider_unavailable', 'The payment provider is temporarily unavailable.');
  } finally { clearTimeout(timer); }
}

function stripeHeaders(config, connection, key) {
  if (!new RegExp(`^(sk|rk)_${config.mode}_`).test(config.secretKey)) throw paymentError(503, 'provider_credentials_unconfigured', 'Stripe credentials do not match this payment mode.');
  return { Authorization: `Bearer ${config.secretKey}`, 'Stripe-Version': '2026-08-26.dahlia',
    ...(connection ? { 'Stripe-Account': connection.accountId } : {}), ...(key ? { 'Idempotency-Key': key } : {}) };
}

function paypalAssertion(config, connection) {
  return `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(JSON.stringify({ iss: config.clientId, payer_id: connection.accountId })).toString('base64url')}.`;
}

async function paypalHeaders(config, connection, key) {
  const token = await getProviderAccessToken('paypal', { mode: config.mode });
  return { Authorization: `Bearer ${token}`, 'PayPal-Partner-Attribution-Id': config.bnCode,
    ...(connection ? { 'PayPal-Auth-Assertion': paypalAssertion(config, connection) } : {}),
    ...(key ? { 'PayPal-Request-Id': requestKey(key), Prefer: 'return=representation' } : {}) };
}

const MP_TEST_PROOF = 'mercadopago_authenticated_test_user';
function mpTestProofError(diagnostic) {
  return Object.assign(paymentError(409, 'payment_mode_mismatch', 'Connect the correct Mercado Pago account mode.'), { providerDiagnostic: diagnostic });
}
function mpAccountId(value) {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return '';
  const valueString = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return /^[1-9][0-9]{0,18}$/.test(valueString) ? valueString : '';
}
function requireMpTestScope(config, accountId) {
  if (config.mode !== 'test' || !accountId || !config.testSellerIds.includes(accountId)) throw mpTestProofError('mp_test_scope_unavailable');
}
function requireMpTestUserScope(config, connection) {
  requireMpTestScope(config, connection.accountId);
  if (connection.mode !== 'test' || config.origin !== 'https://sandbox.minitiendai.com') {
    throw mpTestProofError('mp_test_scope_unavailable');
  }
}
function mpTestUserToken(token, config, accountId) {
  mpTestToken(token, config, accountId);
  if (token.live_mode !== true) throw mpTestProofError('mp_test_user_token_mode_mismatch');
  if (!token.access_token.startsWith('APP_USR-')) throw mpTestProofError('mp_test_user_token_family_mismatch');
}
function hasMpTestUserModel(config, connection, credentials) {
  if (connection.credentialModel === undefined && credentials.credentialModel === undefined) return false;
  if (connection.credentialModel !== MP_TEST_USER_MODEL || credentials.credentialModel !== MP_TEST_USER_MODEL ||
      connection.connectionVersionId !== paymentConnectionVersionId(connection) || credentials.oauthLiveMode !== true ||
      typeof credentials.accessToken !== 'string' || !credentials.accessToken.startsWith('APP_USR-') ||
      credentials.modeVerification?.method !== MP_TEST_PROOF || credentials.modeVerification.accountId !== connection.accountId) {
    throw paymentError(409, 'payment_credential_model_mismatch', 'Reconnect the correct test payment authorization.');
  }
  requireMpTestUserScope(config, connection);
  return true;
}
function requireMpCheckoutModel(config, connection) {
  if (connection.provider !== 'mercadopago' || connection.mode !== 'test') return;
  const model = connection.credentialModel;
  if ((config.testUserOAuthEnabled && model !== MP_TEST_USER_MODEL) || (model !== undefined && (!config.testUserOAuthEnabled || model !== MP_TEST_USER_MODEL))) {
    throw paymentError(409, 'payment_reconnect_required', 'Reconnect Mercado Pago with the enabled test checkout authorization.');
  }
}
function mpTestToken(token, config, expectedAccountId) {
  const accountId = mpAccountId(token.user_id);
  requireMpTestScope(config, accountId);
  if (expectedAccountId && accountId !== expectedAccountId) throw mpTestProofError('mp_test_account_id_mismatch');
  if (typeof token.access_token !== 'string' || !token.access_token.trim() ||
      typeof token.refresh_token !== 'string' || !token.refresh_token.trim()) throw mpTestProofError('mp_test_token_invalid');
  if (typeof token.expires_in !== 'number' || !Number.isFinite(token.expires_in) || token.expires_in <= 0 ||
      !Number.isFinite(Date.now() + token.expires_in * 1000)) throw mpTestProofError('mp_test_expiry_invalid');
  return accountId;
}

async function verifyMpTestAccount(config, accessToken, accountId) {
  requireMpTestScope(config, accountId);
  let account;
  try {
    // MP's credentials guide documents this authenticated account endpoint.
    // A positive test_user tag proves account identity, not a token mode value.
    account = await request('https://api.mercadolibre.com/users/me', { headers: { Authorization: `Bearer ${accessToken}` } });
  } catch (error) {
    throw mpTestProofError(error.code === 'payment_provider_rejected' ? 'mp_test_profile_rejected' : 'mp_test_profile_unavailable');
  }
  if (mpAccountId(account?.id) !== accountId) throw mpTestProofError('mp_test_account_id_mismatch');
  if (!Array.isArray(account.tags)) throw mpTestProofError('mp_test_tags_invalid');
  if (!account.tags.includes('test_user')) throw mpTestProofError('mp_test_tag_missing');
  if (account.country_id !== 'MX' || account.site_id !== 'MLM') throw mpTestProofError('mp_test_country_site_mismatch');
  if (account.status?.site_status !== 'active' || account.status?.mercadopago_tc_accepted !== true || account.status?.sell?.allow !== true) {
    throw mpTestProofError('mp_test_account_not_ready');
  }
  if (process.env.PAYMENT_MODE === 'test' && process.env.VERCEL_ENV === 'preview' && config.mode === 'test') {
    // Fixed diagnostic only, after fresh account proof; never log token fragments or account data.
    const credentialFamily = typeof accessToken === 'string' && accessToken.startsWith('TEST-') ? 'static_test'
      : typeof accessToken === 'string' && accessToken.startsWith('APP_USR-') ? 'app_usr' : 'other';
    console.info('[payment-mercadopago-test]', { stage: 'authenticated_test_account', credentialFamily });
  }
  return { accountId, country: 'MX', currency: 'MXN', ready: true };
}

function requireStoredMpTestProof(config, connection, credentials) {
  hasMpTestUserModel(config, connection, credentials);
  if (!credentials.modeVerification) return false;
  if (credentials.modeVerification.method !== MP_TEST_PROOF || credentials.modeVerification.accountId !== connection.accountId) {
    throw mpTestProofError('mp_test_account_id_mismatch');
  }
  requireMpTestScope(config, connection.accountId);
  return true;
}
async function usableMpCredentials(config, connection, credentials) {
  const testAccount = requireStoredMpTestProof(config, connection, credentials)
    ? await verifyMpTestAccount(config, credentials.accessToken, connection.accountId) : null;
  return { accessToken: credentials.accessToken, testAccount };
}

// PayPal client-credential tokens are valid for hours; fetching one per call
// burns the platform's OAuth rate budget (shared with webhook verification).
// Per-mode cache with single-flight; a refresh failure is never cached.
const paypalAccessTokenCache = new Map();
const paypalAccessTokenInflight = new Map();
const PAYPAL_TOKEN_SAFETY_SECONDS = 300;

async function getCachedPaypalAccessToken(config) {
  const key = `${config.mode}:${config.apiBase}`;
  const cached = paypalAccessTokenCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.token;
  const pending = paypalAccessTokenInflight.get(key);
  if (pending) return pending;
  const inflight = (async () => {
    try {
      const data = await request(`${config.apiBase}/v1/oauth2/token`, {
        method: 'POST', form: true, headers: { Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}` },
        body: { grant_type: 'client_credentials' }
      });
      if (!data.access_token) throw paymentError(502, 'provider_response_invalid', 'The payment provider did not return access credentials.');
      const expiresIn = Number(data.expires_in);
      if (Number.isFinite(expiresIn) && expiresIn > PAYPAL_TOKEN_SAFETY_SECONDS) {
        paypalAccessTokenCache.set(key, { token: data.access_token, expiresAt: Date.now() + (expiresIn - PAYPAL_TOKEN_SAFETY_SECONDS) * 1000 });
      }
      return data.access_token;
    } finally {
      paypalAccessTokenInflight.delete(key);
    }
  })();
  paypalAccessTokenInflight.set(key, inflight);
  return inflight;
}

export async function getProviderAccessToken(provider, connection = {}) {
  const config = getPaymentConfig(provider, connection.mode);
  if (provider === 'paypal') {
    if (!config.clientId || !config.clientSecret) throw paymentError(503, 'provider_credentials_unconfigured', 'PayPal credentials are not configured for this payment mode.');
    return getCachedPaypalAccessToken(config);
  }
  if (provider === 'stripe') return config.secretKey;
  return (await getMercadoPagoCredentials(config, connection)).accessToken;
}

async function getMercadoPagoCredentials(config, connection) {
  const credentials = decryptCredentials(connection.credentials, contextFor(connection));
  requireStoredMpTestProof(config, connection, credentials);
  if (credentials.accessToken && paymentMillis(credentials.expiresAt) > Date.now() + 300_000) return usableMpCredentials(config, connection, credentials);
  if (!credentials.refreshToken) throw paymentError(409, 'payment_reconnect_required', 'Reconnect Mercado Pago to renew authorization.');
  const db = connection._db || getFirestoreDb();
  const activeRef = db.collection('paymentConnections').doc(connectionId(connection.storeId, connection.provider));
  const ref = connection.connectionVersionId
    ? db.collection('paymentConnectionVersions').doc(connection.connectionVersionId) : activeRef;
  const lease = requestKey(`${Date.now()}:${credentials.refreshToken}`);
  const current = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().accountId !== connection.accountId || snap.data().mode !== connection.mode ||
        snap.data().storeId !== connection.storeId || snap.data().provider !== 'mercadopago' ||
        (connection.connectionVersionId && snap.data().connectionVersionId !== connection.connectionVersionId)) {
      throw paymentError(409, 'payment_reconnect_required', 'Payment connection changed.');
    }
    const stored = snap.data();
    if (stored.credentialModel !== connection.credentialModel) throw paymentError(409, 'payment_credential_model_mismatch', 'Payment authorization model changed.');
    const fresh = decryptCredentials(stored.credentials, contextFor(connection));
    requireStoredMpTestProof(config, connection, fresh);
    if (paymentMillis(fresh.expiresAt) > Date.now() + 300_000) return { fresh };
    if (stored.refreshLeaseUntil > Date.now()) throw paymentError(503, 'payment_refresh_pending', 'Payment authorization is being renewed. Retry shortly.');
    tx.update(ref, { refreshLease: lease, refreshLeaseUntil: Date.now() + 30_000 });
    return { refreshToken: fresh.refreshToken, modeVerification: fresh.modeVerification,
      ...(fresh.credentialModel ? { credentialModel: fresh.credentialModel, oauthLiveMode: fresh.oauthLiveMode } : {}) };
  });
  if (current.fresh) return usableMpCredentials(config, connection, current.fresh);
  try {
    const token = await request(`${config.apiBase}/oauth/token`, { method: 'POST', body: {
      client_id: config.clientId, client_secret: config.clientSecret,
      grant_type: 'refresh_token', refresh_token: current.refreshToken,
      ...(connection.mode === 'test' ? { test_token: current.credentialModel === MP_TEST_USER_MODEL ? 'false' : 'true' } : {})
    } });
    const missingMode = !Object.hasOwn(token, 'live_mode');
    const testUserModel = current.credentialModel === MP_TEST_USER_MODEL;
    if (testUserModel) mpTestUserToken(token, config, connection.accountId);
    if (!token.access_token || !token.refresh_token || String(token.user_id) !== String(connection.accountId)
        || (!testUserModel && token.live_mode !== (connection.mode === 'live') && !missingMode)) throw paymentError(409, 'payment_reconnect_required', 'Reconnect Mercado Pago to verify this account.');
    let testAccount = null;
    if (missingMode || current.modeVerification) {
      mpTestToken(token, config, connection.accountId);
      testAccount = await verifyMpTestAccount(config, token.access_token, connection.accountId);
    }
    const fresh = { accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: Date.now() + Number(token.expires_in) * 1000 };
    if (testUserModel) Object.assign(fresh, { credentialModel: MP_TEST_USER_MODEL, oauthLiveMode: token.live_mode });
    if (testAccount) fresh.modeVerification = { method: MP_TEST_PROOF, accountId: connection.accountId };
    paymentMillis(fresh.expiresAt);
    const encrypted = encryptCredentials(fresh, contextFor(connection));
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const active = connection.connectionVersionId ? await tx.get(activeRef) : null;
      if (snap.data()?.refreshLease !== lease) throw paymentError(409, 'payment_refresh_changed', 'Payment authorization changed during renewal.');
      tx.update(ref, { credentials: encrypted, refreshLease: null, refreshLeaseUntil: 0, updatedAt: new Date() });
      if (active?.exists && active.data().connectionVersionId === connection.connectionVersionId) {
        tx.update(activeRef, { credentials: encrypted, updatedAt: new Date() });
      }
    });
    connection.credentials = encrypted;
    return { accessToken: fresh.accessToken, testAccount };
  } catch (error) {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.data()?.refreshLease === lease) tx.update(ref, { refreshLease: null, refreshLeaseUntil: 0 });
    }).catch(() => {});
    throw error;
  }
}

function checkedAccount(connection, account) {
  if (account.accountId !== connection.accountId || account.country !== 'MX' || account.currency !== 'MXN') {
    throw paymentError(409, 'payment_account_mismatch', 'Only verified Mexican accounts in MXN are available in this pilot.');
  }
  if (!account.ready) throw paymentError(409, 'payment_account_not_ready', 'Complete the payment provider account requirements before accepting payments.');
  return account;
}

export async function getProviderConnection(provider, connection) {
  const config = getPaymentConfig(provider, connection.mode);
  if (provider === 'stripe') {
    const account = await request(`${config.apiBase}/v1/accounts/${id(connection.accountId)}`, { headers: stripeHeaders(config) });
    return { accountId: account.id, country: account.country, currency: String(account.default_currency || '').toUpperCase(),
      ready: account.type === 'standard' && account.charges_enabled === true && account.payouts_enabled === true
        && account.capabilities?.card_payments === 'active' && !account.requirements?.disabled_reason };
  }
  if (provider === 'mercadopago') {
    const { accessToken: token, testAccount } = await getMercadoPagoCredentials(config, connection);
    if (testAccount) return testAccount;
    const account = await request(`${config.apiBase}/users/me`, { headers: { Authorization: `Bearer ${token}` } });
    return { accountId: String(account.id), country: account.site_id === 'MLM' ? 'MX' : String(account.country_id || ''),
      currency: account.site_id === 'MLM' ? 'MXN' : '', ready: account.status?.site_status === 'active'
        && account.status?.mercadopago_tc_accepted === true && account.status?.sell?.allow === true };
  }
  const account = await request(`${config.apiBase}/v1/customer/partners/${id(config.partnerId)}/merchant-integrations/${id(connection.accountId)}`, { headers: await paypalHeaders(config) });
  const integrations = (account.oauth_integrations || []).flatMap((item) => item.oauth_third_party || []).filter((item) => item.partner_client_id === config.clientId);
  const scopes = integrations.flatMap((item) => item.scopes || []);
  const feePermission = scopes.some((scope) => scope === 'PARTNER_FEE' || /\/partnerfee$/.test(scope));
  const paymentPermission = scopes.some((scope) => scope === 'PAYMENT' || scope === 'https://uri.paypal.com/services/payments/realtimepayment');
  const refundPermission = scopes.some((scope) => scope === 'REFUND' || scope === 'https://uri.paypal.com/services/payments/refund');
  // The app's Disputes API capability and fresh seller consent must both exist.
  // https://developer.paypal.com/platforms/seller-onboarding/onboarding-checklist/
  const disputeReadPermission = scopes.some((scope) => scope === 'READ_SELLER_DISPUTE' || scope === 'https://uri.paypal.com/services/disputes/read-seller');
  // Only fixed classifications from authenticated sandbox data; never log the
  // response, merchant identity, scopes, credentials or callback parameters.
  if (config.mode === 'test' && process.env.PAYMENT_MODE === 'test' && process.env.VERCEL_ENV === 'preview'
      && config.origin === 'https://sandbox.minitiendai.com' && config.pilotStoreIds.includes(connection.storeId)) {
    const classify = (value, expected) => value === expected ? 'expected' : value == null || value === '' ? 'missing' : 'other';
    console.info('[payment-paypal-test]', { stage: 'authenticated_account',
      account: account.merchant_id === connection.accountId ? 'matched' : 'mismatch',
      country: classify(account.country, 'MX'), currency: classify(account.primary_currency, 'MXN'),
      paymentsReceivable: account.payments_receivable === true, emailConfirmed: account.primary_email_confirmed === true,
      feePermission, paymentPermission, refundPermission, disputeReadPermission,
      expressCheckoutActive: (account.products || []).some((item) => item.name === 'EXPRESS_CHECKOUT' && item.status === 'ACTIVE') });
  }
  return { accountId: account.merchant_id, country: account.country, currency: String(account.primary_currency || '').toUpperCase(),
    ready: account.payments_receivable === true && account.primary_email_confirmed === true && feePermission && paymentPermission && refundPermission && disputeReadPermission
      && (account.products || []).some((item) => item.name === 'EXPRESS_CHECKOUT' && item.status === 'ACTIVE') };
}

// Call only after authenticating the provider webhook. Events locate a known
// seller; a completion event never substitutes for current provider permissions.
export async function reconcileProviderConnectionEvent(db, provider, event, mode) {
  if (provider !== 'paypal' || !['MERCHANT.ONBOARDING.COMPLETED', 'MERCHANT.PARTNER-CONSENT.REVOKED'].includes(event.event_type)) return { handled: false };
  const config = getPaymentConfig(provider, mode);
  const accountId = paymentIdentifier(event.resource?.merchant_id, 'provider account');
  const eventAt = paymentMillis(event.create_time);
  if (event.resource?.partner_client_id && event.resource.partner_client_id !== config.clientId) return { handled: true, ignored: true };
  const revoked = event.event_type === 'MERCHANT.PARTNER-CONSENT.REVOKED';
  const matches = await db.collection('paymentConnections').where('accountId', '==', accountId).get();
  const eligible = (data) => data?.provider === provider && data.mode === mode && data.accountId === accountId
    && (!data.authorizationGrantedAt || eventAt >= paymentMillis(data.authorizationGrantedAt))
    && (!data.lastConnectionEventAt || eventAt > paymentMillis(data.lastConnectionEventAt)
      || (revoked && eventAt === paymentMillis(data.lastConnectionEventAt) && data.lastConnectionEventType !== event.event_type))
    && (revoked || (data.status !== 'disconnected' && !data.disabledAt));
  const candidates = matches.docs.filter((doc) => eligible(doc.data()));
  if (!candidates.length) return { handled: true, ignored: true };
  // Consent revocation can make merchant-integrations inaccessible. Disable it
  // from the verified event immediately; retain credentials for old payments.
  const account = revoked ? null : await getProviderConnection(provider, candidates[0].data());
  let updated = 0;
  for (const doc of candidates) {
    updated += await db.runTransaction(async (tx) => {
      const snap = await tx.get(doc.ref);
      const data = snap.exists ? snap.data() : null;
      if (!eligible(data)) return 0;
      const versionRef = data.connectionVersionId ? db.collection('paymentConnectionVersions').doc(data.connectionVersionId) : null;
      const version = versionRef ? await tx.get(versionRef) : null;
      const store = await tx.get(db.collection('stores').doc(data.storeId));
      let statusReason = revoked ? 'payment_consent_revoked' : null;
      if (!revoked) {
        if (!store.exists || store.data().userId !== data.ownerId) statusReason = 'payment_owner_changed';
        else if (account.accountId !== accountId || account.country !== config.country || account.currency !== config.currency) statusReason = 'payment_account_country_unsupported';
        else if (data.agreementVersion !== config.agreementVersion || !data.agreementAcceptedAt) statusReason = 'payment_agreement_required';
        else if (!account.ready) statusReason = 'payment_account_not_ready';
      }
      const patch = { status: revoked ? 'disconnected' : statusReason ? 'requirements_due' : 'ready',
        enabled: !statusReason, statusReason, lastConnectionEventAt: new Date(eventAt), lastConnectionEventId: String(event.id), lastConnectionEventType: event.event_type,
        updatedAt: new Date(), ...(revoked ? { disabledAt: new Date(eventAt) } : {}) };
      tx.update(doc.ref, patch);
      if (version?.exists && version.data().accountId === accountId && version.data().mode === mode && version.data().ownerId === data.ownerId) tx.update(versionRef, patch);
      return 1;
    });
  }
  return { handled: true, updated };
}

export async function loadReadyConnection(db, storeId, provider, ownerId, storeSnap = null) {
  const config = getPaymentConfig(provider);
  requirePaymentAvailability(config, storeId);
  const snap = await db.collection('paymentConnections').doc(connectionId(storeId, provider)).get();
  const connection = snap.exists ? snap.data() : null;
  if (!connection || connection.storeId !== storeId || connection.provider !== provider || (ownerId && connection.ownerId !== ownerId)
      || connection.status !== 'ready' || connection.enabled !== true || connection.mode !== config.mode
      || connection.country !== config.country || connection.currency !== config.currency || !connection.accountId
      || connection.agreementVersion !== config.agreementVersion || !connection.agreementAcceptedAt) {
    throw paymentError(409, 'payment_connection_not_ready', 'Connect an eligible payment account and accept the seller agreement.');
  }
  // Callers that already hold this request's store snapshot (create-order's
  // parallel read wave) pass it in; the ownership check runs again inside the
  // order transaction, so the snapshot's small staleness window is guarded.
  const store = storeSnap || await db.collection('stores').doc(storeId).get();
  if (!store.exists || store.data().userId !== connection.ownerId) throw paymentError(409, 'payment_owner_changed', 'The store owner must reconnect the payment account.');
  requireMpCheckoutModel(config, connection);
  Object.defineProperty(connection, '_db', { value: db, enumerable: false });
  checkedAccount(connection, await getProviderConnection(provider, connection));
  return connection;
}

// Refresh an authorization independently of the checkout rollout. A provider
// read cannot undo a disconnect, consent event, ownership change or new OAuth
// grant that completed while the request was in flight.
export async function refreshProviderConnection(db, storeId, provider, ownerId) {
  const config = getPaymentConfig(provider);
  if (config.configurationReason) throw paymentError(503, config.configurationReason, 'Payment account verification is unavailable.');
  const ref = db.collection('paymentConnections').doc(connectionId(storeId, provider));
  const storeRef = db.collection('stores').doc(storeId);
  const [snap, store] = await Promise.all([ref.get(), storeRef.get()]);
  const connection = snap.exists ? snap.data() : null;
  const owned = data => data && data.storeId === storeId && data.provider === provider && data.ownerId === ownerId;
  const refreshable = data => owned(data) && !data.disabledAt && data.statusReason !== 'payment_consent_revoked'
    && ['ready', 'requirements_due', 'onboarding'].includes(data.status);
  if (!store.exists || store.data().userId !== ownerId || !owned(connection)) {
    throw paymentError(403, 'payment_store_forbidden', 'You cannot manage this payment connection.');
  }
  if (!refreshable(connection)) return connection;
  if (connection.mode !== config.mode) throw paymentError(409, 'payment_mode_changed', 'Reconnect this account for the current payment mode.');
  Object.defineProperty(connection, '_db', { value: db, enumerable: false });
  const account = await getProviderConnection(provider, connection);
  const sameInstant = (a, b) => (a ? paymentMillis(a) : null) === (b ? paymentMillis(b) : null);
  return db.runTransaction(async tx => {
    const [latestSnap, latestStore] = await Promise.all([tx.get(ref), tx.get(storeRef)]);
    const latest = latestSnap.exists ? latestSnap.data() : null;
    if (!latestStore.exists || latestStore.data().userId !== ownerId || !owned(latest)) {
      throw paymentError(403, 'payment_store_forbidden', 'Store ownership changed during account verification.');
    }
    if (!refreshable(latest) || latest.accountId !== connection.accountId || latest.mode !== connection.mode
        || latest.connectionVersionId !== connection.connectionVersionId
        || !sameInstant(latest.authorizationGrantedAt, connection.authorizationGrantedAt)
        || !sameInstant(latest.lastConnectionEventAt, connection.lastConnectionEventAt)) return latest;
    const versionRef = latest.connectionVersionId ? db.collection('paymentConnectionVersions').doc(latest.connectionVersionId) : null;
    const version = versionRef ? await tx.get(versionRef) : null;
    let statusReason = null;
    if (account.accountId !== latest.accountId || account.country !== config.country || account.currency !== config.currency) statusReason = 'payment_account_country_unsupported';
    else if (latest.agreementVersion !== config.agreementVersion || !latest.agreementAcceptedAt) statusReason = 'payment_agreement_required';
    else if (!account.ready) statusReason = 'payment_account_not_ready';
    const patch = { status: statusReason ? 'requirements_due' : 'ready', enabled: !statusReason,
      statusReason, accountCheckedAt: new Date(), updatedAt: new Date() };
    tx.update(ref, patch);
    if (version?.exists && owned(version.data()) && version.data().accountId === latest.accountId
        && version.data().mode === latest.mode && sameInstant(version.data().authorizationGrantedAt, latest.authorizationGrantedAt)
        && !version.data().disabledAt && version.data().statusReason !== 'payment_consent_revoked') tx.update(versionRef, patch);
    return { ...latest, ...patch };
  });
}

export async function loadLedgerConnection(db, ledger) {
  const ref = ledger.connectionVersionId
    ? db.collection('paymentConnectionVersions').doc(paymentIdentifier(ledger.connectionVersionId))
    : db.collection('paymentConnections').doc(connectionId(ledger.storeId, ledger.provider));
  const snap = await ref.get();
  const connection = snap.exists ? snap.data() : null;
  if (!connection || connection.storeId !== ledger.storeId || connection.provider !== ledger.provider
      || connection.mode !== ledger.mode || String(connection.accountId) !== String(ledger.accountId)
      || (ledger.connectionVersionId && connection.connectionVersionId !== ledger.connectionVersionId)
      || (ledger.ownerId && connection.ownerId !== ledger.ownerId)) {
    throw paymentError(409, 'payment_connection_history_unavailable', 'The original payment account is unavailable for reconciliation.');
  }
  Object.defineProperty(connection, '_db', { value: db, enumerable: false });
  return connection;
}

export function validateMercadoPagoTestCheckoutUrl(value, sessionId) {
  try {
    const url = new URL(value);
    return typeof sessionId === 'string' && /^[A-Za-z0-9_-]+$/.test(sessionId)
      && url.origin === 'https://www.mercadopago.com.mx' && !url.username && !url.password && !url.port && !url.hash
      && url.pathname === '/checkout/v1/redirect' && [...url.searchParams].length === 1
      && url.searchParams.get('pref_id') === sessionId ? url.href : null;
  } catch { return null; }
}

function checkedCheckoutUrl(url, provider, mode, sessionId) {
  if (provider === 'mercadopago' && mode === 'test') {
    const valid = validateMercadoPagoTestCheckoutUrl(url, sessionId);
    if (!valid) throw paymentError(502, 'provider_checkout_invalid', 'The provider did not return a valid checkout URL.');
    return valid;
  }
  const parsed = new URL(url);
  const valid = provider === 'stripe' ? parsed.hostname === 'checkout.stripe.com'
    : provider === 'paypal' ? ['www.paypal.com', 'www.sandbox.paypal.com'].includes(parsed.hostname)
      : /(^|\.)mercadopago\.com(\.mx)?$/.test(parsed.hostname);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !valid) throw paymentError(502, 'provider_checkout_invalid', 'The provider did not return a valid checkout URL.');
  return parsed.href;
}

async function mpCheckoutHeaders(config, connection, key) {
  requireMpCheckoutModel(config, connection);
  if (connection.mode === 'test') requireMpTestScope(config, connection.accountId);
  const { accessToken, testAccount } = await getMercadoPagoCredentials(config, connection);
  // Checkout Pro tests use init_point with a synthetic seller. Token mode alone
  // cannot authorize opening this host; prove the allowlisted test account now.
  if (connection.mode === 'test' && !testAccount) await verifyMpTestAccount(config, accessToken, connection.accountId);
  return { Authorization: `Bearer ${accessToken}`, ...(key ? { 'X-Idempotency-Key': requestKey(key) } : {}) };
}

function mpPreferenceCheckout(preference, connection, order, paymentId, expectedSessionId) {
  const preferenceAmount = (preference.items || []).reduce((sum, item) => sum + moneyMinor(item.unit_price) * item.quantity, 0);
  if (String(preference.id) !== String(expectedSessionId) || preference.external_reference !== paymentId
      || String(preference.collector_id) !== String(connection.accountId) || preferenceAmount !== order.amountMinor
      || moneyMinor(preference.marketplace_fee || 0) !== order.feeMinor
      || preference.items.some((item) => item.currency_id !== 'MXN')) {
    throw paymentError(409, 'payment_reference_mismatch', 'Existing payment session does not match the order.');
  }
  const expiresAt = paymentMillis(preference.expiration_date_to);
  if (connection.mode === 'test' && (preference.expires !== true || expiresAt !== paymentMillis(order.expiresAt))) {
    throw paymentError(409, 'payment_reference_mismatch', 'Existing payment session expiration does not match the order.');
  }
  // Mercado Pago documents sandbox_init_point as nonfunctional. Use the exact
  // returned init_point, never rewrite a cached hostname or preference URL.
  return { sessionId: String(preference.id),
    url: checkedCheckoutUrl(preference.init_point, 'mercadopago', connection.mode, String(preference.id)), expiresAt };
}

/** Reads an existing synthetic checkout. It cannot create a preference. */
export async function getMercadoPagoTestCheckout({ connection, order }) {
  const config = getPaymentConfig('mercadopago', connection.mode);
  if (connection.provider !== 'mercadopago' || connection.mode !== 'test') throw paymentError(409, 'payment_mode_mismatch');
  if (paymentMillis(order.expiresAt) <= Date.now()) throw paymentError(409, 'payment_checkout_expired');
  const headers = await mpCheckoutHeaders(config, connection);
  const preference = await request(`${config.apiBase}/checkout/preferences/${id(order.sessionId)}`, { headers });
  return mpPreferenceCheckout(preference, connection, order, order.orderId, order.sessionId);
}

export async function createProviderCheckout({ provider, connection, order, orderId, paymentId, successUrl, cancelUrl, idempotencyKey, recoverOnly = false }) {
  const config = getPaymentConfig(provider, connection.mode);
  if (!recoverOnly) requirePaymentAvailability(config, connection.storeId);
  const amount = order.amountMinor;
  const fee = order.feeMinor;
  const expiresAt = paymentMillis(order.expiresAt);
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(fee) || fee < 0 || fee >= amount
      || order.currency !== 'MXN' || (!recoverOnly && expiresAt <= Date.now())) throw paymentError(400, 'invalid_payment_amount', 'The payment amount or expiration is invalid.');
  // Stripe guarantees at least 24 hours; PayPal create-order keys default to 6.
  // The frozen reservation start predates submission; stop five minutes early
  // to leave time for transport and clock differences before provider pruning.
  // https://docs.stripe.com/api/idempotent_requests
  // https://developer.paypal.com/api/orders/v2/orders-create
  const retentionHours = provider === 'stripe' ? 24 : provider === 'paypal' ? 6 : null;
  if (recoverOnly && retentionHours !== null
      && Date.now() >= expiresAt - 35 * 60_000 + retentionHours * 3_600_000 - 5 * 60_000) {
    throw Object.assign(paymentError(409, 'payment_creation_manual_review', 'The payment session requires manual provider reconciliation before this reservation can be released.'), { manualReviewRequired: true });
  }
  // Caller freezes these values at reservation creation so retries have identical payloads.
  const title = `Pedido ${String(order.orderNumber || orderId).slice(0, 80)}`;
  for (const url of [successUrl, cancelUrl]) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (!recoverOnly && parsed.origin !== config.origin)) {
      throw paymentError(400, 'invalid_payment_return_url', 'Invalid checkout return address.');
    }
  }
  if (provider === 'stripe') {
    const data = await request(`${config.apiBase}/v1/checkout/sessions`, { method: 'POST', form: true,
      headers: stripeHeaders(config, connection, idempotencyKey), body: {
        mode: 'payment', 'payment_method_types[0]': 'card', success_url: successUrl, cancel_url: cancelUrl,
        expires_at: String(Math.floor(expiresAt / 1000)), client_reference_id: paymentId,
        'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'mxn',
        'line_items[0][price_data][unit_amount]': String(amount), 'line_items[0][price_data][product_data][name]': title,
        'payment_intent_data[application_fee_amount]': String(fee),
        'payment_intent_data[metadata][payment_id]': paymentId, 'payment_intent_data[metadata][order_id]': orderId,
        'metadata[payment_id]': paymentId, 'metadata[order_id]': orderId, 'metadata[fee_minor]': String(fee),
        'metadata[integration_identifier]': `minitiendai_connect_v1_${requestKey(orderId)}`
      } });
    return { sessionId: data.id, url: checkedCheckoutUrl(data.url, provider), expiresAt: Number(data.expires_at) * 1000 };
  }
  if (provider === 'mercadopago') {
    // Preference creation has no documented idempotency guarantee. After an
    // uncertain response, recovery is read-only until the preference is found.
    let headers;
    let existing;
    try {
      headers = await mpCheckoutHeaders(config, connection, idempotencyKey);
      const query = new URLSearchParams({ external_reference: paymentId, limit: '2' });
      existing = await request(`${config.apiBase}/checkout/preferences/search?${query}`, { headers });
    } catch (error) {
      // This first attempt has not reached preference creation. Recovery calls
      // may follow an earlier ambiguous POST, so they cannot make this claim.
      if (!recoverOnly) error.definitelyNotSubmitted = true;
      throw error;
    }
    if (existing.total > 1 || existing.elements?.length > 1) throw paymentError(409, 'payment_duplicate_preferences', 'Multiple payment sessions require manual reconciliation.');
    if (existing.elements?.length === 1) {
      const preference = await request(`${config.apiBase}/checkout/preferences/${id(existing.elements[0].id)}`, { headers });
      return mpPreferenceCheckout(preference, connection, order, paymentId, existing.elements[0].id);
    }
    if (recoverOnly) throw paymentError(503, 'payment_creation_unresolved', 'Payment session creation is still being reconciled.');
    const data = await request(`${config.apiBase}/checkout/preferences`, { method: 'POST', headers, body: {
      items: [{ id: orderId, title, quantity: 1, currency_id: 'MXN', unit_price: Number(amountText(amount)) }],
      marketplace_fee: Number(amountText(fee)), external_reference: paymentId, metadata: { payment_id: paymentId, order_id: orderId },
      back_urls: { success: successUrl, failure: cancelUrl, pending: successUrl }, auto_return: 'approved', binary_mode: true,
      notification_url: `${config.origin}/api/payments/webhook?provider=mercadopago&mode=${connection.mode}&paymentId=${encodeURIComponent(paymentId)}`,
      expires: true, expiration_date_from: new Date(expiresAt - 35 * 60_000).toISOString(), expiration_date_to: new Date(expiresAt).toISOString(),
      payment_methods: { installments: 1, excluded_payment_types: ['ticket', 'atm', 'bank_transfer', 'digital_currency'].map((type) => ({ id: type })) }
    } });
    if (String(data.collector_id) !== String(connection.accountId)) throw paymentError(502, 'payment_account_mismatch', 'The provider returned the wrong seller account.');
    return connection.mode === 'test' ? mpPreferenceCheckout(data, connection, order, paymentId, data.id)
      : { sessionId: String(data.id), url: checkedCheckoutUrl(data.init_point, provider, connection.mode), expiresAt };
  }
  const data = await request(`${config.apiBase}/v2/checkout/orders`, { method: 'POST', headers: await paypalHeaders(config, connection, idempotencyKey), body: {
    intent: 'CAPTURE', purchase_units: [{ reference_id: paymentId, custom_id: paymentId, invoice_id: orderId, description: title,
      payee: { merchant_id: connection.accountId }, amount: { currency_code: 'MXN', value: amountText(amount) },
      payment_instruction: { disbursement_mode: 'INSTANT', platform_fees: [{ amount: { currency_code: 'MXN', value: amountText(fee) } }] }
    }], payment_source: { paypal: { experience_context: { user_action: 'PAY_NOW', return_url: successUrl, cancel_url: cancelUrl } } }
  } });
  return { sessionId: data.id, url: checkedCheckoutUrl(data.links?.find((link) => ['payer-action', 'approve'].includes(link.rel))?.href, provider), expiresAt };
}

export async function captureProviderPayment({ provider, connection, sessionId, idempotencyKey }) {
  if (provider !== 'paypal') return getProviderPayment({ provider, connection, sessionId });
  const config = getPaymentConfig(provider, connection.mode);
  await request(`${config.apiBase}/v2/checkout/orders/${id(sessionId)}/capture`, {
    method: 'POST', headers: await paypalHeaders(config, connection, idempotencyKey), body: {}
  });
  return getProviderPayment({ provider, connection, sessionId });
}

export async function getProviderPayment({ provider, connection, sessionId, providerPaymentId }) {
  const config = getPaymentConfig(provider, connection.mode);
  if (provider === 'stripe') {
    const params = new URLSearchParams({ 'expand[0]': 'payment_intent.latest_charge.balance_transaction' });
    const session = await request(`${config.apiBase}/v1/checkout/sessions/${id(sessionId)}?${params}`, { headers: stripeHeaders(config, connection) });
    const intent = session.payment_intent;
    if (session.livemode !== (connection.mode === 'live')) throw paymentError(409, 'payment_mode_mismatch', 'Payment mode does not match this checkout.');
    if (providerPaymentId && (typeof intent === 'string' ? intent : intent?.id) !== providerPaymentId) throw paymentError(409, 'payment_reference_mismatch', 'The payment intent does not belong to this checkout.');
    const charge = intent?.latest_charge;
    let feeRefundedMinor;
    let collectedFeeMinor;
    if (typeof charge?.application_fee === 'string') {
      const fee = await request(`${config.apiBase}/v1/application_fees/${id(charge.application_fee)}`, { headers: stripeHeaders(config) });
      feeRefundedMinor = fee.amount_refunded;
      collectedFeeMinor = fee.amount;
    }
    const status = charge?.disputed ? 'disputed' : charge?.refunded ? 'refunded' : session.payment_status === 'paid' ? 'paid'
      : session.status === 'expired' ? 'expired' : intent?.status === 'canceled' ? 'failed' : 'pending';
    return { status, sessionId: session.id, providerPaymentId: typeof intent === 'string' ? intent : intent?.id,
      externalReference: session.client_reference_id, ledgerId: session.client_reference_id, accountId: connection.accountId,
      amountMinor: session.amount_total, currency: String(session.currency).toUpperCase(),
      feeMinor: ['paid', 'refunded', 'disputed'].includes(status) ? collectedFeeMinor ?? 0 : intent?.application_fee_amount ?? Number(session.metadata?.fee_minor || 0),
      refundedMinor: charge?.amount_refunded || 0, ...(Number.isSafeInteger(feeRefundedMinor) ? { feeRefundedMinor } : {}),
      ...(Number.isSafeInteger(charge?.balance_transaction?.fee) ? { providerFeeMinor: charge.balance_transaction.fee - (intent?.application_fee_amount || 0) } : {}) };
  }
  if (provider === 'mercadopago') {
    const token = await getProviderAccessToken(provider, connection);
    const headers = { Authorization: `Bearer ${token}` };
    const preference = sessionId ? await request(`${config.apiBase}/checkout/preferences/${id(sessionId)}`, { headers }) : null;
    let payment;
    if (providerPaymentId) payment = await request(`${config.apiBase}/v1/payments/${id(providerPaymentId)}`, { headers });
    const reference = preference?.external_reference || payment?.external_reference;
    if (reference) {
      const query = new URLSearchParams({ external_reference: reference, sort: 'date_created', criteria: 'desc', limit: '20' });
      const results = await request(`${config.apiBase}/v1/payments/search?${query}`, { headers });
      if (Number(results.paging?.total || 0) > 20) throw paymentError(409, 'payment_multiple_captures', 'This checkout requires manual reconciliation of its payment attempts.');
      const attempts = new Map((results.results || []).map((item) => [String(item.id), item]));
      if (payment) attempts.set(String(payment.id), payment);
      const values = [...attempts.values()];
      if (values.some((item) => item.external_reference !== reference || String(item.collector_id) !== String(connection.accountId)
          || item.live_mode !== (connection.mode === 'live'))) throw paymentError(409, 'payment_reference_mismatch', 'The payment attempts do not belong to this checkout.');
      const settled = values.filter((item) => ['approved', 'refunded', 'charged_back', 'in_mediation'].includes(item.status));
      if (settled.length > 1) throw paymentError(409, 'payment_multiple_captures', 'Multiple received payments require manual reconciliation and refund review.');
      // A declined attempt does not close the preference. The buyer may try a
      // different card; do not freeze that declined payment ID in the ledger.
      payment = settled[0] || values.find((item) => !['rejected', 'cancelled'].includes(item.status));
    }
    const expired = preference?.expires === true && preference.expiration_date_to && paymentMillis(preference.expiration_date_to) <= Date.now();
    if (!payment) return { status: expired ? 'expired' : 'pending', sessionId: preference?.id,
      externalReference: preference?.external_reference, ledgerId: preference?.external_reference, accountId: String(preference?.collector_id || connection.accountId),
      amountMinor: (preference?.items || []).reduce((sum, item) => sum + moneyMinor(item.unit_price) * item.quantity, 0),
      currency: preference?.items?.[0]?.currency_id || connection.currency, feeMinor: moneyMinor(preference?.marketplace_fee || 0), refundedMinor: 0 };
    if (preference && payment.external_reference !== preference.external_reference) throw paymentError(409, 'payment_reference_mismatch', 'The payment does not belong to this checkout.');
    if (payment.live_mode !== (connection.mode === 'live')) throw paymentError(409, 'payment_mode_mismatch', 'Payment mode does not match this checkout.');
    const status = ['charged_back', 'in_mediation'].includes(payment.status) ? 'disputed' : payment.status === 'approved' ? 'paid'
      : payment.status === 'refunded' ? 'refunded' : ['rejected', 'cancelled'].includes(payment.status) ? 'failed' : 'pending';
    const fees = payment.fee_details || [];
    return { status, sessionId: preference?.id, externalReference: payment.external_reference, ledgerId: payment.external_reference,
      providerPaymentId: String(payment.id), accountId: String(payment.collector_id), amountMinor: moneyMinor(payment.transaction_amount),
      currency: payment.currency_id, feeMinor: status === 'pending' && preference ? moneyMinor(preference.marketplace_fee || 0)
        : fees.filter((item) => item.type === 'application_fee').reduce((sum, item) => sum + moneyMinor(item.amount), 0),
      providerFeeMinor: fees.filter((item) => item.type !== 'application_fee').reduce((sum, item) => sum + moneyMinor(item.amount), 0),
      refundedMinor: moneyMinor(payment.transaction_amount_refunded || 0) };
  }
  const headers = await paypalHeaders(config, connection);
  const order = await request(`${config.apiBase}/v2/checkout/orders/${id(sessionId)}`, { headers });
  if (order.purchase_units?.length !== 1) throw paymentError(409, 'payment_reference_mismatch', 'The payment has unexpected purchase units.');
  const unit = order.purchase_units[0];
  const captures = unit.payments?.captures || [];
  if (captures.length > 1) throw paymentError(409, 'payment_multiple_captures', 'The payment requires manual reconciliation.');
  let capture = captures[0];
  if (capture?.id) capture = await request(`${config.apiBase}/v2/payments/captures/${id(capture.id)}`, { headers });
  if (providerPaymentId && capture?.id !== providerPaymentId) throw paymentError(409, 'payment_reference_mismatch', 'The capture does not belong to this order.');
  const refunds = unit.payments?.refunds || [];
  let refundedMinor = 0;
  let feeRefundedMinor = 0;
  for (const refund of refunds) {
    const data = await request(`${config.apiBase}/v2/payments/refunds/${id(refund.id)}`, { headers });
    if (data.status === 'COMPLETED') {
      refundedMinor += moneyMinor(data.amount.value);
      feeRefundedMinor += (data.seller_payable_breakdown?.platform_fees || []).reduce((sum, fee) => sum + moneyMinor(fee.amount.value), 0);
    }
  }
  const riskReason = ['CHARGEBACK', 'BUYER_COMPLAINT'].includes(capture?.status_details?.reason) ? capture.status_details.reason : null;
  const status = riskReason ? 'disputed' : capture?.status === 'REFUNDED' ? 'refunded' : ['COMPLETED', 'PARTIALLY_REFUNDED'].includes(capture?.status) ? 'paid'
    : ['DENIED', 'DECLINED', 'FAILED'].includes(capture?.status) || order.status === 'VOIDED' ? 'failed'
      : order.status === 'APPROVED' ? 'approved' : 'pending';
  if (capture && (moneyMinor(capture.amount?.value) !== moneyMinor(unit.amount.value) || capture.amount.currency_code !== unit.amount.currency_code)) {
    throw paymentError(409, 'payment_reference_mismatch', 'The captured payment does not match its order amount.');
  }
  const fees = ['paid', 'refunded', 'disputed'].includes(status) ? capture?.seller_receivable_breakdown?.platform_fees || []
    : unit.payment_instruction?.platform_fees || [];
  return { status, sessionId: order.id, providerPaymentId: capture?.id, externalReference: unit.custom_id, ledgerId: unit.custom_id,
    accountId: unit.payee?.merchant_id, amountMinor: moneyMinor((capture?.amount || unit.amount).value), currency: (capture?.amount || unit.amount).currency_code,
    feeMinor: fees.reduce((sum, fee) => sum + moneyMinor(fee.amount.value), 0),
    refundedMinor: capture?.status === 'REFUNDED' ? moneyMinor(unit.amount.value) : refundedMinor,
    ...(riskReason ? { riskReason } : {}),
    ...(refunds.length ? { feeRefundedMinor } : {}),
    ...(capture?.seller_receivable_breakdown?.paypal_fee ? { providerFeeMinor: moneyMinor(capture.seller_receivable_breakdown.paypal_fee.value) } : {}) };
}

// A signed dispute notification is a locator, not permission to restore a paid
// order. Fetch current seller-scoped dispute truth and bind it to the capture.
export async function getProviderDispute({ provider, connection, disputeId, providerPaymentId, amountMinor, currency }) {
  if (provider !== 'paypal' || !/^[A-Za-z0-9-]{1,128}$/.test(disputeId || '') || !providerPaymentId) {
    throw paymentError(409, 'payment_dispute_mismatch', 'The dispute requires provider review.');
  }
  const config = getPaymentConfig(provider, connection.mode);
  const data = await request(`${config.apiBase}/v1/customer/disputes/${id(disputeId)}`, { headers: await paypalHeaders(config, connection) });
  const transaction = data.disputed_transactions?.find(item => item.seller_transaction_id === providerPaymentId);
  if (data.dispute_id !== disputeId || !transaction || (transaction.seller?.merchant_id && transaction.seller.merchant_id !== connection.accountId)
      || (transaction.gross_amount && (transaction.gross_amount.currency_code !== currency || moneyMinor(transaction.gross_amount.value) !== amountMinor))
      || !['OPEN', 'WAITING_FOR_BUYER_RESPONSE', 'WAITING_FOR_SELLER_RESPONSE', 'UNDER_REVIEW', 'RESOLVED', 'OTHER'].includes(data.status)) {
    throw paymentError(409, 'payment_dispute_mismatch', 'The dispute does not match this captured payment.');
  }
  const outcome = data.dispute_outcome?.outcome_code || null;
  if (outcome !== null && !/^[A-Z_]{1,80}$/.test(outcome)) throw paymentError(502, 'payment_dispute_invalid', 'The provider returned an invalid dispute outcome.');
  return { id: disputeId, providerPaymentId, status: data.status, outcome, updatedAt: paymentMillis(data.update_time || data.create_time) };
}

export async function refundProviderPayment({ provider, connection, providerPaymentId, amountMinor, feeRefundMinor, feeRefundTargetMinor, idempotencyKey, skipPrincipal = false, providerRefundId, requestedAt }) {
  const config = getPaymentConfig(provider, connection.mode);
  amountText(amountMinor); amountText(feeRefundMinor);
  if (amountMinor <= 0 || feeRefundMinor > amountMinor) throw paymentError(400, 'invalid_refund_amount', 'Invalid refund amount.');
  if (provider === 'stripe') {
    const data = skipPrincipal ? { id: providerRefundId || requestKey(idempotencyKey), status: 'succeeded', amount: amountMinor }
      : await request(`${config.apiBase}/v1/refunds`, { method: 'POST', form: true,
      headers: stripeHeaders(config, connection, idempotencyKey), body: { payment_intent: providerPaymentId,
        amount: String(amountMinor), refund_application_fee: 'false' } });
    const refund = data.status === 'pending'
      ? await request(`${config.apiBase}/v1/refunds/${id(data.id)}`, { headers: stripeHeaders(config, connection) }) : data;
    if (refund.status === 'succeeded' && feeRefundMinor > 0) {
      // Two stable idempotency keys recover either leg after a lost response;
      // the explicit fee amount preserves cumulative cent rounding.
      const intent = await request(`${config.apiBase}/v1/payment_intents/${id(providerPaymentId)}?expand[]=latest_charge`, { headers: stripeHeaders(config, connection) });
      const applicationFee = intent.latest_charge?.application_fee;
      if (!applicationFee) throw paymentError(409, 'payment_fee_refund_unavailable', 'The application fee requires reconciliation.');
      const feeId = typeof applicationFee === 'string' ? applicationFee : applicationFee.id;
      if (Number.isSafeInteger(feeRefundTargetMinor)) {
        const fee = await request(`${config.apiBase}/v1/application_fees/${id(feeId)}`, { headers: stripeHeaders(config) });
        if (!Number.isSafeInteger(fee.amount_refunded)) throw paymentError(502, 'provider_response_invalid', 'The provider did not confirm the refunded application fee.');
        if (fee.amount_refunded >= feeRefundTargetMinor) return { id: refund.id, status: 'succeeded', amountMinor: refund.amount };
        if (feeRefundTargetMinor - fee.amount_refunded !== feeRefundMinor) {
          throw paymentError(409, 'payment_fee_refund_manual_review', 'An external commission refund changed the expected amount. Reconcile the fee before retrying.');
        }
      }
      await request(`${config.apiBase}/v1/application_fees/${id(feeId)}/refunds`, {
        method: 'POST', form: true, headers: stripeHeaders(config, null, `${idempotencyKey}:fee`), body: { amount: String(feeRefundMinor) }
      });
    }
    if (['failed', 'canceled'].includes(refund.status)) throw paymentError(409, 'payment_refund_failed', 'The provider could not complete the refund. Review this payment before retrying.');
    return { id: refund.id, status: refund.status === 'succeeded' ? 'succeeded' : 'pending', amountMinor: refund.amount };
  }
  if (provider === 'mercadopago') {
    if (skipPrincipal) return { id: providerRefundId || requestKey(idempotencyKey), status: 'succeeded', amountMinor, feeRefundStatus: 'provider_managed_unverified' };
    const token = await getProviderAccessToken(provider, connection);
    const data = await request(`${config.apiBase}/v1/payments/${id(providerPaymentId)}/refunds`, { method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'X-Idempotency-Key': requestKey(idempotencyKey) }, body: { amount: Number(amountText(amountMinor)) } });
    return { id: String(data.id), status: data.status === 'approved' ? 'succeeded' : 'pending', amountMinor: moneyMinor(data.amount), feeRefundStatus: 'provider_managed_unverified' };
  }
  if (skipPrincipal && !providerRefundId) throw paymentError(409, 'payment_fee_refund_manual_review', 'PayPal has refunded the customer. Reconcile its commission contribution before further refund attempts.');
  // PayPal retains refund request IDs for up to 45 days. A known receipt is
  // always read, and an ambiguous old submission must never become a new POST.
  // https://developer.paypal.com/api/rest/requests/#http-request-headers
  if (!providerRefundId && requestedAt !== undefined && (!Number.isFinite(requestedAt) || Date.now() - requestedAt >= 44 * 86_400_000)) {
    throw paymentError(409, 'payment_refund_manual_review', 'The original PayPal refund requires manual provider reconciliation.');
  }
  const headers = await paypalHeaders(config, connection, providerRefundId ? undefined : idempotencyKey);
  const data = providerRefundId
    ? await request(`${config.apiBase}/v2/payments/refunds/${id(providerRefundId)}`, { headers })
    : await request(`${config.apiBase}/v2/payments/captures/${id(providerPaymentId)}/refund`, { method: 'POST',
    headers, body: { amount: { currency_code: connection.currency, value: amountText(amountMinor) },
      ...(feeRefundMinor ? { payment_instruction: { platform_fees: [{ amount: { currency_code: connection.currency, value: amountText(feeRefundMinor) } }] } } : {})
    } });
  if (!data.id || (providerRefundId && data.id !== providerRefundId) || data.amount?.currency_code !== connection.currency
      || moneyMinor(data.amount?.value) !== amountMinor || !['COMPLETED', 'PENDING', 'FAILED', 'CANCELLED'].includes(data.status)) {
    throw paymentError(502, 'refund_response_invalid', 'The provider did not confirm the original refund.');
  }
  return { id: data.id, status: data.status === 'COMPLETED' ? 'succeeded' : data.status === 'PENDING' ? 'pending' : 'failed',
    providerStatus: data.status, amountMinor: moneyMinor(data.amount.value) };
}

export async function beginProviderConnection({ provider, state, verifier, trackingId, mode, returnUrl }) {
  const config = getPaymentConfig(provider, mode);
  if (provider === 'stripe') {
    const query = new URLSearchParams({ response_type: 'code', scope: 'read_write', client_id: config.clientId,
      redirect_uri: returnUrl, state, 'stripe_user[country]': 'MX', 'stripe_user[currency]': 'mxn' });
    return `https://connect.stripe.com/oauth/authorize?${query}`;
  }
  if (provider === 'mercadopago') {
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const query = new URLSearchParams({ response_type: 'code', platform_id: 'mp', client_id: config.clientId,
      redirect_uri: returnUrl, state, code_challenge: challenge, code_challenge_method: 'S256' });
    return `https://auth.mercadopago.com.mx/authorization?${query}`;
  }
  const callback = new URL(returnUrl); callback.searchParams.set('state', state);
  const data = await request(`${config.apiBase}/v2/customer/partner-referrals`, { method: 'POST',
    headers: await paypalHeaders(config, null, trackingId), body: { tracking_id: trackingId,
      operations: [{ operation: 'API_INTEGRATION', api_integration_preference: { rest_api_integration: {
        integration_method: 'PAYPAL', integration_type: 'THIRD_PARTY', third_party_details: { features: ['PAYMENT', 'REFUND', 'PARTNER_FEE', 'READ_SELLER_DISPUTE'] }
      } } }], products: ['EXPRESS_CHECKOUT'], legal_consents: [{ type: 'SHARE_DATA_CONSENT', granted: true }],
      partner_config_override: { return_url: callback.href }
    } });
  return checkedCheckoutUrl(data.links?.find((link) => link.rel === 'action_url')?.href, provider);
}

export async function completeProviderConnection({ provider, mode, code, verifier, trackingId, returnUrl, storeId,
  oauthPurpose, probeAccountId, probeConnectionVersionId, expectedAccountId, expectedConnectionVersionId }) {
  const config = getPaymentConfig(provider, mode);
  const probe = oauthPurpose === MP_TEST_OAUTH_PROBE;
  const testUser = oauthPurpose === MP_TEST_USER_CONNECT;
  if ((oauthPurpose !== undefined && oauthPurpose !== 'connection' && !probe && !testUser)
      || (!probe && (probeAccountId !== undefined || probeConnectionVersionId !== undefined))
      || (!testUser && (expectedAccountId !== undefined || expectedConnectionVersionId !== undefined))
      || (config.testOAuthProbeEnabled && config.testUserOAuthEnabled)
      || (provider === 'mercadopago' && mode === 'test' && config.testUserOAuthEnabled && !testUser)
      || (testUser && (!config.testUserOAuthEnabled || provider !== 'mercadopago' || mode !== 'test' || !config.pilotStoreIds.includes(storeId)
        || !config.testSellerIds.includes(expectedAccountId) || !/^[a-f0-9]{64}$/.test(expectedConnectionVersionId || '')
        || returnUrl !== `${config.origin}/api/payments/callback`))
      || (probe && (!config.testOAuthProbeEnabled || provider !== 'mercadopago' || mode !== 'test' || !config.pilotStoreIds.includes(storeId)
        || !config.testSellerIds.includes(probeAccountId) || !/^[a-f0-9]{64}$/.test(probeConnectionVersionId || '')
        || returnUrl !== `${config.origin}/api/payments/callback`))) {
    throw paymentError(409, 'payment_oauth_probe_unavailable', 'The diagnostic is not available. No payment connection was changed.');
  }
  let accountId;
  let credentials = {};
  let verifiedTestAccount = null;
  if (provider === 'stripe') {
    const token = await request('https://connect.stripe.com/oauth/token', { method: 'POST', form: true,
      headers: stripeHeaders(config), body: { grant_type: 'authorization_code', code, redirect_uri: returnUrl } });
    if (token.livemode !== (mode === 'live') || token.scope !== 'read_write') throw paymentError(409, 'payment_mode_mismatch', 'Connect the correct Stripe account mode with payment permissions.');
    accountId = token.stripe_user_id;
  } else if (provider === 'mercadopago') {
    const token = await request(`${config.apiBase}/oauth/token`, { method: 'POST', body: {
      grant_type: 'authorization_code', client_id: config.clientId, client_secret: config.clientSecret,
      code, code_verifier: verifier, redirect_uri: returnUrl,
      ...(mode === 'test' ? { test_token: probe || testUser ? 'false' : 'true' } : {})
    } });
    if (probe) {
      const expectedAccount = mpTestToken(token, config, probeAccountId);
      await verifyMpTestAccount(config, token.access_token, expectedAccount);
      const credentialFamily = token.access_token.startsWith('TEST-') ? 'static_test'
        : token.access_token.startsWith('APP_USR-') ? 'app_usr' : 'other';
      const tokenMode = !Object.hasOwn(token, 'live_mode') ? 'missing'
        : token.live_mode === true ? 'boolean_true' : token.live_mode === false ? 'boolean_false'
          : token.live_mode === 'true' ? 'string_true' : token.live_mode === 'false' ? 'string_false' : 'invalid';
      console.info('[payment-mercadopago-oauth-probe]', { stage: 'oauth_probe', credentialFamily, tokenMode, proof: 'verified' });
      throw paymentError(409, 'payment_oauth_probe_complete', 'Diagnostic finished. No payment connection was changed.');
    }
    if (testUser) {
      mpTestUserToken(token, config, expectedAccountId);
      verifiedTestAccount = await verifyMpTestAccount(config, token.access_token, expectedAccountId);
    }
    const missingMode = !Object.hasOwn(token, 'live_mode');
    const canVerifyTestAccount = missingMode && token.access_token && token.refresh_token &&
      config.testSellerIds.includes(mpAccountId(token.user_id));
    if (!token.access_token || !token.refresh_token || (!testUser && token.live_mode !== (mode === 'live') && !canVerifyTestAccount)) {
      // Fixed labels only: callback diagnostics must never receive token values
      // or a provider response body. Explicit mismatches always reject.
      const providerDiagnostic = !token.access_token ? 'mp_access_token_missing'
        : !token.refresh_token ? 'mp_refresh_token_missing'
          : token.live_mode === true ? 'mp_live_mode_true'
            : token.live_mode === false ? 'mp_live_mode_false'
              : token.live_mode === undefined ? 'mp_live_mode_missing'
                : token.live_mode === 'false' ? 'mp_live_mode_string_false'
                  : token.live_mode === 'true' ? 'mp_live_mode_string_true' : 'mp_live_mode_invalid';
      throw Object.assign(paymentError(409, 'payment_mode_mismatch', 'Connect the correct Mercado Pago account mode.'), { providerDiagnostic });
    }
    accountId = String(token.user_id);
    if (canVerifyTestAccount) {
      accountId = mpTestToken(token, config);
      verifiedTestAccount = await verifyMpTestAccount(config, token.access_token, accountId);
    }
    credentials = { accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: Date.now() + Number(token.expires_in) * 1000 };
    if (testUser) Object.assign(credentials, { credentialModel: MP_TEST_USER_MODEL, oauthLiveMode: token.live_mode });
    if (verifiedTestAccount) credentials.modeVerification = { method: MP_TEST_PROOF, accountId };
    paymentMillis(credentials.expiresAt);
  } else {
    // Resolve the merchant from server-held tracking_id, never callback query claims.
    const result = await request(`${config.apiBase}/v1/customer/partners/${id(config.partnerId)}/merchant-integrations?tracking_id=${encodeURIComponent(trackingId)}`, { headers: await paypalHeaders(config) });
    const merchant = result.merchant_id ? result : (result.merchant_integrations || []).find((item) => item.tracking_id === trackingId);
    if (!merchant?.merchant_id || merchant.tracking_id !== trackingId) throw paymentError(409, 'payment_onboarding_incomplete', 'Finish PayPal onboarding, then connect again.');
    accountId = merchant.merchant_id;
  }
  paymentIdentifier(accountId, 'provider account');
  const connection = { provider, mode, accountId, storeId };
  if (testUser) connection.credentialModel = MP_TEST_USER_MODEL;
  connection.connectionVersionId = paymentConnectionVersionId(connection);
  connection.credentials = encryptCredentials(credentials, contextFor(connection));
  const account = verifiedTestAccount || await getProviderConnection(provider, connection);
  if (account.accountId !== accountId || account.country !== config.country || account.currency !== config.currency) {
    throw paymentError(409, 'payment_account_country_unsupported', 'Connect a Mexican account that settles in MXN.');
  }
  return { ...connection, country: account.country, currency: account.currency, status: account.ready ? 'ready' : 'requirements_due', enabled: account.ready };
}
