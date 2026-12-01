import {
  LANDING_COPY,
  LANDING_ORIGIN,
  LANDING_ROUTES,
  LANDING_SECTIONS,
  getLandingCopy,
  getLandingLocale
} from '../../js/i18n-content.js';
import { isStorePublished } from './store-publication.js';
import { buildMerchantOfferFields, buildProductBrand } from './merchant-schema.js';

const SOCIAL_IMAGE_PATH = '/assets/images/landing/boutique-demo-960.jpg';
const LOGO_PATH = '/logo-minitiendai.png';
const LANDING_SEO_START = '<!-- landing-seo:start -->';
const LANDING_SEO_END = '<!-- landing-seo:end -->';
const STORE_SEO_START = '<!-- store-seo:start -->';
const STORE_SEO_END = '<!-- store-seo:end -->';
const SUPPORTED_STORE_LOCALES = Object.freeze(['es', 'en', 'pt']);
const LOCALE_CODES = Object.freeze({ es: 'es-MX', en: 'en', pt: 'pt-BR' });
const OPEN_GRAPH_LOCALES = Object.freeze({ es: 'es_MX', en: 'en_US', pt: 'pt_BR' });
// Only features that exist in the product today; no invented claims.
const SOFTWARE_FEATURES = Object.freeze({
  es: ['Tienda online editable', 'Menú digital editable', 'Creación de catálogo con IA', 'Carrito de compra', 'Pedidos por WhatsApp', 'Hasta dos negocios por cuenta gratis', 'Pagos integrados opcionales con 1% de comisión', 'Dominio propio opcional'],
  en: ['Editable online store', 'Editable digital menu', 'AI catalog creation', 'Shopping cart', 'WhatsApp orders', 'Up to two businesses per free account', 'Optional integrated payments with a 1% fee', 'Optional custom domain'],
  pt: ['Loja online editável', 'Cardápio digital editável', 'Criação de catálogo com IA', 'Carrinho de compras', 'Pedidos por WhatsApp', 'Até dois negócios por conta grátis', 'Pagamentos integrados opcionais com taxa de 1%', 'Domínio próprio opcional']
});

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function localeCode(locale) {
  return LOCALE_CODES[getLandingLocale(locale)] || LOCALE_CODES.es;
}

function openGraphLocale(locale) {
  return OPEN_GRAPH_LOCALES[getLandingLocale(locale)] || OPEN_GRAPH_LOCALES.es;
}

function canonicalForLocale(locale) {
  return LANDING_ORIGIN + LANDING_ROUTES[getLandingLocale(locale)];
}

export function buildLandingStructuredData(locale) {
  const lang = getLandingLocale(locale);
  const copy = getLandingCopy(lang);
  const canonical = canonicalForLocale(lang);
  const organizationId = LANDING_ORIGIN + '/#organization';
  const websiteId = LANDING_ORIGIN + '/#website';
  const appId = LANDING_ORIGIN + '/#software';
  const webPageId = canonical + '#webpage';
  const faqItems = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => ({
    '@type': 'Question',
    name: copy['faq-' + index + '-question'],
    acceptedAnswer: {
      '@type': 'Answer',
      text: copy['faq-' + index + '-answer']
    }
  }));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organizationId,
        name: 'MiniTiendAI',
        alternateName: ['Mini Tienda AI', 'Mini Tienda', 'minitienda'],
        url: LANDING_ORIGIN + '/',
        logo: {
          '@type': 'ImageObject',
          url: LANDING_ORIGIN + LOGO_PATH
        }
      },
      {
        '@type': 'WebSite',
        '@id': websiteId,
        url: LANDING_ORIGIN + '/',
        name: 'MiniTiendAI',
        publisher: { '@id': organizationId }
      },
      {
        '@type': 'SoftwareApplication',
        '@id': appId,
        name: 'MiniTiendAI',
        url: LANDING_ORIGIN + '/',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        featureList: SOFTWARE_FEATURES[lang],
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'MXN'
        },
        publisher: { '@id': organizationId }
      },
      {
        '@type': ['WebPage', 'FAQPage'],
        '@id': webPageId,
        url: canonical,
        name: copy['social-title'],
        description: copy['website-description'],
        inLanguage: localeCode(lang),
        isPartOf: { '@id': websiteId },
        about: { '@id': appId },
        mainEntity: faqItems
      },
      {
        '@type': 'HowTo',
        '@id': canonical + '#how-to',
        name: copy['steps-title'],
        description: copy['steps-description'],
        inLanguage: localeCode(lang),
        mainEntityOfPage: { '@id': webPageId },
        step: [
          {
            '@type': 'HowToStep',
            position: 1,
            name: copy['steps-describe-title'],
            text: copy['steps-describe-copy']
          },
          {
            '@type': 'HowToStep',
            position: 2,
            name: copy['steps-customize-title'],
            text: copy['steps-customize-copy']
          },
          {
            '@type': 'HowToStep',
            position: 3,
            name: copy['steps-publish-title'],
            text: copy['steps-publish-copy']
          }
        ]
      }
    ]
  };
}

