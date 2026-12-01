/**
 * Shared Content-Security-Policy builder (audit B5, ui-audit 2026-10-17).
 *
 * staticCsp() — strict, no inline scripts — is the runtime posture for
 * dashboard.html, admin-dashboard.html (vercel.json route rules) and
 * middleware-rendered storefronts + /tiendas (api/store-directory.js):
 * every control on those surfaces dispatches through data-action
 * delegation (js/data-actions.js), so no inline handler or executable
 * inline script remains. The nonce experiment was removed: JSON-LD is
 * structured data (never executed), so stamping it authorized nothing
 * while making publicly cached HTML share one nonce across users.
 *
 * jsonLdCsp() (inline-allowed) covers legacy build-time pages — landing,
 * blog, kb, category landings — whose inline blocks are structured data
 * and whose i18n strings still carry handler attributes.
 *
 * report-uri gives regression signal instead of silent breakage.
 */

const SCRIPT_HOSTS = [
  'https://*.firebaseio.com',
  'https://*.googleapis.com',
  'https://www.gstatic.com',
  'https://www.googletagmanager.com',
  'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net',
  'https://apis.google.com'
].join(' ');

const STATIC_DIRECTIVES = `default-src 'self'; script-src 'self' ${SCRIPT_HOSTS}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; img-src 'self' data: blob: https:; connect-src 'self' https://*.firebaseio.com wss://*.firebaseio.com https://*.googleapis.com https://*.firebasestorage.app https://www.google-analytics.com https://www.googletagmanager.com; frame-src 'self' https://*.firebaseapp.com https://apis.google.com https://accounts.google.com; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'; report-uri /api/csp-report`;

/** Strict policy with a per-request nonce for runtime-rendered HTML. */
export function strictCsp({ nonce }) {
  if (!nonce) throw new Error('strictCsp requires a nonce');
  return STATIC_DIRECTIVES.replace(
    "script-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`
  );
}

/**
 * Lenient policy for build-time pages whose only inline script blocks are
 * JSON structured data (landing, blog, help, category landings) — no
 * executable inline scripts exist on them.
 */
export function jsonLdCsp() {
  return STATIC_DIRECTIVES.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
}

/** The static (vercel.json) policy value for executable-free static pages. */
export function staticCsp() {
  return STATIC_DIRECTIVES;
}
