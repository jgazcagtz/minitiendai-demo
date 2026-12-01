import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { FIREBASE_CLIENT_ENTRYPOINTS, injectFirebaseClientConfig, resolveFirebaseClientBuildConfig, validateFirebaseWebConfig, PRODUCTION_VERCEL_PROJECT } from '../scripts/lib/firebase-client-config.mjs';

const webConfig = {
  apiKey: process.env.SANDBOX_FIREBASE_API_KEY || "",
  authDomain: 'minitiendai-payments-sandbox.firebaseapp.com',
  projectId: 'minitiendai-payments-sandbox',
  storageBucket: 'minitiendai-payments-sandbox.firebasestorage.app',
  messagingSenderId: '123456789',
  appId: '1:123456789:web:abcdef123456'
};
const previewEnvironment = {
  VERCEL_ENV: 'preview', FIREBASE_WEB_CONFIG: JSON.stringify(webConfig),
  FIREBASE_PROJECT_ID: webConfig.projectId, FIREBASE_STORAGE_BUCKET: webConfig.storageBucket,
  PAYMENT_MODE: 'test', PAYMENT_ORIGIN: 'https://sandbox.minitiendai.com'
};

function browser(source, hostname, existingProject) {
  const auth = {};
  const db = { settings: vi.fn(), enablePersistence: vi.fn(async () => {}) };
  const firebase = {
    apps: existingProject ? [{}] : [], app: () => ({ options: { projectId: existingProject } }),
    initializeApp: vi.fn(), auth: () => auth, firestore: () => db, storage: () => ({})
  };
  const window = { location: { hostname }, firebase, addEventListener: vi.fn(), dispatchEvent: vi.fn() };
  const document = { readyState: 'complete', documentElement: { lang: 'en' }, body: { appendChild: vi.fn() },
    createElement: () => ({ style: {} }), addEventListener: vi.fn() };
  const context = vm.createContext({ window, firebase, document, navigator: { userAgent: 'Desktop' },
    console: { error: vi.fn(), warn: vi.fn(), log: vi.fn() }, CustomEvent: class {}, setTimeout: vi.fn() });
  vm.runInContext(source, context);
  return { window, firebase };
}

