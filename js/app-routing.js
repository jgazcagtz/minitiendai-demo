// MiniTiendAI — App-subdomain routing and session handoff.
//
// The marketing site (minitiendai.com, www.minitiendai.com) owns every
// sign-in surface. The product (dashboard.html, admin-dashboard.html, the
// StoreCraft wizard) lives on app.minitiendai.com. Firebase Auth sessions
// are stored per-origin, so moving a signed-in visitor from the marketing
// origin to the app origin requires a one-time server-minted session ticket
// (POST /api/auth/ticket → 90s single-use → POST /api/auth/redeem returns a
// custom token consumed by signInWithCustomToken on the app origin).
//
// Everywhere else (localhost, *.vercel.app previews) redirects stay
// same-origin and relative, preserving current behavior.
(function () {
  'use strict';

  const APP_HOST = 'app.minitiendai.com';
  const MARKETING_HOSTS = Object.freeze(['minitiendai.com', 'www.minitiendai.com']);
  const TICKET_PATTERN = /^[A-Za-z0-9_-]{40,120}$/;

  let bridgeInFlight = false;

  // Cross-origin logout relay (?signout=1). The app origin signs its own
  // Firebase session out and lands the visitor on the marketing origin; the
  // marketing origin's session is the one still alive, so it must be cleared
  // before any auto-bridge can mint a fresh dashboard ticket and silently
  // sign the visitor back in. Stripping the param at load keeps reloads,
  // shared links and analytics from re-triggering the relay.
  let signoutRelayPending = false;
  try {
    const relayParams = new URLSearchParams(window.location.search);
    if (relayParams.get('signout') === '1') {
      relayParams.delete('signout');
      const relayQuery = relayParams.toString();
      window.history.replaceState(
        null,
        '',
        window.location.pathname + (relayQuery ? '?' + relayQuery : '') + (window.location.hash || '')
      );
      signoutRelayPending = true;
    }
  } catch (_) { /* replaceState is best-effort; the flag still gates the relay */ }


  function currentHostname() {
    return String(window.location.hostname || '').toLowerCase();
  }

  function isMarketingHost() {
    return MARKETING_HOSTS.indexOf(currentHostname()) !== -1;
  }

  function isAppHost() {
    return currentHostname() === APP_HOST;
  }

  function dashboardOrigin() {
    return isMarketingHost() ? 'https://' + APP_HOST : '';
  }

  function dashboardUrl() {
    return dashboardOrigin() + '/dashboard.html';
  }

  function adminDashboardUrl() {
    return dashboardOrigin() + '/admin-dashboard.html';
  }

  function marketingHomeUrl() {
    return isMarketingHost() ? '/' : 'https://minitiendai.com/';
  }

  // One-shot read of the relay state: the auth observer's first callback
  // consumes a pending relay so a later sign-in on the same page load is
  // never eaten by a stale flag.
  function consumeSignoutRelay() {
    const pending = signoutRelayPending;
    signoutRelayPending = false;
    return pending;
  }

  // Where a completed sign-out lands. On the marketing origin the relay rides
  // the local path; from the app origin the apex owns the session that must
  // be cleared. Localhost and preview deployments are single-origin, so they
  // keep the historical relative hop and never mint a relay URL.
  function marketingSignoutUrl() {
    if (isMarketingHost()) return '/?signout=1';
    const host = currentHostname();
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app')) return '/index.html';
    return 'https://minitiendai.com/?signout=1';
  }

  function readStoredIntent() {
    try {
      const parsed = JSON.parse(window.sessionStorage.getItem('postAuthIntent') || 'null');
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  // Serialize only the fields dashboard.js consumePostAuthIntent() validates,
  // mirroring js/growth.js cleanIntent validation. The 2026-11 growth sprint
  // added method/templateId/source: the cross-origin handoff used to drop
  // them, so a template-starter intent from the landing gallery lost its
  // template by the time it reached app.minitiendai.com and fell back to a
  // generic AI prompt. The intent is client-local continuation state (opens
  // the AI creator with the visitor's draft); it carries no authority.
  function intentToParam(intent) {
    if (!intent || intent.type !== 'open-ai-assistant') return '';
    const clean = {
      type: 'open-ai-assistant',
      createdAt: Number.isFinite(intent.createdAt) ? intent.createdAt : Date.now()
    };
    if (intent.storeType === 'store' || intent.storeType === 'menu') clean.storeType = intent.storeType;
    if (intent.locale === 'es' || intent.locale === 'en' || intent.locale === 'pt') clean.locale = intent.locale;
    if (typeof intent.prompt === 'string' && intent.prompt.trim()) clean.prompt = intent.prompt.trim().slice(0, 1800);
    if (typeof intent.topic === 'string' && intent.topic.trim()) clean.topic = intent.topic.trim().slice(0, 120);
    if (['ai', 'template', 'manual', 'import'].includes(intent.method)) clean.method = intent.method;
    if (typeof intent.templateId === 'string' && /^[a-z0-9_-]{1,50}$/.test(intent.templateId)) clean.templateId = intent.templateId;
    if (intent.source === 'guide') clean.source = 'guide';
    try {
      return encodeURIComponent(JSON.stringify(clean));
    } catch (_) {
      return '';
    }
  }

  function appDashboardUrl(ticket, intentParam, hash) {
    let url = 'https://' + APP_HOST + '/dashboard.html?st=' + encodeURIComponent(ticket);
    if (intentParam) url += '&intent=' + intentParam;
    if (hash) url += hash;
    return url;
  }

  async function mintSessionTicket() {
    const authApi = typeof window.firebase?.auth === 'function' ? window.firebase.auth() : null;
    const user = authApi?.currentUser || null;
    if (!user) return null;
    const idToken = await user.getIdToken();
    const response = await fetch('/api/auth/ticket', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: 'Bearer ' + idToken
      },
      body: JSON.stringify({ purpose: 'dashboard_handoff' })
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const ticket = typeof payload?.ticket === 'string' ? payload.ticket : '';
    return TICKET_PATTERN.test(ticket) ? ticket : null;
  }

  // Post-auth entry point from the marketing origin (sign-in/up, Google,
  // wizard save). Off the marketing origin it degrades to a relative hop.
  async function goToDashboard() {
    try {
      if (!isMarketingHost()) {
        window.location.assign('/dashboard.html');
        return;
      }
      if (bridgeInFlight) return;
      bridgeInFlight = true;
      const ticket = await mintSessionTicket();
      if (!ticket) throw new Error('ticket_unavailable');
      const intentParam = intentToParam(readStoredIntent());
      window.location.assign(appDashboardUrl(ticket, intentParam, ''));
    } catch (_) {
      bridgeInFlight = false;
      // Fallback keeps the funnel alive: the marketing-host dashboard
      // boot-bridge mints a fresh ticket on load.
      window.location.assign('/dashboard.html');
    }
  }

  // Called at dashboard boot when a signed-in user lands on the marketing
  // origin (old bookmarks, /dashboard.html links). Returns true when a
  // handoff redirect is underway; false means "stay and render here".
  async function bridgeFromMarketingDashboard() {
    if (!isMarketingHost()) return false;
    if (bridgeInFlight) return true;
    bridgeInFlight = true;
    try {
      const ticket = await mintSessionTicket();
      if (!ticket) throw new Error('ticket_unavailable');
      const hash = window.location.hash && window.location.hash.length > 1 ? window.location.hash : '';
      window.location.replace(appDashboardUrl(ticket, intentToParam(readStoredIntent()), hash));
      return true;
    } catch (_) {
      bridgeInFlight = false;
      return false;
    }
  }

  // Reads and strips the handoff params (?st=…&intent=…) from the URL.
  // The intent param is re-stored as sessionStorage postAuthIntent so
  // dashboard.js consumePostAuthIntent() needs no cross-origin awareness.
  function consumeHandoff() {
    const params = new URLSearchParams(window.location.search);
    const ticket = params.get('st');
    const rawIntent = params.get('intent');
    if (!ticket && !rawIntent) return null;

    params.delete('st');
    params.delete('intent');
    const query = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : '') + (window.location.hash || ''));

    if (rawIntent) {
      try {
        const parsed = JSON.parse(rawIntent);
        if (parsed && parsed.type === 'open-ai-assistant') {
          window.sessionStorage.setItem('postAuthIntent', JSON.stringify(parsed));
        }
      } catch (_) { /* A malformed param never blocks sign-in. */ }
    }
    return { ticket: TICKET_PATTERN.test(ticket || '') ? ticket : null };
  }

  async function redeemSessionTicket(ticket) {
    if (!TICKET_PATTERN.test(ticket || '')) return false;
    const response = await fetch('/api/auth/redeem', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ ticket })
    });
    if (!response.ok) return false;
    const payload = await response.json().catch(() => null);
    const customToken = typeof payload?.customToken === 'string' ? payload.customToken : '';
    if (!customToken) return false;
    if (typeof window.firebase?.auth !== 'function') return false;
    await window.firebase.auth().signInWithCustomToken(customToken);
    return true;
  }

  window.MiniTiendAIAppRouting = Object.freeze({
    isMarketingHost,
    isAppHost,
    dashboardOrigin,
    dashboardUrl,
    adminDashboardUrl,
    marketingHomeUrl,
    marketingSignoutUrl,
    consumeSignoutRelay,
    goToDashboard,
    bridgeFromMarketingDashboard,
    consumeHandoff,
    redeemSessionTicket
  });
})();
