/* global dataLayer */
window.dataLayer = window.dataLayer || [];

const ANALYTICS_ID = 'G-EHLZFT8NY9';

// GA4 measurement is production-only: dev traffic from 127.0.0.1 had polluted
// 78% of the sessions of the last 28 days (922 of 1,183). Nothing may load or
// be pushed unless the page is served from one of these hostnames, so no
// google-analytics.com/g/collect hit can ever fire on localhost or previews.
// NOTE: GA4 does not reprocess collected history. Cleaning the already
// contaminated reports requires defining 127.0.0.1 as internal traffic and
// activating an "Internal Traffic" data filter manually in the GA4 UI
// (Admin → Data streams → web stream → Configure tag settings → Define
// internal traffic, then Admin → Data settings → Data filters → exclude
// internal traffic).
const ANALYTICS_ALLOWED_HOSTNAMES = new Set(['minitiendai.com', 'www.minitiendai.com', 'app.minitiendai.com']);
const ANALYTICS_HOST_ALLOWED = ANALYTICS_ALLOWED_HOSTNAMES.has(String(window.location?.hostname || '').toLowerCase());
// Consent Mode v2 with region-scoped defaults: analytics cookies are granted
// by default where the law does not require an opt-in, and denied for
// EEA/UK/CH and Brazil (LGPD) visitors until they accept the banner. gtag.js
// resolves the visitor's region and applies the most specific matching
// default, so opt-in regions keep getting cookieless pings only (no cookies,
// identifiers or storage before acceptance) while the rest of the world is
// measured without a banner round-trip. Ad signals stay off everywhere.
// Explicit choices via setAnalyticsConsent() always override the defaults,
// including a stored rejection in granted regions.
const ANALYTICS_CONSENT_KEY = 'minitiendai_cookies_accepted';
let analyticsLoaded = false;
let analyticsConsentGranted = false;
let landingAnalyticsInitialized = false;

// acquisition_entry is the only event emitted before consent: it carries
// hostname-level campaign data only (no URL paths, no identifiers) and is what
// keeps first-touch source/medium honest for anonymous cookieless sessions.
const PRE_CONSENT_EVENTS = new Set(['acquisition_entry']);

// Optional dimensions accepted by every allowlisted event. They are only
// included when a caller supplies them, so existing payloads stay unchanged.
const SHARED_EVENT_PARAMETERS = Object.freeze(['placement', 'store_id', 'plan', 'source']);

const landingEventParameters = Object.freeze({
  acquisition_entry: ['locale', 'surface', 'environment', 'entry_topic', 'referrer_host', 'source', 'medium', 'acquisition_channel'],
  content_cta_click: ['locale', 'surface', 'topic', 'template_id', 'method', 'placement'],
  store_creation_started: ['locale', 'surface', 'topic', 'template_id', 'method', 'store_type'],
  store_created: ['locale', 'surface', 'topic', 'template_id', 'method', 'store_type'],
  store_published: ['locale', 'surface', 'topic', 'method', 'store_type'],
  store_shared: ['locale', 'surface', 'method'],
  add_to_cart: ['locale', 'surface'],
  begin_checkout: ['locale', 'surface'],
  order_created: ['locale', 'surface', 'method'],
  order_received: ['store_id', 'order_id', 'method', 'locale'],
  order_channel_open: ['locale', 'surface', 'method'],
  landing_cta_click: ['cta_name', 'placement', 'locale', 'outcome'],
  landing_demo_open: ['demo_id', 'placement', 'locale'],
  landing_language_change: ['from_locale', 'to_locale'],
  landing_theme_change: ['to_theme', 'locale'],
  affiliate_click: ['partner', 'placement', 'locale'],
  sign_up_start: ['method', 'locale', 'source'],
  sign_up: ['method', 'locale', 'source'],
  sign_up_error: ['method', 'locale', 'source', 'error_code'],
  login: ['method', 'locale', 'source'],
  dashboard_cta_click: ['cta_name', 'placement', 'locale'],
  dashboard_section_open: ['section', 'locale'],
  whatsapp_widget_click: ['kind', 'channel'],
  telegram_widget_click: ['kind', 'channel']
});

function gtag(command) {
  // Disallowed hostnames never push anything, not even consent defaults: the
  // dataLayer stays empty so no measurement command can ever reach GA4.
  if (!ANALYTICS_HOST_ALLOWED) return false;
  if (command === 'event' && !analyticsConsentGranted && arguments[1] !== undefined && !PRE_CONSENT_EVENTS.has(arguments[1])) {
    return false;
  }
  dataLayer.push(arguments);
  return true;
}

