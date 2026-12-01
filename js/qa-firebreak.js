// js/qa-firebreak.js
// Shared QA firebreak: reserved `.test` mailboxes may only ride a staging
// Firebase project. They are blocked whenever the app points at the
// production project, which is how the 2026-11 audit found QA accounts
// (qa.browser.*@minitiendai.test) creating stores in production Firestore.
// Classic script on purpose: the browser loads it before js/auth.js and the
// server re-exports it from api/lib/qa-firebreak.js (js/store-lifecycle.js
// pattern).
(function initializeQaFirebreak(root) {
  'use strict';

  const PRODUCTION_FIREBASE_PROJECT = 'minitiendai';
  // RFC 2606 reserves the `.test` TLD, so no real customer can ever own it.
  const RESERVED_TEST_DOMAIN = 'minitiendai.test';

  function getEmailDomain(email) {
    const value = String(email ?? '').trim().toLowerCase();
    const atIndex = value.lastIndexOf('@');
    return atIndex === -1 ? '' : value.slice(atIndex + 1);
  }

  function isReservedTestEmail(email) {
    const domain = getEmailDomain(email);
    return domain === RESERVED_TEST_DOMAIN || domain.endsWith('.test');
  }

  // A QA mailbox is only tolerated while the active Firebase project is an
  // isolated staging project. Missing project identity fails closed to the
  // production default (the baked-in client config IS production).
  function shouldBlockQaEmail(email, projectId) {
    if (!isReservedTestEmail(email)) return false;
    const project = String(projectId ?? '').trim().toLowerCase();
    return !project || project === PRODUCTION_FIREBASE_PROJECT;
  }

  const api = Object.freeze({
    PRODUCTION_FIREBASE_PROJECT,
    RESERVED_TEST_DOMAIN,
    getEmailDomain,
    isReservedTestEmail,
    shouldBlockQaEmail
  });

  root.MiniTiendAIQaFirebreak = api;
})(globalThis);
