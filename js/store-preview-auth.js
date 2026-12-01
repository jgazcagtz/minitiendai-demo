(function initializeStorePreviewAuth(root) {
  'use strict';

  const SDK_VERSION = '10.14.1';
  const FIREBASE_CONFIG = Object.freeze({
    apiKey: 'REPLACE-WITH' + '-YOUR-FIREBASE-WEB-API-KEY',
    authDomain: 'minitiendai.firebaseapp.com',
    projectId: 'minitiendai',
    storageBucket: 'minitiendai.firebasestorage.app',
    messagingSenderId: '252852570267',
    appId: '1:252852570267:web:79ddf8eb53de3b97055e3e'
  });
  let authPromise = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing?.dataset.loaded === 'true') {
        resolve();
        return;
      }
      const script = existing || document.createElement('script');
      script.src = src;
      script.crossOrigin = 'anonymous';
      script.addEventListener('load', () => {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', () => reject(new Error(`No se pudo cargar ${src}`)), { once: true });
      if (!existing) document.head.appendChild(script);
    });
  }

  async function getStorePreviewAuth() {
    if (root.auth) return root.auth;
    if (authPromise) return authPromise;

    authPromise = (async () => {
      if (!root.firebase?.initializeApp) {
        await loadScript(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-app-compat.js`);
      }
      if (!root.firebase?.auth) {
        await loadScript(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-auth-compat.js`);
      }
      const configured = root.__MINITIEND_FIREBASE_CLIENT__;
      const allowedHosts = configured?.allowedHosts ?? (configured ? null : ['localhost', '127.0.0.1', 'minitiendai.com', 'www.minitiendai.com', 'ministoreai.vercel.app']);
      if (allowedHosts && !allowedHosts.includes(root.location.hostname)) throw new Error('Firebase configuration is required for this host.');
      const firebaseConfig = configured?.config || FIREBASE_CONFIG;
      if (root.firebase.apps.length && root.firebase.app().options.projectId !== firebaseConfig.projectId) throw new Error('Firebase project mismatch.');
      if (!root.firebase.apps.length) root.firebase.initializeApp(firebaseConfig);
      root.auth = root.firebase.auth();
      return root.auth;
    })().catch((error) => {
      authPromise = null;
      throw error;
    });
    return authPromise;
  }

  root.getStorePreviewAuth = getStorePreviewAuth;
})(window);
