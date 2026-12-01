// Authentication functionality for MiniTiendAI
// Handles user registration, login, and account management

// Global variables
let currentUser = null;
window.currentUser = null;
let authInitialized = false;
let authRedirectResultChecked = false;
let authStateObserverInitialized = false;
let authEventListenersInitialized = false;
let googleAuthRequestPending = false;
const legalModalTimers = new Map();
const legalModalIds = new Set(['terms-modal', 'privacy-modal', 'cookies-modal', 'security-modal']);
const landingAuthPaths = new Set(['/', '/index.html', '/en', '/en/', '/pt', '/pt/']);

function isLandingAuthPath(pathname) {
  return landingAuthPaths.has(pathname);
}

// Dashboard routing lives on app.minitiendai.com (js/app-routing.js). Off the
// marketing origin — localhost, preview deployments — every helper degrades
// to the historical relative redirect.
function routeToDashboard() {
  if (typeof window.MiniTiendAIAppRouting?.goToDashboard === 'function') {
    window.MiniTiendAIAppRouting.goToDashboard();
  } else {
    window.location.href = '/dashboard.html';
  }
}

function routeToAdminDashboard() {
  // Ride the same session handoff as merchants: the app dashboard reads the
  // admin claim after the ticket redeem and forwards to admin-dashboard.html
  // on the app origin. A direct URL here would land signed-out because the
  // Firebase session does not exist on the app origin yet.
  routeToDashboard();
}

function routeToMarketingHome() {
  window.location.href = window.MiniTiendAIAppRouting?.marketingHomeUrl?.() || '/index.html';
}

function getLandingIntentLocale() {
  const path = window.location.pathname.replace(/\/{2,}/g, '/');
  if (path === '/en' || path === '/en/') return 'en';
  if (path === '/pt' || path === '/pt/') return 'pt';

  const documentLocale = String(document.documentElement.lang || '').toLowerCase();
  if (documentLocale.startsWith('en')) return 'en';
  if (documentLocale.startsWith('pt')) return 'pt';
  return 'es';
}

const AUTH_COPY = Object.freeze({
  es: Object.freeze({
    'auth-login-title': 'Te damos la bienvenida',
    'auth-register-title': 'Crea tu cuenta gratis',
    'auth-login-subtitle': 'Accede para seguir administrando tu negocio',
    'auth-register-subtitle': 'Empieza con una base editable • Sin tarjeta requerida',
    'auth-register-button': 'Crear mi cuenta gratis',
    'auth-sign-in': 'Iniciar sesión',
    processing: 'Procesando…',
    initError: 'No pudimos iniciar el acceso seguro. Recarga la página.',
    userError: 'No pudimos procesar tu cuenta. Inténtalo de nuevo.',
    required: 'Por favor completa todos los campos.',
    passwordLength: 'La contraseña debe tener al menos 8 caracteres.',
    termsRequired: 'Debes aceptar los términos y condiciones.',
    qaEmailBlocked: 'Las cuentas de prueba (correo @minitiendai.test) no pueden usarse en producción.',
    accountCreated: '¡Cuenta creada! Te enviamos un correo de verificación. Redirigiendo…',
    welcomeRedirect: '¡Te damos la bienvenida! Redirigiendo…',
    registerError: 'No pudimos crear la cuenta.',
    signupRateLimited: 'Recibimos demasiadas solicitudes desde esta conexión. Espera unos minutos e inténtalo de nuevo, o continúa con Google.',
    emailInUse: 'Este correo electrónico ya está registrado.',
    accountExists: 'Ya tienes una cuenta con este correo. Inicia sesión para continuar.',
    weakPassword: 'La contraseña es demasiado débil.',
    invalidEmail: 'El correo electrónico no es válido.',
    emailFirst: 'Ingresa tu correo electrónico primero.',
    resetSent: 'Si existe una cuenta con ese correo, recibirás instrucciones para restablecer tu contraseña.',
    resetError: 'No pudimos enviar el correo de recuperación. Inténtalo de nuevo.',
    loginSuccess: '¡Inicio de sesión exitoso! Redirigiendo…',
    loginError: 'No pudimos iniciar sesión.',
    invalidCredentials: 'Correo o contraseña incorrectos.',
    tooMany: 'Demasiados intentos fallidos. Inténtalo más tarde.',
    googleConnecting: 'Conectando con Google…',
    'auth-google-button': 'Continuar con Google',
    googleRetry: 'Reintentar con Google',
    popupClosed: 'Cerraste la ventana de Google. Puedes volver a intentarlo.',
    googleSuccess: '¡Inicio de sesión con Google exitoso!',
    popupProblem: 'La ventana de Google se cerró o fue bloqueada. Permite las ventanas emergentes e inténtalo de nuevo.',
    unauthorizedDomain: 'Este dominio no está autorizado para iniciar sesión. Contacta al equipo de soporte.',
    networkError: 'Error de conexión. Verifica tu internet e inténtalo de nuevo.',
    differentCredential: 'Ya existe una cuenta con este correo usando otro método de inicio de sesión.',
    internalError: 'El servicio de acceso tuvo un problema. Inténtalo de nuevo en unos momentos.',
    userDisabled: 'Esta cuenta fue deshabilitada. Contacta al equipo de soporte.',
    operationNotAllowed: 'Este método de inicio de sesión no está disponible. Usa otra opción o contacta al equipo de soporte.',
    googleUnavailable: 'No pudimos preparar el acceso con Google. Puedes iniciar sesión con tu correo o intentarlo en otro momento.',
    googleError: 'No pudimos iniciar sesión con Google. Inténtalo de nuevo.'
  }),
  en: Object.freeze({
    'auth-login-title': 'Welcome back',
    'auth-register-title': 'Create your free account',
    'auth-login-subtitle': 'Sign in to keep managing your business',
    'auth-register-subtitle': 'Start with an editable foundation • No card required',
    'auth-register-button': 'Create my free account',
    'auth-sign-in': 'Sign in',
    processing: 'Processing…',
    initError: 'We could not start secure access. Reload the page.',
    userError: 'We could not process your account. Please try again.',
    required: 'Please complete all fields.',
    passwordLength: 'Your password must be at least 8 characters.',
    termsRequired: 'You must accept the terms and conditions.',
    qaEmailBlocked: 'Test accounts (@minitiendai.test email) cannot be used in production.',
    accountCreated: 'Account created! We sent a verification email. Redirecting…',
    welcomeRedirect: 'Welcome! Redirecting…',
    registerError: 'We could not create your account.',
    signupRateLimited: 'We received too many requests from this connection. Wait a few minutes and try again, or continue with Google.',
    emailInUse: 'This email address is already registered.',
    accountExists: 'You already have an account with this email. Sign in to continue.',
    weakPassword: 'The password is too weak.',
    invalidEmail: 'The email address is not valid.',
    emailFirst: 'Enter your email address first.',
    resetSent: 'If an account exists for that email, you will receive password reset instructions.',
    resetError: 'We could not send the recovery email. Please try again.',
    loginSuccess: 'Signed in successfully! Redirecting…',
    loginError: 'We could not sign you in.',
    invalidCredentials: 'Incorrect email or password.',
    tooMany: 'Too many failed attempts. Please try again later.',
    googleConnecting: 'Connecting to Google…',
    'auth-google-button': 'Continue with Google',
    googleRetry: 'Try Google again',
    popupClosed: 'You closed the Google window. You can try again.',
    googleSuccess: 'Signed in with Google successfully!',
    popupProblem: 'The Google window was closed or blocked. Allow pop-ups and try again.',
    unauthorizedDomain: 'This domain is not authorized for sign-in. Contact support.',
    networkError: 'Connection error. Check your internet connection and try again.',
    differentCredential: 'An account already exists for this email using another sign-in method.',
    internalError: 'The sign-in service had a problem. Please try again in a moment.',
    userDisabled: 'This account has been disabled. Contact support.',
    operationNotAllowed: 'This sign-in method is unavailable. Use another option or contact support.',
    googleUnavailable: 'Google sign-in is not ready right now. Use email/password or try again shortly.',
    googleError: 'We could not sign you in with Google. Please try again.'
  }),
  pt: Object.freeze({
    'auth-login-title': 'Boas-vindas de volta',
    'auth-register-title': 'Crie sua conta grátis',
    'auth-login-subtitle': 'Entre para continuar administrando seu negócio',
    'auth-register-subtitle': 'Comece com uma base editável • Sem cartão',
    'auth-register-button': 'Criar minha conta grátis',
    'auth-sign-in': 'Entrar',
    processing: 'Processando…',
    initError: 'Não foi possível iniciar o acesso seguro. Recarregue a página.',
    userError: 'Não foi possível processar sua conta. Tente novamente.',
    required: 'Preencha todos os campos.',
    passwordLength: 'A senha deve ter pelo menos 8 caracteres.',
    termsRequired: 'Você precisa aceitar os termos e condições.',
    qaEmailBlocked: 'Contas de teste (e-mail @minitiendai.test) não podem ser usadas em produção.',
    accountCreated: 'Conta criada! Enviamos um e-mail de verificação. Redirecionando…',
    welcomeRedirect: 'Boas-vindas! Redirecionando…',
    registerError: 'Não foi possível criar sua conta.',
    signupRateLimited: 'Recebemos muitas solicitações desta conexão. Aguarde alguns minutos e tente novamente, ou continue com o Google.',
    emailInUse: 'Este e-mail já está cadastrado.',
    accountExists: 'Você já tem uma conta com este e-mail. Entre para continuar.',
    weakPassword: 'A senha é muito fraca.',
    invalidEmail: 'O e-mail não é válido.',
    emailFirst: 'Digite seu e-mail primeiro.',
    resetSent: 'Se houver uma conta com esse e-mail, você receberá instruções para redefinir a senha.',
    resetError: 'Não foi possível enviar o e-mail de recuperação. Tente novamente.',
    loginSuccess: 'Login concluído! Redirecionando…',
    loginError: 'Não foi possível entrar.',
    invalidCredentials: 'E-mail ou senha incorretos.',
    tooMany: 'Muitas tentativas sem sucesso. Tente novamente mais tarde.',
    googleConnecting: 'Conectando ao Google…',
    'auth-google-button': 'Continuar com Google',
    googleRetry: 'Tentar com Google novamente',
    popupClosed: 'Você fechou a janela do Google. Pode tentar novamente.',
    googleSuccess: 'Login com Google concluído!',
    popupProblem: 'A janela do Google foi fechada ou bloqueada. Permita pop-ups e tente novamente.',
    unauthorizedDomain: 'Este domínio não está autorizado para login. Entre em contato com o suporte.',
    networkError: 'Erro de conexão. Verifique sua internet e tente novamente.',
    differentCredential: 'Já existe uma conta para este e-mail usando outro método de login.',
    internalError: 'O serviço de acesso teve um problema. Tente novamente em alguns instantes.',
    userDisabled: 'Esta conta foi desativada. Entre em contato com o suporte.',
    operationNotAllowed: 'Este método de login não está disponível. Use outra opção ou entre em contato com o suporte.',
    googleUnavailable: 'O acesso via Google não está disponível no momento. Use o e-mail/senha ou tente novamente em alguns instantes.',
    googleError: 'Não foi possível entrar com o Google. Tente novamente.'
  })
});