function normalizeAnalyticsLocale(value) {
  const locale = String(value || '').trim().toLowerCase();
  if (locale.startsWith('en')) return 'en';
  if (locale.startsWith('pt')) return 'pt';
  return 'es';
}

function getLandingAnalyticsLocale() {
  const path = window.location.pathname.replace(/\/{2,}/g, '/');
  if (path === '/en' || path.startsWith('/en/')) return 'en';
  if (path === '/pt' || path.startsWith('/pt/')) return 'pt';
  return normalizeAnalyticsLocale(document.documentElement.lang);
}

function sanitizeAnalyticsDimension(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '_');
  return /^[a-z0-9_.-]{1,48}$/.test(normalized) ? normalized : null;
}

function trackLandingEvent(eventName, parameters = {}) {
  const allowedParameters = landingEventParameters[eventName];
  if (!allowedParameters) return false;
  if (!analyticsConsentGranted && !PRE_CONSENT_EVENTS.has(eventName)) return false;

  const sanitized = {};
  // Keep conversion events filterable by the same host environment as entry events.
  const baseKeys = allowedParameters.includes('surface') ? [...new Set([...allowedParameters, 'environment'])] : allowedParameters;
  const parameterKeys = [...new Set([...baseKeys, ...SHARED_EVENT_PARAMETERS])];
  parameterKeys.forEach((key) => {
    const rawValue = key === 'locale'
      ? (parameters[key] || getLandingAnalyticsLocale())
      : parameters[key];
    const value = key.includes('locale')
      ? normalizeAnalyticsLocale(rawValue)
      : sanitizeAnalyticsDimension(rawValue);
    if (value) sanitized[key] = value;
  });

  return gtag('event', eventName, sanitized);
}

function inferLandingPlacement(element) {
  if (element.dataset?.placement) return element.dataset.placement;
  if (element.closest('.hero')) return 'hero';
  if (element.closest('[data-landing-section="final-cta"], .cta-section')) return 'final';
  if (element.closest('[data-landing-section="demos"], .demo-stores-section')) return 'proof';
  if (element.closest('header')) return 'header';
  if (element.closest('footer')) return 'footer';
  return 'landing';
}

function readLandingConsentPreference() {
  try {
    const value = localStorage.getItem(ANALYTICS_CONSENT_KEY);
    if (value === 'true') return true;
    if (value === 'false') return false;
  } catch (_) {
    // Storage can be blocked; keep analytics denied and show the choice.
  }
  return null;
}

function syncConsentClearance(banner) {
  // The banner overlays the page; publishing its real height lets every
  // surface reserve exact scroll clearance (see analytics-consent.css).
  const height = Number.isFinite(banner?.offsetHeight) ? banner.offsetHeight : 0;
  if (height > 0) {
    document.body?.style?.setProperty?.('--consent-clearance', `${Math.ceil(height) + 24}px`);
  }
}

function showLandingConsent(options = {}) {
  const banner = document.getElementById?.('landing-consent');
  if (!banner) return false;
  banner.hidden = false;
  document.body?.classList?.add('landing-consent-visible');
  syncConsentClearance(banner);
  window.addEventListener?.('resize', handleConsentResize, { passive: true });
  if (options.focus) {
    banner.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    banner.querySelector?.('#landing-consent-title')?.focus?.({ preventScroll: true });
  }
  return true;
}

function handleConsentResize() {
  const banner = document.getElementById?.('landing-consent');
  if (!banner || banner.hidden) return;
  syncConsentClearance(banner);
}

function hideLandingConsent() {
  const banner = document.getElementById?.('landing-consent');
  if (banner) banner.hidden = true;
  window.removeEventListener?.('resize', handleConsentResize);
  document.body?.classList?.remove('landing-consent-visible');
  document.body?.style?.removeProperty?.('--consent-clearance');
}

function saveLandingConsentPreference(granted) {
  try {
    localStorage.setItem(ANALYTICS_CONSENT_KEY, granted ? 'true' : 'false');
  } catch (_) {
    // The current-page choice still applies if persistence is unavailable.
  }
  setAnalyticsConsent(granted);
  hideLandingConsent();
  document.querySelector?.('[data-analytics-consent-open]')?.focus?.({ preventScroll: true });
  if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
    window.dispatchEvent(new window.CustomEvent('landing-consent-changed', { detail: { granted } }));
  }
}

function initializeLandingConsent() {
  ensureSharedAnalyticsConsent();
  if (readLandingConsentPreference() === null) showLandingConsent();
  else hideLandingConsent();
}

