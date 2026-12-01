import { PRODUCTION_FIREBASE_PROJECT, resolveFirebaseClientBuildConfig } from './firebase-client-config.mjs';

export const PAYMENT_SANDBOX = Object.freeze({
  firebaseProjectId: 'mimetic-kit-433601-u5',
  vercelProjectId: 'prj_7OWADvV6z3XVxrtxqC2gIpUXtVte',
  vercelProjectName: 'minitiendai-payments-sandbox',
  vercelTeamId: 'team_J377dyMMrmOFlda51Kxwbwzj',
  origin: 'https://sandbox.minitiendai.com'
});

export function createPaymentSandboxRouting(baseConfig, firebaseProjectId = PAYMENT_SANDBOX.firebaseProjectId) {
  if (firebaseProjectId === PRODUCTION_FIREBASE_PROJECT || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(firebaseProjectId)) {
    throw new Error('Sandbox routing requires an isolated Firebase project.');
  }
  const config = structuredClone(baseConfig);
  // Vercel cron jobs execute only on production deployments. Sandbox reconciliation
  // is explicitly invoked by the authenticated test operator instead.
  delete config.crons;
  config.rewrites = (config.rewrites || []).map(rule => rule.source === '/__/auth/:path*'
    ? { ...rule, destination: `https://${firebaseProjectId}.firebaseapp.com/__/auth/:path*` } : rule);
  config.headers = [...(config.headers || []), {
    source: '/(.*)', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }]
  }];
  return config;
}

export function createPaymentSandboxFirestoreIndexes(baseIndexes) {
  const indexes = structuredClone(baseIndexes);
  // Spark cannot deploy TTL policies. Keep query indexes and field exemptions
  // identical to production; sandbox test records require explicit cleanup.
  for (const override of indexes.fieldOverrides || []) delete override.ttl;
  return indexes;
}

export function paymentSandboxEnvironmentPlan(environment) {
  if (environment.VERCEL_PROJECT_ID !== PAYMENT_SANDBOX.vercelProjectId ||
      (environment.VERCEL_TEAM_ID || environment.VERCEL_ORG_ID) !== PAYMENT_SANDBOX.vercelTeamId) {
    throw new Error('Sandbox environment sync refused: destination must match the dedicated sandbox project and team.');
  }
  if (environment.FIREBASE_PROJECT_ID !== PAYMENT_SANDBOX.firebaseProjectId) {
    throw new Error('Sandbox environment sync refused: the approved isolated Firebase project is required.');
  }
  if (environment.PAYMENT_MODE && environment.PAYMENT_MODE !== 'test') throw new Error('Sandbox payment mode must remain test.');
  if (environment.PAYMENT_ORIGIN && environment.PAYMENT_ORIGIN !== PAYMENT_SANDBOX.origin) throw new Error('Sandbox origin does not match the approved origin.');
  let serviceAccount;
  try { serviceAccount = JSON.parse(environment.FIREBASE_SERVICE_ACCOUNT || 'null'); } catch { /* Rejected below. */ }
  if (serviceAccount?.project_id !== PAYMENT_SANDBOX.firebaseProjectId || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('Sandbox environment sync requires a service credential belonging only to the sandbox project.');
  }
  const sandboxEnvironment = { ...environment, VERCEL_ENV: 'preview', PAYMENT_MODE: 'test', PAYMENT_ORIGIN: PAYMENT_SANDBOX.origin };
  const descriptor = resolveFirebaseClientBuildConfig(sandboxEnvironment);
  const values = {
    FIREBASE_SERVICE_ACCOUNT: environment.FIREBASE_SERVICE_ACCOUNT,
    FIREBASE_PROJECT_ID: PAYMENT_SANDBOX.firebaseProjectId,
    FIREBASE_STORAGE_BUCKET: descriptor.config.storageBucket,
    FIREBASE_WEB_CONFIG: JSON.stringify(descriptor.config),
    ALLOWED_ORIGIN: PAYMENT_SANDBOX.origin,
    PAYMENT_ORIGIN: PAYMENT_SANDBOX.origin,
    PAYMENT_MODE: 'test',
    PAYMENT_STRIPE_ENABLED: 'false',
    PAYMENT_MERCADOPAGO_ENABLED: 'false',
    PAYMENT_PAYPAL_ENABLED: 'false',
    // Authorization can be exercised separately; syncing never enables charges.
    PAYMENT_STRIPE_ONBOARDING_ENABLED: environment.PAYMENT_STRIPE_ONBOARDING_ENABLED === 'true' ? 'true' : 'false',
    PAYMENT_MERCADOPAGO_ONBOARDING_ENABLED: environment.PAYMENT_MERCADOPAGO_ONBOARDING_ENABLED === 'true' ? 'true' : 'false',
    PAYMENT_PAYPAL_ONBOARDING_ENABLED: environment.PAYMENT_PAYPAL_ONBOARDING_ENABLED === 'true' ? 'true' : 'false',
    CUSTOM_DOMAINS_ENABLED: 'false',
    RATE_LIMIT_BACKEND: 'firestore'
  };
  return Object.entries(values).map(([key, value]) => ({
    key, value, type: key === 'FIREBASE_SERVICE_ACCOUNT' ? 'sensitive' : 'plain', target: ['preview']
  }));
}