export function renderLandingSeo(locale) {
  const lang = getLandingLocale(locale);
  const copy = getLandingCopy(lang);
  const canonical = canonicalForLocale(lang);
  const socialImage = LANDING_ORIGIN + SOCIAL_IMAGE_PATH;
  const alternateLinks = Object.entries(LANDING_ROUTES).map(([alternateLocale, route]) =>
    '<link rel="alternate" hreflang="' + localeCode(alternateLocale) + '" href="' + LANDING_ORIGIN + route + '">'
  );
  const ogAlternateTags = Object.keys(LANDING_ROUTES)
    .filter((alternateLocale) => alternateLocale !== lang)
    .map((alternateLocale) =>
      '<meta property="og:locale:alternate" content="' + openGraphLocale(alternateLocale) + '">'
    );
  const schema = JSON.stringify(buildLandingStructuredData(lang), null, 2).replace(/</g, '\\u003c');

  return [
    LANDING_SEO_START,
    '<title data-i18n="meta-title">' + escapeHtml(copy['meta-title']) + '</title>',
    '<meta name="description" content="' + escapeHtml(copy['meta-description']) + '">',
    '<meta name="author" content="MiniTiendAI">',
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">',
    '<link rel="canonical" href="' + canonical + '">',
    ...alternateLinks,
    '<link rel="alternate" hreflang="x-default" href="' + LANDING_ORIGIN + '/">',
    '<meta property="og:title" content="' + escapeHtml(copy['social-title']) + '">',
    '<meta property="og:description" content="' + escapeHtml(copy['social-description']) + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:url" content="' + canonical + '">',
    '<meta property="og:image" content="' + socialImage + '">',
    '<meta property="og:image:width" content="960">',
    '<meta property="og:image:height" content="640">',
    '<meta property="og:image:alt" content="' + escapeHtml(copy['social-image-alt']) + '">',
    '<meta property="og:site_name" content="MiniTiendAI">',
    '<meta property="og:locale" content="' + openGraphLocale(lang) + '">',
    ...ogAlternateTags,
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + escapeHtml(copy['social-title']) + '">',
    '<meta name="twitter:description" content="' + escapeHtml(copy['social-description']) + '">',
    '<meta name="twitter:image" content="' + socialImage + '">',
    '<meta name="twitter:image:alt" content="' + escapeHtml(copy['social-image-alt']) + '">',
    '<script type="application/ld+json" id="landing-structured-data">',
    schema,
    '</script>',
    LANDING_SEO_END
  ].join('\n  ');
}

function replaceMarkedBlock(html, startMarker, endMarker, replacement) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) return html;
  return html.slice(0, start) + replacement + html.slice(end + endMarker.length);
}

function findClosingTag(html, tagName, contentStart) {
  const tagPattern = new RegExp('</?' + tagName + '\\b[^>]*>', 'gi');
  tagPattern.lastIndex = contentStart;
  let depth = 1;
  let match;

  while ((match = tagPattern.exec(html))) {
    const token = match[0];
    const isClosing = token.startsWith('</');
    const isSelfClosing = /\/>$/.test(token);
    if (isClosing) {
      depth -= 1;
      if (depth === 0) {
        return { start: match.index, end: tagPattern.lastIndex };
      }
    } else if (!isSelfClosing) {
      depth += 1;
    }
  }

  return null;
}

function transformElementsByAttribute(html, attribute, transform) {
  const openPattern = new RegExp('<([a-z][a-z0-9:-]*)\\b[^>]*\\s' + attribute + '="([^"]+)"[^>]*>', 'gi');
  let output = html;
  let cursor = 0;

  while (cursor < output.length) {
    openPattern.lastIndex = cursor;
    const match = openPattern.exec(output);
    if (!match) break;

    const closing = findClosingTag(output, match[1], openPattern.lastIndex);
    if (!closing) break;

    const replacement = transform({
      key: match[2],
      openTag: match[0],
      innerHtml: output.slice(openPattern.lastIndex, closing.start),
      closeTag: output.slice(closing.start, closing.end)
    });

    output = output.slice(0, match.index) + replacement + output.slice(closing.end);
    cursor = match.index + replacement.length;
  }

  return output;
}

