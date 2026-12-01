import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');

function createAuthContractRuntime({ pathname = '/', language = 'es-MX', intent = null } = {}) {
  const values = new Map();
  if (intent) values.set('postAuthIntent', JSON.stringify(intent));
  const sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
  const document = {
    readyState: 'loading',
    activeElement: null,
    documentElement: { lang: language },
    addEventListener() {}
  };
  const window = {
    location: { pathname },
    currentUser: null
  };
  const context = vm.createContext({
    window,
    document,
    sessionStorage,
    localStorage: sessionStorage,
    console,
    Date,
    JSON,
    Map,
    Promise,
    Set
  });
  vm.runInContext(read('js/auth.js'), context, { filename: 'js/auth.js' });
  return { context, sessionStorage };
}

function createLandingContractRuntime({ locale = 'es', intent, signedIn = true } = {}) {
  const values = new Map([['postAuthIntent', JSON.stringify(intent)]]);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const document = { readyState: 'loading', documentElement: { lang: locale }, addEventListener() {}, querySelectorAll: () => [], getElementById: () => null };
  const user = signedIn ? { uid: 'merchant' } : null;
  const window = {
    location: { pathname: locale === 'es' ? '/' : `/${locale}/`, assign: vi.fn() },
    sessionStorage: storage, __firebaseAuthInitialized: true, initializeAuth: () => true,
    firebase: { auth: () => ({ currentUser: user, onAuthStateChanged: callback => { callback(user); return () => {}; } }) },
    showLoginModal() {}, showRegisterModal: vi.fn(), setTimeout() {}, clearTimeout() {},
    StoreCraftAI: { open: vi.fn(), initialize: vi.fn(), close: vi.fn() }
  };
  const context = vm.createContext({ window, document, sessionStorage: storage, localStorage: storage, console, Date, JSON, Set, Map, Promise, URL });
  vm.runInContext(read('js/growth.js'), context);
  vm.runInContext(read('js/landing-runtime.js'), context);
  return { window, document, stored: () => JSON.parse(storage.getItem('postAuthIntent')) };
}