function authText(key) {
  const locale = getLandingIntentLocale();
  return AUTH_COPY[locale]?.[key] || AUTH_COPY.es[key] || key;
}

function translatedAuthText(key) {
  const translated = window.I18N && typeof window.I18N.t === 'function' ? window.I18N.t(key) : null;
  return translated && translated !== key ? translated : authText(key);
}

window.getAuthText = authText;

function resolveGoogleAuthFallbackMessage(reason) {
  switch (reason) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return authText('popupClosed');
    case 'auth/popup-blocked':
      return authText('popupProblem');
    case 'auth/operation-not-allowed':
      return authText('operationNotAllowed');
    case 'auth/unauthorized-domain':
      return authText('unauthorizedDomain');
    case 'auth/network-request-failed':
      return authText('networkError');
    case 'auth/account-exists-with-different-credential':
      return authText('differentCredential');
    case 'auth/user-disabled':
      return authText('userDisabled');
    case 'runtime-error':
    case 'runtime-not-ready':
      return authText('googleUnavailable');
    default:
      return authText('googleError');
  }
}

function setGoogleAuthUIState(state = 'ready', reason = null) {
  const normalized = googleAuthRequestPending || state === 'loading' ? 'loading'
    : state === 'unavailable' ? 'unavailable'
      : state === 'retryable' ? 'retryable' : 'ready';
  const buttons = document.querySelectorAll('.google-login-btn');
  if (!buttons.length) return;

  buttons.forEach((button) => {
    const label = button.querySelector('[data-auth-label]');
    const fallback = button.closest('form')?.querySelector('[data-auth-google-fallback]');
    const isLoading = normalized === 'loading';
    const isUnavailable = normalized === 'unavailable';
    const isRetryable = normalized === 'retryable';

    button.disabled = isLoading;
    button.dataset.googleAuthState = normalized;
    button.classList.toggle('is-loading', isLoading);
    button.classList.toggle('is-unavailable', isUnavailable);
    button.classList.toggle('is-retryable', isRetryable);
    button.setAttribute('aria-busy', String(isLoading));
    button.setAttribute('aria-disabled', String(button.disabled));

    if (label) {
      label.textContent = isLoading ? authText('googleConnecting')
        : isRetryable ? authText('googleRetry') : translatedAuthText('auth-google-button');
    }

    if (fallback) {
      if (isUnavailable || isRetryable) {
        const message = resolveGoogleAuthFallbackMessage(reason);
        fallback.textContent = message || authText('googleUnavailable');
        fallback.hidden = false;
      } else {
        fallback.hidden = true;
        fallback.textContent = '';
      }
    }
  });
}

function normalizeIntentStoreType(value) {
  return value === 'store' || value === 'menu' ? value : null;
}

function preserveLandingPostAuthIntent(trigger) {
  const candidate = trigger?.currentTarget || trigger || document.activeElement;
  let intent;

  try {
    const rawIntent = sessionStorage.getItem('postAuthIntent');
    intent = rawIntent ? JSON.parse(rawIntent) : null;
  } catch (_) {
    intent = null;
  }

  const requestedIntent = candidate?.dataset?.postAuthIntent;
  if (!Number.isFinite(intent?.createdAt) || Date.now() < intent.createdAt || Date.now() - intent.createdAt >= 10 * 60 * 1000) intent = null;
  const ctaName = candidate?.dataset?.ctaName;
  const isUnifiedAICta = candidate?.id === 'ai-create-store-btn'
    || requestedIntent === 'open-ai-assistant'
    || ctaName === 'create_with_ai';
  if (intent?.type !== 'open-ai-assistant' && !isUnifiedAICta) return null;

  const storeType = normalizeIntentStoreType(candidate?.dataset?.storeType)
    || normalizeIntentStoreType(intent?.storeType)
    || normalizeIntentStoreType(window.aiGenerationData?.storeType);
  const nextIntent = {
    ...(intent?.type === 'open-ai-assistant' ? intent : {}),
    type: 'open-ai-assistant',
    createdAt: isUnifiedAICta ? Date.now() : (intent.createdAt || Date.now()),
    locale: getLandingIntentLocale()
  };

  if (storeType) nextIntent.storeType = storeType;
  else delete nextIntent.storeType;

  try {
    sessionStorage.setItem('postAuthIntent', JSON.stringify(nextIntent));
  } catch (_) {
    return null;
  }
  return nextIntent;
}

