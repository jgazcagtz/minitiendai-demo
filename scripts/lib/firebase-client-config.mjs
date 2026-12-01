export const PRODUCTION_FIREBASE_PROJECT = 'minitiendai';
export const PRODUCTION_VERCEL_PROJECT = 'prj_mno29oTn1ONM3kzAHMrfOtYbaMVX';
export const FIREBASE_CLIENT_ENTRYPOINTS = Object.freeze([
  'js/firebase.js', 'js/firebase-auth.js', 'js/store-preview-auth.js'
]);
const defaultConfig = Object.freeze({
  apiKey: 'REPLACE_WITH_YOUR_FIREBASE_WEB_API_KEY',
  authDomain: 'minitiendai.firebaseapp.com',
  projectId: PRODUCTION_FIREBASE_PROJECT,
  storageBucket: 'minitiendai.firebasestorage.app',
  messagingSenderId: '252852570267',
  appId: '1:252852570267:web:79ddf8eb53de3b97055e3e'
});
const publicKeys = Object.keys(defaultConfig);

export function validateFirebaseWebConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !publicKeys.includes(key)) ||
      publicKeys.some(key => typeof value[key] !== 'string' || !value[key])) {
    throw new Error('FIREBASE_WEB_CONFIG must contain only the six public Firebase web SDK configuration fields.');
  }
  const { projectId, apiKey, authDomain, storageBucket, messagingSenderId, appId } = value;
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
      !/^[A-Za-z0-9_-]{20,100}$/.test(apiKey) || authDomain !== `${projectId}.firebaseapp.com` ||
      ![`${projectId}.firebasestorage.app`, `${projectId}.appspot.com`].includes(storageBucket) ||
      !/^\d+$/.test(messagingSenderId) || !new RegExp(`^1:${messagingSenderId}:web:[a-f0-9]+$`).test(appId)) {
    throw new Error('FIREBASE_WEB_CONFIG has invalid or inconsistent project identifiers.');
  }
  return Object.fromEntries(publicKeys.map(key => [key, value[key]]));
}

export function resolveFirebaseClientBuildConfig(environment = process.env) {
  const deployment = String(environment.VERCEL_ENV || '').toLowerCase();
  let config;
  try { config = environment.FIREBASE_WEB_CONFIG ? JSON.parse(environment.FIREBASE_WEB_CONFIG) : null; }
  catch { throw new Error('FIREBASE_WEB_CONFIG must be valid JSON.'); }
  if (deployment === 'preview' && !config) throw new Error('Preview build refused: isolated FIREBASE_WEB_CONFIG is required.');
  if (deployment === 'production' && !config && environment.VERCEL_PROJECT_ID !== PRODUCTION_VERCEL_PROJECT) {
    throw new Error('Production build refused: an unknown Vercel project requires explicit Firebase web configuration.');
  }
  config = validateFirebaseWebConfig(config || defaultConfig);
  let serviceProject;
  try { serviceProject = environment.FIREBASE_SERVICE_ACCOUNT ? JSON.parse(environment.FIREBASE_SERVICE_ACCOUNT).project_id : null; }
  catch { throw new Error('FIREBASE_SERVICE_ACCOUNT must be valid JSON.'); }
  const backendProject = serviceProject || environment.FIREBASE_PROJECT_ID;
  if ((serviceProject && environment.FIREBASE_PROJECT_ID && serviceProject !== environment.FIREBASE_PROJECT_ID) ||
      (backendProject && backendProject !== config.projectId)) {
    throw new Error('Firebase build refused: browser and server project identities do not match.');
  }
  if (deployment && !backendProject) throw new Error('Firebase build refused: server project identity is required.');
  if (deployment === 'preview' && (config.projectId === PRODUCTION_FIREBASE_PROJECT || environment.PAYMENT_MODE === 'live')) {
    throw new Error('Preview build refused: production Firebase data and live payment mode are forbidden.');
  }
  if (deployment === 'preview' && environment.FIREBASE_STORAGE_BUCKET !== config.storageBucket) {
    throw new Error('Preview build refused: an isolated FIREBASE_STORAGE_BUCKET is required, even when Storage is not provisioned.');
  }
  const allowedHosts = new Set(['localhost', '127.0.0.1']);
  if (!deployment && config.projectId === PRODUCTION_FIREBASE_PROJECT) {
    ['minitiendai.com', 'www.minitiendai.com', 'ministoreai.vercel.app'].forEach(host => allowedHosts.add(host));
  }
  if (environment.PAYMENT_ORIGIN) {
    let origin;
    try { origin = new URL(environment.PAYMENT_ORIGIN); } catch { /* Rejected below. */ }
    if (!origin || origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || origin.port) {
      throw new Error('PAYMENT_ORIGIN must be an explicit HTTPS origin.');
    }
    if (deployment === 'preview' && ['minitiendai.com', 'www.minitiendai.com', 'ministoreai.vercel.app'].includes(origin.hostname)) {
      throw new Error('Preview build refused: PAYMENT_ORIGIN must identify the sandbox.');
    }
    allowedHosts.add(origin.hostname);
  } else if (deployment === 'preview') {
    throw new Error('Preview build refused: the stable PAYMENT_ORIGIN is required.');
  }
  if (environment.VERCEL_URL && /^[a-z0-9.-]+\.vercel\.app$/.test(environment.VERCEL_URL)) allowedHosts.add(environment.VERCEL_URL);
  // Web push (FCM) public VAPID key. Public by design; the Firebase console
  // holds the private half. Optional — the dashboard push feature no-ops
  // cleanly while it is unset.
  const pushVapidKey = environment.FIREBASE_WEB_PUSH_VAPID_PUBLIC_KEY || '';
  if (pushVapidKey && !/^[A-Za-z0-9_-]{80,120}$/.test(pushVapidKey)) {
    throw new Error('FIREBASE_WEB_PUSH_VAPID_PUBLIC_KEY must be a base64url VAPID public key.');
  }
  const descriptor = { config, allowedHosts: deployment === 'production' ? null : [...allowedHosts] };
  if (pushVapidKey) descriptor.pushVapidKey = pushVapidKey;
  return descriptor;
}

export function injectFirebaseClientConfig(sourcePath, source, descriptor) {
  if (!FIREBASE_CLIENT_ENTRYPOINTS.includes(sourcePath.replaceAll('\\', '/'))) return source;
  // Only validated public SDK fields are emitted. Service credentials never enter browser assets.
  return `window.__MINITIEND_FIREBASE_CLIENT__ = ${JSON.stringify(descriptor)};\n${source}`;
}
