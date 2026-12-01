import { sanitizeStoreMerchandising } from './store-merchandising.js';
import { normalizeProductCopy } from './product-copy.js';
import { STORE_ASSISTANT_TONES } from './prompts.js';
import { isPremiumStore } from './premium-plan.js';

const LOCALES = Object.freeze(['es', 'en', 'pt']);
const SOCIAL_FIELDS = Object.freeze(['instagram', 'facebook', 'tiktok', 'twitter', 'youtube', 'linkedin']);
const SEO_FIELDS = Object.freeze([
  'metaTitle',
  'metaDescription',
  'title',
  'description',
  'slogan',
  'socialBio',
  'whatsappWelcome',
  'storeSlogan',
  'instagramBio',
  'marketingCopy'
]);

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assignText(target, source, field, maxLength = 2000) {
  if (typeof source?.[field] !== 'string') return;
  target[field] = source[field].slice(0, maxLength);
}

function assignNumber(target, source, field) {
  if (typeof source?.[field] !== 'number' || !Number.isFinite(source[field])) return;
  target[field] = source[field];
}

function assignBoolean(target, source, field) {
  if (typeof source?.[field] !== 'boolean') return;
  target[field] = source[field];
}

function sanitizeTextList(value, { maxItems = 20, maxLength = 120 } = {}) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string')
    .map((item) => item.slice(0, maxLength))
    .slice(0, maxItems);
}

function sanitizeSeo(value) {
  if (!isRecord(value)) return null;
  const output = {};
  SEO_FIELDS.forEach((field) => assignText(output, value, field, field === 'metaDescription' ? 500 : 300));
  return Object.keys(output).length > 0 ? output : null;
}

function sanitizeSocialMedia(value) {
  if (!isRecord(value)) return null;
  const output = {};
  SOCIAL_FIELDS.forEach((field) => assignText(output, value, field, 500));
  return Object.keys(output).length > 0 ? output : null;
}

function sanitizeDesignSettings(value) {
  if (!isRecord(value)) return null;
  const output = {};
  for (const field of ['layoutId', 'heroStyle', 'cardStyle', 'density', 'fontPairing', 'radius', 'imageRatio', 'accentColor', 'heroFocalPoint']) {
    assignText(output, value, field, 40);
  }
  assignText(output, value, 'heroMediaUrl', 2000);
  assignBoolean(output, value, 'reviewsEnabled');
  if (Array.isArray(value.sectionOrder)) {
    output.sectionOrder = sanitizeTextList(value.sectionOrder, { maxItems: 12, maxLength: 40 });
  }
  if (Array.isArray(value.hiddenSections)) {
    output.hiddenSections = sanitizeTextList(value.hiddenSections, { maxItems: 12, maxLength: 40 });
  }
  return Object.keys(output).length > 0 ? output : null;
}

function sanitizeTestimonials(value) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 6)
    .map((item) => {
      if (typeof item === 'string') return { quote: item.slice(0, 500) };
      if (!isRecord(item)) return null;
      const output = {};
      assignText(output, item, 'quote', 500);
      assignText(output, item, 'name', 120);
      assignText(output, item, 'role', 120);
      if (Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5) output.rating = item.rating;
      return output.quote ? output : null;
    })
    .filter(Boolean);
}

function sanitizeShipping(value) {
  if (!isRecord(value)) return null;
  const output = {};
  assignBoolean(output, value, 'enabled');
  assignNumber(output, value, 'flatRate');
  assignNumber(output, value, 'freeShippingThreshold');
  assignBoolean(output, value, 'pickupEnabled');
  assignText(output, value, 'pickupAddress', 300);
  return Object.keys(output).length > 0 ? output : null;
}

// Seller-declared return window in days (0 = returns not accepted). Bounds
// keep malformed values out of structured data; absence = no declared policy.
function sanitizeReturnPolicyDays(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 365) return null;
  return value;
}

function sanitizeImageCredit(value) {
  if (!isRecord(value)) return null;
  const output = {};
  for (const field of ['attribution', 'creator', 'creatorUrl', 'license', 'licenseUrl', 'sourceUrl', 'provider']) {
    assignText(output, value, field, 500);
  }
  return Object.keys(output).length > 0 ? output : null;
}

function sanitizeVariants(value) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 10)
    .filter(isRecord)
    .map((group) => {
      const output = {
        name: typeof group.name === 'string' ? group.name.slice(0, 80) : '',
        options: sanitizeTextList(group.options, { maxItems: 30, maxLength: 100 })
      };
      if (typeof group.required === 'boolean') output.required = group.required;
      return output;
    })
    .filter((group) => group.name && group.options.length > 0);
}

