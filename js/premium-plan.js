// Client twin of api/lib/premium-plan.js (W0): the ONE place the browser
// decides "is this store premium". Loaded on every dashboard page, before any
// feature module, so sections that only gate a button or a paywall (domains,
// reviews, translation…) never need a private copy or a looser fallback.
//
// Behaviorally identical to the server (parity pinned by tests/premium.test.js)
// and fail-closed the same way: a missing plan field, an unknown value, an
// expired window or an unreadable store all resolve to free. The dashboard
// reads the plan from the owner's own store document; the fields are
// server-owned and client writes to them fail closed.
(function (root) {
  'use strict';

  function premiumUntilMillis(value) {
    if (value === undefined || value === null) return null;
    if (typeof value?.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    return NaN;
  }

  // plan === 'premium' && (premiumUntil null/absent || still in the future).
  function isPremium(store, now = Date.now()) {
    if (!store || typeof store !== 'object' || store.plan !== 'premium') return false;
    const millis = premiumUntilMillis(store.premiumUntil);
    if (millis === null) return true;
    return Number.isFinite(millis) && millis > now;
  }

  // Feature modules (js/dashboard-premium.js) extend this namespace; never
  // replace what they added.
  root.MiniTiendAIPremiumUi = Object.freeze({ isPremium, ...(root.MiniTiendAIPremiumUi || {}) });
})(typeof window !== 'undefined' ? window : globalThis);
