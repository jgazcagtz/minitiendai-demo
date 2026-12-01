import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const authSource = readFileSync(new URL('../js/auth.js', import.meta.url), 'utf8');
const runtimeSource = readFileSync(new URL('../js/landing-runtime.js', import.meta.url), 'utf8');
const authError = code => Object.assign(new Error(code), { code });

function googleRuntime(locale = 'es') {
  const buttons = ['register', 'login'].map(mode => {
    const fallback = { hidden: true, textContent: '' };
    const label = { textContent: '', dataset: {} };
    const form = { id: `${mode}-form`, querySelector: () => fallback };
    const classes = new Set();
    return {
      dataset: {}, disabled: false, fallback, label, classes,
      classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
      setAttribute() {}, querySelector: () => label, closest: () => form
    };
  });
  const signInWithPopup = vi.fn();
  const auth = () => ({ signInWithPopup });
  auth.GoogleAuthProvider = class { setCustomParameters() {} };
  const document = {
    readyState: 'loading', addEventListener() {},
    documentElement: { lang: locale }, querySelectorAll: () => buttons
  };
  const window = { location: { pathname: '/' }, firebase: { auth } };
  const context = vm.createContext({
    document, window, firebase: window.firebase,
    console: { error: vi.fn(), warn: vi.fn() },
    showNotification: vi.fn(), showSignInLoading: vi.fn(), hideLoadingScreen: vi.fn()
  });
  vm.runInContext(authSource, context);
  return { context, document, buttons, signInWithPopup };
}

function landingRuntime({ stalled = [], failOnce = [] } = {}) {
  const elements = [];
  const held = new Set(stalled);
  const failures = new Set(failOnce);
  const message = { textContent: '' };
  const retry = { hidden: true };
  const reload = { hidden: true, textContent: '' };
  const status = {
    hidden: true, dataset: {},
    querySelector: selector => selector.includes('message') ? message : selector.includes('reload') ? reload : retry
  };
  const window = {
    location: { pathname: '/en/' }, setTimeout, clearTimeout,
    setGoogleAuthUIState: vi.fn()
  };
  class Asset extends EventTarget {
    constructor(tag) { super(); this.tag = tag; this.dataset = {}; this.removed = false; }
    remove() { this.removed = true; }
  }
  const finish = (element, type = 'load') => {
    if (type === 'load' && element.src === '/js/firebase-auth.js') {
      window.__firebaseAuthInitialized = true;
      window.firebase = { auth: () => ({ currentUser: null, onAuthStateChanged: callback => { callback(null); return () => {}; } }) };
    }
    if (type === 'load' && element.src === '/js/auth.js') {
      window.initializeAuth = vi.fn(() => true);
      window.showLoginModal = vi.fn();
      window.showRegisterModal = vi.fn();
    }
    if (type === 'load' && element.src === '/js/ai-assistant.js') {
      window.StoreCraftAI = { initialize: vi.fn(), open: vi.fn(), close: vi.fn() };
    }
    if (type === 'load' && element.src === '/js/firebase.js') {
      window.db = {};
      window.__firebaseClientInitialized = true;
    }
    element.dispatchEvent(new Event(type));
  };
  const document = {
    readyState: 'loading', documentElement: { lang: 'en' }, addEventListener() {},
    querySelectorAll: () => [],
    getElementById: id => id === 'landing-runtime-status' ? status : null,
    querySelector: selector => {
      const url = selector.match(/(?:src|href)="([^"]+)"/)?.[1];
      return elements.find(element => !element.removed && (element.src || element.href) === url) || null;
    },
    createElement: tag => new Asset(tag),
    head: {
      appendChild: element => {
        elements.push(element);
        const url = element.src || element.href;
        if (held.has(url)) return;
        Promise.resolve().then(() => {
          const failure = failures.delete(url);
          finish(element, failure ? 'error' : 'load');
        });
      }
    }
  };
  const context = vm.createContext({ window, document, AbortController, console, Date, Map, Promise });
  vm.runInContext(runtimeSource, context);
  return {
    window, status, retry, reload, message, elements, held,
    assets: url => elements.filter(element => (element.src || element.href) === url),
    finish
  };
}