function trackLandingAuthEvent(eventName, parameters) {
  if (!isLandingAuthPath(window.location.pathname)) return false;
  if (typeof window.trackLandingEvent !== 'function') return false;
  return window.trackLandingEvent(eventName, {
    ...parameters,
    locale: getLandingIntentLocale()
  });
}

function ensureAuthFirestore() {
  if (window.db && typeof window.firebase?.firestore === 'function') return Promise.resolve(window.db);
  if (typeof window.LandingRuntime?.ensureFirestoreRuntime === 'function') {
    return window.LandingRuntime.ensureFirestoreRuntime({ silent: true });
  }
  return Promise.reject(new Error('Firestore is unavailable'));
}

// Initialize authentication
function initializeAuth() {
  if (authInitialized) return true;
  if (typeof window.firebase?.auth !== 'function' || !window.firebase.apps?.length) return false;

  try {
    if (!authRedirectResultChecked) {
      const redirectResult = firebase.auth().getRedirectResult();
      authRedirectResultChecked = true;
      redirectResult.then(async (result) => {
        if (result && result.user) {
          const user = result.user;
          await ensureAuthFirestore();
          firebase.firestore().collection('users').doc(user.uid).get().then((doc) => {
            if (!doc.exists) {
              createUserDocument(user);
            }
            routeToDashboard();
          });
        }
      }).catch((error) => {
        if (error.code !== 'auth/credential-already-in-use') {
          console.warn('[auth] Redirect result error:', error.code);
        }
      });
    }

    // BUG-D FIX: Only set up redirecting auth listener on login/landing pages.
    // Dashboard has its own auth listener in dashboard.js that handles initialization.
    const isDashboardPage = window.location.pathname.includes('dashboard.html');
    if (!authStateObserverInitialized) {
      firebase.auth().onAuthStateChanged(async (user) => {
        currentUser = user;
        window.currentUser = user;

        // Cross-origin logout relay: the app origin already signed out and
        // bounced through ?signout=1. This origin's session is the one still
        // alive — clear it instead of routing the "signed-in" visitor
        // straight back into a fresh dashboard ticket. One-shot on the first
        // callback; the observer re-fires signed-out afterwards.
        if (window.MiniTiendAIAppRouting?.consumeSignoutRelay?.() && user) {
          try {
            await firebase.auth().signOut();
          } catch (_) { /* already signed out */ }
          return;
        }

        // Skip redirect logic on dashboard pages — dashboard.js handles its own auth state
        if (isDashboardPage) return;

        if (user) {
          handleAuthenticatedUser(user);
        } else {
          handleSignedOutUser();
        }
      });
      authStateObserverInitialized = true;
    }

    // Set up event listeners
    if (!authEventListenersInitialized) {
      setupAuthEventListeners();
      authEventListenersInitialized = true;
    }

    authInitialized = true;
    setGoogleAuthUIState('ready');
    return true;
  } catch (error) {
    console.error('Error initializing authentication:', error);
    if (!isLandingAuthPath(window.location.pathname)) {
      showNotification(authText('initError'), 'error');
    }
    setGoogleAuthUIState('unavailable', 'runtime-error');
    return false;
  }
}

// Handle authenticated user
async function handleAuthenticatedUser(user) {
  try {
    await ensureAuthFirestore();
    // Check if user exists in Firestore
    const userDoc = await firebase.firestore()
      .collection('users')
      .doc(user.uid)
      .get();

    if (!userDoc.exists) {
      // Create new user document
      await createUserDocument(user);
    }
    // Admin status is managed server-side only (Firestore Console / admin-dashboard).

    // Redirect hint — actual admin page access must be enforced by Firestore security rules.
    const userData = userDoc.exists ? userDoc.data() : {};
    const idTokenResult = await user.getIdTokenResult();
    const isAdmin = idTokenResult.claims.admin === true;
    if (isAdmin) {
      if (isLandingAuthPath(window.location.pathname)) {
        routeToAdminDashboard();
        return;
      }
      if (window.location.pathname === '/admin-dashboard.html') {
        return;
      }
    }

    // Redirect to dashboard if on landing page
    const currentPath = window.location.pathname;
    if (isLandingAuthPath(currentPath) || currentPath.endsWith('/index.html')) {
      routeToDashboard();
    }
  } catch (error) {
    console.error('Error handling authenticated user:', error);
    showNotification(authText('userError'), 'error');
  }
}

// Handle signed out user
function handleSignedOutUser() {
  // Signed-out visitors belong on the marketing site — the app origin has no
  // standalone sign-in surface.
  if (window.location.pathname === '/dashboard.html' || window.location.pathname === '/admin-dashboard.html') {
    routeToMarketingHome();
  }
}