function ensureSharedAnalyticsConsent() {
  if (!document.body?.appendChild || document.getElementById?.('landing-consent')) return;
  const copy = {
    es: ['Analítica opcional', 'Podemos usar analítica para mejorar el servicio. Puedes aceptar o usar solo lo necesario.', 'Solo necesarias', 'Aceptar analítica', 'Preferencias de analítica'],
    en: ['Optional analytics', 'We can use analytics to improve the service. You can accept or use essential features only.', 'Essential only', 'Accept analytics', 'Analytics preferences'],
    pt: ['Análises opcionais', 'Podemos usar análises para melhorar o serviço. Você pode aceitar ou usar apenas o necessário.', 'Apenas necessárias', 'Aceitar análises', 'Preferências de análise']
  }[getLandingAnalyticsLocale()];
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/css/analytics-consent.css';
  document.head.appendChild(style);
  const aside = document.createElement('aside');
  aside.id = 'landing-consent';
  aside.className = 'shared-analytics-consent';
  aside.hidden = true;
  aside.setAttribute('aria-labelledby', 'landing-consent-title');
  const title = document.createElement('h2');
  title.id = 'landing-consent-title';
  title.tabIndex = -1;
  title.textContent = copy[0];
  const description = document.createElement('p');
  description.textContent = copy[1];
  aside.append(title, description);
  ['reject', 'accept'].forEach((choice, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.analyticsConsent = choice;
    button.textContent = copy[i + 2];
    aside.appendChild(button);
  });
  document.body.appendChild(aside);
  const preferences = document.createElement('button');
  preferences.type = 'button';
  preferences.className = 'shared-analytics-preferences';
  preferences.dataset.analyticsConsentOpen = '';
  preferences.textContent = copy[4];
  (document.querySelector('footer') || document.body).appendChild(preferences);
}

function handleLandingAnalyticsClick(event) {
  if (!event.target || typeof event.target.closest !== 'function') return;

  const consentOpen = event.target.closest('[data-analytics-consent-open]');
  if (consentOpen) {
    showLandingConsent({ focus: true });
    return;
  }

  const consentChoice = event.target.closest('[data-analytics-consent]');
  if (consentChoice) {
    saveLandingConsentPreference(consentChoice.dataset.analyticsConsent === 'accept');
    return;
  }

  const languageControl = event.target.closest('.lang-btn[data-lang]');
  if (languageControl) {
    trackLandingEvent('landing_language_change', {
      from_locale: getLandingAnalyticsLocale(),
      to_locale: languageControl.dataset.lang
    });
    return;
  }

  const widgetControl = event.target.closest('[data-widget-kind][data-widget-channel]');
  if (widgetControl) {
    const kind = sanitizeAnalyticsDimension(widgetControl.dataset.widgetKind);
    const channel = sanitizeAnalyticsDimension(widgetControl.dataset.widgetChannel);
    if ((kind === 'whatsapp' || kind === 'telegram') && channel) {
      trackLandingEvent(`${kind}_widget_click`, { kind, channel });
    }
    return;
  }

  const themeControl = event.target.closest('.dark-mode-toggle');
  if (themeControl) {
    const toDark = !document.documentElement.classList.contains('dark');
    trackLandingEvent('landing_theme_change', { to_theme: toDark ? 'dark' : 'light' });
    return;
  }

  const affiliateControl = event.target.closest('a[data-affiliate-partner="hostinger"][data-affiliate-placement]');
  if (affiliateControl) {
    window.MiniTiendAffiliate?.trackHostingerAffiliateClick?.(
      affiliateControl.dataset.affiliatePlacement,
      getLandingAnalyticsLocale()
    );
    return;
  }

  const demoControl = event.target.closest('[data-landing-demo], [data-demo-id]');
  if (demoControl) {
    trackLandingEvent('landing_demo_open', {
      demo_id: demoControl.dataset.demoId || demoControl.dataset.landingDemo,
      placement: inferLandingPlacement(demoControl),
      locale: getLandingAnalyticsLocale()
    });
    return;
  }

  const cta = event.target.closest('[data-landing-cta], #ai-create-store-btn, #cta-create-store');
  if (!cta) return;
  trackLandingEvent('landing_cta_click', {
    cta_name: cta.dataset.ctaName || cta.dataset.landingCta || 'create_with_ai',
    placement: inferLandingPlacement(cta),
    locale: getLandingAnalyticsLocale(),
    outcome: cta.dataset.outcome || 'unified'
  });
}

