(function landingRuntime(root) {
  'use strict';

  const HELP_DISMISSED_KEY = 'minitiendai_landing_help_dismissed';
  const RUNTIME_COPY = Object.freeze({
    es: Object.freeze({
      'runtime-loading': 'Preparando el creador con IA…',
      'runtime-error': 'No pudimos cargar el creador. Inténtalo de nuevo.',
      'runtime-auth-loading': 'Preparando el acceso seguro…',
      'runtime-auth-error': 'No pudimos cargar el acceso seguro. Inténtalo de nuevo.',
      'runtime-auth-timeout': 'El acceso está tardando demasiado. Reintenta o recarga la página para empezar de nuevo.',
      'runtime-creator-timeout': 'El creador está tardando demasiado. Reintenta o recarga la página.',
      'runtime-reload': 'Recargar página'
    }),
    en: Object.freeze({
      'runtime-loading': 'Preparing the AI creator…',
      'runtime-error': 'We could not load the creator. Please try again.',
      'runtime-auth-loading': 'Preparing secure access…',
      'runtime-auth-error': 'We could not load secure access. Please try again.',
      'runtime-auth-timeout': 'Sign-in is taking too long. Retry or reload the page to start again.',
      'runtime-creator-timeout': 'The creator is taking too long. Retry or reload the page.',
      'runtime-reload': 'Reload page'
    }),
    pt: Object.freeze({
      'runtime-loading': 'Preparando o criador com IA…',
      'runtime-error': 'Não foi possível carregar o criador. Tente novamente.',
      'runtime-auth-loading': 'Preparando o acesso seguro…',
      'runtime-auth-error': 'Não foi possível carregar o acesso seguro. Tente novamente.',
      'runtime-auth-timeout': 'O acesso está demorando demais. Tente novamente ou recarregue a página para recomeçar.',
      'runtime-creator-timeout': 'O criador está demorando demais. Tente novamente ou recarregue a página.',
      'runtime-reload': 'Recarregar página'
    })
  });
  const AUTH_STYLES = ['/css/loading-screen.css', '/css/auth.css'];
  const AUTH_ASSETS = [
    { src: 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js', crossOrigin: 'anonymous' },
    { src: 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js', crossOrigin: 'anonymous' },
    { src: '/js/utils.js' },
    { src: '/js/modal-helpers.js' },
    { src: '/js/app-routing.js' },
    // Loaded before auth.js everywhere auth runs: the landing is the primary
    // signup surface, and the firebreak must fail closed there too (a .test
    // account must never be minted in the production Firebase project).
    { src: '/js/qa-firebreak.js' },
    { src: '/js/firebase-auth.js' },
    { src: '/js/loading-screen.js' },
    { src: '/js/auth.js' }
  ];
  const FIRESTORE_ASSETS = [
    { src: 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js', crossOrigin: 'anonymous' },
    { src: '/js/firebase.js' },
    { src: '/js/firestore-helpers.js' }
  ];
  const AI_STYLES = ['/css/ai-assistant.css'];
  const AI_ASSETS = [
    { src: '/js/utils.js' },
    { src: '/js/modal-helpers.js' },
    { src: '/js/store-api.js' },
    { src: '/js/ai-assistant.js' }
  ];
  const AUTH_LOAD_TIMEOUT_MS = 12000;
  const assetLoads = new Map();

  let authRuntimePromise = null;
  let authStylesPending = false;
  let firestoreRuntimePromise = null;
  let aiRuntimePromise = null;
  let aiStylesPending = false;
  let generationAccessPromise = null;
  let lastCreateTrigger = null;
  let lastLoginTrigger = null;
  let lastRuntimeAction = 'create';
  let runtimeActionId = 0;

  function t(key, fallback) {
    const translated = root.I18N?.t?.(key);
    if (translated && translated !== key) return translated;
    return RUNTIME_COPY[currentLocale()]?.[key] || fallback;
  }

  function currentLocale() {
    const path = root.location.pathname.replace(/\/{2,}/g, '/');
    if (path === '/en' || path === '/en/') return 'en';
    if (path === '/pt' || path === '/pt/') return 'pt';
    return 'es';
  }

  function waitForAsset(loading, signal) {
    if (!signal) return loading;
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const finish = (settle, value) => {
        signal.removeEventListener('abort', abort);
        settle(value);
      };
      const abort = () => finish(reject, signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      loading.then(value => finish(resolve, value), error => finish(reject, error));
    });
  }

  function loadAsset(kind, url, crossOrigin, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const isScript = kind === 'script';
    const key = `${kind}:${url}`;
    const existing = isScript
      ? document.querySelector(`script[data-landing-lazy-src="${url}"]`)
      : document.querySelector(`link[data-landing-lazy-href="${url}"]`)
        || document.querySelector(`link[rel="stylesheet"][href="${url}"]`);
    if (existing?.dataset.loaded === 'true'
      || (!isScript && existing && !existing.dataset.landingLazyHref)) return Promise.resolve();
    if (assetLoads.has(key)) return waitForAsset(assetLoads.get(key), signal);

    const element = existing || document.createElement(isScript ? 'script' : 'link');
    if (!existing) {
      if (isScript) {
        element.src = url;
        // Each runtime loads its own dependencies in order. A document-wide
        // ordered queue would let a stalled auth CDN block unrelated local UI.
        element.async = true;
        element.dataset.landingLazySrc = url;
      } else {
        element.rel = 'stylesheet';
        element.href = url;
        element.dataset.landingLazyHref = url;
      }
      if (crossOrigin) element.crossOrigin = crossOrigin;
    }
    const loading = new Promise((resolve, reject) => {
      const cleanup = () => {
        element.removeEventListener('load', loaded);
        element.removeEventListener('error', failed);
        assetLoads.delete(key);
      };
      const loaded = () => {
        element.dataset.loaded = 'true';
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        element.remove();
        reject(new Error(`Could not load ${url}`));
      };
      element.addEventListener('load', loaded, { once: true });
      element.addEventListener('error', failed, { once: true });
    });
    assetLoads.set(key, loading);
    if (!existing) document.head.appendChild(element);
    // A timed-out classic script can still execute. Reuse that in-flight element
    // on retry; reinserting it could execute global declarations twice.
    return waitForAsset(loading, signal);
  }

  function loadScript(asset, signal) {
    return loadAsset('script', asset.src, asset.crossOrigin, signal);
  }

  function loadStylesheet(href, signal) {
    return loadAsset('style', href, null, signal);
  }

  function setCreationBusy(isBusy) {
    document.querySelectorAll('[data-post-auth-intent="open-ai-assistant"]').forEach((control) => {
      control.toggleAttribute('disabled', isBusy);
      control.setAttribute('aria-busy', String(isBusy));
      const label = control.querySelector?.('span[data-i18n]');
      if (label) {
        if (isBusy && !control.dataset.idleLabel) control.dataset.idleLabel = label.textContent;
        label.textContent = isBusy ? t('runtime-loading') : (control.dataset.idleLabel || label.textContent);
        if (!isBusy) delete control.dataset.idleLabel;
      }
    });
  }

  function setLoginBusy(isBusy) {
    document.querySelectorAll('#login-btn, [data-auth-action="login"]').forEach((control) => {
      control.toggleAttribute('disabled', isBusy);
      control.setAttribute('aria-busy', String(isBusy));
    });
  }

  function showRuntimeStatus(kind, scope = 'creator', error = null) {
    const status = document.getElementById(lastRuntimeAction === 'generate' ? 'ai-creation-status' : 'landing-runtime-status');
    if (!status) return;
    const message = status.querySelector('[data-runtime-message]');
    const retry = status.querySelector('[data-runtime-retry]');
    const reload = status.querySelector('[data-runtime-reload]');
    const isTimeout = kind === 'error' && error?.code === 'runtime-timeout';
    if (reload) {
      reload.hidden = !isTimeout;
      reload.textContent = t('runtime-reload', 'Recargar página');
    }
    status.hidden = false;
    status.dataset.state = kind;
    if (kind === 'loading') {
      const loadingKey = scope === 'auth' ? 'runtime-auth-loading' : 'runtime-loading';
      const fallback = scope === 'auth' ? 'Preparando el acceso seguro…' : 'Preparando el creador con IA…';
      if (message) message.textContent = t(loadingKey, fallback);
      if (retry) retry.hidden = true;
    } else {
      const errorKey = isTimeout ? (scope === 'auth' ? 'runtime-auth-timeout' : 'runtime-creator-timeout') : scope === 'auth' ? 'runtime-auth-error' : 'runtime-error';
      const fallback = scope === 'auth'
        ? 'No pudimos cargar el acceso seguro. Inténtalo de nuevo.'
        : 'No pudimos cargar el creador. Inténtalo de nuevo.';
      if (message) message.textContent = t(errorKey, fallback);
      if (retry) retry.hidden = false;
    }
  }

  function hideRuntimeStatus() {
    const status = document.getElementById('landing-runtime-status');
    if (status) status.hidden = true;
    const creationStatus = document.getElementById('ai-creation-status');
    if (creationStatus) creationStatus.hidden = true;
  }

  function removeLegacyLandingAuthBindings() {
    const login = document.getElementById('login-btn');
    const finalCreate = document.getElementById('cta-create-store');
    if (typeof root.showLoginModal === 'function') {
      login?.removeEventListener('click', root.showLoginModal);
    }
    if (typeof root.showRegisterModal === 'function') {
      finalCreate?.removeEventListener('click', root.showRegisterModal);
    }
  }

  function recoverAuthRuntime() {
    if (!root.__firebaseAuthInitialized && typeof root.initializeLandingFirebaseAuth === 'function') {
      root.initializeLandingFirebaseAuth();
    }
    const authUiReady = root.__firebaseAuthInitialized
      && typeof root.initializeAuth === 'function'
      && root.initializeAuth() !== false;
    if (authUiReady && typeof root.setGoogleAuthUIState === 'function') {
      root.setGoogleAuthUIState('ready');
    }
    return Boolean(authUiReady && typeof root.showLoginModal === 'function');
  }

  function recoverFirestoreRuntime() {
    if ((!root.db || !root.__firebaseClientInitialized)
      && typeof root.initializeFirebaseClient === 'function') {
      root.initializeFirebaseClient();
    }
    return Boolean(root.db && root.__firebaseClientInitialized);
  }

  function recoverAiRuntime() {
    if (!root.StoreCraftAI?.open && typeof root.initializeStoreCraftAIRuntime === 'function') {
      root.initializeStoreCraftAIRuntime();
    }
    return Boolean(root.StoreCraftAI?.open);
  }

  function ensureAuthRuntime(options) {
    if (authRuntimePromise) {
      if (!options?.silent) showRuntimeStatus('loading', 'auth');
      return authRuntimePromise;
    }
    if (!authStylesPending && recoverAuthRuntime()) {
      removeLegacyLandingAuthBindings();
      if (typeof root.setGoogleAuthUIState === 'function') {
        root.setGoogleAuthUIState('ready');
      }
      if (!options?.silent) hideRuntimeStatus();
      return Promise.resolve(root.firebase);
    }
    if (!options?.silent) {
      showRuntimeStatus('loading', 'auth');
      if (typeof root.setGoogleAuthUIState === 'function') {
        root.setGoogleAuthUIState('loading', 'runtime');
      }
    }

    const attempt = new AbortController();
    const timeout = root.setTimeout(() => {
      const error = new Error('Authentication loading timed out');
      error.code = 'runtime-timeout';
      attempt.abort(error);
    }, AUTH_LOAD_TIMEOUT_MS);
    authStylesPending = true;
    authRuntimePromise = Promise.all([
      Promise.all(AUTH_STYLES.map(href => loadStylesheet(href, attempt.signal)))
        .then(() => { authStylesPending = false; }),
      AUTH_ASSETS.reduce(
        (promise, asset) => promise.then(() => loadScript(asset, attempt.signal)),
        Promise.resolve()
      )
    ]).then(() => {
      if (attempt.signal.aborted) throw attempt.signal.reason;
      if (!recoverAuthRuntime()) {
        throw new Error('Authentication runtime did not initialize');
      }
      removeLegacyLandingAuthBindings();
      if (!options?.silent) hideRuntimeStatus();
      if (typeof root.setGoogleAuthUIState === 'function') {
        root.setGoogleAuthUIState('ready');
      }
      return root.firebase;
    }).catch((error) => {
      attempt.abort(error);
      authRuntimePromise = null;
      if (!options?.silent) {
        showRuntimeStatus('error', 'auth', error);
        if (typeof root.setGoogleAuthUIState === 'function') {
          root.setGoogleAuthUIState('unavailable', 'runtime-error');
        }
      }
      throw error;
    }).finally(() => {
      root.clearTimeout(timeout);
      authRuntimePromise = null;
    });

    return authRuntimePromise;
  }

  function ensureFirestoreRuntime(options) {
    if (root.db && root.__firebaseClientInitialized) return Promise.resolve(root.db);
    if (firestoreRuntimePromise) return firestoreRuntimePromise;
    if (!options?.silent) showRuntimeStatus('loading');

    const attempt = new AbortController();
    const timeout = root.setTimeout(() => {
      const error = new Error('Store data loading timed out');
      error.code = 'runtime-timeout';
      attempt.abort(error);
    }, AUTH_LOAD_TIMEOUT_MS);
    firestoreRuntimePromise = ensureAuthRuntime({ silent: true }).then(() => (
      FIRESTORE_ASSETS.reduce(
        (promise, asset) => promise.then(() => loadScript(asset, attempt.signal)),
        Promise.resolve()
      )
    )).then(() => {
      if (!recoverFirestoreRuntime()) {
        throw new Error('Firestore runtime did not initialize');
      }
      if (!options?.silent) hideRuntimeStatus();
      return root.db;
    }).catch((error) => {
      firestoreRuntimePromise = null;
      if (!options?.silent) showRuntimeStatus('error', 'creator', error);
      throw error;
    }).finally(() => {
      root.clearTimeout(timeout);
      firestoreRuntimePromise = null;
    });

    return firestoreRuntimePromise;
  }

  function ensureAiRuntime(options) {
    if (aiRuntimePromise) return aiRuntimePromise;
    if (!aiStylesPending && root.StoreCraftAI?.open) return Promise.resolve(root.StoreCraftAI);
    if (!options?.silent) showRuntimeStatus('loading');

    const attempt = new AbortController();
    const timeout = root.setTimeout(() => {
      const error = new Error('Creator loading timed out');
      error.code = 'runtime-timeout';
      attempt.abort(error);
    }, AUTH_LOAD_TIMEOUT_MS);
    // Opening an editable form must not depend on sign-in, database access, or
    // third-party CDNs. Authentication and Firestore are prepared on Generate.
    aiStylesPending = true;
    aiRuntimePromise = Promise.all([
      Promise.all(AI_STYLES.map(href => loadStylesheet(href, attempt.signal)))
        .then(() => { aiStylesPending = false; }),
      AI_ASSETS.reduce(
        (promise, asset) => promise.then(() => loadScript(asset, attempt.signal)),
        Promise.resolve()
      )
    ]).then(() => {
      if (attempt.signal.aborted) throw attempt.signal.reason;
      if (!recoverAiRuntime()) throw new Error('StoreCraft AI did not initialize');
      if (!options?.silent) hideRuntimeStatus();
      return root.StoreCraftAI;
    }).catch((error) => {
      aiRuntimePromise = null;
      attempt.abort(error);
      if (!options?.silent) showRuntimeStatus('error', 'creator', error);
      throw error;
    }).finally(() => {
      root.clearTimeout(timeout);
      aiRuntimePromise = null;
    });

    return aiRuntimePromise;
  }

  function resolveAuthUser() {
    const auth = root.firebase?.auth?.();
    if (!auth) return Promise.resolve(null);
    if (auth.currentUser) return Promise.resolve(auth.currentUser);
    return new Promise((resolve) => {
      let settled = false;
      let unsubscribe = null;
      const finish = (user) => {
        if (settled) return;
        settled = true;
        root.clearTimeout(timeout);
        if (typeof unsubscribe === 'function') unsubscribe();
        resolve(user || null);
      };
      const timeout = root.setTimeout(() => finish(auth.currentUser), 1200);
      unsubscribe = auth.onAuthStateChanged(finish, () => finish(null));
      if (settled && typeof unsubscribe === 'function') unsubscribe();
    });
  }

  function preservePostAuthIntent(trigger) {
    const existing = (() => {
      if (root.MiniTiendGrowth?.readIntent) return root.MiniTiendGrowth.readIntent();
      try {
        const saved = JSON.parse(root.sessionStorage.getItem('postAuthIntent') || 'null');
        const age = Date.now() - saved?.createdAt;
        if (saved?.type !== 'open-ai-assistant' || !Number.isFinite(saved.createdAt)
          || age < 0 || age >= 10 * 60 * 1000) return null;
        return { storeType: saved.storeType };
      } catch (_) {
        return null;
      }
    })();
    const storeType = trigger?.dataset?.storeType || existing?.storeType;
    const input = {
      ...existing,
      type: 'open-ai-assistant',
      createdAt: Date.now(),
      locale: currentLocale()
    };
    if (storeType === 'store' || storeType === 'menu') input.storeType = storeType;
    // Template CTAs (public gallery) deep-link into the dashboard creation
    // modal with a preselected starter; cleanIntent validates both fields.
    // A plain trigger (no dataset.method) passes an existing guide intent
    // through untouched. An explicit AI CTA resets a template picked on this
    // page ("template → dismiss signup → AI" reaches the AI creator), except
    // for a guide deep-link arrival (?topic=…&template=…): that is the active
    // choice the visitor just made and continues to the dashboard flow.
    if (trigger?.dataset?.method && trigger.dataset.method !== 'ai') {
      input.method = trigger.dataset.method;
      if (trigger?.dataset?.templateId) input.templateId = trigger.dataset.templateId;
      delete input.source;
    } else if (trigger?.dataset?.method === 'ai' && existing?.source !== 'guide') {
      input.method = 'ai';
      delete input.templateId;
    }
    // The visitor may have already typed their store idea (the AI creator opens
    // without an account). Carry the draft so signup never destroys it.
    const promptDraft = currentAIPromptDraft();
    if (promptDraft) input.prompt = promptDraft;
    const intent = root.MiniTiendGrowth?.cleanIntent?.(input) || input;
    root.MiniTiendGrowth?.setContext?.(intent);
    try {
      root.sessionStorage.setItem('postAuthIntent', JSON.stringify(intent));
    } catch (_) {
      // Authentication still works when session storage is blocked.
    }
    return intent;
  }

  function currentAIPromptDraft() {
    for (const id of ['ai-prompt-input-embedded', 'ai-prompt-input']) {
      const value = document.getElementById(id)?.value;
      if (typeof value === 'string' && value.trim()) return value;
    }
    return '';
  }

  function prepareGeneration() {
    if (generationAccessPromise) return generationAccessPromise;
    const actionId = ++runtimeActionId;
    lastRuntimeAction = 'generate';
    preservePostAuthIntent(lastCreateTrigger);
    const button = document.getElementById('ai-generate-btn');
    const modal = document.getElementById('ai-assistant-modal');
    const isActive = () => actionId === runtimeActionId && (!modal || modal.getAttribute('aria-hidden') !== 'true');
    button?.setAttribute('aria-busy', 'true');
    if (button) button.disabled = true;
    showRuntimeStatus('loading', 'auth');
    generationAccessPromise = (async () => {
      try {
        await ensureAuthRuntime({ silent: true });
        const user = await resolveAuthUser();
        if (!isActive()) return false;
        if (!user) {
          // The idea remains editable while authentication assets load.
          preservePostAuthIntent(lastCreateTrigger);
          hideRuntimeStatus();
          root.StoreCraftAI?.close?.({ preserveDraft: true });
          root.showRegisterModal(lastCreateTrigger);
          return false;
        }
        root.currentUser = user;
        showRuntimeStatus('loading');
        await ensureFirestoreRuntime({ silent: true });
        if (!isActive()) return false;
        hideRuntimeStatus();
        return true;
      } catch (error) {
        if (isActive()) showRuntimeStatus('error', root.__firebaseAuthInitialized ? 'creator' : 'auth', error);
        return false;
      } finally {
        if (button) button.disabled = false;
        button?.setAttribute('aria-busy', 'false');
        generationAccessPromise = null;
      }
    })();
    return generationAccessPromise;
  }

  async function handleCreate(event, trigger) {
    event?.preventDefault();
    const actionId = ++runtimeActionId;
    lastCreateTrigger = trigger || event?.currentTarget || document.getElementById('ai-create-store-btn');
    lastRuntimeAction = 'create';
    setCreationBusy(true);
    hideRuntimeStatus();
    const intent = preservePostAuthIntent(lastCreateTrigger);
    showRuntimeStatus('loading');

    try {
      // Value first: the AI creator opens without an account. The account is
      // requested inside the flow, at the moment the visitor generates their
      // store (see the storecraft-auth-required handoff below), and the saved
      // intent reopens the AI right after signup.
      if (intent.topic || intent.templateId || (intent.method && intent.method !== 'ai')) {
        await ensureAuthRuntime({ silent: true });
        const user = await resolveAuthUser();
        if (actionId !== runtimeActionId) return;
        hideRuntimeStatus();
        // A pending cross-origin logout relay (?signout=1) means this
        // marketing session is slated for sign-out. Bridging its still-alive
        // user to /dashboard.html would mint a fresh ticket and silently
        // sign the visitor back in right after an explicit logout — the exact
        // loop the relay exists to stop (2026-11 state audit). Consume the
        // relay here, sign the stale session out, and continue as a visitor.
        const signoutRelay = window.MiniTiendAIAppRouting?.consumeSignoutRelay?.();
        if (signoutRelay && user) {
          try { await root.firebase?.auth?.().signOut(); } catch (_) { /* already signed out */ }
        }
        if (user && !signoutRelay) root.location.assign('/dashboard.html');
        else root.showRegisterModal(lastCreateTrigger);
        return;
      }

      const ai = await ensureAiRuntime({ silent: true });
      if (actionId !== runtimeActionId) return;
      hideRuntimeStatus();
      ai.initialize?.({ locale: currentLocale() });
      ai.open({ restoreFocus: lastCreateTrigger, locale: currentLocale() });
    } catch (error) {
      console.warn('[landing] Creation flow unavailable:', error?.message || error);
      if (actionId === runtimeActionId) showRuntimeStatus('error', 'creator', error);
    } finally {
      if (actionId === runtimeActionId || lastRuntimeAction !== 'create') setCreationBusy(false);
    }
  }

  async function handleLogin(event, trigger) {
    event?.preventDefault();
    const actionId = ++runtimeActionId;
    lastLoginTrigger = trigger || event?.currentTarget || document.getElementById('login-btn');
    lastRuntimeAction = 'login';
    setLoginBusy(true);
    hideRuntimeStatus();
    showRuntimeStatus('loading', 'auth');

    try {
      await ensureAuthRuntime({ silent: true });
      if (actionId !== runtimeActionId) return;
      hideRuntimeStatus();
      root.showLoginModal(lastLoginTrigger);
    } catch (error) {
      if (actionId !== runtimeActionId) return;
      console.warn('[landing] Authentication unavailable:', error?.message || error);
      showRuntimeStatus('error', 'auth', error);
      if (typeof root.setGoogleAuthUIState === 'function') {
        root.setGoogleAuthUIState('unavailable', 'runtime-error');
      }
    } finally {
      if (actionId === runtimeActionId || lastRuntimeAction !== 'login') setLoginBusy(false);
    }
  }

  function setupCreationFlow() {
    // Delegated so dynamically rendered CTAs (public template gallery) get the
    // same creation entry as the static hero buttons.
    document.addEventListener('click', (event) => {
      const control = event.target?.closest?.('[data-post-auth-intent="open-ai-assistant"]');
      if (!control) return;
      handleCreate(event, control);
    });
    // StoreCraft AI hands off here when an anonymous visitor asks it to
    // generate: value delivered first, account requested inside the flow.
    document.addEventListener('storecraft-auth-required', () => {
      prepareGeneration();
    });
    document.querySelectorAll('[data-runtime-retry]').forEach(control => control.addEventListener('click', (event) => {
      if (lastRuntimeAction === 'generate') root.StoreCraftAI?.generate?.();
      else if (lastRuntimeAction === 'login') handleLogin(event, lastLoginTrigger);
      else handleCreate(event, lastCreateTrigger);
    }));
    document.querySelectorAll('[data-runtime-reload]').forEach(control => control.addEventListener('click', () => root.location.reload()));

    document.querySelectorAll('#login-btn, [data-auth-action="login"]').forEach((control) => {
      control.addEventListener('click', (event) => handleLogin(event, control));
    });

    const prewarmForSignedInUser = () => {
      const auth = root.firebase?.auth?.();
      if (!auth) return;
      let unsubscribe = () => {};
      unsubscribe = auth.onAuthStateChanged((user) => {
        unsubscribe();
        if (!user) return;
        const warm = () => ensureAiRuntime({ silent: true }).catch(() => {});
        if ('requestIdleCallback' in root) root.requestIdleCallback(warm, { timeout: 4000 });
        else root.setTimeout(warm, 2500);
      });
    };

    if (root.firebase?.auth) prewarmForSignedInUser();
    else root.addEventListener('firebase-auth-ready', prewarmForSignedInUser, { once: true });

    const idleLoadAuth = () => ensureAuthRuntime({ silent: true }).catch(() => {});
    if ('requestIdleCallback' in root) root.requestIdleCallback(idleLoadAuth, { timeout: 4000 });
    else root.setTimeout(idleLoadAuth, 2500);
  }

  function setupNavigation() {
    const toggle = document.getElementById('landing-nav-toggle');
    const nav = document.getElementById('landing-navigation');
    if (!toggle || !nav) return;

    const header = toggle.closest('.header');
    if (header) {
      const syncHeaderHeight = () => {
        document.documentElement.style.setProperty('--landing-header-height', `${Math.ceil(header.getBoundingClientRect().height)}px`);
      };
      syncHeaderHeight();
      if (root.ResizeObserver) new root.ResizeObserver(syncHeaderHeight).observe(header);
      else root.addEventListener('resize', syncHeaderHeight, { passive: true });
    }

    const close = (restoreFocus) => {
      toggle.setAttribute('aria-expanded', 'false');
      nav.classList.remove('is-open');
      // Restore the header's base layer so the consent prompt overlays it
      // again once the transient navigation panel is gone.
      if (header) header.style.zIndex = '';
      if (restoreFocus) toggle.focus();
    };
    const open = () => {
      toggle.setAttribute('aria-expanded', 'true');
      nav.classList.add('is-open');
      // The open panel must sit above the consent prompt on short screens;
      // the header's stacking context otherwise caps it below the banner.
      if (header) header.style.zIndex = '10060';
      nav.querySelector('a')?.focus();
    };

    toggle.addEventListener('click', () => {
      if (toggle.getAttribute('aria-expanded') === 'true') close(false);
      else open();
    });
    nav.addEventListener('click', (event) => {
      if (root.getComputedStyle(toggle).display === 'none') return;
      // Anchors navigate or scroll; buttons (for example the labeled login)
      // open overlays, so the panel closes without stealing their focus.
      if (event.target.closest('a')) close(true);
      else if (event.target.closest('button')) close(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true') return;
      // An open modal layer owns Escape first; closing the nav underneath it
      // would hide the button that must receive the restored focus. Panels
      // hidden via the attribute count as closed too: modal-helpers stamps
      // aria-modal on every dialog, including the collapsed help panel.
      if (document.querySelector('[aria-modal="true"]:not(.hidden):not([hidden]):not([aria-hidden="true"]), dialog[open]')) return;
      close(true);
    });
    document.addEventListener('click', (event) => {
      if (toggle.getAttribute('aria-expanded') !== 'true') return;
      if (!nav.contains(event.target) && !toggle.contains(event.target)) close(false);
    });
  }

  function setupProofTabs() {
    const tabs = [...document.querySelectorAll('[data-proof-tab]')];
    const panels = [...document.querySelectorAll('[data-proof-panel]')];
    if (!tabs.length || !panels.length) return;

    const activate = (tab, moveFocus) => {
      const value = tab.dataset.proofTab;
      tabs.forEach((candidate) => {
        const selected = candidate === tab;
        candidate.setAttribute('aria-selected', String(selected));
        candidate.tabIndex = selected ? 0 : -1;
      });
      panels.forEach((panel) => {
        panel.hidden = panel.dataset.proofPanel !== value;
      });
      if (moveFocus) tab.focus();
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab, false));
      tab.addEventListener('keydown', (event) => {
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        if (event.key === 'Home') nextIndex = 0;
        if (event.key === 'End') nextIndex = tabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        activate(tabs[nextIndex], true);
      });
    });
    activate(tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0], false);
  }

  function setupHelpLauncher() {
    const help = document.getElementById('landing-help');
    const panel = document.getElementById('landing-help-panel');
    const toggle = help?.querySelector('.landing-help-toggle');
    if (!help || !panel || !toggle) return;
    try {
      if (root.sessionStorage.getItem(HELP_DISMISSED_KEY) === '1') return;
    } catch (_) {
      // Continue without persistence.
    }

    const open = () => {
      panel.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      document.body.classList.add('landing-help-open');
      panel.querySelector('[data-help-close]')?.focus();
    };
    const close = (restoreFocus) => {
      panel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('landing-help-open');
      if (restoreFocus) toggle.focus();
    };
    const dismiss = () => {
      try { root.sessionStorage.setItem(HELP_DISMISSED_KEY, '1'); } catch (_) { /* no-op */ }
      if (help.contains(document.activeElement)) {
        document.getElementById('main-content')?.focus({ preventScroll: true });
      }
      panel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('landing-help-open');
      help.hidden = true;
    };

    root.setTimeout(() => { help.hidden = false; }, 5000);
    toggle.addEventListener('click', () => {
      if (toggle.getAttribute('aria-expanded') === 'true') close(false);
      else open();
    });
    help.querySelector('[data-help-close]')?.addEventListener('click', () => close(true));
    help.querySelector('[data-help-dismiss]')?.addEventListener('click', dismiss);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) close(true);
    });
    document.addEventListener('click', (event) => {
      if (panel.hidden || help.contains(event.target)) return;
      close(false);
    });
  }

  function setupConsentDisclosure() {
    const banner = document.getElementById('landing-consent');
    const toggle = banner?.querySelector('[data-consent-disclosure]');
    if (!banner || !toggle) return;
    toggle.addEventListener('click', () => {
      const open = banner.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  function init() {
    setupNavigation();
    setupProofTabs();
    setupCreationFlow();
    setupHelpLauncher();
    setupConsentDisclosure();
  }

  root.LandingRuntime = Object.freeze({
    ensureAuthRuntime,
    ensureFirestoreRuntime,
    ensureAiRuntime,
    prepareGeneration,
    handleCreate,
    handleLogin
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window);