// Setup event listeners
function setupAuthEventListeners() {
  const listenerBindings = [];
  const bind = (target, type, listener, options) => {
    if (!target) return;
    const binding = { target, type, listener, options };
    listenerBindings.push(binding);
    target.addEventListener(type, listener, options);
  };

  try {
  const isDashboardPage = window.location.pathname.includes('dashboard.html');
  const isAuthOwnedModal = modal => Boolean(modal) && (
    !isDashboardPage ||
    legalModalIds.has(modal.id) ||
    modal.id === 'terms-acceptance-modal'
  );
  // Registration form
  const registerForm = document.getElementById('register-form');
  if (registerForm) {
    bind(registerForm, 'submit', handleRegister);
  }

  // Login form
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    bind(loginForm, 'submit', handleLogin);
  }

  // Modal triggers
  const createStoreBtn = document.getElementById('create-store-btn');
  const createMenuBtn = document.getElementById('create-menu-btn');
  const loginBtn = document.getElementById('login-btn');
  const ctaCreateStore = document.getElementById('cta-create-store');

  if (createStoreBtn) {
    bind(createStoreBtn, 'click', showRegisterModal);
  }
  if (createMenuBtn) {
    bind(createMenuBtn, 'click', showRegisterModal);
  }
  if (loginBtn) {
    bind(loginBtn, 'click', showLoginModal);
  }
  if (ctaCreateStore) {
    bind(ctaCreateStore, 'click', showRegisterModal);
  }
  // Modal navigation
  const showRegisterLink = document.getElementById('show-register');
  const showLoginLink = document.getElementById('show-login');

  if (showRegisterLink) {
    bind(showRegisterLink, 'click', (event) => {
      event.preventDefault();
      showRegisterModal(event.currentTarget);
    });
  }
  if (showLoginLink) {
    bind(showLoginLink, 'click', (event) => {
      event.preventDefault();
      showLoginModal(event.currentTarget);
    });
  }

  // Terms and Privacy links
  const showTermsLink = document.getElementById('show-terms');
  const showPrivacyLink = document.getElementById('show-privacy');

  if (showTermsLink) {
    bind(showTermsLink, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showTermsModal();
    });
  }
  if (showPrivacyLink) {
    bind(showPrivacyLink, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showPrivacyModal();
    });
  }

  // Footer legal links
  const showCookiesFooter = document.getElementById('show-cookies-footer');
  const showSecurityFooter = document.getElementById('show-security-footer');
  // Terms and Privacy footer links now navigate to /terms.html and /privacy.html (for Google OAuth verification)
  if (showCookiesFooter) {
    bind(showCookiesFooter, 'click', showCookiesModal);
  }
  if (showSecurityFooter) {
    bind(showSecurityFooter, 'click', showSecurityModal);
  }

  // Terms acceptance
  const acceptTermsBtn = document.getElementById('accept-terms-btn');
  const acceptPrivacyBtn = document.getElementById('accept-privacy-btn');

  if (acceptTermsBtn) {
    bind(acceptTermsBtn, 'click', acceptTerms);
  }
  if (acceptPrivacyBtn) {
    bind(acceptPrivacyBtn, 'click', acceptPrivacy);
  }

  // Cookies and Security acceptance
  const acceptCookiesBtn = document.getElementById('accept-cookies-btn');
  const acceptSecurityBtn = document.getElementById('accept-security-btn');

  if (acceptCookiesBtn) {
    bind(acceptCookiesBtn, 'click', acceptCookies);
  }
  if (acceptSecurityBtn) {
    bind(acceptSecurityBtn, 'click', acceptSecurity);
  }

  // Modal close buttons
  document.querySelectorAll('.close-modal').forEach(btn => {
    const owningModal = btn.closest('.modal');
    if (!isAuthOwnedModal(owningModal)) return;
    bind(btn, 'click', (e) => {
      const modal = e.currentTarget.closest('.modal');
      if (modal && legalModalIds.has(modal.id)) {
        closeLegalModal(modal.id);
        return;
      }
      if (modal && typeof window.closeModal === 'function') {
        window.closeModal(modal);
      } else if (typeof window.ModalHelpers?.closeAllModals === 'function') {
        window.ModalHelpers.closeAllModals();
      }
    });
  });

  // Close modals when clicking outside
  document.querySelectorAll('.modal').forEach(modal => {
    if (!isAuthOwnedModal(modal)) return;
    bind(modal, 'click', (e) => {
      if (e.target === modal) {
        // Don't close AI assistant modal if it's open
        if (modal.id === 'ai-assistant-modal' ||
          modal.classList.contains('ai-modal') ||
          modal.hasAttribute('data-ai-modal') ||
          modal.hasAttribute('data-open')) {
          return;
        }
        if (legalModalIds.has(modal.id)) {
          closeLegalModal(modal.id);
        } else if (typeof window.closeModal === 'function') {
          window.closeModal(modal);
        }
      }
    });
  });

  // Terms checkbox
  const acceptTermsCheckbox = document.getElementById('accept-terms');
  if (acceptTermsCheckbox) {
    bind(acceptTermsCheckbox, 'change', handleCheckboxChange);
  }

  // Check initial state
  updateCheckboxFromStorage();

  // Google Login Buttons (delegated for modal re-renders and late bindings)
  bind(document, 'click', (event) => {
    const button = event.target?.closest?.('.google-login-btn');
    if (!button) return;
    const modal = button.closest('#register-modal');
    if (!modal) return;

    if (button.dataset.googleAuthState === 'loading') {
      event.preventDefault();
      return;
    }

    void handleGoogleLogin(event, button);
  });

  // Forgot password
  const forgotPasswordLink = document.getElementById('forgot-password');
  if (forgotPasswordLink) {
    bind(forgotPasswordLink, 'click', handlePasswordReset);
  }
  } catch (error) {
    listenerBindings.reverse().forEach(({ target, type, listener, options }) => {
      try {
        target.removeEventListener(type, listener, options);
      } catch (_) {
        // Best effort: preserve the original initializer failure.
      }
    });
    throw error;
  }
}

// Check authentication state
function checkAuthState() {
  return new Promise((resolve) => {
    const unsubscribe = firebase.auth().onAuthStateChanged((user) => {
      unsubscribe();
      resolve(user);
    });
  });
}

// Reset terms acceptance (for testing)
function resetTermsAcceptance() {
  localStorage.removeItem('minitiendai_terms_accepted');
  localStorage.removeItem('minitiendai_privacy_accepted');
  const checkbox = document.getElementById('accept-terms');
  if (checkbox) checkbox.checked = false;
}

// Update checkbox based on storage state
function updateCheckboxFromStorage() {
  let termsAccepted;
  let privacyAccepted;
  try {
    termsAccepted = localStorage.getItem('minitiendai_terms_accepted') === 'true';
    privacyAccepted = localStorage.getItem('minitiendai_privacy_accepted') === 'true';
  } catch (error) {
    console.warn('[auth] Unable to restore saved consent state:', error?.message || error);
    return;
  }

  const checkbox = document.getElementById('accept-terms');
  if (checkbox && termsAccepted && privacyAccepted) {
    checkbox.checked = true;
  }
}

function resolveAuthModalTrigger(trigger, modal) {
  const candidate = trigger?.currentTarget || trigger;
  if (candidate?.nodeType === 1 && typeof candidate.focus === 'function' && !modal?.contains(candidate)) {
    return candidate;
  }
  const active = document.activeElement;
  return active && active !== document.body && !modal?.contains(active) && typeof active.focus === 'function'
    ? active
    : null;
}

function openAuthModal(mode, trigger, options = {}) {
  const modal = document.getElementById('register-modal');
  if (!modal) return;

  setGoogleAuthUIState('ready');

  const isLogin = mode === 'login';
  const registerForm = document.getElementById('register-form');
  const loginForm = document.getElementById('login-form');
  const title = document.getElementById('auth-modal-title');
  const subtitle = document.getElementById('auth-modal-subtitle');

  modal.classList.remove(isLogin ? 'register-mode' : 'login-mode');
  modal.classList.add(isLogin ? 'login-mode' : 'register-mode');

  if (registerForm) registerForm.classList.toggle('hidden', isLogin);
  if (loginForm) loginForm.classList.toggle('hidden', !isLogin);
  const panel = modal.querySelector('.modal-content');
  if (panel) panel.scrollTop = 0;

  const translate = (key, fallback) => translatedAuthText(key) || fallback;

  if (title) {
    title.textContent = isLogin
      ? translate('auth-login-title', 'Te damos la bienvenida')
      : translate('auth-register-title', 'Crea tu tienda gratis');
  }
  if (subtitle) {
    subtitle.textContent = isLogin
      ? translate('auth-login-subtitle', 'Accede a tu tienda para seguir administrándola')
      : translate('auth-register-subtitle', 'Empieza con una base editable • Sin tarjeta requerida');
  }

  // Callers recovering a returning merchant (email-already-in-use, campaign
  // link) prefill the email and pass an explicit focus target.
  const initialFocus = options.initialFocus || (isLogin ? '#login-email' : '#register-email');
  if (options.replaceFrom && typeof window.replaceModal === 'function') {
    window.replaceModal(options.replaceFrom, modal, { initialFocus });
  } else if (typeof window.openModal === 'function') {
    window.openModal(modal, {
      initialFocus,
      restoreFocus: resolveAuthModalTrigger(trigger, modal)
    });
  } else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.style.display = '';
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    document.body.style.overflow = 'hidden';
    const focusTarget = modal.querySelector(initialFocus);
    if (focusTarget) requestAnimationFrame(() => focusTarget.focus());
  }
}

// Handle manual checkbox change
function handleCheckboxChange(e) {
  const isChecked = e.target.checked;
  if (isChecked) {
    localStorage.setItem('minitiendai_terms_accepted', 'true');
    localStorage.setItem('minitiendai_privacy_accepted', 'true');
  } else {
    localStorage.removeItem('minitiendai_terms_accepted');
    localStorage.removeItem('minitiendai_privacy_accepted');
  }
}

