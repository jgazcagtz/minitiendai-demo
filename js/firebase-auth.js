// Landing-only Firebase core. It initializes the public app and Auth without
// downloading or instantiating Firestore for signed-out visitors.
(function registerLandingFirebaseAuth(root) {
  'use strict';

  function initializeLandingFirebaseAuth() {
    if (root.__firebaseAuthInitialized) return root.auth;
    if (typeof root.firebase === 'undefined') {
      console.error('[firebase-auth] Firebase App SDK is unavailable');
      return null;
    }

    const defaultFirebaseConfig = {
      apiKey: (globalThis.FIREBASE_WEB_API_KEY || ""),  // set your Firebase web key
      authDomain: 'minitiendai.firebaseapp.com',
      projectId: 'minitiendai',
      storageBucket: 'minitiendai.firebasestorage.app',
      messagingSenderId: '252852570267',
      appId: '1:252852570267:web:79ddf8eb53de3b97055e3e'
    };

    try {
      const configured = root.__MINITIEND_FIREBASE_CLIENT__;
      const allowedHosts = configured?.allowedHosts ?? (configured ? null : ['localhost', '127.0.0.1', 'minitiendai.com', 'www.minitiendai.com', 'ministoreai.vercel.app']);
      if (allowedHosts && !allowedHosts.includes(root.location.hostname)) throw new Error('Firebase configuration is required for this host.');
      const firebaseConfig = configured?.config || defaultFirebaseConfig;
      if (root.firebase.apps.length && root.firebase.app().options.projectId !== firebaseConfig.projectId) throw new Error('Firebase project mismatch.');
      if (!root.firebase.apps.length) root.firebase.initializeApp(firebaseConfig);
      root.auth = root.firebase.auth();
      root.__firebaseAuthInitialized = true;
      root.dispatchEvent(new CustomEvent('firebase-auth-ready', {
        detail: { auth: root.auth, firebase: root.firebase }
      }));
      return root.auth;
    } catch (error) {
      root.__firebaseAuthInitialized = false;
      console.error('[firebase-auth] Initialization failed:', error);
      return null;
    }
  }

  root.initializeLandingFirebaseAuth = initializeLandingFirebaseAuth;
  initializeLandingFirebaseAuth();
})(window);