function localizeAttributes(html, copy) {
  const attributes = [
    ['data-i18n-title', 'title'],
    ['data-i18n-aria-label', 'aria-label'],
    ['data-i18n-alt', 'alt'],
    ['data-i18n-placeholder', 'placeholder'],
    ['data-i18n-href', 'href'],
    ['data-i18n-data-prompt', 'data-prompt']
  ];
  return html.replace(/<[a-z][^>]*>/gi, (tag) => {
    let localizedTag = tag;
    for (const [dataAttribute, targetAttribute] of attributes) {
      const keyMatch = localizedTag.match(new RegExp('\\s' + dataAttribute + '="([^"]+)"', 'i'));
      if (!keyMatch || copy[keyMatch[1]] === undefined) continue;

      const value = escapeHtml(copy[keyMatch[1]]);
      const targetPattern = new RegExp('(\\s' + targetAttribute + '=)(["\'])(.*?)\\2', 'i');
      if (targetPattern.test(localizedTag)) {
        localizedTag = localizedTag.replace(targetPattern, (full, prefix, quote) => prefix + quote + value + quote);
      } else {
        localizedTag = localizedTag.replace(
          /\s*\/?>$/,
          (ending) => ' ' + targetAttribute + '="' + value + '"' + ending
        );
      }
    }
    return localizedTag;
  });
}

function markActiveLandingLocale(html, locale) {
  return html.replace(/<a\b[^>]*\bclass="[^"]*\blang-btn\b[^"]*"[^>]*>/gi, (tag) => {
    const langMatch = tag.match(/\sdata-lang="([^"]+)"/i);
    if (!langMatch) return tag;

    const isActive = getLandingLocale(langMatch[1]) === locale;
    let localizedTag = tag
      .replace(/\saria-current="page"/gi, '')
      .replace(/class="([^"]*)"/i, (_full, classes) => {
        const nextClasses = classes.split(/\s+/).filter((name) => name && name !== 'active');
        if (isActive) nextClasses.push('active');
        return 'class="' + nextClasses.join(' ') + '"';
      });

    if (isActive) localizedTag = localizedTag.replace(/>$/, ' aria-current="page">');
    return localizedTag;
  });
}