// Show terms acceptance modal
function showTermsAcceptanceModal() {
  const existingModal = document.getElementById('terms-acceptance-modal');
  if (existingModal) {
    if (typeof window.openModal === 'function') window.openModal(existingModal, { initialFocus: '.close-modal' });
    return;
  }
  const modal = document.createElement('div');
  modal.id = 'terms-acceptance-modal';
  modal.className = 'modal hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'terms-acceptance-title');
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('inert', '');
  modal.innerHTML = `
    <div class="modal-content">
      <button type="button" class="close-modal" aria-label="Cerrar diálogo">&times;</button>
      <h2 id="terms-acceptance-title">Bienvenido a MiniTiendAI</h2>
      <div style="text-align: center; padding: 20px;">
        <i class="fas fa-check-circle" style="font-size: 3rem; color: var(--primary-color); margin-bottom: 20px;"></i>
        <p>Para continuar, necesitamos que aceptes nuestros términos y condiciones.</p>
        <div style="margin: 24px 0;">
          <button class="btn btn-primary" data-action="showTermsModal" style="margin: 8px;">
            <i class="fas fa-file-contract"></i>
            Ver Términos
          </button>
          <button class="btn btn-secondary" data-action="showPrivacyModal" style="margin: 8px;">
            <i class="fas fa-shield-alt"></i>
            Ver Privacidad
          </button>
        </div>
        <p style="font-size: 0.9rem; color: var(--text-light);">
          <i class="fas fa-info-circle"></i>
          Revisa los términos vigentes antes de continuar
        </p>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('.close-modal')?.addEventListener('click', () => {
    if (typeof window.closeModal === 'function') window.closeModal(modal);
    else modal.remove();
  });
  if (typeof window.openModal === 'function') window.openModal(modal, { initialFocus: '.close-modal' });
  else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.removeAttribute('inert');
    modal.setAttribute('aria-hidden', 'false');
  }
}

// Show register modal
function showRegisterModal(trigger) {
  preserveLandingPostAuthIntent(trigger);
  openAuthModal('register', trigger);
}

// Show login modal
function showLoginModal(trigger) {
  openAuthModal('login', trigger);
}

function switchLeadToLogin() {
  openAuthModal('login', null, { replaceFrom: 'lead-capture-modal' });
}

// GA4 sign-up funnel (13 sign_up_error vs 14 sign_up): an email that already
// has an account is a returning merchant, not a failure. Move them to the
// login form with the email carried over so the next action is typing the
// password.
const AUTH_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function switchToLoginWithEmail(email, options = {}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const loginEmail = document.getElementById('login-email');
  const canPrefill = Boolean(loginEmail && normalizedEmail && AUTH_EMAIL_PATTERN.test(normalizedEmail));
  if (canPrefill) loginEmail.value = normalizedEmail;
  openAuthModal('login', null, {
    initialFocus: options.focusPassword && canPrefill ? '#login-password' : undefined
  });
}
window.switchToLoginWithEmail = switchToLoginWithEmail;

// Campaign deep link (email CTA): /?mode=login&email=usuario@ejemplo.com
// opens the login tab directly with the email prefilled. The params are
// consumed once and stripped from the URL so a refresh or a shared address
// never re-opens the dialog nor keeps the address in the URL bar.
function applyAuthIntentFromUrl() {
  if (!isLandingAuthPath(window.location.pathname)) return false;
  let params;
  try {
    params = new URLSearchParams(window.location.search);
  } catch (_) {
    return false;
  }
  const mode = String(params.get('mode') || '').toLowerCase();
  const email = String(params.get('email') || '').trim().toLowerCase();
  if (mode !== 'login' || !AUTH_EMAIL_PATTERN.test(email)) return false;
  if (!document.getElementById('register-modal')) return false;
  try {
    if (typeof firebase !== 'undefined' && typeof firebase.auth === 'function' && firebase.auth().currentUser) {
      return false;
    }
  } catch (_) { /* no auth runtime yet — the modal intent still applies */ }
  try {
    // Consume only the auth intent params — campaign attribution (utm_*) and
    // any other query must survive the cleanup.
    params.delete('mode');
    params.delete('email');
    const remaining = params.toString();
    const target = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash || ''}`;
    window.history?.replaceState?.(window.history?.state ?? null, '', target);
  } catch (_) { /* URL cleanup is best-effort */ }
  switchToLoginWithEmail(email, { focusPassword: true });
  return true;
}
window.applyAuthIntentFromUrl = applyAuthIntentFromUrl;

// Show terms modal
function showTermsModal() {
  openTimedLegalModal(
    'terms-modal',
    'accept-terms-btn',
    'Lee los términos primero',
    'Aceptar Términos'
  );
}

// Show privacy modal
function showPrivacyModal() {
  openTimedLegalModal(
    'privacy-modal',
    'accept-privacy-btn',
    'Lee la política primero',
    'Aceptar Política'
  );
}

function showCookiesModal() {
  openTimedLegalModal(
    'cookies-modal',
    'accept-cookies-btn',
    'Lee la política de cookies primero',
    'Aceptar Política de Cookies'
  );
}

function showSecurityModal() {
  openTimedLegalModal(
    'security-modal',
    'accept-security-btn',
    'Lee la política de seguridad primero',
    'Aceptar Política de Seguridad'
  );
}

function openTimedLegalModal(modalId, buttonId, waitingText, readyText) {
  const modal = document.getElementById(modalId);
  const acceptBtn = document.getElementById(buttonId);
  if (!modal) return;

  if (typeof window.openModal === 'function') {
    window.openModal(modal);
  } else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    document.body.style.overflow = 'hidden';
  }

  if (!acceptBtn) return;

  if (legalModalTimers.has(buttonId)) {
    clearInterval(legalModalTimers.get(buttonId));
    legalModalTimers.delete(buttonId);
  }

  let countdown = 5;
  acceptBtn.disabled = true;
  acceptBtn.innerHTML = `<i class="fas fa-clock"></i> ${waitingText} (${countdown}s)`;

  const timer = setInterval(() => {
    countdown--;
    if (countdown > 0) {
      acceptBtn.innerHTML = `<i class="fas fa-clock"></i> ${waitingText} (${countdown}s)`;
    } else {
      acceptBtn.disabled = false;
      acceptBtn.innerHTML = `<i class="fas fa-check"></i> ${readyText}`;
      clearInterval(timer);
      legalModalTimers.delete(buttonId);
    }
  }, 1000);
  legalModalTimers.set(buttonId, timer);
}

function closeLegalModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  if (typeof window.closeModal === 'function') {
    window.closeModal(modal);
    return;
  }
  modal.classList.add('hidden');
  modal.classList.remove('show');
  modal.setAttribute('aria-hidden', 'true');
  if (!document.querySelector('.modal.show')) {
    document.body.classList.remove('modal-open');
    document.body.style.overflow = '';
  }
}

// Accept terms
function acceptTerms() {
  localStorage.setItem('minitiendai_terms_accepted', 'true');
  // Persist to Firestore for legal audit trail
  const user = firebase.auth().currentUser;
  if (user) {
    firebase.firestore().collection('users').doc(user.uid).set({
      termsAcceptedAt: new Date(),
      termsVersion: '1.0'
    }, { merge: true }).catch(err => console.warn('Failed to persist terms acceptance:', err));
  }
  closeLegalModal('terms-modal');
  showNotification('Términos aceptados.', 'success');
  updateCheckboxFromStorage();
}

