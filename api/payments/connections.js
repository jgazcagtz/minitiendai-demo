import { handleCors, checkCsrf, verifyAuth, checkRateLimit, getFirestoreDb, sendError, sendOk, getRequestId } from '../lib/auth-middleware.js';
import { PAYMENT_PROVIDERS, PAYMENT_AGREEMENT_VERSION, PAYMENT_FEE_BPS, connectionId, getPaymentConfig,
  requirePaymentAvailability, ownedPaymentStore, paymentError } from '../lib/payment-config.js';
import { refreshProviderConnection, paymentMillis } from '../lib/payment-providers.js';
import { paymentBody, paymentRouteError } from './connect.js';

// Audit A4: provider verification is capped at most once per provider per
// minute, and only for explicit ?refresh=1 requests.
const PROVIDER_REFRESH_MIN_INTERVAL_MS = 60_000;

function providerVerifiedRecently(data) {
  const lastCheck = data?.lastRefreshedAt || data?.accountCheckedAt;
  if (!lastCheck) return false;
  try {
    return Date.now() - paymentMillis(lastCheck) < PROVIDER_REFRESH_MIN_INTERVAL_MS;
  } catch {
    // Malformed timestamp: treat as stale so an explicit refresh can repair it.
    return false;
  }
}

export default async function handler(req, res) {
  getRequestId(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleCors(req, res, { methods: 'GET, POST, OPTIONS' }) || !checkCsrf(req, res)) return;
  if (!['GET', 'POST'].includes(req.method)) return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Use GET or POST.' });
  const user = await verifyAuth(req, res);
  if (!user) return;
  if (!(await checkRateLimit(req, res, { user, maxRequests: 30, windowMs: 60_000, scope: 'payments:connections', useFirestore: true, failClosed: true }))) return;
  try {
    const body = req.method === 'POST' ? paymentBody(req) : {};
    const query = req.method === 'GET' ? new URL(req.url || '/', 'https://localhost').searchParams : null;
    const storeId = req.method === 'POST' ? body.storeId : query.get('storeId');
    // Audit A4: a plain GET must not fan out up to three provider refreshes.
    // Provider round-trips are opt-in via ?refresh=1, tightly rate-limited.
    const wantsRefresh = query?.get('refresh') === '1';
    if (wantsRefresh && !(await checkRateLimit(req, res, { user, maxRequests: 3, windowMs: 60_000, scope: 'payments:connections:refresh', useFirestore: true, failClosed: true }))) return;
    const db = getFirestoreDb();
    await ownedPaymentStore(db, storeId, user.uid);
    if (req.method === 'POST') {
      const ref = db.collection('paymentConnections').doc(connectionId(storeId, body.provider));
      if (body.action !== 'disconnect') throw paymentError(400, 'invalid_payment_action', 'Select disconnect.');
      await db.runTransaction(async (tx) => {
        const [store, snap] = await Promise.all([tx.get(db.collection('stores').doc(storeId)), tx.get(ref)]);
        if (!store.exists || store.data().userId !== user.uid || (snap.exists && snap.data().ownerId !== user.uid)) {
          throw paymentError(403, 'payment_store_forbidden', 'You cannot manage this payment connection.');
        }
        // Retain authorization for existing payments, refunds and reconciliation.
        if (snap.exists) tx.update(ref, { enabled: false, status: 'disconnected', disabledAt: new Date(), updatedAt: new Date() });
      });
      return sendOk(res, { provider: body.provider, status: 'disconnected', enabled: false });
    }
    const providers = await Promise.all(PAYMENT_PROVIDERS.map(async (provider) => {
      const config = getPaymentConfig(provider);
      const onboardingAvailable = config.onboardingAvailable;
      let checkoutAvailable = true;
      let checkoutReason;
      try { requirePaymentAvailability(config, storeId); } catch (error) { checkoutAvailable = false; checkoutReason = error.code; }
      const snap = await db.collection('paymentConnections').doc(connectionId(storeId, provider)).get();
      let data = snap.exists && snap.data().ownerId === user.uid ? snap.data() : null;
      let reason = data?.statusReason || (!onboardingAvailable ? config.onboardingReason : undefined);
      let accountReady = false;
      let status = data?.status || 'not_connected';
      if (data && ['ready', 'requirements_due', 'onboarding'].includes(data.status)) {
        if (wantsRefresh && (onboardingAvailable || checkoutAvailable) && !providerVerifiedRecently(data)) {
          try {
            data = await refreshProviderConnection(db, storeId, provider, user.uid);
            status = data.status;
            reason = data.statusReason || undefined;
            accountReady = data.enabled === true && status === 'ready' && !data.disabledAt && data.mode === config.mode;
          }
          catch (error) { reason = error.code || 'provider_unavailable'; status = 'requirements_due'; }
        } else {
          // Cached verdict from the last persisted verification — no provider call.
          accountReady = data.enabled === true && data.status === 'ready' && !data.disabledAt && data.mode === config.mode;
        }
      }
      return { provider, available: onboardingAvailable, onboardingAvailable, checkoutAvailable, accountReady,
        status, enabled: accountReady && checkoutAvailable, country: data?.country || 'MX', mode: config.mode,
        ...(reason ? { reason } : {}), ...(config.onboardingReason ? { onboardingReason: config.onboardingReason } : {}),
        ...(checkoutReason ? { checkoutReason } : {}) };
    }));
    return sendOk(res, { providers, agreementVersion: PAYMENT_AGREEMENT_VERSION, feeBps: PAYMENT_FEE_BPS });
  } catch (error) { return paymentRouteError(res, error); }
}
