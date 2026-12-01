// Shared factual-grounding layer for StoreCraft AI final generations.
//
// Every accepted final-generation path (quick generate-store, wizard final
// step, streamed generate-store responses) passes through
// finalizeGeneratedStorePackage so a saveable package always carries the same
// deterministic distinction between merchant-supplied facts and AI
// suggestions. Commercial facts the AI produced (catalog prices, merchandising
// claims) are marked for merchant review; the store cannot be published until
// that review is confirmed server-side (see api/stores/review.js and the
// publication readiness gate).

import { applyGenerationContract } from './store-generation-contract.js';
import { sanitizeImageSearchQuery } from './product-images.js';
import { sanitizeStoreMerchandising } from './store-merchandising.js';
import { MERCHANDISING_LIMITS, STORE_TEXT_LIMITS } from './store-design.js';

// Display currencies a store can be created in (Latin America, North America
// and Europe). Integrated payments remain gated to MXN in
// api/lib/payment-checkout.js; every other currency sells through WhatsApp and
// manual payment links, which are currency-agnostic.
export const GENERATION_CURRENCIES = Object.freeze([
  'MXN', 'USD', 'EUR', 'CAD', 'GBP', 'CHF', 'PLN',
  'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'UYU', 'BOB', 'PYG', 'GTQ', 'DOP', 'CRC'
]);
export const DEFAULT_GENERATION_CURRENCY = 'MXN';

export const PRICE_STATUS = Object.freeze({
  SUGGESTED: 'ai_suggested',
  UNCONFIRMED: 'unconfirmed',
  MERCHANT: 'merchant_set'
});

export const MAX_PRODUCT_PRICE = 999999;

// Trust/announcement copy patterns the model must not assert on the merchant's
// behalf. Suggested badges matching these operational or third-party claims
// are dropped deterministically; the merchant can add real ones after review.
const UNVERIFIABLE_CLAIM_PATTERNS = [
  // Delivery promises and shipping terms.
  /entreg|delivery|env[íi]o|shipping|despacho|frete/i,
  // Payment security / payment readiness.
  /pago[s]? seguro|secure payment|pagamento seguro|paymen[t]? safe|stripe|paypal|mercadopago|mercado pago/i,
  // Origin / nationality claims.
  /hecho en m[ée]xico|made in mexico|feito no m[ée]xico|origen mexicano|mexican origin|100% mexican|product mexican/i,
  // Certifications and third-party endorsements.
  /certific|organic|org[áa]nic|halal|kosher|iso\s?\d|haccp|fair trade|comercio justo/i,
  // Guarantees, refunds and returns.
  /garant|guarantee|devoluci|reembolso|refund|returns?|satisfacci[óo]n/i,
  // Availability and support promises.
  /24\/7|siempre disponible|always available|atenci[óo]n inmediata|soporte 24/i
];

// Announcements must not invent discounts, deadlines or stock pressure.
const INVENTED_OFFER_PATTERNS = [
  /\d+\s*%/,
  /\bdescuent/i,
  /\bdiscount/i,
  /\bdesconto/i,
  /\boferta limitada/i,
  /\blimited (time|offer)/i,
  /\bpromoci[óo]n\b/i,
  /\bpromo[çc][ãa]o\b/i,
  /(ú|últim|ultim)[oa]?s? unidades/i,
  /\blast (units|items)/i,
  /\benv[íi]o gratis\b/i,
  /\bfree shipping\b/i,
  /\bfrete gr[áa]tis\b/i
];