// Accept privacy
function acceptPrivacy() {
  localStorage.setItem('minitiendai_privacy_accepted', 'true');
  // Persist to Firestore for legal audit trail
  const user = firebase.auth().currentUser;
  if (user) {
    firebase.firestore().collection('users').doc(user.uid).set({
      privacyAcceptedAt: new Date(),
      privacyVersion: '1.0'
    }, { merge: true }).catch(err => console.warn('Failed to persist privacy acceptance:', err));
  }
  showNotification('Política de privacidad aceptada.', 'success');
  closeLegalModal('privacy-modal');
  updateCheckboxFromStorage();
}

function acceptCookies() {
  localStorage.setItem('minitiendai_cookies_accepted', 'true');
  if (typeof window.setAnalyticsConsent === 'function') {
    window.setAnalyticsConsent(true);
  }
  showNotification('Política de cookies aceptada.', 'success');
  closeLegalModal('cookies-modal');
}

function acceptSecurity() {
  localStorage.setItem('minitiendai_security_accepted', 'true');
  showNotification('Política de seguridad aceptada.', 'success');
  closeLegalModal('security-modal');
}

// Dialog lifecycle is provided by modal-helpers.js (loaded before this script).

// Stable, PII-free token for funnel diagnosis (e.g. email-already-in-use).
function signupErrorCode(error) {
  const code = String(error?.code || '')
    .replace(/^auth\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return code || 'unknown';
}

// QA firebreak (js/qa-firebreak.js): reserved `.test` mailboxes may only ride
// a staging Firebase project. Blocking before any Firebase call means QA
// accounts can never be registered against the production project — the exact
// contamination path found by the 2026-11 audit.
function activeFirebaseProjectId() {
  try {
    const apps = (typeof firebase !== 'undefined' && Array.isArray(firebase.apps)) ? firebase.apps : [];
    return apps.length ? String(firebase.app().options.projectId || '') : '';
  } catch (_) {
    return '';
  }
}

function qaFirebreakBlocksEmail(email) {
  const guard = (typeof globalThis !== 'undefined' && globalThis.MiniTiendAIQaFirebreak) || null;
  if (!guard) return false;
  // No initialized app yet → the baked-in default config, which is production.
  return guard.shouldBlockQaEmail(email, activeFirebaseProjectId() || guard.PRODUCTION_FIREBASE_PROJECT);
}

// Handle registration
async function handleRegister(e) {
  e.preventDefault();
  const form = e.target;

  try {
    const email = form.querySelector('#register-email').value;
    const password = form.querySelector('#register-password').value;
    const acceptTerms = form.querySelector('#accept-terms').checked;

    // Validate form
    if (!email || !password) {
      showNotification(authText('required'), 'error');
      trackLandingAuthEvent('sign_up_error', { method: 'email', source: 'landing', error_code: 'missing_fields' });
      return;
    }

    if (password.length < 8) {
      showNotification(authText('passwordLength'), 'error');
      trackLandingAuthEvent('sign_up_error', { method: 'email', source: 'landing', error_code: 'weak_password' });
      return;
    }

    if (!acceptTerms) {
      showNotification(authText('termsRequired'), 'error');
      trackLandingAuthEvent('sign_up_error', { method: 'email', source: 'landing', error_code: 'terms_required' });
      return;
    }

    if (qaFirebreakBlocksEmail(String(email).trim())) {
      showNotification(authText('qaEmailBlocked'), 'error');
      trackLandingAuthEvent('sign_up_error', { method: 'email', source: 'landing', error_code: 'qa_email_forbidden' });
      return;
    }

    trackLandingAuthEvent('sign_up_start', { method: 'email', source: 'landing' });

    // Show loading state
    showLoading(form);

    // Show beautiful loading screen
    if (typeof showSignUpLoading === 'function') {
      showSignUpLoading();
    }

    // Create user account
    const userCredential = await firebase.auth().createUserWithEmailAndPassword(email, password);
    const user = userCredential.user;

    // Send email verification
    try { await user.sendEmailVerification(); } catch (_) { /* non-blocking */ }

    // Create user document
    await createUserDocument(user);
    trackLandingAuthEvent('sign_up', { method: 'email', source: 'landing' });

    // Hide loading and show success
    hideLoading(form);
    showNotification(authText('accountCreated'), 'success');

    // Redirect to dashboard with loading screen
    setTimeout(() => {
      if (typeof window.loadingScreen !== 'undefined') {
        window.loadingScreen.updateMessage(authText('welcomeRedirect'));
      }
      setTimeout(() => {
        routeToDashboard();
      }, 800);
    }, 1200);

  } catch (error) {
    console.error('Registration error:', error);
    hideLoading(form);

    // Hide the loading screen on error
    if (typeof hideLoadingScreen === 'function') {
      hideLoadingScreen();
    }

    let errorMessage = authText('registerError');

    if (error.code === 'auth/email-already-in-use') {
      // Returning merchant: same funnel event as before (sign_up_error with
      // error_code email_already_in_use), but the UX recovers them into the
      // login form instead of a dead-end error.
      trackLandingAuthEvent('sign_up_error', {
        method: 'email',
        source: 'landing',
        error_code: signupErrorCode(error)
      });
      showNotification(authText('accountExists'), 'info');
      // `email` is scoped to the try block; re-read it so the login form can
      // carry the exact address the merchant typed.
      switchToLoginWithEmail(form.querySelector('#register-email')?.value, { focusPassword: true });
      return;
    }

    if (error.code === 'auth/weak-password') {
      errorMessage = authText('weakPassword');
    } else if (error.code === 'auth/invalid-email') {
      errorMessage = authText('invalidEmail');
    } else if (error.code === 'auth/too-many-requests') {
      // Rate-limited signups used to fall into the generic dead-end message;
      // name the situation and the two real ways forward (2026-11 growth
      // sprint): wait, or continue with Google which has its own quota.
      errorMessage = authText('signupRateLimited');
    } else if (error.code === 'auth/network-request-failed') {
      errorMessage = authText('networkError');
    } else if (error.code === 'auth/internal-error') {
      errorMessage = authText('internalError');
    } else if (error.code === 'auth/operation-not-allowed') {
      errorMessage = authText('operationNotAllowed');
    } else if (error.code === 'auth/user-disabled') {
      errorMessage = authText('userDisabled');
    }

    trackLandingAuthEvent('sign_up_error', {
      method: 'email',
      source: 'landing',
      error_code: signupErrorCode(error)
    });

    showNotification(errorMessage, 'error');
  }
}

// Handle password reset
async function handlePasswordReset(e) {
  e.preventDefault();
  const emailInput = document.getElementById('login-email');
  const email = emailInput ? emailInput.value.trim() : '';
  if (!email) {
    showNotification(authText('emailFirst'), 'error');
    if (emailInput) emailInput.focus();
    return;
  }
  try {
    await firebase.auth().sendPasswordResetEmail(email);
    showNotification(authText('resetSent'), 'success');
  } catch (error) {
    // Use the same message regardless of error to avoid leaking user existence
    if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
      showNotification(authText('resetSent'), 'success');
    } else {
      showNotification(authText('resetError'), 'error');
    }
  }
}