export function renderLandingPage(template, locale) {
  const lang = getLandingLocale(locale);
  const copy = LANDING_COPY[lang];
  const sections = LANDING_SECTIONS[lang];
  let html = replaceMarkedBlock(template, LANDING_SEO_START, LANDING_SEO_END, renderLandingSeo(lang));

  html = html.replace(/<html\b[^>]*\blang="[^"]*"/i, (match) =>
    match.replace(/\blang="[^"]*"/i, 'lang="' + localeCode(lang) + '"')
  );

  html = transformElementsByAttribute(html, 'data-locale-section', (element) => {
    const section = sections[element.key];
    if (section === undefined) {
      return element.openTag + element.innerHtml + element.closeTag;
    }
    return element.openTag + section + element.closeTag;
  });

  html = transformElementsByAttribute(html, 'data-landing-remove', () => '');

  html = transformElementsByAttribute(html, 'data-i18n', (element) => {
    const value = copy[element.key];
    if (value === undefined) {
      return element.openTag + element.innerHtml + element.closeTag;
    }
    return element.openTag + value + element.closeTag;
  });

  html = localizeAttributes(html, copy);
  const discovery = {
    es: { title: 'De tu idea a tus primeros pedidos', intro: 'Guías con pasos del producto y ejemplos que puedes probar.', free: 'Tu cuenta gratuita permite hasta dos negocios activos: dos tiendas online, dos menús digitales o uno de cada tipo. No hay mensualidad de plataforma; la IA tiene límites de uso. WhatsApp y los enlaces manuales no generan comisión de MiniTiendAI. Los pagos integrados opcionales tienen una comisión del 1% más las tarifas del proveedor. El dominio propio requiere el plan Premium opcional ($999 MXN/año) y la ayuda de especialistas es opcional. Los proveedores de pago pueden cobrar sus propias comisiones.', grocery: 'Vender abarrotes por WhatsApp', groceryPath: '/tienda-de-abarrotes-online/', products: 'Elegir productos para vender por internet', productsPath: '/blog/productos-para-vender-por-internet/', help: 'Consultar las guías del producto', helpPath: '/kb.html' },
    en: { title: 'From your idea to your first orders', intro: 'Product walkthroughs and examples you can try.', free: 'Your free account supports up to two active businesses: two online stores, two digital menus or one of each. There is no platform subscription; AI has usage limits. WhatsApp and manual payment links have no MiniTiendAI commission. Optional integrated payments carry a 1% fee plus provider fees. A custom domain requires the optional Premium plan ($999 MXN/year) and specialist setup is optional. Payment providers may charge their own processing fees.', grocery: 'Take grocery orders through WhatsApp', groceryPath: '/en/grocery-store-online/', products: 'Choose products to sell online', productsPath: '/en/blog/choose-products-to-sell-online/', help: 'Explore the product guides', helpPath: '/en/kb.html' },
    pt: { title: 'Da sua ideia aos primeiros pedidos', intro: 'Guias com passos do produto e exemplos que você pode testar.', free: 'Sua conta grátis permite até dois negócios ativos: duas lojas online, dois cardápios digitais ou um de cada tipo. Não há mensalidade da plataforma; a IA tem limites de uso. WhatsApp e links manuais não têm comissão da MiniTiendAI. Pagamentos integrados opcionais têm comissão de 1% mais tarifas do provedor. O domínio próprio exige o plano Premium opcional ($999 MXN/ano) e a configuração por especialistas é opcional. Provedores de pagamento podem cobrar suas próprias taxas.', grocery: 'Receber pedidos de mercearia pelo WhatsApp', groceryPath: '/pt/mercadinho-online/', products: 'Escolher produtos para vender pela internet', productsPath: '/pt/blog/produtos-para-vender-pela-internet/', help: 'Consultar os guias do produto', helpPath: '/pt/kb.html' }
  }[lang];
  const hardware = {
    es: { title: 'Catálogo online para ferreterías', path: '/ferreteria-online/' },
    en: { title: 'Online catalogs for hardware stores', path: '/en/hardware-store-online/' },
    pt: { title: 'Catálogo online para lojas de ferragens', path: '/pt/loja-de-ferragens-online/' }
  }[lang];
  html = html.replace('</head>', '<link rel="stylesheet" href="/css/content-discovery.css">\n</head>');
  html = html.replace('</main>', `<section class="content-discovery" aria-labelledby="content-discovery-title"><h2 id="content-discovery-title">${discovery.title}</h2><p>${discovery.intro}</p><nav aria-label="${discovery.title}"><a href="${discovery.groceryPath}" data-landing-cta data-cta-name="guide_grocery" data-placement="content_discovery">${discovery.grocery}</a><a href="${hardware.path}" data-landing-cta data-cta-name="guide_hardware" data-placement="content_discovery">${hardware.title}</a><a href="${discovery.productsPath}" data-landing-cta data-cta-name="guide_products" data-placement="content_discovery">${discovery.products}</a><a href="${discovery.helpPath}" data-landing-cta data-cta-name="help_center" data-placement="content_discovery">${discovery.help}</a></nav><p class="content-discovery-limits">${discovery.free}</p></section>\n</main>`);
  if (lang !== 'es') html = html.replace(/href="\/kb.html"/g, `href="/${lang}/kb.html"`);
  return markActiveLandingLocale(preSplitLivingHeadings(html), lang);
}

// The landing scroll engine splits living headlines into per-word spans
// (js/landing-scrollfx.js splitWords) so each word can slide up masked.
// Doing that split at runtime — after first paint — re-flows the line boxes
// (inline-block wrapping) and everything under the heading shifts, which
// Lighthouse records as a ~0.2 CLS on the hero. Splitting at build time means
// the first paint already has the final metrics; the runtime splitWords guard
// (children.length > 0) skips these nodes, and the JS remains as the fallback
// for headings this transform does not match.
const SFX_HEADING_IDS = ['demo-title', 'creation-steps-title', 'capabilities-title', 'free-title', 'final-cta-title'];

function preSplitLivingHeadings(html) {
  const split = (whole, openTag, text, closeTag) => {
    if (!text || /[<>]/.test(text) || !text.trim()) return whole;
    let index = 0;
    const words = text.split(/(\s+)/).map((part) => {
      if (!part) return '';
      if (/^\s+$/.test(part)) return part;
      const word = `<span class="sfx-w" style="--wi:${index}"><span class="sfx-wi">${part}</span></span>`;
      index += 1;
      return word;
    }).join('');
    return `${openTag}${words}${closeTag}`;
  };
  let out = html.replace(/(<h1 class="hero-title"[^>]*>)([^<]*)(<\/h1>)/g, split);
  for (const id of SFX_HEADING_IDS) {
    out = out.replace(new RegExp(`(<h2 id="${id}"[^>]*>)([^<]*)(</h2>)`, 'g'), split);
  }
  return out;
}

