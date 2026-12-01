import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const PAYMENT_PROVIDERS = Object.freeze(['stripe', 'mercadopago', 'paypal']);
export const PAYMENT_AGREEMENT_VERSION = '2026-09-12-v1';
export const PAYMENT_FEE_BPS = 100;

export function paymentError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

export function paymentIdentifier(value, label = 'identifier') {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
    throw paymentError(400, 'invalid_payment_input', `Invalid ${label}.`);
  }
  return value;
}

export function connectionId(storeId, provider) {
  paymentIdentifier(storeId, 'store');
  if (!PAYMENT_PROVIDERS.includes(provider)) throw paymentError(400, 'invalid_provider', 'Select a supported payment provider.');
  return `${storeId}_${provider}`;
}

function credentialKey() {
  const raw = String(process.env.PAYMENT_CREDENTIAL_KEY || '');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32 || key.toString('base64') !== raw) {
    throw paymentError(503, 'payment_key_unavailable', 'Payment credential encryption is not configured.');
  }
  return key;
}

// Additional authenticated data binds ciphertext to one connection / OAuth flow.
export function encryptCredentials(credentials, context = 'payments') {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', credentialKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  return { version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64'), context };
}

export function decryptCredentials(envelope, expectedContext) {
  try {
    if (envelope?.version !== 1 || typeof envelope.context !== 'string'
        || (expectedContext && envelope.context !== expectedContext)) throw new Error('invalid_envelope');
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) throw new Error('invalid_envelope');
    const decipher = createDecipheriv('aes-256-gcm', credentialKey(), iv);
    decipher.setAAD(Buffer.from(envelope.context));
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8'));
  } catch {
    throw paymentError(503, 'payment_credentials_unavailable', 'Reconnect the payment provider or restore its encryption key.');
  }
}

export function getPaymentOrigin() {
  try {
    const url = new URL(process.env.PAYMENT_PUBLIC_BASE_URL || process.env.PAYMENT_ORIGIN || '');
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('invalid_origin');
    return url.origin;
  } catch { /* Explicit HTTPS origin prevents Host-header-controlled redirects. */ }
  return '';
}

export const MP_TEST_OAUTH_PROBE = 'mercadopago_test_oauth_probe_v1';
export const MP_TEST_USER_CONNECT = 'mercadopago_test_user_connect_v1';
export const MP_TEST_USER_MODEL = 'mercadopago_checkout_pro_test_user_v1';

export function getPaymentConfig(provider, modeOverride) {
  if (!PAYMENT_PROVIDERS.includes(provider)) throw paymentError(400, 'invalid_provider', 'Select a supported payment provider.');
  const activeMode = process.env.PAYMENT_MODE || 'test';
  const mode = modeOverride || activeMode;
  const prefix = `PAYMENT_${provider.toUpperCase()}`;
  const setting = (name) => String(process.env[`${prefix}_${mode.toUpperCase()}_${name}`]
    || (mode === activeMode ? process.env[`${prefix}_${name}`] : '') || '').trim();
  const origin = getPaymentOrigin();
  const testSellerIds = String(process.env.PAYMENT_MERCADOPAGO_TEST_SELLER_IDS || '').split(',').map(value => value.trim());
  const validTestSellerIds = testSellerIds.length <= 100 && testSellerIds.every(value => /^[1-9][0-9]{0,18}$/.test(value));
  const scopedTestSellerIds = provider === 'mercadopago' && activeMode === 'test' && mode === 'test' && process.env.VERCEL_ENV === 'preview'
    && validTestSellerIds ? [...new Set(testSellerIds)] : [];
  const config = {
    provider, mode, country: 'MX', currency: 'MXN', feeBps: PAYMENT_FEE_BPS,
    agreementVersion: PAYMENT_AGREEMENT_VERSION, origin,
    enabled: process.env[`${prefix}_ENABLED`] === 'true',
    onboardingEnabled: process.env[`${prefix}_ONBOARDING_ENABLED`] === 'true',
    liveApproved: process.env[`${prefix}_LIVE_APPROVED`] === 'true',
    pilotStoreIds: String(process.env.PAYMENT_PILOT_STORE_IDS || '').split(',').map((id) => id.trim()).filter(Boolean),
    // Explicit synthetic-account exception; a mode override never activates it
    // in a live-configured runtime. Invalid or empty lists fail closed.
    testSellerIds: scopedTestSellerIds,
    testOAuthProbeEnabled: process.env.PAYMENT_MERCADOPAGO_TEST_OAUTH_PROBE_ENABLED === 'true' && scopedTestSellerIds.length > 0
      && origin === 'https://sandbox.minitiendai.com',
    testUserOAuthEnabled: process.env.PAYMENT_MERCADOPAGO_TEST_USER_OAUTH_ENABLED === 'true' && scopedTestSellerIds.length > 0
      && origin === 'https://sandbox.minitiendai.com',
    clientId: setting('CLIENT_ID'), clientSecret: setting('CLIENT_SECRET'),
    secretKey: setting('SECRET_KEY'), partnerId: setting('PARTNER_ID'), bnCode: setting('BN_CODE'),
    webhookSecret: setting('WEBHOOK_SECRET'), webhookId: setting('WEBHOOK_ID'),
    apiBase: provider === 'stripe' ? 'https://api.stripe.com' : provider === 'mercadopago' ? 'https://api.mercadopago.com'
      : mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'
  };
  let configurationReason = '';
  if (!['test', 'live'].includes(mode) || !['test', 'live'].includes(activeMode)) configurationReason = 'invalid_payment_mode';
  else if (mode === 'test' && process.env.VERCEL_ENV === 'production') configurationReason = 'test_payments_forbidden_in_production';
  else if (!origin) configurationReason = 'payment_origin_unconfigured';
  else if (config.testOAuthProbeEnabled && config.testUserOAuthEnabled) configurationReason = 'payment_test_configuration_conflict';
  else if (mode === 'live' && !config.liveApproved) configurationReason = 'provider_approval_required';
  else if (provider === 'stripe' && (!config.clientId || !new RegExp(`^(sk|rk)_${mode}_`).test(config.secretKey) || !config.webhookSecret)) configurationReason = 'provider_credentials_unconfigured';
  else if (provider === 'mercadopago' && (!config.clientId || !config.clientSecret || !config.webhookSecret)) configurationReason = 'provider_credentials_unconfigured';
  else if (provider === 'paypal' && (!config.clientId || !config.clientSecret || !config.partnerId || !config.bnCode || !config.webhookId)) configurationReason = 'provider_credentials_unconfigured';
  if (!configurationReason) {
    try { credentialKey(); } catch { configurationReason = 'payment_key_unavailable'; }
  }
  // Seller authorization and accepting a new charge are separate rollouts.
  // Neither switch changes the permissions used for historical reconciliation.
  const reason = !config.enabled ? 'provider_disabled' : configurationReason || (!config.pilotStoreIds.length ? 'payment_pilot_required' : '');
  const onboardingReason = !config.onboardingEnabled ? 'provider_onboarding_disabled' : configurationReason;
  return { ...config, available: !reason, reason, configurationReason,
    onboardingAvailable: !onboardingReason, onboardingReason };
}