describe('post-auth AI continuation', () => {
  // index-init.js was dead code (no HTML loaded it) and was removed; the live
  // landing contract lives in js/landing-runtime.js.
  const landing = read('js/landing-runtime.js');
  const dashboard = read('js/dashboard.js');

  it('persists a typed, timestamped intent before any authentication surface opens', () => {
    expect(landing).toContain("type: 'open-ai-assistant'");
    // The intent is saved inside preservePostAuthIntent, which always runs
    // before the AI handoff can open registration (value-first creator).
    expect(landing.indexOf("sessionStorage.setItem('postAuthIntent'")).toBeLessThan(
      landing.indexOf("addEventListener('storecraft-auth-required'")
    );
    expect(landing).toContain('preservePostAuthIntent(lastCreateTrigger);');
  });

  it('consumes the intent only after the authenticated dashboard has loaded', () => {
    expect(dashboard).toContain('await loadStoreData();');
    expect(dashboard).toContain('consumePostAuthIntent();');
    expect(dashboard).toContain("showSection('ai-assistant')");
    expect(dashboard).toContain('10 * 60 * 1000');
    expect(dashboard).toContain("localStorage.setItem('aiAssistantLanguage', locale)");
    expect(dashboard).toContain('...(window.aiGenerationData || {})');
    expect(dashboard.indexOf("localStorage.setItem('aiAssistantLanguage', locale)")).toBeLessThan(
      dashboard.indexOf("sessionStorage.removeItem('postAuthIntent')")
    );
    expect(landing).not.toContain("sessionStorage.removeItem('openAIAfterAuth')");
  });

  it('recognizes Portuguese landing routes without changing non-landing routes', () => {
    const { context } = createAuthContractRuntime();
    expect(vm.runInContext("isLandingAuthPath('/pt')", context)).toBe(true);
    expect(vm.runInContext("isLandingAuthPath('/pt/')", context)).toBe(true);
    expect(vm.runInContext("isLandingAuthPath('/dashboard.html')", context)).toBe(false);
    expect(vm.runInContext("isLandingAuthPath('/admin-dashboard.html')", context)).toBe(false);
  });

  it('keeps late-loaded authentication feedback localized on EN and PT-BR routes', () => {
    const english = createAuthContractRuntime({ pathname: '/en/', language: 'en' }).context;
    const portuguese = createAuthContractRuntime({ pathname: '/pt/', language: 'pt-BR' }).context;
    expect(vm.runInContext("authText('required')", english)).toBe('Please complete all fields.');
    expect(vm.runInContext("authText('required')", portuguese)).toBe('Preencha todos os campos.');
    expect(read('js/auth.js')).not.toContain("error.code || 'desconocido'");
  });

  it('enriches the existing AI intent with locale and preserves a selected store type', () => {
    const { context, sessionStorage } = createAuthContractRuntime({
      pathname: '/pt/',
      language: 'pt-BR',
      intent: {
        type: 'open-ai-assistant',
        createdAt: Date.now() - 1000,
        storeType: 'menu',
        futureField: 'preserved'
      }
    });
    context.intentTrigger = {
      id: 'ai-create-store-btn',
      dataset: { ctaName: 'create_with_ai' }
    };

    vm.runInContext('preserveLandingPostAuthIntent(intentTrigger)', context);
    const stored = JSON.parse(sessionStorage.getItem('postAuthIntent'));
    expect(stored).toMatchObject({
      type: 'open-ai-assistant',
      locale: 'pt',
      storeType: 'menu',
      futureField: 'preserved'
    });
    expect(stored.createdAt).toBeGreaterThan(123);
  });

  it('does not create an AI intent for an unrelated registration trigger', () => {
    const { context, sessionStorage } = createAuthContractRuntime({ pathname: '/en/' });
    context.registerTrigger = { id: 'header-register', dataset: {} };

    expect(vm.runInContext('preserveLandingPostAuthIntent(registerTrigger)', context)).toBe(null);
    expect(sessionStorage.getItem('postAuthIntent')).toBe(null);
  });

  it.each(['es', 'en', 'pt'])('carries the %s guide intent through the real signed-in home CTA', async locale => {
    const { window, stored } = createLandingContractRuntime({ locale, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000,
      topic: 'grocery', templateId: 'grocery', method: 'template', locale, storeType: 'store'
    } });
    await window.LandingRuntime.handleCreate(null, { dataset: {} });
    expect(stored()).toMatchObject({ topic: 'grocery', templateId: 'grocery', method: 'template', locale, storeType: 'store' });
    expect(window.location.assign).toHaveBeenCalledWith('/dashboard.html');
    expect(window.StoreCraftAI.open).not.toHaveBeenCalled();
  });

  it('asks anonymous guide visitors to sign up without bouncing through the guarded dashboard', async () => {
    const { window, stored } = createLandingContractRuntime({ locale: 'pt', signedIn: false, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000,
      topic: 'catalog', method: 'import', locale: 'pt', storeType: 'store'
    } });
    await window.LandingRuntime.handleCreate(null, { dataset: { storeType: 'menu' } });
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(window.showRegisterModal).toHaveBeenCalledOnce();
    expect(stored()).toMatchObject({ topic: 'catalog', method: 'import', locale: 'pt', storeType: 'menu' });
  });

  it('opens the AI creator without an account and saves the intent for later signup', async () => {
    const { window, stored } = createLandingContractRuntime({ locale: 'en', signedIn: false, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000, locale: 'en', storeType: 'store'
    } });
    await window.LandingRuntime.handleCreate(null, { dataset: {} });
    expect(window.StoreCraftAI.open).toHaveBeenCalledOnce();
    expect(window.showRegisterModal).not.toHaveBeenCalled();
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ type: 'open-ai-assistant', locale: 'en' });
  });

  it('an explicit AI CTA resets a template selected before signup was dismissed', async () => {
    // Audit sequence: pick a template → dismiss signup → click "Create free
    // with AI" → the AI creator opens; the stale starter is not inherited.
    const { window, stored } = createLandingContractRuntime({ locale: 'es', signedIn: false, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000,
      templateId: 'boutique', method: 'template', locale: 'es', storeType: 'store'
    } });
    await window.LandingRuntime.handleCreate(null, { dataset: { method: 'ai' } });
    expect(stored().method).toBe('ai');
    expect(stored().templateId).toBeUndefined();
    expect(window.StoreCraftAI.open).toHaveBeenCalledOnce();
    expect(window.showRegisterModal).not.toHaveBeenCalled();
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it('keeps a guide deep-link arrival riding through the explicit AI CTA', async () => {
    // ?topic=grocery&template=grocery arrivals are an active choice made on a
    // content page: the hero "Create free with AI" continues that flow.
    const { window, stored } = createLandingContractRuntime({ locale: 'es', signedIn: true, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000,
      topic: 'grocery', templateId: 'grocery', method: 'template', locale: 'es', storeType: 'store', source: 'guide'
    } });
    await window.LandingRuntime.handleCreate(null, { dataset: { method: 'ai' } });
    expect(stored()).toMatchObject({ topic: 'grocery', templateId: 'grocery', method: 'template', source: 'guide' });
    expect(window.location.assign).toHaveBeenCalledWith('/dashboard.html');
    expect(window.StoreCraftAI.open).not.toHaveBeenCalled();
  });

  it('a landing template pick clears the guide flag so AI later resets it', async () => {
    const { window, stored } = createLandingContractRuntime({ locale: 'es', signedIn: false, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000,
      topic: 'grocery', templateId: 'grocery', method: 'template', locale: 'es', storeType: 'store', source: 'guide'
    } });
    // The visitor explicitly picks a gallery template: the guide arrival is
    // consumed, so a later explicit AI click resets to the AI creator.
    await window.LandingRuntime.handleCreate(null, { dataset: { method: 'template', templateId: 'boutique', storeType: 'store' } });
    expect(stored()).toMatchObject({ templateId: 'boutique', method: 'template' });
    expect(stored().source).toBeUndefined();
    await window.LandingRuntime.handleCreate(null, { dataset: { method: 'ai' } });
    expect(stored().method).toBe('ai');
    expect(stored().templateId).toBeUndefined();
  });

  it('marks the hero and final landing AI CTAs as explicit AI triggers', () => {
    const index = read('index.html');
    expect(index).toMatch(/id="ai-create-store-btn"[^>]*data-post-auth-intent="open-ai-assistant" data-method="ai"/);
    expect(index).toMatch(/id="cta-create-store"[^>]*data-post-auth-intent="open-ai-assistant" data-method="ai"/);
  });

  it('carries edits made while authentication resolves into the signup continuation', async () => {
    const { window, document, stored } = createLandingContractRuntime({ locale: 'en', signedIn: false, intent: {
      type: 'open-ai-assistant', createdAt: Date.now(), locale: 'en', storeType: 'store'
    } });
    const input = { value: 'Original store description' };
    document.getElementById = id => id === 'ai-prompt-input' ? input : null;
    let resolveAuth;
    let markAuthPending;
    const authPending = new Promise(resolve => { markAuthPending = resolve; });
    window.firebase.auth = () => ({
      currentUser: null,
      onAuthStateChanged(callback) {
        resolveAuth = callback;
        markAuthPending();
        return () => {};
      }
    });

    const pending = window.LandingRuntime.prepareGeneration();
    await authPending;
    expect(stored().prompt).toBe('Original store description');
    input.value = 'Edited final store description';
    resolveAuth(null);
    expect(await pending).toBe(false);

    expect(stored().prompt).toBe('Edited final store description');
    expect(window.StoreCraftAI.close).toHaveBeenCalledWith({ preserveDraft: true });
    expect(window.showRegisterModal).toHaveBeenCalledOnce();
  });

  it.each([-11 * 60 * 1000, 60 * 1000])('does not revive an expired or future starter intent (%i ms)', async offset => {
    const { window, stored } = createLandingContractRuntime({ intent: {
      type: 'open-ai-assistant', createdAt: Date.now() + offset,
      topic: 'grocery', templateId: 'grocery', method: 'template', storeType: 'menu'
    } });
    await window.LandingRuntime.handleCreate(null, { dataset: {} });
    expect(stored().topic).toBeUndefined();
    expect(stored().templateId).toBeUndefined();
    expect(stored().storeType).toBe('store');
    expect(window.StoreCraftAI.open).toHaveBeenCalledOnce();
  });

  it('initializes when loaded before or after DOMContentLoaded', () => {
    expect(read('js/auth.js')).toContain("if (document.readyState === 'loading')");
    expect(read('js/auth.js')).toContain("}, { once: true });");
    expect(read('js/auth.js')).toMatch(/else \{\s*initializeAuth\(\);\s*applyAuthIntentFromUrl\(\);\s*\}/);
  });

  it('keeps Firestore interaction-only while preserving authenticated data setup', () => {
    const runtime = read('js/landing-runtime.js');
    const authCore = read('js/firebase-auth.js');
    const auth = read('js/auth.js');
    const authAssets = runtime.match(/const AUTH_ASSETS = \[([\s\S]*?)\];/)?.[1] || '';
    const firestoreAssets = runtime.match(/const FIRESTORE_ASSETS = \[([\s\S]*?)\];/)?.[1] || '';
    expect(authAssets).not.toContain('firebase-firestore-compat.js');
    expect(authAssets).not.toContain('/js/firebase.js');
    expect(firestoreAssets).toContain('firebase-firestore-compat.js');
    expect(firestoreAssets).toContain("{ src: '/js/firebase.js' }");
    expect(authCore).not.toContain('firebase.firestore');
    expect(authCore).toContain('root.initializeLandingFirebaseAuth = initializeLandingFirebaseAuth');
    expect(auth).toContain('function ensureAuthFirestore()');
    expect(auth).toContain('await ensureAuthFirestore();');
    expect(auth).toContain('window.initializeAuth = initializeAuth');
    expect(runtime).toContain("addEventListener('firebase-auth-ready', prewarmForSignedInUser");
  });
});
describe('typed AI prompt survives the signup handoff', () => {
  const NUL = String.fromCharCode(0);
  const UNIT_SEP = String.fromCharCode(31);

  it('saves the typed prompt into the intent when the creator asks for signup', async () => {
    const { window, document, stored } = createLandingContractRuntime({ locale: 'en', signedIn: false, intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000, locale: 'en', storeType: 'store'
    } });
    const promptElement = { value: '  A sticker shop with grumpy cats and neon colors. ' };
    document.getElementById = id => (id === 'ai-prompt-input-embedded' ? promptElement : null);
    await window.LandingRuntime.handleCreate(null, { dataset: {} });
    const intent = stored();
    expect(intent.prompt).toBe('A sticker shop with grumpy cats and neon colors.');
  });

  it('strips control characters and enforces the 1800-character cap on the saved prompt', () => {
    const { window } = createLandingContractRuntime({ locale: 'es', intent: {
      type: 'open-ai-assistant', createdAt: Date.now() - 1000, locale: 'es', storeType: 'store'
    } });
    const dirty = '  Caf' + NUL + 'e' + UNIT_SEP + ' fix  ' + 'x'.repeat(1900);
    const clean = window.MiniTiendGrowth.cleanIntent({ locale: 'es', prompt: dirty });
    expect(clean.prompt).toHaveLength(1800);
    expect(clean.prompt.startsWith('Caf e')).toBe(true);
    expect(clean.prompt).not.toContain(NUL);
    expect(clean.prompt).not.toContain(UNIT_SEP);
    expect(window.MiniTiendGrowth.cleanIntent({ locale: 'es', prompt: '   ' }).prompt).toBeUndefined();
  });

  it('keeps the prompt while auth.js refreshes the intent before signup', () => {
    const { context, sessionStorage } = createAuthContractRuntime({
      pathname: '/pt/',
      language: 'pt-BR',
      intent: {
        type: 'open-ai-assistant',
        createdAt: Date.now() - 1000,
        storeType: 'store',
        prompt: 'Panaderia con conchas de metate'
      }
    });
    context.intentTrigger = { id: 'ai-create-store-btn', dataset: { ctaName: 'create_with_ai' } };
    vm.runInContext('preserveLandingPostAuthIntent(intentTrigger)', context);
    const storedIntent = JSON.parse(sessionStorage.getItem('postAuthIntent'));
    expect(storedIntent.prompt).toBe('Panaderia con conchas de metate');
  });

  it('dashboard continuation prefills the embedded AI prompt from the intent', () => {
    const dashboard = read('js/dashboard.js');
    expect(dashboard).toContain('openAIAssistantWithPrompt');
    expect(dashboard).toContain("getElementById('ai-prompt-input-embedded')");
    expect(dashboard).toContain("new Event('input', { bubbles: true })");
  });
});