function sanitizeTranslations(value, kind) {
  if (!isRecord(value)) return {};
  const output = {};
  for (const locale of LOCALES) {
    const source = value[locale];
    if (!isRecord(source)) continue;
    const translation = {};
    assignText(translation, source, 'name', 120);
    if (kind === 'product') {
      const copy = normalizeProductCopy(source.description, source.shortDescription);
      if (typeof source.description === 'string' || isRecord(source.description)) {
        translation.description = copy.description.slice(0, 2000);
      }
      if (typeof source.shortDescription === 'string' || copy.shortDescription) {
        translation.shortDescription = copy.shortDescription.slice(0, 240);
      }
    } else {
      assignText(translation, source, 'description', 1000);
    }
    if (kind === 'store') {
      const merchandising = sanitizeStoreMerchandising(source.merchandising);
      const seo = sanitizeSeo(source.seo);
      if (merchandising) translation.merchandising = merchandising;
      if (seo) translation.seo = seo;
    }
    if (Object.keys(translation).length > 0) output[locale] = translation;
  }
  return output;
}

/**
 * Public per-store assistant config. `instructions` (merchant grounding
 * notes) is deliberately excluded: it is server-side prompt material, never
 * shipped to the browser. Absent config → null → widget defaults to enabled.
 */
export function sanitizeAssistantPublicConfig(value) {
  if (!isRecord(value)) return null;
  if (value.enabled === false) return { enabled: false };
  const output = { enabled: true };
  assignText(output, value, 'name', 40);
  assignText(output, value, 'greeting', 200);
  if (STORE_ASSISTANT_TONES.includes(value.tone)) output.tone = value.tone;
  const avatar = sanitizeAssistantAvatar(value.avatar);
  if (avatar) output.avatar = avatar;
  const quickQuestions = sanitizeAssistantQuickQuestions(value.quickQuestions);
  if (quickQuestions.length) output.quickQuestions = quickQuestions;
  return output;
}

// One emoji cluster only — the merchant picker offers a curated set, and this
// guard keeps a malformed write from rendering arbitrary content. Every code
// point must be pictographic or an emoji joiner/modifier, so bidi controls
// and zero-width characters cannot ride along.
export function sanitizeAssistantAvatar(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 8) return '';
  const tokens = Array.from(trimmed);
  if (tokens.length > 3) return '';
  const isEmojiToken = token => (
    /\p{Extended_Pictographic}/u.test(token) ||
    token === '\uFE0F' || token === '\u200D' ||
    (token >= '\u{1F3FB}' && token <= '\u{1F3FF}')
  );
  if (!tokens.every(isEmojiToken)) return '';
  return tokens.join('');
}

export function sanitizeAssistantQuickQuestions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map(item => (typeof item === 'string' ? item.replace(/\s+/g, ' ').trim().slice(0, 60) : ''))
    .filter(Boolean)
    .slice(0, 4);
}

/**
 * Build the intentionally public portion of a store document. This is an
 * allowlist: ownership, Telegram routing, publication/admin state, counters,
 * timestamps and any future operational fields stay server-side by default.
 */