// Handle login
async function handleLogin(e) {
  e.preventDefault();
  const form = e.target;

  try {
    const email = form.querySelector('#login-email').value;
    const password = form.querySelector('#login-password').value;

    // Validate form
    if (!email || !password) {
      showNotification(authText('required'), 'error');
      return;
    }

    if (qaFirebreakBlocksEmail(String(email).trim())) {
      showNotification(authText('qaEmailBlocked'), 'error');
      return;
    }

    // Show loading state
    showLoading(form);

    // Show beautiful loading screen
    if (typeof showSignInLoading === 'function') {
      showSignInLoading();
    }

    // Sign in user
    await firebase.auth().signInWithEmailAndPassword(email, password);
    trackLandingAuthEvent('login', { method: 'email', source: 'landing' });

    // Hide loading and show success
    hideLoading(form);
    showNotification(authText('loginSuccess'), 'success');

    // Redirect to dashboard with loading screen
    setTimeout(() => {
      if (typeof window.loadingScreen !== 'undefined') {
        window.loadingScreen.updateMessage(authText('welcomeRedirect'));
      }
      setTimeout(() => {
        routeToDashboard();
      }, 800);
    }, 1000);

  } catch (error) {
    console.error('Login error:', error);
    hideLoading(form);

    // Hide the loading screen on error
    if (typeof hideLoadingScreen === 'function') {
      hideLoadingScreen();
    }

    let errorMessage = authText('loginError');

    if (error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') {
      errorMessage = authText('invalidCredentials');
    } else if (error.code === 'auth/invalid-email') {
      errorMessage = authText('invalidEmail');
    } else if (error.code === 'auth/too-many-requests') {
      errorMessage = authText('tooMany');
    }

    showNotification(errorMessage, 'error');
  }
}

// Handle Google Login
async function handleGoogleLogin(e, buttonOverride) {
  const button = buttonOverride || e?.currentTarget || e?.target || null;
  e?.preventDefault?.();

  if (googleAuthRequestPending || button?.dataset?.googleAuthState === 'loading' || button?.disabled) {
    return;
  }

  googleAuthRequestPending = true;
  setGoogleAuthUIState('loading');
  const isRegistrationAttempt = button?.closest?.('form')?.id === 'register-form';

  try {
    if (isRegistrationAttempt) {
      trackLandingAuthEvent('sign_up_start', { method: 'google', source: 'landing' });
    }

    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    showNotification(authText('googleConnecting'), 'info');

    if (typeof showSignInLoading === 'function') {
      showSignInLoading();
    }

    const userCredential = await firebase.auth().signInWithPopup(provider);

    // Ensure user document exists (Google sign-in may skip the register flow)
    const user = userCredential.user;
    let isNewUser = userCredential.additionalUserInfo?.isNewUser === true;
    if (user) {
      await ensureAuthFirestore();
      const userDoc = await firebase.firestore().collection('users').doc(user.uid).get();
      if (!userDoc.exists) {
        isNewUser = true;
        await createUserDocument(user);
      }
    }

    trackLandingAuthEvent(isNewUser ? 'sign_up' : 'login', {
      method: 'google',
      source: 'landing'
    });

    if (typeof window.ModalHelpers?.closeAllModals === 'function') {
      window.ModalHelpers.closeAllModals();
    }

    if (typeof window.loadingScreen !== 'undefined') {
      window.loadingScreen.updateMessage(authText('welcomeRedirect'));
    }
    showNotification(authText('googleSuccess'), 'success');

    // Redirect — onAuthStateChanged also redirects, but we do it explicitly
    // in case the listener was skipped on this page.
    setTimeout(() => {
      routeToDashboard();
    }, 800);

  } catch (error) {
    googleAuthRequestPending = false;
    console.error('Google Login error:', error.code, error.message);

    if (typeof hideLoadingScreen === 'function') {
      hideLoadingScreen();
    }

    // Google account whose email already exists (e.g. registered earlier with
    // password): recover into the login form with the email carried over.
    if (error.code === 'auth/account-exists-with-different-credential'
      || error.code === 'auth/credential-already-in-use') {
      const existingEmail = String(error.customData?.email || error.email || '').trim().toLowerCase();
      if (existingEmail && AUTH_EMAIL_PATTERN.test(existingEmail)) {
        showNotification(authText('accountExists'), 'info');
        switchToLoginWithEmail(existingEmail, { focusPassword: true });
        setGoogleAuthUIState('ready');
        if (isRegistrationAttempt) {
          trackLandingAuthEvent('sign_up_error', {
            method: 'google',
            source: 'landing',
            error_code: signupErrorCode(error)
          });
        }
        return;
      }
    }

    let errorMessage;

    switch (error.code) {
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        errorMessage = authText('popupClosed');
        break;
      case 'auth/popup-blocked':
        errorMessage = authText('popupProblem');
        break;
      case 'auth/unauthorized-domain':
        errorMessage = authText('unauthorizedDomain');
        break;
      case 'auth/network-request-failed':
        errorMessage = authText('networkError');
        break;
      case 'auth/account-exists-with-different-credential':
        errorMessage = authText('differentCredential');
        break;
      case 'auth/internal-error':
        errorMessage = authText('internalError');
        break;
      case 'auth/user-disabled':
        errorMessage = authText('userDisabled');
        break;
      case 'auth/operation-not-allowed':
        errorMessage = authText('operationNotAllowed');
        break;
      default:
        errorMessage = authText('googleError');
        break;
    }

    showNotification(errorMessage, 'error');
    const configurationErrors = new Set(['auth/unauthorized-domain', 'auth/operation-not-allowed']);
    setGoogleAuthUIState(configurationErrors.has(error.code) ? 'unavailable' : 'retryable', error.code);
    if (isRegistrationAttempt) {
      trackLandingAuthEvent('sign_up_error', {
        method: 'google',
        source: 'landing',
        error_code: signupErrorCode(error)
      });
    }
  }
}

// Create user document
// Default user document shape — single source of truth for new-user defaults.
// Admin status is managed server-side; never derive it client-side.
function buildDefaultUserDoc(user) {
  return {
    email: user.email,
    uid: user.uid,
    createdAt: new Date(),
    updatedAt: new Date(),
    subscriptionStatus: 'free',
    isSuperAdmin: false,
    aiFeatureUsed: false,
    aiGenerationCount: 0,
    storesCreated: 0,
    storeCount: 0,
    storeType: null,
    termsAcceptedAt: localStorage.getItem('minitiendai_terms_accepted') === 'true' ? new Date() : null,
    privacyAcceptedAt: localStorage.getItem('minitiendai_privacy_accepted') === 'true' ? new Date() : null
  };
}
window.buildDefaultUserDoc = buildDefaultUserDoc;

async function createUserDocument(user) {
  try {
    await ensureAuthFirestore();
    const userData = buildDefaultUserDoc(user);

    await firebase.firestore()
      .collection('users')
      .doc(user.uid)
      .set(userData);
    // Send email notification to admin (non-blocking)
    sendNewUserNotification(user.email, user.uid).catch(err => {
      console.warn('Failed to send new user notification:', err);
    });

  } catch (error) {
    console.error('Error creating user document:', error);
    throw error;
  }
}

// Send email notification for new user registration
async function sendNewUserNotification(email, uid) {
  try {
    const currentUser = firebase.auth().currentUser;
    if (!currentUser) {
      console.warn('Skipping new user notification — no authenticated user');
      return;
    }
    const idToken = await currentUser.getIdToken();
    const response = await fetch('/api/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'Authorization': `Bearer ${idToken}`
      },
      body: JSON.stringify({
        type: 'new_user',
        data: {
          email: email,
          uid: uid,
          createdAt: new Date().toISOString()
        }
      })
    });

    if (!response.ok) {
      console.warn('New user notification API returned non-OK status');
    }
  } catch (error) {
    // Don't throw - we don't want to interrupt user registration
    console.warn('Error sending new user notification:', error);
  }
}