export function requirePaymentOnboardingAvailability(config) {
  if (!config.onboardingAvailable) throw paymentError(503, config.onboardingReason, 'This payment provider is not enabled for seller authorization.');
}

export async function loadMpOAuthProbeBinding(db, storeId, ownerId, config, expected) {
  return loadMpTestGrantBinding(db, storeId, ownerId, config, expected, true);
}
export async function loadMpTestUserBinding(db, storeId, ownerId, config, expected) {
  return loadMpTestGrantBinding(db, storeId, ownerId, config, expected, false);
}
async function loadMpTestGrantBinding(db, storeId, ownerId, config, expected, probe) {
  if (!(probe ? config.testOAuthProbeEnabled : config.testUserOAuthEnabled) ||
      (config.testOAuthProbeEnabled && config.testUserOAuthEnabled) || !config.pilotStoreIds.includes(storeId)) {
    throw paymentError(409, 'payment_oauth_probe_unavailable', 'The diagnostic is not available. No payment connection was changed.');
  }
  const accountKey = probe ? 'probeAccountId' : 'expectedAccountId';
  const versionKey = probe ? 'probeConnectionVersionId' : 'expectedConnectionVersionId';
  const snap = await db.collection('paymentConnections').doc(connectionId(storeId, 'mercadopago')).get();
  const value = snap.exists ? snap.data() : null;
  if (!value || value.storeId !== storeId || value.ownerId !== ownerId || value.provider !== 'mercadopago' || value.mode !== 'test'
      || value.country !== 'MX' || value.currency !== 'MXN' || value.status !== 'ready' || value.enabled !== true || value.disabledAt
      || !config.testSellerIds.includes(value.accountId) || !/^[a-f0-9]{64}$/.test(value.connectionVersionId || '')
      || (expected && (expected[accountKey] !== value.accountId || expected[versionKey] !== value.connectionVersionId))) {
    throw paymentError(409, 'payment_oauth_probe_unavailable', 'The diagnostic connection changed. No payment connection was changed.');
  }
  return { [accountKey]: value.accountId, [versionKey]: value.connectionVersionId };
}

export function requirePaymentAvailability(config, storeId) {
  if (!config.available) throw paymentError(503, config.reason, 'This payment provider is not enabled for checkout.');
  if (!config.pilotStoreIds.includes(storeId)) {
    throw paymentError(403, 'payment_pilot_required', 'This store is not enabled for payment testing or the live pilot.');
  }
}

export async function ownedPaymentStore(db, storeId, ownerId) {
  paymentIdentifier(storeId, 'store');
  const ref = db.collection('stores').doc(storeId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().userId !== ownerId) throw paymentError(403, 'payment_store_forbidden', 'You cannot manage payments for this store.');
  return { ref, store: snap.data() };
}
