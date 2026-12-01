// MiniTiendAI — Shared Utilities
// Loaded before all other scripts on every page.
//
// ─── localStorage key taxonomy ────────────────────────────────────────────────
// Two brands, four schemes. New keys MUST follow scheme 1 or 3; schemes 2 and
// 4 are legacy and must not grow.
//
//   1. Platform prefs & flags — `minitiendai_<name>` (snake_case, brand A).
//      Scope: cross-page user state on the marketing site / dashboard.
//        minitiendai_language              UI locale (es/en/pt; written by i18n.js)
//        minitiendai_cookies_accepted      analytics consent gate (gtag-init.js)
//        minitiendai_privacy_accepted      legal acceptance stamps
//        minitiendai_terms_accepted
//        minitiendai_security_accepted
//        minitiendai_tutorial_seen         dashboard tutorial lifecycle
//        minitiendai_tutorial_dismissed
//        minitiendai_sidebar_state         dashboard sidebar (dashboard.js)
//        minitiendai_push_optout           push Settings opt-out (permanent)
//        minitiendai_push_prompt_dismissed push orders-prompt dismissal (30-day TTL,
//                                          stores a timestamp; legacy '1' migrates)
//        minitiendai_push_registered       push token registration marker
//
//   2. Platform namespaced — `minitiendai:<name>:<scope>` (colon scheme, brand A).
//        minitiendai:review-token:<reviewId>  storefront review moderation tokens
//
//   3. Storefront per-store — `ministore:<name>[:<storeId>]` (colon scheme,
//      brand B). Scope: buyer-facing data partitioned per store (cart.js,
//      store-i18n.js, store-payment-resume.js).
//        ministore:cart:<storeId>            buyer cart
//        ministore:order-key:<storeId>       idempotency key of last order
//        ministore:payment-attempt:<storeId> payment-resume payload
//        ministore:locale:<storeId>          storefront locale override
//        ministore:customer-info             checkout customer info draft
//        ministore:last-order                last-order lookup for support
//
//   4. Legacy bare keys (no brand prefix) — do NOT add new ones:
//        cart, aiApiUrl, aiAssistantLanguage
//
// sessionStorage (out of scope for this taxonomy, listed for completeness):
//   postAuthIntent, openAIAfterAuth (growth.js / dashboard.js auth handoff),
//   wa_widget_dismissed_v1 (whatsapp-widget.js).

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function addSuccessAnimation(element) {
  element.classList.add('success-animation');
  setTimeout(() => {
    element.classList.remove('success-animation');
  }, 1000);
}

function addNewItemAnimation(element) {
  element.classList.add('new-item-animation');
  setTimeout(() => {
    element.classList.remove('new-item-animation');
  }, 600);
}

function addUpdatedItemAnimation(element) {
  element.classList.add('updated-item-animation');
  setTimeout(() => {
    element.classList.remove('updated-item-animation');
  }, 600);
}

function showLoadingButton(button, text = 'Guardando...') {
  if (!button) {
    console.warn('showLoadingButton: button element is null');
    return () => {};
  }
  const originalText = button.innerHTML;
  button.disabled = true;
  button.classList.add('btn-loading');
  button.innerHTML = `<span class="loading-spinner"></span> ${escapeHtml(text)}`;
  return () => {
    button.disabled = false;
    button.classList.remove('btn-loading');
    button.innerHTML = originalText;
  };
}

function showSuccessButton(button, text = '¡Guardado!', originalText = null) {
  const buttonOriginalText = originalText || button.dataset.originalText || button.innerHTML;

  button.classList.remove('btn-loading');
  button.disabled = false;

  if (!button.dataset.originalText && originalText) {
    button.dataset.originalText = originalText;
  }

  button.innerHTML = `<span class="success-checkmark"></span> ${escapeHtml(text)}`;
  button.classList.add('btn-primary');

  setTimeout(() => {
    button.innerHTML = buttonOriginalText;
    if (button.dataset.originalText) {
      delete button.dataset.originalText;
    }
  }, 2000);
}