function absoluteImageUrl(value, origin = LANDING_ORIGIN) {
  const input = String(value || '').trim();
  if (/^https:\/\//i.test(input)) return input;
  if (input.startsWith('/')) return origin + input;
  return origin + SOCIAL_IMAGE_PATH;
}

export function isPublishedStore(storeData = {}) {
  return isStorePublished(storeData);
}

function normalizeStoreLocale(value) {
  const input = String(value || '').toLowerCase();
  if (input === 'pt' || input.startsWith('pt-') || input.startsWith('pt_')) return 'pt';
  if (input === 'en' || input.startsWith('en-') || input.startsWith('en_')) return 'en';
  if (input === 'es' || input.startsWith('es-') || input.startsWith('es_')) return 'es';
  return null;
}

function normalizePublicOrigin(value) {
  if (!value) return LANDING_ORIGIN;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return LANDING_ORIGIN;
    return url.origin;
  } catch {
    return LANDING_ORIGIN;
  }
}

function localizedStoreUrl(storeId, locale, defaultLocale = 'es', publicOrigin = LANDING_ORIGIN) {
  const customOrigin = normalizePublicOrigin(publicOrigin);
  const customDomain = customOrigin !== LANDING_ORIGIN;
  // Platform stores get one clean, crawlable path per store instead of a
  // store.html query URL; custom domains keep their root.
  const base = customDomain
    ? customOrigin + '/'
    : LANDING_ORIGIN + '/tienda/' + encodeURIComponent(storeId);
  if (locale === defaultLocale) return base;
  return base + '?lang=' + encodeURIComponent(locale);
}

function hasStoreTranslation(storeData, locale) {
  const translation = storeData?.translations?.[locale];
  return Boolean(translation && typeof translation === 'object' && Object.keys(translation).length > 0);
}

export function getStoreLocaleUrls(storeId, storeData = {}, publicOrigin = LANDING_ORIGIN) {
  const defaultLocale = normalizeStoreLocale(storeData.defaultLocale) || 'es';
  const rawEnabled = Array.isArray(storeData.enabledLocales) ? storeData.enabledLocales : [defaultLocale];
  const enabledLocales = [...new Set(rawEnabled.map(normalizeStoreLocale).filter((locale) => (
    SUPPORTED_STORE_LOCALES.includes(locale)
  )))];
  if (!enabledLocales.includes(defaultLocale)) enabledLocales.unshift(defaultLocale);

  return enabledLocales.filter((locale) => (
    locale === defaultLocale || hasStoreTranslation(storeData, locale)
  )).map((locale) => ({ locale, hreflang: localeCode(locale), url: localizedStoreUrl(storeId, locale, defaultLocale, publicOrigin) }));
}

function renderStoreLocaleAlternates(storeId, storeData = {}, publicOrigin = LANDING_ORIGIN) {
  const defaultLocale = normalizeStoreLocale(storeData.defaultLocale) || 'es';
  const alternates = getStoreLocaleUrls(storeId, storeData, publicOrigin);
  if (alternates.length < 2) return [];

  return [
    ...alternates.map(({ hreflang, url }) =>
      '<link rel="alternate" hreflang="' + hreflang + '" href="' + escapeHtml(url) + '">'
    ),
    '<link rel="alternate" hreflang="x-default" href="' + escapeHtml(localizedStoreUrl(storeId, defaultLocale, defaultLocale, publicOrigin)) + '">'
  ];
}

export function resolveStoreLocale(requestedLocale, storeData = {}) {
  const defaultLocale = normalizeStoreLocale(storeData.defaultLocale) || 'es';
  const requested = normalizeStoreLocale(requestedLocale);
  const enabled = Array.isArray(storeData.enabledLocales) ? storeData.enabledLocales.map(normalizeStoreLocale) : [defaultLocale];
  return requested && enabled.includes(requested) && (requested === defaultLocale || hasStoreTranslation(storeData, requested)) ? requested : defaultLocale;
}

function translatedPublicEntity(entity, locale) {
  const translation = entity?.translations?.[locale];
  if (!translation || typeof translation !== 'object') return entity;
  return { ...entity, ...translation, seo: { ...entity.seo, ...translation.seo } };
}