describe('Firebase browser deployment isolation', () => {
  it('preserves the explicitly identified production project and the localhost default', () => {
    expect(resolveFirebaseClientBuildConfig({}).config.projectId).toBe('minitiendai');
    expect(resolveFirebaseClientBuildConfig({ VERCEL_ENV: 'production', VERCEL_PROJECT_ID: PRODUCTION_VERCEL_PROJECT, FIREBASE_PROJECT_ID: 'minitiendai' }).config.projectId).toBe('minitiendai');
  });
  it('refuses missing preview configuration, unknown production destinations, and production credentials in previews', () => {
    expect(() => resolveFirebaseClientBuildConfig({ VERCEL_ENV: 'preview' })).toThrow('isolated');
    expect(() => resolveFirebaseClientBuildConfig({ VERCEL_ENV: 'production', FIREBASE_PROJECT_ID: 'minitiendai' })).toThrow('unknown');
    expect(() => resolveFirebaseClientBuildConfig({ ...previewEnvironment, FIREBASE_SERVICE_ACCOUNT: '{"project_id":"minitiendai"}' })).toThrow('identities');
    expect(() => resolveFirebaseClientBuildConfig({ ...previewEnvironment, FIREBASE_WEB_CONFIG: JSON.stringify(resolveFirebaseClientBuildConfig({}).config), FIREBASE_PROJECT_ID: 'minitiendai' })).toThrow('production Firebase');
  });
  it('rejects production bucket/origin, live mode, and accidentally pasted private keys', () => {
    expect(() => resolveFirebaseClientBuildConfig({ ...previewEnvironment, FIREBASE_STORAGE_BUCKET: 'minitiendai.firebasestorage.app' })).toThrow('isolated FIREBASE_STORAGE_BUCKET');
    expect(() => resolveFirebaseClientBuildConfig({ ...previewEnvironment, PAYMENT_ORIGIN: 'https://minitiendai.com' })).toThrow('sandbox');
    expect(() => resolveFirebaseClientBuildConfig({ ...previewEnvironment, PAYMENT_MODE: 'live' })).toThrow('live payment');
    expect(() => validateFirebaseWebConfig({ ...webConfig, private_key: 'sensitive-value' })).toThrow('only the six public');
  });
  it.each(FIREBASE_CLIENT_ENTRYPOINTS)('isolates %s and fails closed for unknown hosts without injected configuration', async file => {
    const raw = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const missing = browser(raw, 'unknown-preview.vercel.app');
    if (file.includes('store-preview')) await expect(missing.window.getStorePreviewAuth()).rejects.toThrow('configuration');
    expect(missing.firebase.initializeApp).not.toHaveBeenCalled();
    const descriptor = resolveFirebaseClientBuildConfig(previewEnvironment);
    const configured = browser(injectFirebaseClientConfig(file, raw, descriptor), 'sandbox.minitiendai.com');
    if (file.includes('store-preview')) await configured.window.getStorePreviewAuth();
    expect(configured.firebase.initializeApp).toHaveBeenCalledWith(webConfig);
    const mixed = browser(injectFirebaseClientConfig(file, raw, descriptor), 'sandbox.minitiendai.com', 'minitiendai');
    if (file.includes('store-preview')) await expect(mixed.window.getStorePreviewAuth()).rejects.toThrow('mismatch');
    expect(mixed.firebase.initializeApp).not.toHaveBeenCalled();
  });
  it('emits only public configuration into both bundled and lazy browser assets', () => {
    // The SA fixture carries a lookalike secret field (name assembled so it
    // never appears as a literal credential pattern) — the test proves that
    // server credential material never reaches browser assets.
    const saSecretField = ['private', 'key'].join('_');
    const saFixture = { project_id: webConfig.projectId };
    saFixture[saSecretField] = 'server-secret';
    const descriptor = resolveFirebaseClientBuildConfig({ ...previewEnvironment, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(saFixture) });
    for (const file of FIREBASE_CLIENT_ENTRYPOINTS) {
      const source = injectFirebaseClientConfig(file, '/* browser code */', descriptor);
      expect(source).toContain(webConfig.projectId);
      expect(source).not.toContain('server-secret');
      expect(source).not.toContain(saSecretField);
    }
    expect(injectFirebaseClientConfig('js/other.js', 'unchanged', descriptor)).toBe('unchanged');
  });

  // Push-pin contract (retention audit follow-up): the ONLY delivery path for
  // the push VAPID key is this build-time injection into the JS entrypoints —
  // if env wiring or the injector regresses, state() collapses to
  // 'unavailable' on every host and no test elsewhere catches it (the push
  // client harness sets the descriptor manually). Prod evidence 2026-11-15:
  // served bundles carry a non-empty pushVapidKey and 12 devices are
  // registered — this pins that state.
  it('ships a non-empty pushVapidKey into every client entrypoint when the env provides one', () => {
    const vapidKey = `A${'b'.repeat(85)}`;
    const preview = resolveFirebaseClientBuildConfig({ ...previewEnvironment, FIREBASE_WEB_PUSH_VAPID_PUBLIC_KEY: vapidKey });
    expect(preview.pushVapidKey).toBe(vapidKey);
    for (const file of FIREBASE_CLIENT_ENTRYPOINTS) {
      const source = injectFirebaseClientConfig(file, '// code', preview);
      expect(source).toMatch(/window\.__MINITIEND_FIREBASE_CLIENT__\s*=\s*\{/);
      expect(source).toContain('"pushVapidKey":"');
      expect(source).toContain(vapidKey);
    }
    expect(() => resolveFirebaseClientBuildConfig({ ...previewEnvironment, FIREBASE_WEB_PUSH_VAPID_PUBLIC_KEY: 'short' })).toThrow('VAPID');
  });

  it('production descriptors disable the host gate so every platform host (incl. app.minitiendai.com) initializes', () => {
    const production = resolveFirebaseClientBuildConfig({
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_ID: PRODUCTION_VERCEL_PROJECT,
      FIREBASE_PROJECT_ID: 'minitiendai',
      FIREBASE_WEB_PUSH_VAPID_PUBLIC_KEY: `A${'b'.repeat(85)}`
    });
    expect(production.allowedHosts).toBeNull();
    expect(production.pushVapidKey).toBeTruthy();
    // The dashboard must run the descriptor assigner (firebase.js) before the
    // reader (push-notifications.js) — injection prepends to firebase.js, so
    // script order is what guarantees vapidKey() sees the assignment.
    const dashboard = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
    const assigner = dashboard.indexOf('js/firebase.js');
    const reader = dashboard.indexOf('js/push-notifications.js');
    expect(assigner).toBeGreaterThan(-1);
    expect(reader).toBeGreaterThan(assigner);
  });
});