describe('cross-origin handoff keeps the full starter intent (2026-11 growth sprint)', () => {
  // sessionStorage never crosses minitiendai.com → app.minitiendai.com: the
  // intent rides the ?intent= URL param. This pins the fields the serializer
  // must carry so a template/gallery starter survives the hop.
  it('intentToParam serializes method, templateId and guide source', () => {
    const source = read('js/app-routing.js');
    expect(source).toContain("['ai', 'template', 'manual', 'import'].includes(intent.method)");
    expect(source).toContain('clean.method = intent.method');
    expect(source).toContain('/^[a-z0-9_-]{1,50}$/.test(intent.templateId)');
    expect(source).toContain('clean.templateId = intent.templateId');
    expect(source).toContain("intent.source === 'guide'");
    expect(source).toContain("clean.source = 'guide'");
  });

  it('topic continuations seed the creation brief from i18n topic-brief keys', () => {
    const dashboard = read('js/dashboard.js');
    expect(dashboard).toContain('function prefillBusinessBriefFromTopic');
    expect(dashboard).toContain("'topic-brief-' + topic");
    // Never clobbers merchant-typed text; template starters are excluded.
    expect(dashboard).toContain('textarea.value.trim()');
    const i18n = read('js/i18n.js');
    for (const topic of ['free-store', 'create-store', 'first-sales', 'product-selection', 'grocery', 'hardware', 'catalog', 'digital-menu', 'business-validation']) {
      expect((i18n.match(new RegExp(`'topic-brief-${topic}':`, 'g')) || []).length).toBe(3);
    }
  });
});

describe('signup error recovery stays actionable (2026-11 growth sprint)', () => {
  it('maps rate-limit, network and service failures to specific copy instead of the generic dead-end', () => {
    const auth = read('js/auth.js');
    expect(auth).toContain("error.code === 'auth/too-many-requests'");
    expect(auth).toContain("authText('signupRateLimited')");
    expect(auth).toContain("error.code === 'auth/network-request-failed'");
    expect(auth).toContain("error.code === 'auth/internal-error'");
    // Trilingual copy for the new key (AUTH_COPY is not covered by the
    // i18n-parity scanner, which reads js/i18n.js only).
    expect((auth.match(/signupRateLimited/g) || []).length).toBe(4); // 3 locales + 1 call site
  });
});