export function sanitizeStorefrontStore(id, value) {
  const source = isRecord(value) ? value : {};
  const output = { id: String(id || '').slice(0, 200) };
  const textFields = {
    name: 120,
    description: 2000,
    email: 320,
    phone: 60,
    address: 500,
    industry: 120,
    hours: 500,
    businessHours: 500,
    theme: 40,
    designPreset: 40,
    storeType: 40,
    defaultLocale: 10,
    logo: 2000,
    logoUrl: 2000,
    paypalMeLink: 1000,
    mercadoPagoLink: 1000,
    currency: 12,
    website: 1000,
    customDomain: 300,
    customDomainStatus: 40
  };
  Object.entries(textFields).forEach(([field, maxLength]) => assignText(output, source, field, maxLength));
  if (!output.name && typeof source.storeName === 'string') output.name = source.storeName.slice(0, 120);
  if (!output.mercadoPagoLink && typeof source.mercadopagoLink === 'string') {
    output.mercadoPagoLink = source.mercadopagoLink.slice(0, 1000);
  }
  assignNumber(output, source, 'designVersion');
  if (Array.isArray(source.keywords)) {
    output.keywords = sanitizeTextList(source.keywords, { maxItems: 30, maxLength: 80 });
  }
  if (Array.isArray(source.enabledLocales)) {
    output.enabledLocales = [...new Set(source.enabledLocales.filter((locale) => LOCALES.includes(locale)))];
  }
  const designSettings = sanitizeDesignSettings(source.designSettings);
  const merchandising = sanitizeStoreMerchandising(source.merchandising);
  const shipping = sanitizeShipping(source.shipping);
  const returnPolicyDays = sanitizeReturnPolicyDays(source.returnPolicyDays);
  const seo = sanitizeSeo(source.seo);
  const socialMedia = sanitizeSocialMedia(source.socialMedia);
  const testimonials = sanitizeTestimonials(source.testimonials);
  const translations = sanitizeTranslations(source.translations, 'store');
  if (designSettings) output.designSettings = designSettings;
  if (merchandising) output.merchandising = merchandising;
  if (shipping) output.shipping = shipping;
  if (returnPolicyDays !== null) output.returnPolicyDays = returnPolicyDays;
  if (seo) output.seo = seo;
  if (socialMedia) output.socialMedia = socialMedia;
  if (testimonials.length > 0) output.testimonials = testimonials;
  if (Object.keys(translations).length > 0) output.translations = translations;
  SOCIAL_FIELDS.forEach((field) => assignText(output, source, field, 500));
  const assistant = sanitizeAssistantPublicConfig(source.assistant);
  if (assistant) output.assistant = assistant;
  // W1: premium stores lose the "Creado con MiniTiendAI" footer branding.
  // Server-side flag — the client only ever hides, never receives plan data.
  if (isPremiumStore(source)) {
    output.hideBranding = true;
    // W10: reveals the marketing opt-in at checkout. Consent is only ever
    // recorded where the buyer could actually give it (create-order re-checks).
    output.marketingOptIn = true;
  }
  return output;
}

export function sanitizeStorefrontProduct(id, value) {
  const source = isRecord(value) ? value : {};
  const output = { id: String(id || '').slice(0, 200) };
  const textFields = {
    name: 120,
    categoryId: 200,
    image: 2000,
    imageUrl: 2000,
    paypalLink: 1000,
    mercadolibreLink: 1000,
    currency: 12
  };
  Object.entries(textFields).forEach(([field, maxLength]) => assignText(output, source, field, maxLength));
  const copy = normalizeProductCopy(source.description, source.shortDescription);
  if (typeof source.description === 'string' || isRecord(source.description)) {
    output.description = copy.description.slice(0, 2000);
  }
  if (typeof source.shortDescription === 'string' || copy.shortDescription) {
    output.shortDescription = copy.shortDescription.slice(0, 240);
  }
  for (const field of ['price', 'originalPrice', 'stock']) assignNumber(output, source, field);
  assignBoolean(output, source, 'available');
  if (Array.isArray(source.seoKeywords)) {
    output.seoKeywords = sanitizeTextList(source.seoKeywords, { maxItems: 30, maxLength: 80 });
  }
  const imageCredit = sanitizeImageCredit(source.imageCredit);
  const translations = sanitizeTranslations(source.translations, 'product');
  const variants = sanitizeVariants(source.variants);
  if (imageCredit) output.imageCredit = imageCredit;
  if (Object.keys(translations).length > 0) output.translations = translations;
  if (variants.length > 0) output.variants = variants;
  return output;
}

export function sanitizeStorefrontCategory(id, value) {
  const source = isRecord(value) ? value : {};
  const output = { id: String(id || '').slice(0, 200) };
  assignText(output, source, 'name', 120);
  assignText(output, source, 'description', 1000);
  assignText(output, source, 'image', 2000);
  assignText(output, source, 'imageUrl', 2000);
  assignNumber(output, source, 'order');
  const translations = sanitizeTranslations(source.translations, 'category');
  if (Object.keys(translations).length > 0) output.translations = translations;
  return output;
}

function recordParts(record) {
  if (record && typeof record.data === 'function') return { id: record.id, value: record.data() };
  if (isRecord(record) && Object.prototype.hasOwnProperty.call(record, 'data')) {
    return { id: record.id, value: record.data };
  }
  return { id: record?.id, value: record };
}

export function createStorefrontDto({ storeId, store, products = [], categories = [] }) {
  return {
    store: sanitizeStorefrontStore(storeId, store),
    products: products
      .map(recordParts)
      .filter(({ value }) => value?.available !== false)
      .map(({ id, value }) => sanitizeStorefrontProduct(id, value)),
    categories: categories
      .map(recordParts)
      .map(({ id, value }) => sanitizeStorefrontCategory(id, value))
  };
}