afterEach(() => vi.useRealTimers());

// Sign-up recovery + campaign deep-link (?mode=login&email=...) — the auth
// modal DOM is stubbed the same way the Google runtime stubs its buttons.
function authModalRuntime({ search = '', pathname = '/', locale = 'es' } = {}) {
  const loginEmail = { value: '' };
  const loginPassword = { value: '', focus: vi.fn() };
  const registerEmail = { value: 'existing@minitiendai.com' };
  const registerPassword = { value: 'password123' };
  const acceptTerms = { checked: true };
  const modalClasses = new Set(['register-mode']);
  const modal = {
    id: 'register-modal',
    classList: {
      add: name => modalClasses.add(name),
      remove: name => modalClasses.delete(name),
      contains: name => modalClasses.has(name)
    },
    style: {},
    setAttribute: vi.fn(),
    querySelector: selector => (selector === '#login-email' ? loginEmail : selector === '#login-password' ? loginPassword : null)
  };
  const elementsById = {
    'register-modal': modal,
    'login-email': loginEmail,
    'login-password': loginPassword,
    'register-email': registerEmail,
    'login-form': { id: 'login-form', classList: { toggle: vi.fn() } },
    'auth-modal-title': { textContent: '' },
    'auth-modal-subtitle': { textContent: '' },
    'register-form': {
      id: 'register-form',
      classList: { toggle: vi.fn() },
      querySelector: selector => ({
        '#register-email': registerEmail,
        '#register-password': registerPassword,
        '#accept-terms': acceptTerms,
        'button[type="submit"]': null
      })[selector] || null
    }
  };
  const createUserWithEmailAndPassword = vi.fn();
  const signInWithPopup = vi.fn();
  const auth = () => ({
    createUserWithEmailAndPassword,
    signInWithPopup,
    currentUser: null,
    onAuthStateChanged: callback => { callback(null); return () => {}; }
  });
  auth.GoogleAuthProvider = class { setCustomParameters() {} };
  const history = { replaceState: vi.fn() };
  const window = {
    location: { pathname, search, hash: '' },
    history,
    firebase: { auth, apps: [{ name: '[DEFAULT]' }] },
    trackLandingEvent: vi.fn()
  };
  const context = vm.createContext({
    document: {
      readyState: 'loading',
      documentElement: { lang: locale },
      addEventListener() {},
      getElementById: id => elementsById[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      body: { classList: { add: vi.fn(), remove: vi.fn() }, style: {} }
    },
    window,
    firebase: window.firebase,
    URLSearchParams,
    requestAnimationFrame: callback => callback(),
    console: { error: vi.fn(), warn: vi.fn() },
    showNotification: vi.fn()
  });
  vm.runInContext(authSource, context);
  return {
    context, window, modal, modalClasses, loginEmail, loginPassword,
    createUserWithEmailAndPassword, signInWithPopup, history,
    registerForm: elementsById['register-form'],
    notifications: context.showNotification
  };
}

describe('sign-up recovery (email-already-in-use)', () => {
  it('routes a taken email to the login form, prefilled, focused on the password', async () => {
    const runtime = authModalRuntime();
    runtime.createUserWithEmailAndPassword.mockRejectedValue(
      authError('auth/email-already-in-use')
    );

    await runtime.context.handleRegister({
      preventDefault: vi.fn(),
      target: runtime.registerForm
    });

    expect(runtime.notifications).toHaveBeenCalledWith(expect.stringContaining('Ya tienes una cuenta'), 'info');
    expect(runtime.loginEmail.value).toBe('existing@minitiendai.com');
    expect(runtime.modalClasses.has('login-mode')).toBe(true);
    expect(runtime.modalClasses.has('register-mode')).toBe(false);
    expect(runtime.loginPassword.focus).toHaveBeenCalled();
  });

  it('keeps the sign_up_error GA4 event with the email_already_in_use code', async () => {
    const runtime = authModalRuntime();
    runtime.createUserWithEmailAndPassword.mockRejectedValue(
      authError('auth/email-already-in-use')
    );

    await runtime.context.handleRegister({
      preventDefault: vi.fn(),
      target: runtime.registerForm
    });

    expect(runtime.window.trackLandingEvent).toHaveBeenCalledWith(
      'sign_up_error',
      expect.objectContaining({ method: 'email', error_code: 'email-already-in-use' })
    );
  });

  it('recovers a Google sign-up whose email already exists into the login form', async () => {
    const runtime = authModalRuntime();
    runtime.signInWithPopup.mockRejectedValue(Object.assign(
      new Error('auth/account-exists-with-different-credential'),
      {
        code: 'auth/account-exists-with-different-credential',
        customData: { email: 'returning@minitiendai.com' }
      }
    ));

    await runtime.context.handleGoogleLogin(null, null);

    expect(runtime.notifications).toHaveBeenCalledWith(expect.stringContaining('Ya tienes una cuenta'), 'info');
    expect(runtime.loginEmail.value).toBe('returning@minitiendai.com');
    expect(runtime.modalClasses.has('login-mode')).toBe(true);
    expect(runtime.loginPassword.focus).toHaveBeenCalled();
  });

  it('keeps the generic different-credential copy when the error carries no email', async () => {
    const runtime = authModalRuntime();
    runtime.signInWithPopup.mockRejectedValue(
      authError('auth/account-exists-with-different-credential')
    );

    await runtime.context.handleGoogleLogin(null, null);

    expect(runtime.notifications).toHaveBeenCalledWith(expect.stringContaining('otro método'), 'error');
    expect(runtime.loginEmail.value).toBe('');
  });
});

describe('campaign login deep link (?mode=login&email=...)', () => {
  it('opens the login tab with the email prefilled and focuses the password', () => {
    const runtime = authModalRuntime({ search: '?mode=login&email=Campana%40Example.COM' });

    expect(runtime.context.applyAuthIntentFromUrl()).toBe(true);
    expect(runtime.loginEmail.value).toBe('campana@example.com');
    expect(runtime.modalClasses.has('login-mode')).toBe(true);
    expect(runtime.loginPassword.focus).toHaveBeenCalled();
  });

  it('consumes the params once, stripping them from the visible URL', () => {
    const runtime = authModalRuntime({ search: '?mode=login&email=user%40example.com' });

    runtime.context.applyAuthIntentFromUrl();

    expect(runtime.history.replaceState).toHaveBeenCalledTimes(1);
    expect(runtime.history.replaceState.mock.calls[0][2]).toBe('/');
  });

  it.each([
    ['missing mode', '?email=user@example.com'],
    ['invalid email', '?mode=login&email=not-an-email'],
    ['non-login mode', '?mode=register&email=user@example.com']
  ])('ignores a link with %s', (_label, search) => {
    const runtime = authModalRuntime({ search });

    expect(runtime.context.applyAuthIntentFromUrl()).toBe(false);
    expect(runtime.loginEmail.value).toBe('');
    expect(runtime.modalClasses.has('login-mode')).toBe(false);
  });
});

describe('Google sign-in recovery', () => {
  it.each([
    ['es', 'Reintentar con Google'],
    ['en', 'Try Google again'],
    ['pt', 'Tentar com Google novamente']
  ])('offers an actionable retry after a blocked popup in %s', async (locale, label) => {
    const { context, buttons, signInWithPopup } = googleRuntime(locale);
    signInWithPopup.mockRejectedValue(authError('auth/popup-blocked'));
    await context.handleGoogleLogin(null, buttons[0]);
    for (const button of buttons) {
      expect(button.disabled).toBe(false);
      expect(button.dataset.googleAuthState).toBe('retryable');
      expect(button.classes.has('is-unavailable')).toBe(false);
      expect(button.label.textContent).toBe(label);
      expect(button.fallback.hidden).toBe(false);
      expect(button.fallback.textContent.length).toBeGreaterThan(20);
    }
    await context.handleGoogleLogin(null, buttons[0]);
    expect(signInWithPopup).toHaveBeenCalledTimes(2);
  });

  it.each(['auth/network-request-failed', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request'])(
    'keeps Google retryable after %s', async code => {
      const { context, buttons, signInWithPopup } = googleRuntime();
      signInWithPopup.mockRejectedValue(authError(code));
      await context.handleGoogleLogin(null, buttons[1]);
      expect(buttons[1].dataset.googleAuthState).toBe('retryable');
      expect(buttons[1].disabled).toBe(false);
      if (code.includes('closed') || code.includes('cancelled')) {
        expect(buttons[1].fallback.textContent).not.toContain('bloqueada');
      }
    }
  );

  it.each(['auth/unauthorized-domain', 'auth/operation-not-allowed'])(
    'distinguishes configuration failure %s from a transient error', async code => {
      const { context, buttons, signInWithPopup } = googleRuntime();
      signInWithPopup.mockRejectedValue(authError(code));
      await context.handleGoogleLogin(null, buttons[1]);
      expect(buttons[1].dataset.googleAuthState).toBe('unavailable');
      expect(buttons[1].classes.has('is-retryable')).toBe(false);
      expect(buttons[1].fallback.hidden).toBe(false);
      expect(buttons[1].fallback.textContent).toContain('soporte');
    }
  );

  it('deduplicates pending requests across both modes and runtime readiness updates', async () => {
    const { context, buttons, signInWithPopup } = googleRuntime();
    let rejectPopup;
    signInWithPopup.mockImplementation(() => new Promise((_, reject) => { rejectPopup = reject; }));
    const first = context.handleGoogleLogin(null, buttons[0]);
    context.setGoogleAuthUIState('ready');
    await context.handleGoogleLogin(null, buttons[1]);
    expect(signInWithPopup).toHaveBeenCalledOnce();
    expect(buttons.every(button => button.disabled && button.dataset.googleAuthState === 'loading')).toBe(true);
    rejectPopup(authError('auth/popup-closed-by-user'));
    await first;
    expect(buttons.every(button => !button.disabled && button.dataset.googleAuthState === 'retryable')).toBe(true);
  });

  it('clears prior feedback and derives the restored label from the current locale', async () => {
    const { context, document, buttons, signInWithPopup } = googleRuntime();
    signInWithPopup.mockRejectedValue(authError('auth/network-request-failed'));
    await context.handleGoogleLogin(null, buttons[0]);
    document.documentElement.lang = 'en';
    context.setGoogleAuthUIState('ready');
    expect(buttons[0].label.textContent).toBe('Continue with Google');
    expect(buttons[0].fallback).toMatchObject({ hidden: true, textContent: '' });
  });
});

describe('bounded authentication runtime loading', () => {
  it('loads ordered scripts while CSS is pending and deduplicates simultaneous requests', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ stalled: ['/css/auth.css'] });
    const first = runtime.window.LandingRuntime.ensureAuthRuntime();
    expect(runtime.window.LandingRuntime.ensureAuthRuntime()).toBe(first);
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.assets('/js/auth.js')).toHaveLength(1);
    expect(runtime.status.dataset.state).toBe('loading');
    runtime.finish(runtime.assets('/css/auth.css')[0]);
    await first;
    expect(runtime.status.hidden).toBe(true);
    await runtime.window.LandingRuntime.ensureAuthRuntime();
    expect(runtime.status.hidden).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out, ignores late completion, and reuses an in-flight classic script on retry', async () => {
    vi.useFakeTimers();
    const url = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js';
    const runtime = landingRuntime({ stalled: [url] });
    const first = runtime.window.LandingRuntime.ensureAuthRuntime().catch(error => error);
    await vi.advanceTimersByTimeAsync(12000);
    expect(await first).toMatchObject({ code: 'runtime-timeout' });
    expect(runtime.status.dataset.state).toBe('error');
    expect(runtime.retry.hidden).toBe(false);
    expect(runtime.reload).toMatchObject({ hidden: false, textContent: 'Reload page' });
    expect(runtime.message.textContent).toContain('taking too long');
    const retry = runtime.window.LandingRuntime.ensureAuthRuntime();
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.assets(url)).toHaveLength(1);
    runtime.finish(runtime.assets(url)[0]);
    await retry;
    expect(runtime.assets('/js/auth.js')).toHaveLength(1);
    expect(runtime.status.hidden).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not advance or open a dialog when a script completes after the failed attempt', async () => {
    vi.useFakeTimers();
    const url = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js';
    const runtime = landingRuntime({ stalled: [url] });
    const first = runtime.window.LandingRuntime.handleLogin(null, null);
    await vi.advanceTimersByTimeAsync(12000);
    await first;
    runtime.finish(runtime.assets(url)[0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.assets('/js/auth.js')).toHaveLength(0);
    expect(runtime.status.dataset.state).toBe('error');
    expect(runtime.window.showLoginModal).toBeUndefined();
  });

  it('requires stylesheet recovery even when scripts initialized before the timeout', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ stalled: ['/css/auth.css'] });
    const first = runtime.window.LandingRuntime.ensureAuthRuntime().catch(error => error);
    await vi.advanceTimersByTimeAsync(12000);
    expect(await first).toMatchObject({ code: 'runtime-timeout' });
    expect(runtime.window.initializeAuth).toBeTypeOf('function');
    let resolved = false;
    const retry = runtime.window.LandingRuntime.ensureAuthRuntime().then(() => { resolved = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(resolved).toBe(false);
    expect(runtime.assets('/css/auth.css')).toHaveLength(1);
    runtime.finish(runtime.assets('/css/auth.css')[0]);
    await retry;
    expect(resolved).toBe(true);
    expect(runtime.status.hidden).toBe(true);
  });

  it('replaces a failed asset on retry without reloading completed dependencies', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ failOnce: ['/js/firebase-auth.js'] });
    await expect(runtime.window.LandingRuntime.ensureAuthRuntime()).rejects.toThrow('Could not load /js/firebase-auth.js');
    expect(runtime.assets('/js/firebase-auth.js')[0].removed).toBe(true);
    await runtime.window.LandingRuntime.ensureAuthRuntime();
    expect(runtime.assets('/js/firebase-auth.js')).toHaveLength(2);
    expect(runtime.assets('/js/utils.js')).toHaveLength(1);
    expect(runtime.assets('/js/auth.js')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});