export function renderStoreSeo({ storeId, storeData: baseStoreData = {}, products: rawProducts = [], publicOrigin = LANDING_ORIGIN, locale: requestedLocale }) {
  const locale = resolveStoreLocale(requestedLocale, baseStoreData);
  const storeData = translatedPublicEntity(baseStoreData, locale);
  const fallback = {
    es: { name: 'Tienda', description: 'Tienda en línea creada con MiniTiendAI' },
    en: { name: 'Store', description: 'Online store created with MiniTiendAI' },
    pt: { name: 'Loja', description: 'Loja online criada com MiniTiendAI' }
  }[locale];
  const storeName = String(storeData.name || storeData.storeName || fallback.name).trim() || fallback.name;
  const seo = storeData.seo && typeof storeData.seo === 'object' ? storeData.seo : {};
  const title = String(seo.metaTitle || storeName + ' | MiniTiendAI')
    .trim()
    .slice(0, 80);
  const description = String(
    seo.metaDescription || storeData.description || storeName + ' — ' + fallback.description
  )
    .trim()
    .slice(0, 180);
  const published = isPublishedStore(storeData);

  if (!published || !storeId) {
    return [
      STORE_SEO_START,
      '<title>' + escapeHtml(title) + '</title>',
      '<meta name="description" content="' + escapeHtml(description) + '">',
      '<meta name="robots" content="noindex, nofollow">',
      STORE_SEO_END
    ].join('\n  ');
  }

  const normalizedOrigin = normalizePublicOrigin(publicOrigin);
  const canonical = localizedStoreUrl(storeId, locale, normalizeStoreLocale(baseStoreData.defaultLocale) || 'es', normalizedOrigin);
  // WhatsApp is the primary sharing channel for published stores (80% of
  // orders), so the card must carry a real image of the business: the store
  // logo first, then the first available product photo, and only then the
  // platform fallback. A store with catalog imagery never shares a generic
  // boutique card (2026-11 growth sprint).
  const availableProducts = (Array.isArray(rawProducts) ? rawProducts : [])
    .filter((product) => product && product.available !== false);
  const firstProductImage = availableProducts
    .map((product) => product.imageUrl || product.image)
    .find(Boolean);
  const storeImage = storeData.logoUrl || storeData.logo || firstProductImage || '';
  const image = absoluteImageUrl(storeImage, normalizedOrigin);
  const isFallbackImage = !storeImage;
  const imageAlt = storeName;
  const alternateLinks = renderStoreLocaleAlternates(storeId, storeData, normalizedOrigin);
  return [
    STORE_SEO_START,
    '<title>' + escapeHtml(title) + '</title>',
    '<meta name="description" content="' + escapeHtml(description) + '">',
    '<meta name="robots" content="index, follow, max-image-preview:large">',
    '<link rel="canonical" href="' + canonical + '">',
    ...alternateLinks,
    '<meta property="og:title" content="' + escapeHtml(title) + '">',
    '<meta property="og:description" content="' + escapeHtml(description) + '">',
    '<meta property="og:url" content="' + canonical + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="' + openGraphLocale(locale) + '">',
    '<meta property="og:image" content="' + escapeHtml(image) + '">',
    // Dimensions are only asserted for the known platform fallback asset;
    // remote logos/product photos have arbitrary intrinsic sizes.
    ...(isFallbackImage ? [
      '<meta property="og:image:width" content="960">',
      '<meta property="og:image:height" content="640">'
    ] : []),
    '<meta property="og:image:alt" content="' + escapeHtml(imageAlt) + '">',
    '<meta property="og:site_name" content="MiniTiendAI">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + escapeHtml(title) + '">',
    '<meta name="twitter:description" content="' + escapeHtml(description) + '">',
    '<meta name="twitter:image" content="' + escapeHtml(image) + '">',
    '<meta name="twitter:image:alt" content="' + escapeHtml(imageAlt) + '">',
    STORE_SEO_END
  ].join('\n  ');
}