function formatTimeAgo(date) {
  const now = new Date();
  const diff = now - date;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'Ahora mismo';
  if (minutes < 60) return `Hace ${minutes} minutos`;
  if (hours < 24) return `Hace ${hours} horas`;
  if (days < 7) return `Hace ${days} días`;
  return date.toLocaleDateString('es-ES', { year: 'numeric', month: 'short', day: 'numeric' });
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => {
    if (typeof showNotification === 'function') {
      showNotification('¡Copiado al portapapeles!', 'success');
    }
  }).catch(() => {
    const input = document.createElement('input');
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    document.body.removeChild(input);
    if (typeof showNotification === 'function') {
      showNotification('¡Copiado!', 'success');
    }
  });
}

function sanitizeHtml(html) {
  if (typeof DOMPurify !== 'undefined') return DOMPurify.sanitize(html);
  // DOM-based fallback: safer than regex because the browser's parser handles
  // malformed tags, attribute injection, and nested markup correctly.
  if (typeof document !== 'undefined') {
    try {
      var temp = document.createElement('div');
      temp.textContent = String(html);
      return temp.innerHTML;
    } catch (_) {
      // If DOM manipulation fails (e.g. in a non-browser environment),
      // fall through to the regex fallback below.
    }
  }
  console.warn('sanitizeHtml: DOMPurify not loaded and DOM unavailable — using basic tag stripping (not XSS-safe for untrusted HTML)');
  return String(html).replace(/<[^>]*>/g, '');
}

// Single source of truth for the viewer's UI locale (es/en/pt) so every
// module on the same screen renders the same language. Priority: the I18N
// controller's live language (kept in sync with <html lang> by setLanguage)
// → <html lang> → 'es'. Deliberately ignores store.defaultLocale: the store's
// content language must not drive dashboard chrome copy.
function resolveLocale() {
  const i18n = typeof window !== 'undefined' ? window.I18N : null;
  const configured =
    (i18n && typeof i18n.currentLanguage === 'string' && i18n.currentLanguage) ||
    (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) ||
    'es';
  const locale = String(configured || 'es').toLowerCase().split(/[-_]/)[0];
  return locale === 'en' || locale === 'pt' ? locale : 'es';
}

const domListenerRegistry = [];

function trackListener(target, event, handler, options) {
  target.addEventListener(event, handler, options);
  domListenerRegistry.push({ target, event, handler, options });
}

function cleanupDomListeners() {
  for (const entry of domListenerRegistry) {
    try { entry.target.removeEventListener(entry.event, entry.handler, entry.options); } catch {
      // Listener target may already be detached during page unload.
    }
  }
  domListenerRegistry.length = 0;
}

window.addEventListener('beforeunload', cleanupDomListeners);

window.MiniTiendAI = window.MiniTiendAI || {};
window.MiniTiendAI.utils = {
  escapeHtml,
  sanitizeHtml,
  trackListener,
  cleanupDomListeners,
  addSuccessAnimation,
  addNewItemAnimation,
  addUpdatedItemAnimation,
  showLoadingButton,
  showSuccessButton,
  formatTimeAgo,
  copyToClipboard,
  resolveLocale
};

window.escapeHtml = escapeHtml;
// Shared dashboard money helper: same formatter and MXN contract as the
// storefront (StoreFormat), with a plain fallback if it has not loaded yet.
window.dashboardMoney = function dashboardMoney(value, options = {}) {
  if (window.StoreFormat?.formatMoney) {
    return window.StoreFormat.formatMoney(value, {
      currency: options.currency || window.currentStore?.currency || 'MXN',
      locale: options.locale
    });
  }
  return `$${(Number(value) || 0).toFixed(2)}`;
};
window.sanitizeHtml = sanitizeHtml;
window.trackListener = trackListener;
window.cleanupDomListeners = cleanupDomListeners;
window.addSuccessAnimation = addSuccessAnimation;
window.addNewItemAnimation = addNewItemAnimation;
window.addUpdatedItemAnimation = addUpdatedItemAnimation;
window.showLoadingButton = showLoadingButton;
window.showSuccessButton = showSuccessButton;
window.formatTimeAgo = formatTimeAgo;
window.copyToClipboard = copyToClipboard;
window.resolveLocale = resolveLocale;