describe('landing creator recovery', () => {
  it('opens the form even when remote auth and database downloads are unavailable', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ stalled: [
      'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
      'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js'
    ] });
    await runtime.window.LandingRuntime.handleCreate();
    expect(runtime.window.StoreCraftAI.open).toHaveBeenCalledOnce();
    expect(runtime.elements.every(element => !(element.src || element.href).startsWith('https://'))).toBe(true);
    expect(runtime.assets('/js/firebase.js')).toHaveLength(0);
    expect(runtime.assets('/js/auth.js')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out a stalled creator script and opens only after an explicit retry', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ stalled: ['/js/ai-assistant.js'] });
    const first = runtime.window.LandingRuntime.handleCreate();
    await vi.advanceTimersByTimeAsync(12000);
    await first;
    expect(runtime.status.dataset.state).toBe('error');
    expect(runtime.retry.hidden).toBe(false);
    expect(runtime.reload.hidden).toBe(false);
    runtime.finish(runtime.assets('/js/ai-assistant.js')[0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.window.StoreCraftAI.open).not.toHaveBeenCalled();
    await runtime.window.LandingRuntime.handleCreate();
    expect(runtime.window.StoreCraftAI.open).toHaveBeenCalledOnce();
    expect(runtime.assets('/js/ai-assistant.js')).toHaveLength(1);
  });

  it('does not open an unstyled creator when a prior stylesheet attempt timed out', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ stalled: ['/css/ai-assistant.css'] });
    const first = runtime.window.LandingRuntime.handleCreate();
    await vi.advanceTimersByTimeAsync(12000);
    await first;
    const retry = runtime.window.LandingRuntime.handleCreate();
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.window.StoreCraftAI.open).not.toHaveBeenCalled();
    runtime.finish(runtime.assets('/css/ai-assistant.css')[0]);
    await retry;
    expect(runtime.window.StoreCraftAI.open).toHaveBeenCalledOnce();
    expect(runtime.assets('/css/ai-assistant.css')).toHaveLength(1);
  });

  it('prepares signup only when generation is requested and closes the creator first', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime();
    await runtime.window.LandingRuntime.handleCreate();
    expect(runtime.window.showRegisterModal).toBeUndefined();
    const ready = await runtime.window.LandingRuntime.prepareGeneration();
    expect(ready).toBe(false);
    expect(runtime.window.StoreCraftAI.close).toHaveBeenCalledOnce();
    expect(runtime.window.showRegisterModal).toHaveBeenCalledOnce();
    expect(runtime.window.StoreCraftAI.close.mock.invocationCallOrder[0]).toBeLessThan(runtime.window.showRegisterModal.mock.invocationCallOrder[0]);
    expect(runtime.assets('/js/firebase.js')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds database loading for authenticated creation and permits recovery', async () => {
    vi.useFakeTimers();
    const url = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js';
    const runtime = landingRuntime({ stalled: [url] });
    await runtime.window.LandingRuntime.ensureAuthRuntime();
    const first = runtime.window.LandingRuntime.ensureFirestoreRuntime().catch(error => error);
    await vi.advanceTimersByTimeAsync(12000);
    expect(await first).toMatchObject({ code: 'runtime-timeout' });
    expect(runtime.status.dataset.state).toBe('error');
    runtime.finish(runtime.assets(url)[0]);
    await runtime.window.LandingRuntime.ensureFirestoreRuntime();
    expect(runtime.window.db).toBeDefined();
    expect(runtime.assets(url)).toHaveLength(1);
  });
});