// Free accounts can create any two active businesses, regardless of type.
async function canCreateStore(userId, storeType = 'store') {
  try {
    const requestedType = storeType === 'menu' ? 'menu' : 'store';
    const userDoc = await firebase.firestore()
      .collection('users')
      .doc(userId)
      .get();

    if (userDoc.exists) {
      // Check admin status via custom claims (tamper-proof) instead of client-writable fields
      const currentUser = firebase.auth().currentUser;
      if (currentUser) {
        const idTokenResult = await currentUser.getIdTokenResult();
        if (idTokenResult.claims.admin === true) {
          return { canCreate: true, reason: 'super_admin' };
        }
      }

      const userData = userDoc.data();
      // hasMultipleStores is a premium flag — still read from Firestore
      // (now protected by security rules from self-write)
      if (userData.hasMultipleStores === true) {
        return { canCreate: true, reason: 'paid' };
      }
    }

    // Check existing stores count and types
    const storesSnapshot = await firebase.firestore()
      .collection('stores')
      .where('userId', '==', userId)
      .get();

    const existingStores = storesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    const lifecycle = window.MiniTiendAIStoreLifecycle;
    const activeStores = existingStores.filter(store => lifecycle
      ? lifecycle.isStoreActive(store)
      : store.lifecycleStatus === undefined || store.lifecycleStatus === 'active');
    const activeStoreCount = activeStores.length;

    // Lifetime counters do not consume active business slots.
    if (activeStoreCount === 0) {
      return { canCreate: true, reason: 'first_store', storeType: requestedType, activeStoreCount };
    }

    // Check if user has reached the limit of 2 stores
    if (activeStoreCount >= 2) {
      return { canCreate: false, reason: 'limit_reached', activeStoreCount, message: 'Ya tienes 2 negocios activos. Archiva uno para liberar un espacio.' };
    }

    // The second business may use the same type as the first.
    return { canCreate: true, reason: 'second_store', storeType: requestedType, activeStoreCount };
  } catch (error) {
    console.error('Error checking store creation permission:', error);
    return { canCreate: false, reason: 'error' };
  }
}

// Create default store (now supports store type: 'store' or 'menu')
async function createDefaultStore(userId, email, type = 'store') {
  try {
    // Check if user can create a store
    const permission = await canCreateStore(userId, type);
    if (!permission.canCreate) {
      if (permission.reason === 'limit_reached') {
        throw new Error(permission.message || 'Ya tienes el máximo de tiendas permitidas.');
      }
      if (permission.reason === 'error') {
        // A transient read failure is not a permission verdict — saying
        // "no permission" made merchants believe their plan forbade stores
        // (2026-11 state audit).
        throw new Error('No pudimos verificar tu plan ahora mismo. Revisa tu conexión e inténtalo de nuevo.');
      }
      throw new Error('No tienes permiso para crear una tienda.');
    }

    const defaultName = type === 'menu' ? 'Mi Menú Digital' : 'Mi Tienda';
    const defaultDescription = type === 'menu'
      ? 'Menú digital para restaurante'
      : 'Descripción de mi tienda';
    const defaultIndustry = type === 'menu' ? 'Gastronomía' : 'Comercio';

    const defaultStore = {
      userId: userId,
      name: defaultName,
      description: defaultDescription,
      email: email,
      phone: '',
      address: '',
      theme: 'red',
      industry: defaultIndustry,
      keywords: '',
      hours: '',
      instagram: '',
      facebook: '',
      tiktok: '',
      twitter: '',
      youtube: '',
      linkedin: '',
      storeType: type, // 'store' or 'menu'
      isAIGenerated: false, // Track if store was AI-generated
      createdAt: new Date(),
      updatedAt: new Date()
    };

    if (!window.StoreApi) throw new Error('Actualiza la página para usar el creador seguro.');
    const result = await window.StoreApi.createStore({
      source: 'manual',
      store: { ...defaultStore, defaultLocale: 'es', enabledLocales: ['es', 'en', 'pt'] },
      idempotencyKey: `default-${crypto.randomUUID()}`
    });
    return result.storeId;
  } catch (error) {
    console.error('Error creating default store:', error);
    throw error;
  }
}

// Show loading state
function showLoading(form) {
  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ${authText('processing')}`;
  }
}

// Hide loading state
function hideLoading(form) {
  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) {
    submitBtn.disabled = false;

    // Restore original text based on form type
    if (form.id === 'register-form') {
      submitBtn.textContent = translatedAuthText('auth-register-button');
    } else if (form.id === 'login-form') {
      submitBtn.textContent = translatedAuthText('auth-sign-in');
    }
  }
}

// showNotification — provided by toast.js (loaded via <script defer>)

// Check password strength
function checkPasswordStrength(password) {
  const minLength = 8;
  const hasUpperCase = /[A-Z]/.test(password);
  const hasLowerCase = /[a-z]/.test(password);
  const hasNumbers = /\d/.test(password);
  const hasSpecialChar = /[!@#$%^&*(),.?":{}|<>]/.test(password);

  let strength = 0;
  let feedback = [];

  if (password.length >= minLength) strength++;
  else feedback.push(`Al menos ${minLength} caracteres`);

  if (hasUpperCase) strength++;
  else feedback.push('Al menos una mayúscula');

  if (hasLowerCase) strength++;
  else feedback.push('Al menos una minúscula');

  if (hasNumbers) strength++;
  else feedback.push('Al menos un número');

  if (hasSpecialChar) strength++;
  else feedback.push('Al menos un carácter especial');

  return {
    strength: strength,
    maxStrength: 5,
    feedback: feedback,
    isStrong: strength >= 4
  };
}



// Initialize auth when DOM is loaded
window.initializeAuth = initializeAuth;
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    initializeAuth();
    applyAuthIntentFromUrl();
  }, { once: true });
} else {
  initializeAuth();
  applyAuthIntentFromUrl();
}

// Handle logout with loading screen
async function handleLogout() {
  try {
    // Show loading screen for logout
    if (typeof showSignOutLoading === 'function') {
      showSignOutLoading();
    }

    // Wait a brief moment for animation
    await new Promise(resolve => setTimeout(resolve, 500));

    // The signing-out account's creation draft and generated-preview package
    // are private; a shared device must never see them after sign-out.
    try {
      const signingOutUid = window.currentUser?.uid || firebase.auth()?.currentUser?.uid;
      if (signingOutUid && window.StoreStudio) window.StoreStudio.clear(signingOutUid);
    } catch (_) { /* draft cleanup is best-effort */ }
    try {
      sessionStorage.removeItem('minitiendai:ai-store-preview:v1');
      sessionStorage.removeItem('aiGeneratedStore');
    } catch (_) { /* storage unavailable */ }

    // Sign out
    await firebase.auth().signOut();

    // Audit B7: a shared device must not serve the next account stale owner
    // data — drop the Firestore IndexedDB cache and tell the service worker
    // to clear its caches (best-effort; other tabs may hold locks).
    try {
      await firebase.firestore().clearIndexedDbPersistence();
    } catch (_) { /* another tab may hold the persistence lock */ }
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_CACHE' });
    } catch (_) { /* no controller yet */ }

    // Update message
    if (typeof window.loadingScreen !== 'undefined') {
      window.loadingScreen.updateMessage('¡Hasta pronto!');
    }

    // Show success notification
    showNotification('Sesión cerrada exitosamente.', 'success');

    // Redirect to landing page
    setTimeout(() => {
      routeToMarketingHome();
    }, 1000);

  } catch (error) {
    console.error('Logout error:', error);
    if (typeof hideLoadingScreen === 'function') {
      hideLoadingScreen();
    }
    showNotification('Error al cerrar sesión.', 'error');
  }
}

// Make modal functions globally available for onclick handlers
window.showLoginModal = showLoginModal;
window.showRegisterModal = showRegisterModal;
window.switchLeadToLogin = switchLeadToLogin;
window.showTermsModal = showTermsModal;
window.showPrivacyModal = showPrivacyModal;
window.handleLogout = handleLogout;
window.setGoogleAuthUIState = setGoogleAuthUIState;
