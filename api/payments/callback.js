import { createHash, timingSafeEqual } from 'node:crypto';
import { getFirestoreDb, checkRateLimit, getRequestId, sendError } from '../lib/auth-middleware.js';
import { connectionId, decryptCredentials, getPaymentConfig, paymentError, PAYMENT_PROVIDERS, requirePaymentOnboardingAvailability,
  MP_TEST_OAUTH_PROBE, loadMpOAuthProbeBinding, MP_TEST_USER_CONNECT, MP_TEST_USER_MODEL, loadMpTestUserBinding } from '../lib/payment-config.js';
import { completeProviderConnection, paymentMillis } from '../lib/payment-providers.js';
import { paymentRouteError } from './connect.js';

// Never log an Error object/message or callback URL: they may contain OAuth
// credentials. Unknown provider/SDK codes collapse to a fixed public code.
const CALLBACK_ERROR_CODES = new Set([
  'payment_state_invalid', 'payment_store_forbidden', 'payment_mode_changed', 'payment_consent_denied',
  'payment_code_required', 'payment_credentials_unavailable', 'payment_key_unavailable', 'invalid_provider',
  'provider_onboarding_disabled', 'invalid_payment_mode', 'test_payments_forbidden_in_production',
  'payment_origin_unconfigured', 'provider_approval_required', 'provider_credentials_unconfigured',
  'provider_response_invalid', 'payment_provider_rejected', 'payment_provider_unavailable',
  'payment_mode_mismatch', 'payment_onboarding_incomplete', 'invalid_payment_input', 'invalid_payment_expiry',
  'payment_account_country_unsupported', 'payment_account_owner_changed', 'payment_oauth_probe_complete', 'payment_oauth_probe_unavailable',
  'payment_test_configuration_conflict', 'payment_credential_model_mismatch', 'payment_connection_changed'
]);
const MP_TOKEN_DIAGNOSTICS = new Set([
  'mp_access_token_missing', 'mp_refresh_token_missing', 'mp_live_mode_true', 'mp_live_mode_false',
  'mp_live_mode_missing', 'mp_live_mode_string_false', 'mp_live_mode_string_true', 'mp_live_mode_invalid',
  'mp_test_scope_unavailable', 'mp_test_token_invalid', 'mp_test_expiry_invalid',
  'mp_test_profile_rejected', 'mp_test_profile_unavailable', 'mp_test_account_id_mismatch',
  'mp_test_tags_invalid', 'mp_test_tag_missing', 'mp_test_country_site_mismatch', 'mp_test_account_not_ready',
  'mp_test_user_token_mode_mismatch', 'mp_test_user_token_family_mismatch'
]);

function queryValue(req, name) {
  const value = new URL(req.url || '/', 'https://localhost').searchParams.get(name);
  return typeof value === 'string' ? value : '';
}

export async function consumeConnectionState(db, state, cookieHeader) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(state)) throw paymentError(400, 'payment_state_invalid', 'Restart payment account connection.');
  const stateId = createHash('sha256').update(state).digest('hex');
  const cookieName = `payment_connect_${stateId.slice(0, 16)}`;
  const cookies = String(cookieHeader || '').split(';').map((part) => part.trim());
  const matching = cookies.filter((part) => part.startsWith(`${cookieName}=`));
  if (matching.length !== 1) throw paymentError(403, 'payment_state_invalid', 'Open the connection link in the browser where you started.');
  const nonce = matching[0].slice(cookieName.length + 1);
  const nonceHash = createHash('sha256').update(nonce).digest('hex');
  const ref = db.collection('_payment_oauth').doc(stateId);
  const record = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : null;
    if (!data || data.usedAt || paymentMillis(data.expiresAt) <= Date.now()
        || typeof data.nonceHash !== 'string' || data.nonceHash.length !== nonceHash.length
        || !timingSafeEqual(Buffer.from(data.nonceHash), Buffer.from(nonceHash))) {
      throw paymentError(403, 'payment_state_invalid', 'This connection link has expired or was already used. Restart connection.');
    }
    const store = await tx.get(db.collection('stores').doc(data.storeId));
    if (!store.exists || store.data().userId !== data.ownerId) throw paymentError(403, 'payment_store_forbidden', 'Store ownership changed. Restart connection.');
    tx.update(ref, { usedAt: new Date() });
    return data;
  });
  return { record, stateId, cookieName };
}