describe('latest landing action wins', () => {
  it('does not cover the creator with a stale sign-in dialog after auth recovers', async () => {
    vi.useFakeTimers();
    const url = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js';
    const runtime = landingRuntime({ stalled: [url] });
    const login = runtime.window.LandingRuntime.handleLogin();
    await vi.advanceTimersByTimeAsync(0);
    await runtime.window.LandingRuntime.handleCreate();
    expect(runtime.window.StoreCraftAI.open).toHaveBeenCalledOnce();
    runtime.finish(runtime.assets(url)[0]);
    await login;
    expect(runtime.window.showLoginModal).not.toHaveBeenCalled();
    expect(runtime.status.hidden).toBe(true);
  });

  it('does not open a stale creator over the sign-in dialog', async () => {
    vi.useFakeTimers();
    const runtime = landingRuntime({ stalled: ['/js/ai-assistant.js'] });
    const create = runtime.window.LandingRuntime.handleCreate();
    await vi.advanceTimersByTimeAsync(0);
    await runtime.window.LandingRuntime.handleLogin();
    expect(runtime.window.showLoginModal).toHaveBeenCalledOnce();
    runtime.finish(runtime.assets('/js/ai-assistant.js')[0]);
    await create;
    expect(runtime.window.StoreCraftAI.open).not.toHaveBeenCalled();
    expect(runtime.status.hidden).toBe(true);
  });
});
