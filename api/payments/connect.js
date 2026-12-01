import { createHash, randomBytes } from 'node:crypto';
import { handleCors, checkCsrf, verifyAuth, checkRateLimit, getFirestoreDb, sendError, sendOk, getRequestId } from '../lib/auth-middleware.js';
import { getPaymentConfig, requirePaymentOnboardingAvailability, ownedPaymentStore, encryptCredentials, paymentError,
  MP_TEST_OAUTH_PROBE, loadMpOAuthProbeBinding, MP_TEST_USER_CONNECT, loadMpTestUserBinding } from '../lib/payment-config.js';
import { beginProviderConnection } from '../lib/payment-providers.js';

export function paymentBody(req) {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid');
    return body;
  } catch { throw paymentError(400, 'invalid_payment_input', 'Send a valid JSON object.'); }
}

export function paymentRouteError(res, error) {
  const expected = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    && typeof error.code === 'string' && /^[a-z_]+$/.test(error.code);
  return sendError(res, { status: expected ? error.status : 500,
    code: expected ? error.code : 'payment_unavailable', message: expected ? error.message : 'Payments are temporarily unavailable.' });
}

export default async function handler(req, res) {
  getRequestId(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleCors(req, res) || !checkCsrf(req, res)) return;
  if (req.method !== 'POST') return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Use POST.' });
  const user = await verifyAuth(req, res);
  if (!user) return;
  if (!(await checkRateLimit(req, res, { user, maxRequests: 8, windowMs: 60_000, scope: 'payments:connect', useFirestore: true, failClosed: true }))) return;
  try {
    const body = paymentBody(req);
    const config = getPaymentConfig(body.provider);
    const db = getFirestoreDb();
    await ownedPaymentStore(db, body.storeId, user.uid);
    requirePaymentOnboardingAvailability(config);
    if (body.acceptAgreement !== true || body.country !== 'MX') throw paymentError(400, 'payment_agreement_required', 'Accept the seller agreement and select Mexico.');
    const probeBinding = config.testOAuthProbeEnabled ? await loadMpOAuthProbeBinding(db, body.storeId, user.uid, config) : null;
    const testUserBinding = config.testUserOAuthEnabled ? await loadMpTestUserBinding(db, body.storeId, user.uid, config) : null;
    const state = randomBytes(32).toString('base64url');
    const stateId = createHash('sha256').update(state).digest('hex');
    const nonce = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const trackingId = randomBytes(24).toString('hex');
    const returnUrl = `${config.origin}/api/payments/callback`;
    const now = Date.now();
    await db.collection('_payment_oauth').doc(stateId).create({
      provider: body.provider, storeId: body.storeId, ownerId: user.uid, mode: config.mode,
      oauthPurpose: probeBinding ? MP_TEST_OAUTH_PROBE : testUserBinding ? MP_TEST_USER_CONNECT : 'connection',
      ...(probeBinding || testUserBinding || {}),
      nonceHash: createHash('sha256').update(nonce).digest('hex'), trackingId, returnUrl,
      verifier: encryptCredentials({ verifier }, `oauth:${stateId}`),
      agreementVersion: config.agreementVersion, agreementAcceptedAt: new Date(now),
      createdAt: new Date(now), expiresAt: new Date(now + 10 * 60_000), usedAt: null
    });
    const url = await beginProviderConnection({ provider: body.provider, mode: config.mode, state, verifier, trackingId, returnUrl });
    res.setHeader('Set-Cookie', `payment_connect_${stateId.slice(0, 16)}=${nonce}; HttpOnly; Secure; SameSite=Lax; Path=/api/payments; Max-Age=600`);
    return sendOk(res, { url });
  } catch (error) { return paymentRouteError(res, error); }
}
