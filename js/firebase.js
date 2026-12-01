// js/firebase.js
// Firebase initialization with IndexedDB multi-tab persistence.
//
// Performance notes:
// - Persistent cache dramatically speeds up repeat visits (0 network reads until data mutates).
// - Capped cache size prevents unbounded growth on mobile.
// - Multi-tab persistence avoids the single-tab conflict we used to disable persistence to dodge.
// This entrypoint is safe both as a normal end-of-body script and when the landing
// page loads the Firebase runtime after DOMContentLoaded.
function firebaseErrorCopy(key) {
  const language = String(document.documentElement.lang || '').toLowerCase();
  const locale = language.startsWith('en') ? 'en' : (language.startsWith('pt') ? 'pt' : 'es');
  const copy = {
    sdk: {
      es: 'No se pudo cargar el acceso seguro. Recarga la página.',
      en: 'Secure access could not be loaded. Reload the page.',
      pt: 'Não foi possível carregar o acesso seguro. Recarregue a página.'
    },
    init: {
      es: 'No se pudo iniciar el acceso seguro. Recarga la página.',
      en: 'Secure access could not be started. Reload the page.',
      pt: 'Não foi possível iniciar o acesso seguro. Recarregue a página.'
    }
  };
  return copy[key]?.[locale] || copy[key]?.es || '';
}

function initializeFirebaseClient() {
  if (window.__firebaseClientInitialized) return;

  const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  if (typeof firebase === 'undefined') {
    console.error('Firebase SDK not loaded');
    showFirebaseError(firebaseErrorCopy('sdk'));
    return;
  }

  window.__firebaseClientInitialized = true;

  const defaultFirebaseConfig = {
    apiKey: (globalThis.FIREBASE_WEB_API_KEY || ""),  // set your Firebase web key (console → Project settings)
    authDomain: "minitiendai.firebaseapp.com",
    projectId: "minitiendai",
    storageBucket: "minitiendai.firebasestorage.app",
    messagingSenderId: "252852570267",
    appId: "1:252852570267:web:79ddf8eb53de3b97055e3e"
  };

  let auth, db;

  try {
    const configured = window.__MINITIEND_FIREBASE_CLIENT__;
    const allowedHosts = configured?.allowedHosts ?? (configured ? null : ['localhost', '127.0.0.1', 'minitiendai.com', 'www.minitiendai.com', 'ministoreai.vercel.app']);
    if (allowedHosts && !allowedHosts.includes(window.location.hostname)) throw new Error('Firebase configuration is required for this host.');
    const firebaseConfig = configured?.config || defaultFirebaseConfig;
    if (firebase.apps.length && firebase.app().options.projectId !== firebaseConfig.projectId) throw new Error('Firebase project mismatch.');
    if (!firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }

    auth = firebase.auth();
    db = firebase.firestore();

    // Performance tuning. Must be called before any other firestore operation.
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    db.settings({
      // 40 MB cap (was UNLIMITED — grew without bound on mobile)
      cacheSizeBytes: 40 * 1024 * 1024,
      experimentalForceLongPolling: isMobile,
      useFetchStreams: !isMobile,
      ignoreUndefinedProperties: true
    });

    // Enable offline / multi-tab persistence. Repeat visits read from IndexedDB,
    // not the network, until data changes. Silently falls back on unsupported browsers.
    if (typeof db.enablePersistence === 'function') {
      db.enablePersistence({ synchronizeTabs: true }).catch((err) => {
        // failed-precondition: multiple tabs with single-tab persistence. Not fatal.
        // unimplemented: browser doesn't support persistence (iOS Safari <14, etc.).
        if (err?.code === 'failed-precondition') {
          if (isDev) console.warn('[firebase] Multi-tab persistence failed, falling back to single-tab cache');
          // Try single-tab as a fallback; if that fails too, continue without persistence.
          db.enablePersistence().catch(() => { /* no-op */ });
        } else if (err?.code === 'unimplemented') {
          if (isDev) console.warn('[firebase] Persistence unavailable in this browser');
        } else if (isDev) {
          console.warn('[firebase] enablePersistence error:', err?.message || err);
        }
      });
    }

    window.auth = auth;
    window.db = db;
    window.firebase = firebase;

    // Shared listener registry — any subscription registered via
    // window.registerFirestoreListener(unsub) will be cleaned up on page unload
    // or manually via window.cleanupFirestoreListeners(). Prevents listener creep.
    const listenerRegistry = new Set();
    window.registerFirestoreListener = (unsub) => {
      if (typeof unsub === 'function') listenerRegistry.add(unsub);
      return unsub;
    };
    window.cleanupFirestoreListeners = () => {
      for (const unsub of listenerRegistry) {
        try { unsub(); } catch { /* no-op */ }
      }
      listenerRegistry.clear();
    };
    window.addEventListener('beforeunload', () => {
      try { window.cleanupFirestoreListeners(); } catch { /* no-op */ }
    });

    window.dispatchEvent(new CustomEvent('firebase-ready', {
      detail: { auth, db, firebase }
    }));

    if (isDev) console.log('Firebase initialized with persistent cache + listener registry');

  } catch (error) {
    window.__firebaseClientInitialized = false;
    console.error('Firebase initialization error:', error);
    showFirebaseError(firebaseErrorCopy('init'));
  }

  if (typeof window.showNotification !== 'function') {
    window.showNotification = function(msg, type) {
      console.warn('[notification:' + (type || 'info') + ']', msg);
    };
    window.showNotification._isStub = true;
  }
}