function cleanString(value, maxLength) {
  return Array.from(String(value || ''))
    .map(character => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 ? ' ' : character;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function normalizeGenerationCurrency(value) {
  const token = String(value || '').trim().toUpperCase();
  return GENERATION_CURRENCIES.includes(token) ? token : DEFAULT_GENERATION_CURRENCY;
}

const CURRENCY_LABELS = Object.freeze({
  MXN: 'Mexican pesos (MXN)', USD: 'US dollars (USD)', EUR: 'euros (EUR)', CAD: 'Canadian dollars (CAD)',
  GBP: 'pounds sterling (GBP)', CHF: 'Swiss francs (CHF)', PLN: 'Polish zloty (PLN)',
  BRL: 'Brazilian reais (BRL)', ARS: 'Argentine pesos (ARS)', CLP: 'Chilean pesos (CLP)',
  COP: 'Colombian pesos (COP)', PEN: 'Peruvian soles (PEN)', UYU: 'Uruguayan pesos (UYU)',
  BOB: 'Bolivian bolivianos (BOB)', PYG: 'Paraguayan guaranies (PYG)', GTQ: 'Guatemalan quetzales (GTQ)',
  DOP: 'Dominican pesos (DOP)', CRC: 'Costa Rican colones (CRC)'
});

export function currencyLabel(currency) {
  const code = normalizeGenerationCurrency(currency);
  return CURRENCY_LABELS[code] || code;
}

/**
 * Deterministic price policy for generated catalog entries.
 * - A finite, non-negative number is a suggestion the merchant must review.
 *   Zero is intentional (existing business rules treat 0 as a valid free /
 *   on-request price) and stays a suggestion.
 * - Anything else (missing, NaN, negative, non-numeric, Infinity) becomes an
 *   explicit unconfirmed null price. It is never converted into a sellable
 *   number, and publication stays blocked until the merchant sets one.
 */
export function classifyGeneratedPrice(value) {
  const parsed = typeof value === 'number' ? value : parseFloat(value);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return { price: Math.min(Math.round(parsed * 100) / 100, MAX_PRODUCT_PRICE), priceStatus: PRICE_STATUS.SUGGESTED };
  }
  return { price: null, priceStatus: PRICE_STATUS.UNCONFIRMED };
}

export function isUnverifiableClaim(text) {
  const value = String(text || '');
  return UNVERIFIABLE_CLAIM_PATTERNS.some(pattern => pattern.test(value));
}

export function isInventedOffer(text) {
  const value = String(text || '');
  return INVENTED_OFFER_PATTERNS.some(pattern => pattern.test(value));
}

/**
 * Filters suggested trust badges down to copy the merchant can honestly keep.
 * Operational claims (delivery, payments, origin, certifications, guarantees)
 * are dropped unless the merchant explicitly writes them later.
 */
export function filterSuggestedTrustBadges(badges, maxItems = MERCHANDISING_LIMITS.trustBadgeMaxItems) {
  if (!Array.isArray(badges)) return [];
  return badges
    .map(badge => cleanString(badge, MERCHANDISING_LIMITS.trustBadgeMaxLength))
    .filter(Boolean)
    .filter(badge => !isUnverifiableClaim(badge))
    .slice(0, maxItems);
}

/**
 * Announcement salvage: instead of losing the whole message when one sentence
 * invents an offer, only the offending sentences are dropped. A message that
 * is nothing but the invented offer still ends up empty — the truth gate is
 * never loosened, only needless collateral loss is avoided.
 */
export function filterSuggestedAnnouncement(value) {
  const announcement = cleanString(value, MERCHANDISING_LIMITS.announcement);
  if (!announcement || !isInventedOffer(announcement)) return announcement;
  const kept = announcement
    .split(/(?<=[.!?])\s+/)
    .filter(sentence => sentence.trim() && !isInventedOffer(sentence))
    .join(' ')
    .trim();
  return kept ? cleanString(kept, MERCHANDISING_LIMITS.announcement) : '';
}

export function generatedPackageStructureError(storeData) {
  if (!storeData || typeof storeData !== 'object') return 'ai_invalid_structure';
  if (!storeData.store || typeof storeData.store !== 'object' || Array.isArray(storeData.store)) return 'ai_invalid_structure';
  if (!Array.isArray(storeData.categories) || storeData.categories.length === 0) return 'ai_invalid_structure';
  if (!Array.isArray(storeData.products) || storeData.products.length === 0) return 'ai_invalid_structure';
  return null;
}

// Locale-aware placeholders for degenerate names the gate still has to fill.
const FALLBACK_CATEGORY_NAME = Object.freeze({ es: 'Categoría', en: 'Category', pt: 'Categoria' });
const FALLBACK_PRODUCT_NAME = Object.freeze({ es: 'Producto', en: 'Product', pt: 'Produto' });

function localeFallback(table, locale) {
  const normalized = String(locale || '').trim().toLowerCase().split('-')[0];
  return table[normalized === 'en' || normalized === 'pt' ? normalized : 'es'];
}

/**
 * Single server-side finalizer for generated store packages. Equivalent for
 * every final-generation path: structure checks, field sanitization, price
 * classification, factual-claim filtering, generation-contract application and
 * the review marker. Returns the mutated package. Throws Error objects
 * carrying `generationCode` for structure/count failures so each endpoint can
 * map them to its own response contract.
 */
export function finalizeGeneratedStorePackage(storeData, context = {}, options = {}) {
  const structureError = generatedPackageStructureError(storeData);
  if (structureError) {
    const error = new Error('Invalid generated store structure');
    error.generationCode = structureError;
    throw error;
  }
  const minProducts = Number.isInteger(options.minProducts) && options.minProducts > 0 ? options.minProducts : 4;
  const strict = options.strict === true;
  if (storeData.products.length < minProducts) {
    const error = new Error(`Generated catalog needs at least ${minProducts} products`);
    error.generationCode = 'ai_too_few_products';
    throw error;
  }
  if (strict && (storeData.products.length > 30 || storeData.categories.length > 12)) {
    const error = new Error('Generated catalog exceeds the wizard limits');
    error.generationCode = 'ai_invalid_structure';
    throw error;
  }
  if (strict) {
    for (const category of storeData.categories) {
      if (!category || typeof category !== 'object' || !String(category.name || '').trim()) {
        const error = new Error('Generated category is missing a name');
        error.generationCode = 'ai_invalid_structure';
        throw error;
      }
    }
  }
  if (storeData.products.length > 30) storeData.products = storeData.products.slice(0, 30);
  if (storeData.categories.length > 12) storeData.categories = storeData.categories.slice(0, 12);

  const currency = normalizeGenerationCurrency(context.currency);
  const outputLocale = String(context.sourceLocale || 'es').toLowerCase().split('-')[0];
  const fallbackCategoryName = localeFallback(FALLBACK_CATEGORY_NAME, outputLocale);
  const fallbackProductName = localeFallback(FALLBACK_PRODUCT_NAME, outputLocale);
  let unconfirmedPrices = 0;

  for (const category of storeData.categories) {
    category.name = cleanString(category.name, STORE_TEXT_LIMITS.categoryName) || fallbackCategoryName;
    category.description = cleanString(category.description, STORE_TEXT_LIMITS.categoryDescription);
  }

  const strictFailure = message => {
    const error = new Error(message);
    error.generationCode = 'ai_invalid_structure';
    throw error;
  };

  for (const product of storeData.products) {
    if (strict) {
      // The guided wizard has always refused malformed catalogs instead of
      // salvaging them; keep that stricter contract on its final step.
      if (!product || typeof product !== 'object' || !String(product.name || '').trim()) {
        strictFailure('Generated product is missing a name');
      }
      const rawPrice = typeof product.price === 'number' ? product.price : parseFloat(product.price);
      if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > MAX_PRODUCT_PRICE) {
        strictFailure('Generated product has an invalid price');
      }
      if (!Number.isInteger(product.categoryIndex)
        || product.categoryIndex < 0
        || product.categoryIndex >= storeData.categories.length) {
        strictFailure('Generated product references an unknown category');
      }
    }
    const classified = classifyGeneratedPrice(product.price);
    if (product.priceStatus === PRICE_STATUS.MERCHANT) {
      // The dashboard review editor marks explicit merchant entries; the
      // number itself still has to be a valid, finite price.
      const parsed = typeof product.price === 'number' ? product.price : parseFloat(product.price);
      if (!Number.isFinite(parsed) || parsed < 0) {
        product.price = null;
        product.priceStatus = PRICE_STATUS.UNCONFIRMED;
        unconfirmedPrices += 1;
      } else {
        product.price = Math.min(Math.round(parsed * 100) / 100, MAX_PRODUCT_PRICE);
      }
    } else {
      product.price = classified.price;
      product.priceStatus = classified.priceStatus;
      if (classified.priceStatus === PRICE_STATUS.UNCONFIRMED) unconfirmedPrices += 1;
    }
    product.name = cleanString(product.name, STORE_TEXT_LIMITS.productName) || fallbackProductName;
    product.description = cleanString(product.description, STORE_TEXT_LIMITS.productDescription);
    if (product.shortDescription !== undefined) {
      const short = cleanString(product.shortDescription, STORE_TEXT_LIMITS.shortDescription);
      if (short) product.shortDescription = short;
      else delete product.shortDescription;
    }
    product.imageSearchQuery = sanitizeImageSearchQuery(product.imageSearchQuery);
    if (typeof product.categoryIndex !== 'number'
      || !Number.isInteger(product.categoryIndex)
      || product.categoryIndex < 0
      || product.categoryIndex >= storeData.categories.length) {
      product.categoryIndex = 0;
    }
    // Stock levels and discounts are merchant facts. A generated package
    // never carries them, whatever the provider returned.
    delete product.stock;
    delete product.originalPrice;
  }

  const store = storeData.store;
  store.name = cleanString(store.name, STORE_TEXT_LIMITS.storeName);
  store.description = cleanString(store.description, STORE_TEXT_LIMITS.storeDescription);
  if (typeof store.keywords === 'string') {
    store.keywords = store.keywords.split(',').map(keyword => keyword.trim()).filter(Boolean);
  }
  if (!Array.isArray(store.keywords)) store.keywords = [];

  // Hours and addresses are commercial facts: the generator has no source for
  // them. They are dropped unless the merchant supplied them in the context.
  const merchantHours = cleanString(context.businessHours || context.hours, 500);
  const merchantAddress = cleanString(context.address, 300);
  store.businessHours = merchantHours;
  store.address = merchantAddress;
  if (!merchantHours) delete store.businessHours;
  if (!merchantAddress) delete store.address;

  if (store.merchandising && typeof store.merchandising === 'object') {
    const sanitized = sanitizeStoreMerchandising(store.merchandising);
    if (sanitized) {
      const merchandising = { ...sanitized };
      merchandising.announcement = filterSuggestedAnnouncement(merchandising.announcement);
      merchandising.trustBadges = filterSuggestedTrustBadges(merchandising.trustBadges);
      // Featured names must exact-match a finalized products[].name (same
      // trim+case-fold comparison the storefront carousel uses). The client
      // previously rescued fuzzy/partial names with includes(), which silently
      // degraded merchandising — reject them here instead, so what ships is
      // exactly what the storefront will highlight.
      const finalizedProductNames = new Set(storeData.products
        .map(product => String(product?.name || '').trim().toLowerCase())
        .filter(Boolean));
      merchandising.featuredProductNames = merchandising.featuredProductNames
        .filter(name => finalizedProductNames.has(String(name || '').trim().toLowerCase()));
      const hasContent = [merchandising.heroHeadline, merchandising.heroSubheadline,
        merchandising.announcement, ...(merchandising.trustBadges || []),
        ...(Array.isArray(merchandising.featuredProductNames) ? merchandising.featuredProductNames : [])]
        .some(Boolean);
      if (hasContent) store.merchandising = merchandising;
      else delete store.merchandising;
    } else {
      delete store.merchandising;
    }
  }

  applyGenerationContract(storeData, context);

  const reasons = ['ai_catalog'];
  if (unconfirmedPrices > 0 || storeData.products.some(product => product.priceStatus !== PRICE_STATUS.MERCHANT)) {
    reasons.push('ai_prices');
  }
  if (storeData.store.merchandising) reasons.push('ai_merchandising');

  storeData.currency = currency;
  storeData.review = {
    required: true,
    reasons: [...new Set(reasons)],
    catalogIllustrative: true,
    unconfirmedPrices,
    generatedAt: new Date().toISOString()
  };
  return storeData;
}

/**
 * Server-owned review state persisted on AI-created store documents. Only the
 * Admin SDK (serverless APIs) can write it; Firestore rules freeze the field
 * for client SDK updates.
 */
export function buildCreationReviewState(packageReview = {}) {
  const reasons = Array.isArray(packageReview.reasons) && packageReview.reasons.length > 0
    ? [...new Set(packageReview.reasons.map(reason => cleanString(reason, 40)).filter(Boolean))]
    : ['ai_catalog'];
  return {
    required: true,
    reasons,
    catalogIllustrative: true,
    factsConfirmed: false,
    confirmedAt: null,
    setAt: new Date().toISOString()
  };
}

/**
 * Publication gate: AI-generated stores with a pending review cannot publish.
 * Legacy stores (no aiReview) and merchant-authored stores pass untouched.
 */
export function aiReviewSatisfied(store) {
  const review = store?.aiReview;
  if (!review || review.required !== true) return true;
  return review.factsConfirmed === true;
}