// Decorative-preview contract: store.html rendered inside a verified
// same-origin thumbnail frame (preview=1&thumbnail=1) is presentation-only.
// It must not paint its own consent banner over the design preview nor load
// analytics — the embedding page keeps its full consent behavior. Everything
// else (top-level pages, cross-origin frames, studio previews without
// thumbnail=1) keeps normal consent and measurement. Fails closed to normal
// behavior whenever the framing cannot be verified as same-origin.
function isDecorativeFramedPreview() {
  try {
    if (window.parent === window) return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('preview') !== '1' || params.get('thumbnail') !== '1') return false;
    return new URL(window.parent.location.href).origin === new URL(window.location.href).origin;
  } catch (_) {
    return false;
  }
}

const DECORATIVE_FRAMED_PREVIEW = isDecorativeFramedPreview();

function initializeLandingAnalytics() {
  if (landingAnalyticsInitialized) return;
  landingAnalyticsInitialized = true;
  document.addEventListener('click', handleLandingAnalyticsClick);
  if (DECORATIVE_FRAMED_PREVIEW) return;
  initializeLandingConsent();
}

// Unscoped default first: analytics on where no opt-in law applies. gtag.js
// evaluates the region-scoped command below against the visitor's region and
// applies whichever default matches most specifically.
gtag('consent', 'default', {
  analytics_storage: 'granted',
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  wait_for_update: 500
});
// EEA + EFTA + UK (GDPR) + Brazil (LGPD): analytics stays cookieless until
// the visitor accepts.
gtag('consent', 'default', {
  analytics_storage: 'denied',
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  wait_for_update: 500,
  region: ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IE', 'IT', 'LV', 'LI', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH', 'GB', 'BR']
});

function loadAnalytics() {
  // The production-hostname gate lives here so every load path (initial load,
  // consent acceptance) is covered: the gtag.js script is never injected on
  // dev hostnames, which is what prevents the /g/collect requests themselves.
  if (!ANALYTICS_HOST_ALLOWED || analyticsLoaded) return;
  analyticsLoaded = true;
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${ANALYTICS_ID}`;
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
  gtag('js', new Date());
  let pageLocation = window.location.origin + window.location.pathname;
  try {
    const current = new URL(window.location.href);
    const safe = new URL(pageLocation);
    ['lang', 'id'].forEach(key => {
      const value = current.searchParams.get(key);
      if (value && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) safe.searchParams.set(key, value);
    });
    pageLocation = safe.href;
  } catch (_) { /* Test/minimal browser environments can omit the full location. */ }
  let campaign = {};
  try {
    const params = new URL(window.location.href).searchParams;
    const source = sanitizeAnalyticsDimension(params.get('utm_source'));
    const medium = sanitizeAnalyticsDimension(params.get('utm_medium'));
    if (source) campaign.campaign_source = source;
    if (medium) campaign.campaign_medium = medium;
  } catch (_) { /* No campaign. */ }
  gtag('config', ANALYTICS_ID, {
    ...campaign,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    anonymize_ip: true,
    page_location: pageLocation,
    // page_referrer is intentionally NOT overridden: GA4 reads document.referrer
    // itself, so the first hit after an external landing records the real
    // source instead of a same-domain self-referral.
    page_title: document.title
  });
}

function setAnalyticsConsent(granted) {
  analyticsConsentGranted = granted === true;
  gtag('consent', 'update', {
    analytics_storage: analyticsConsentGranted ? 'granted' : 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  });
  if (analyticsConsentGranted) loadAnalytics();
}

window.gtag = gtag;
window.setAnalyticsConsent = setAnalyticsConsent;
window.trackLandingEvent = trackLandingEvent;
window.initializeLandingAnalytics = initializeLandingAnalytics;
window.hasAnalyticsConsent = () => analyticsConsentGranted;
window.isDecorativeFramedPreview = isDecorativeFramedPreview;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeLandingAnalytics, { once: true });
} else {
  initializeLandingAnalytics();
}

// The tag loads for every visitor, in cookieless mode where the regional
// default denies analytics and with cookies where it grants them. Without
// this, first-time visitors never produced a session and GA4 lost their
// acquisition source entirely. Decorative thumbnail frames are the one
// exception: they render no UI of their own and must stay measurement-free.
if (!DECORATIVE_FRAMED_PREVIEW) loadAnalytics();

try {
  const storedConsent = localStorage.getItem(ANALYTICS_CONSENT_KEY);
  if (storedConsent === 'true') {
    setAnalyticsConsent(true);
  } else if (storedConsent === 'false') {
    // An explicit rejection overrides the granted default outside the EEA.
    setAnalyticsConsent(false);
  }
} catch (_) {
  // Storage can be blocked; the region-scoped consent defaults keep applying.
}