export default async function handler(req, res) {
  const requestId = getRequestId(req, res);
  let provider = null;
  let mode = null;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method !== 'GET') return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Use GET.' });
  if (!(await checkRateLimit(req, res, { maxRequests: 20, windowMs: 60_000, scope: 'payments:callback', useFirestore: true, failClosed: true }))) return;
  try {
    const db = getFirestoreDb();
    const { record, stateId, cookieName } = await consumeConnectionState(db, queryValue(req, 'state'), req.headers.cookie);
    provider = PAYMENT_PROVIDERS.includes(record.provider) ? record.provider : null;
    mode = ['test', 'live'].includes(record.mode) ? record.mode : null;
    res.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; Secure; SameSite=Lax; Path=/api/payments; Max-Age=0`);
    const config = getPaymentConfig(record.provider);
    requirePaymentOnboardingAvailability(config);
    if (record.mode !== config.mode) throw paymentError(409, 'payment_mode_changed', 'Payment configuration changed. Restart connection.');
    if ((record.oauthPurpose !== undefined && !['connection', MP_TEST_OAUTH_PROBE, MP_TEST_USER_CONNECT].includes(record.oauthPurpose))
        || (record.oauthPurpose !== MP_TEST_OAUTH_PROBE && (Object.hasOwn(record, 'probeAccountId') || Object.hasOwn(record, 'probeConnectionVersionId')))
        || (record.oauthPurpose !== MP_TEST_USER_CONNECT && (Object.hasOwn(record, 'expectedAccountId') || Object.hasOwn(record, 'expectedConnectionVersionId')))) {
      throw paymentError(409, 'payment_oauth_probe_unavailable', 'Invalid connection purpose. No payment connection was changed.');
    }
    if (record.oauthPurpose === MP_TEST_OAUTH_PROBE) await loadMpOAuthProbeBinding(db, record.storeId, record.ownerId, config, record);
    if (record.oauthPurpose === MP_TEST_USER_CONNECT) await loadMpTestUserBinding(db, record.storeId, record.ownerId, config, record);
    if (record.provider === 'mercadopago' && record.mode === 'test' && ![MP_TEST_OAUTH_PROBE, MP_TEST_USER_CONNECT].includes(record.oauthPurpose)) {
      const active = await db.collection('paymentConnections').doc(connectionId(record.storeId, record.provider)).get();
      if (config.testUserOAuthEnabled || active.data()?.credentialModel === MP_TEST_USER_MODEL) {
        throw paymentError(409, 'payment_connection_changed', 'Restart Mercado Pago authorization for the current test checkout model.');
      }
    }
    if (queryValue(req, 'error')) throw paymentError(400, 'payment_consent_denied', 'Payment account connection was not authorized.');
    const code = queryValue(req, 'code');
    if (record.provider !== 'paypal' && (!code || code.length > 2048)) throw paymentError(400, 'payment_code_required', 'Restart payment account connection.');
    const { verifier } = decryptCredentials(record.verifier, `oauth:${stateId}`);
    const result = await completeProviderConnection({ ...record, code, verifier });
    // A probe state can never reach connection persistence, even if an adapter returns unexpectedly.
    if (record.oauthPurpose === MP_TEST_OAUTH_PROBE) throw paymentError(409, 'payment_oauth_probe_unavailable', 'Diagnostic stopped. No payment connection was changed.');
    if ((record.oauthPurpose === MP_TEST_USER_CONNECT) !== (result.credentialModel === MP_TEST_USER_MODEL)) {
      throw paymentError(409, 'payment_credential_model_mismatch', 'Payment authorization model changed. Restart connection.');
    }
    const ref = db.collection('paymentConnections').doc(connectionId(record.storeId, record.provider));
    const versionRef = db.collection('paymentConnectionVersions').doc(result.connectionVersionId);
    await db.runTransaction(async (tx) => {
      const [store, existing, version] = await Promise.all([tx.get(db.collection('stores').doc(record.storeId)), tx.get(ref), tx.get(versionRef)]);
      if (!store.exists || store.data().userId !== record.ownerId) throw paymentError(403, 'payment_store_forbidden', 'Store ownership changed. Restart connection.');
      if (record.oauthPurpose === MP_TEST_USER_CONNECT) {
        const currentConfig = getPaymentConfig(record.provider);
        if (!currentConfig.testUserOAuthEnabled || currentConfig.testOAuthProbeEnabled || !currentConfig.testSellerIds.includes(record.expectedAccountId)
            || existing.data()?.accountId !== record.expectedAccountId || existing.data()?.connectionVersionId !== record.expectedConnectionVersionId
            || existing.data()?.ownerId !== record.ownerId || existing.data()?.mode !== 'test' || existing.data()?.status !== 'ready'
            || existing.data()?.enabled !== true || existing.data()?.disabledAt || result.accountId !== record.expectedAccountId) {
          throw paymentError(409, 'payment_connection_changed', 'Payment connection changed during authorization. Restart connection.');
        }
      } else if (record.provider === 'mercadopago' && record.mode === 'test' && existing.data()?.credentialModel === MP_TEST_USER_MODEL) {
        throw paymentError(409, 'payment_connection_changed', 'Legacy authorization cannot replace the current test checkout model.');
      }
      if (version.exists && version.data().ownerId !== record.ownerId) throw paymentError(409, 'payment_account_owner_changed', 'Contact support to verify this payment account ownership.');
      const data = { ...result, ownerId: record.ownerId,
        agreementVersion: record.agreementVersion, agreementAcceptedAt: record.agreementAcceptedAt,
        connectedAt: existing.exists ? existing.data().connectedAt || new Date() : new Date(),
        authorizationGrantedAt: new Date(), statusReason: null, updatedAt: new Date(), disabledAt: null };
      tx.set(versionRef, data);
      tx.set(ref, data);
    });
    const redirect = new URL('/dashboard.html', config.origin);
    redirect.searchParams.set('paymentConnection', result.status);
    redirect.searchParams.set('provider', record.provider);
    redirect.searchParams.set('storeId', record.storeId);
    res.setHeader('Location', redirect.href);
    return res.status(303).end();
  } catch (error) {
    const providerDiagnostic = provider === 'mercadopago' && error?.code === 'payment_mode_mismatch'
      && MP_TOKEN_DIAGNOSTICS.has(error.providerDiagnostic) ? error.providerDiagnostic : null;
    console.error('[payment-callback]', { code: CALLBACK_ERROR_CODES.has(error?.code) ? error.code : 'payment_unavailable',
      requestId, provider, mode, ...(providerDiagnostic ? { providerDiagnostic } : {}) });
    return paymentRouteError(res, error);
  }
}
