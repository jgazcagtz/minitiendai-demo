// Central affiliate configuration shared by static renderers and browser surfaces.

// Enable only after commercial placement approval and a verified affiliate destination.
// A personal REFERRALCODE is not a commercial affiliate enrollment.
export const HOSTINGER_AFFILIATE_ENABLED = false;
export const HOSTINGER_AFFILIATE_APPROVED = false;
export const HOSTINGER_AFFILIATE_URL = '';
export const AFFILIATE_LINK_REL = 'sponsored noopener noreferrer';
export const AFFILIATE_PARTNER_HOSTINGER = 'hostinger';

export const AFFILIATE_PLACEMENTS = Object.freeze({
  LANDING: 'landing',
  BLOG_HUB: 'blog_hub',
  BLOG_ARTICLE: 'blog_article',
  DASHBOARD_SIDEBAR: 'dashboard_sidebar',
  DASHBOARD_MOBILE_HELP: 'dashboard_mobile_help',
  DOMAIN_CENTER: 'domain_center',
  KNOWLEDGE_BASE_DOMAIN: 'kb_domain'
});

export const HOSTINGER_AFFILIATE_COPY = Object.freeze({
  es: Object.freeze({
    eyebrow: 'Enlace patrocinado',
    title: '¿Todavía necesitas un dominio?',
    body: 'Puedes comprar un dominio directamente con Hostinger y después volver a MiniTiendAI para conectarlo.',
    action: 'Buscar un dominio en Hostinger',
    disclosure: 'Enlace de afiliado: si contratas mediante este enlace, MiniTiendAI puede recibir una comisión, sin costo adicional para ti.'
  }),
  en: Object.freeze({
    eyebrow: 'Sponsored link',
    title: 'Still need a domain?',
    body: 'You can buy a domain directly from Hostinger, then return to MiniTiendAI to connect it.',
    action: 'Find a domain at Hostinger',
    disclosure: 'Affiliate link: if you make a purchase through this link, MiniTiendAI may earn a commission at no additional cost to you.'
  }),
  pt: Object.freeze({
    eyebrow: 'Link patrocinado',
    title: 'Ainda precisa de um domínio?',
    body: 'Você pode comprar um domínio diretamente na Hostinger e depois voltar à MiniTiendAI para conectá-lo.',
    action: 'Buscar um domínio na Hostinger',
    disclosure: 'Link de afiliado: se você fizer uma compra por este link, a MiniTiendAI poderá receber uma comissão, sem custo adicional para você.'
  })
});

const APPROVED_PLACEMENTS = new Set(Object.values(AFFILIATE_PLACEMENTS));

export function isHostingerAffiliateReady() {
  if (!HOSTINGER_AFFILIATE_ENABLED || !HOSTINGER_AFFILIATE_APPROVED || !HOSTINGER_AFFILIATE_URL) return false;
  try {
    const destination = new URL(HOSTINGER_AFFILIATE_URL);
    return destination.protocol === 'https:' && !destination.username && !destination.password &&
      ![...destination.searchParams.keys()].some(key => key.toLowerCase() === 'referralcode');
  } catch { return false; }
}

export function normalizeAffiliateLocale(value) {
  const locale = String(value || '').trim().toLowerCase();
  if (locale.startsWith('en')) return 'en';
  if (locale.startsWith('pt')) return 'pt';
  return 'es';
}

export function getHostingerAffiliateCopy(locale) {
  return HOSTINGER_AFFILIATE_COPY[normalizeAffiliateLocale(locale)];
}

export function isApprovedAffiliatePlacement(value) {
  return APPROVED_PLACEMENTS.has(String(value || ''));
}

export function trackHostingerAffiliateClick(placement, locale) {
  if (!isApprovedAffiliatePlacement(placement)) return false;
  const tracker = globalThis.trackLandingEvent;
  if (typeof tracker !== 'function') return false;
  return tracker('affiliate_click', {
    partner: AFFILIATE_PARTNER_HOSTINGER,
    placement,
    locale: normalizeAffiliateLocale(locale || globalThis.document?.documentElement?.lang)
  }) === true;
}

export function renderHostingerAffiliateCard(locale, options = {}) {
  const placement = String(options.placement || AFFILIATE_PLACEMENTS.LANDING);
  if (!isApprovedAffiliatePlacement(placement)) {
    throw new TypeError(`Unsupported affiliate placement: ${placement}`);
  }
  if (!isHostingerAffiliateReady()) return '';

  const copy = getHostingerAffiliateCopy(locale);
  const headingId = String(options.headingId || `hostinger-affiliate-${placement}-title`)
    .replace(/[^a-z0-9_-]/gi, '');
  const extraClass = String(options.className || '')
    .split(/\s+/)
    .filter((className) => /^[a-z0-9_-]+$/i.test(className))
    .join(' ');
  const className = ['hostinger-affiliate-card', extraClass].filter(Boolean).join(' ');

  return `<aside class="${className}" data-affiliate-card="hostinger" aria-labelledby="${headingId}">
    <div class="hostinger-affiliate-card__copy">
      <p class="hostinger-affiliate-card__eyebrow">${copy.eyebrow}</p>
      <h2 id="${headingId}">${copy.title}</h2>
      <p>${copy.body}</p>
    </div>
    <div class="hostinger-affiliate-card__action">
      <a class="btn btn-outline" href="${HOSTINGER_AFFILIATE_URL}" target="_blank" rel="${AFFILIATE_LINK_REL}" data-affiliate-partner="${AFFILIATE_PARTNER_HOSTINGER}" data-affiliate-placement="${placement}">${copy.action}</a>
      <p class="hostinger-affiliate-card__disclosure">${copy.disclosure}</p>
    </div>
  </aside>`;
}

const browserApi = Object.freeze({
  HOSTINGER_AFFILIATE_ENABLED,
  HOSTINGER_AFFILIATE_APPROVED,
  HOSTINGER_AFFILIATE_URL,
  AFFILIATE_LINK_REL,
  AFFILIATE_PARTNER_HOSTINGER,
  AFFILIATE_PLACEMENTS,
  HOSTINGER_AFFILIATE_COPY,
  normalizeAffiliateLocale,
  getHostingerAffiliateCopy,
  isApprovedAffiliatePlacement,
  trackHostingerAffiliateClick,
  renderHostingerAffiliateCard,
  isHostingerAffiliateReady
});

if (typeof globalThis !== 'undefined') {
  globalThis.MiniTiendAffiliate = browserApi;
}

if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
  window.dispatchEvent(new window.CustomEvent('minitiendai:affiliate-config-ready'));
}