export function renderStorePage(template, context) {
  let html = replaceMarkedBlock(template, STORE_SEO_START, STORE_SEO_END, renderStoreSeo(context));
  // Only the anonymous API's intentionally public DTO enters this renderer.
  // Unpublished drafts never get public body content or a schema snapshot.
  if (!context.storeId || !isPublishedStore(context.storeData || {})) return html;
  const locale = resolveStoreLocale(context.locale, context.storeData);
  const store = translatedPublicEntity(context.storeData, locale);
  const products = (Array.isArray(context.products) ? context.products : []).filter((product) => product.available !== false).map((product) => translatedPublicEntity(product, locale));
  const categories = (Array.isArray(context.categories) ? context.categories : []).map((category) => translatedPublicEntity(category, locale));
  const canonical = localizedStoreUrl(context.storeId, locale, normalizeStoreLocale(context.storeData.defaultLocale) || 'es', context.publicOrigin);
  const text = {
    es: { products: 'Productos', all: 'Todos los productos', categories: 'Categorías de productos', empty: 'No hay productos disponibles.', stock: 'Agotado', confirm: 'Confirma disponibilidad, entrega y pago con el negocio.', loading: 'El catálogo se está preparando para recibir tu pedido.' },
    en: { products: 'Products', all: 'All products', categories: 'Product categories', empty: 'No products are currently available.', stock: 'Out of stock', confirm: 'Confirm availability, fulfilment and payment with the business.', loading: 'The catalog is preparing to take your order.' },
    pt: { products: 'Produtos', all: 'Todos os produtos', categories: 'Categorias de produtos', empty: 'Nenhum produto disponível.', stock: 'Esgotado', confirm: 'Confirme disponibilidade, entrega e pagamento com o negócio.', loading: 'O catálogo está se preparando para receber seu pedido.' }
  }[locale];
  const categoryNames = new Map(categories.map((category) => [String(category.id), category.name || '']));
  const categoryHtml = `<a class="category-btn" href="#products-grid">${text.all}</a>` + categories.map((category) => {
    const product = products.find((candidate) => String(candidate.categoryId) === String(category.id));
    const label = escapeHtml(category.name || '');
    return product
      ? `<a class="category-btn" data-store-ssr-category href="#product-${escapeHtml(encodeURIComponent(product.id))}">${label}</a>`
      : `<span class="category-label" data-store-ssr-category>${label}</span>`;
  }).join('');
  const money = (product) => {
    if (typeof product.price !== 'number' || !Number.isFinite(product.price)) return '';
    const currency = /^[A-Z]{3}$/.test(product.currency || store.currency || '') ? (product.currency || store.currency) : 'MXN';
    try { return new Intl.NumberFormat(localeCode(locale), { style: 'currency', currency }).format(product.price); } catch { return String(product.price); }
  };
  const productHtml = products.length ? products.map((product) => {
    const image = absoluteImageUrl(product.imageUrl || product.image, context.publicOrigin);
    const category = categoryNames.get(String(product.categoryId));
    return `<article class="product-card" id="product-${escapeHtml(product.id)}" data-store-ssr-product>${product.imageUrl || product.image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(product.name || '')}" width="480" height="480" loading="lazy" decoding="async">` : ''}<div class="product-info">${category ? `<p class="product-category">${escapeHtml(category)}</p>` : ''}<h2>${escapeHtml(product.name || '')}</h2><p>${escapeHtml(product.shortDescription || product.description || '')}</p><p>${escapeHtml(money(product))}</p>${product.stock === 0 ? `<p>${text.stock}</p>` : ''}</div></article>`;
  }).join('') : `<p>${text.empty}</p>`;
  const replacements = { 'store-name': escapeHtml(store.name || store.storeName || ''), 'store-description': escapeHtml(store.description || ''), 'categories-nav': categoryHtml, 'products-grid': productHtml };
  // Target only the non-void containers we own; unrelated <img id> elements
  // must not stop traversal before the store heading and catalog.
  for (const [id, content] of Object.entries(replacements)) {
    const pattern = new RegExp(`<([a-z][a-z0-9:-]*)\\b[^>]*\\bid="${id}"[^>]*>`, 'i');
    const match = pattern.exec(html);
    if (!match) continue;
    const contentStart = match.index + match[0].length;
    const closing = findClosingTag(html, match[1], contentStart);
    if (closing) html = html.slice(0, contentStart) + content + html.slice(closing.start);
  }
  html = html.replace(/<html\b[^>]*\blang="[^"]*"/i, (match) => match.replace(/lang="[^"]*"/, `lang="${localeCode(locale)}"`))
    .replace(/<body\b([^>]*?)class="([^"]*)"/, (_match, before, classes) => `<body${before}class="${classes.split(/\s+/).filter((name) => name !== 'store-pending').join(' ')}"`)
    .replace(/(<div\b[^>]*id="store-shell-loader"[^>]*)(>)/, '$1 hidden style="display:none"$2');
  // Before enhancement these are ordinary in-page links, not filtering tabs.
  html = html.replace(/<nav\b[^>]*id="categories-nav"[^>]*>/, (tag) => tag.replace(/\srole="[^"]*"/, '').replace(/\saria-label="[^"]*"/, ` aria-label="${text.categories}"`))
    .replace(/<div\b[^>]*id="categories-section"[^>]*>/, (tag) => tag.replace(/\saria-label="[^"]*"/, ` aria-label="${text.categories}"`))
    .replace(/<div\b[^>]*id="products-grid"[^>]*>/, (tag) => tag.replace(/\srole="[^"]*"/, ' role="region"').replace(/\saria-labelledby="[^"]*"/, ` aria-label="${text.products}"`));
  const graph = [{ '@type': store.storeType === 'menu' ? 'Restaurant' : 'Store', '@id': canonical + '#store', name: store.name || store.storeName || '', description: store.description || '', url: canonical,
    // Local entity data comes straight from the public storefront DTO; a
    // crawler without JavaScript still sees the business's real details.
    ...(store.address ? { address: { '@type': 'PostalAddress', streetAddress: store.address } } : {}),
    ...(store.phone ? { telephone: store.phone } : {}),
    ...(typeof store.hours === 'string' && store.hours.trim() ? { openingHours: store.hours.trim().slice(0, 200) } : {})
  }, {
    '@type': 'ItemList', '@id': canonical + '#catalog', name: text.products, numberOfItems: products.length,
    itemListElement: products.map((product, index) => {
      const offerCurrency = /^[A-Z]{3}$/.test(String(product.currency || store.currency || '')) ? String(product.currency || store.currency).toUpperCase() : 'MXN';
      const brand = buildProductBrand(store.name || store.storeName);
      return { '@type': 'ListItem', position: index + 1, item: {
      '@type': 'Product', name: product.name || '', description: product.shortDescription || product.description || '', url: canonical + '#product-' + encodeURIComponent(product.id),
      ...((product.imageUrl || product.image) ? { image: absoluteImageUrl(product.imageUrl || product.image, context.publicOrigin) } : {}),
      ...(brand ? { brand } : {}),
      ...(typeof product.price === 'number' && Number.isFinite(product.price) && product.price >= 0 ? { offers: { '@type': 'Offer', price: product.price, priceCurrency: offerCurrency, availability: product.stock === 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', ...buildMerchantOfferFields(store, offerCurrency) } } : {})
    } }; })
  }];
  const schema = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  html = html.replace('</head>', `<script type="application/ld+json" data-minitiendai-jsonld="server"${context.nonce ? ` nonce="${context.nonce}"` : ''}>${schema}</script>\n</head>`);
  // Shoppers install the STORE's app identity, not the platform manifest. On
  // custom domains the same-origin endpoint resolves the tenant by hostname.
  const manifestHref = context.publicOrigin
    ? '/api/store-manifest'
    : `/api/store-manifest?id=${encodeURIComponent(context.storeId)}`;
  html = html.replace('<link rel="manifest" href="/manifest.json">', `<link rel="manifest" href="${manifestHref}">`);
  // Hydration data island: embeds the same public payload the anonymous API
  // returns (raw entities with their translations maps) so store.js can skip
  // the refetch and, when the shopper's locale matches this render, the
  // immediate catalog repaint. Draft/preview pages returned early above and
  // never carry an island. Unapproved AI translations (pendingTranslations)
  // stay server-private: the SSR body never renders them and neither may the
  // island's data.
  const publicEntity = (entity) => {
    if (!entity || typeof entity !== 'object') return entity;
    const publicFields = { ...entity };
    for (const field of ['pendingTranslations', 'translationSourceHashes', 'acquisition', 'firstPublication']) {
      delete publicFields[field];
    }
    return publicFields;
  };
  const island = JSON.stringify({
    store: publicEntity(context.storeData || {}),
    products: (Array.isArray(context.products) ? context.products : []).map(publicEntity),
    categories: (Array.isArray(context.categories) ? context.categories : []).map(publicEntity),
    ssrLocale: locale
  }).replace(/</g, '\\u003c');
  html = html.replace('</body>', `<script type="application/json" id="store-data-island">${island}</script>\n</body>`);
  return html;
}

export function parseFirestoreValue(value = {}) {
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.integerValue !== undefined) return Number(value.integerValue);
  if (value.doubleValue !== undefined) return Number(value.doubleValue);
  if (value.booleanValue !== undefined) return Boolean(value.booleanValue);
  if (value.nullValue !== undefined) return null;
  if (value.timestampValue !== undefined) return value.timestampValue;
  if (value.mapValue !== undefined) {
    return parseFirestoreDoc(value.mapValue.fields || {});
  }
  if (value.arrayValue !== undefined) {
    return (value.arrayValue.values || []).map(parseFirestoreValue);
  }
  return undefined;
}

export function parseFirestoreDoc(fields = {}) {
  // Audit B7: skip prototype-chain keys — this object is later merged into
  // page data, so a crafted field named __proto__/constructor/prototype must
  // never reach an assignment.
  const result = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    result[key] = parseFirestoreValue(value);
  }
  return result;
}

export const SEO_MARKERS = Object.freeze({
  landingStart: LANDING_SEO_START,
  landingEnd: LANDING_SEO_END,
  storeStart: STORE_SEO_START,
  storeEnd: STORE_SEO_END
});