window.initializeFirebaseClient = initializeFirebaseClient;

// Storage compat (~40 KB) is only needed for image uploads and deletions;
// uploadImage/deleteOwnedStorageImage call this instead of the dashboard
// paying for the SDK on every load.
let firebaseStoragePromise = null;
window.ensureFirebaseStorage = function ensureFirebaseStorage() {
  if (window.storage) return Promise.resolve(window.storage);
  if (firebaseStoragePromise) return firebaseStoragePromise;
  firebaseStoragePromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-storage-compat.js';
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      try {
        window.storage = firebase.storage();
        resolve(window.storage);
      } catch (error) {
        firebaseStoragePromise = null;
        reject(error);
      }
    };
    script.onerror = () => {
      firebaseStoragePromise = null;
      reject(new Error('storage-compat-load-failed'));
    };
    document.head.appendChild(script);
  });
  return firebaseStoragePromise;
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeFirebaseClient, { once: true });
} else {
  initializeFirebaseClient();
}

function showFirebaseError(message) {
  const errorMessage = document.createElement('div');
  errorMessage.style.cssText = `
    position: fixed;
    top: 20px;
    left: 20px;
    right: 20px;
    background-color: #dc3545;
    color: white;
    padding: 15px;
    border-radius: 8px;
    z-index: 9999;
    font-family: 'Outfit', sans-serif;
    font-size: 14px;
    text-align: center;
    box-shadow: 0 4px 12px rgba(220, 53, 69, 0.3);
  `;
  errorMessage.textContent = message;
  document.body.appendChild(errorMessage);
  setTimeout(() => {
    if (errorMessage.parentNode) {
      document.body.removeChild(errorMessage);
    }
  }, 10000);
}

window.addEventListener('unhandledrejection', (event) => {
  console.error('Unhandled promise rejection:', event.reason);
  if (event.reason && event.reason.code === 'network-request-failed') {
    console.warn('Network request failed (normal on mobile when switching apps)');
  }
});

if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
  window.testFirebase = function () {
    if (window.db) {
      return window.db.collection('stores').limit(1).get()
        .then(() => true)
        .catch((error) => {
          console.warn('Firebase connection test: Limited access detected', error.message);
          return true;
        });
    }
    return Promise.resolve(false);
  };
}
