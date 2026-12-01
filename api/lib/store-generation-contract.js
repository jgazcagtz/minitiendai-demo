import {
  applyStoreDesignFields,
  DESIGN_PRESET_IDS,
  DESIGN_VERSION,
  THEME_IDS
} from './store-design.js';
import { currencyLabel, normalizeGenerationCurrency } from './generated-store-review.js';

export const STORE_GENERATION_CONTRACT_VERSION = 3;
export const STORE_GENERATION_LOCALES = Object.freeze(['es', 'en', 'pt']);
export const STORE_GENERATION_LAYOUTS = Object.freeze(['market', 'editorial', 'menu', 'catalog', 'showcase']);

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

function allowedValue(value, values) {
  const cleaned = cleanString(value, 80);
  return values.includes(cleaned) ? cleaned : '';
}

export function normalizeGenerationContext(value = {}, defaults = {}) {
  const context = value && typeof value === 'object' ? value : {};
  const sourceLocale = allowedValue(context.sourceLocale || defaults.language, STORE_GENERATION_LOCALES) || 'es';
  const storeType = (context.storeType || defaults.storeType) === 'menu' ? 'menu' : 'store';

  return {
    contractVersion: STORE_GENERATION_CONTRACT_VERSION,
    storeType,
    sourceLocale,
    currency: normalizeGenerationCurrency(context.currency),
    storeName: cleanString(context.storeName, 100),
    storeDescription: cleanString(context.storeDescription, 1200),
    whatsappNumber: cleanString(context.whatsappNumber, 40),
    industry: cleanString(context.industry, 100),
    theme: allowedValue(context.theme, THEME_IDS),
    designPreset: allowedValue(context.designPreset, DESIGN_PRESET_IDS),
    layoutId: allowedValue(context.layoutId, STORE_GENERATION_LAYOUTS),
    operationKey: cleanString(context.operationKey, 160),
    businessHours: cleanString(context.businessHours, 500),
    address: cleanString(context.address, 300)
  };
}

export function generationContextPrompt(context) {
  const normalized = normalizeGenerationContext(context, context);
  const values = [
    normalized.storeName && `Merchant name (keep exactly): ${normalized.storeName}`,
    normalized.storeDescription && `Merchant brief: ${normalized.storeDescription}`,
    normalized.industry && `Merchant industry (keep): ${normalized.industry}`,
    normalized.theme && `Merchant color choice (must win): ${normalized.theme}`,
    normalized.designPreset && `Merchant visual preset (must win): ${normalized.designPreset}`,
    normalized.layoutId && `Merchant layout choice (must win): ${normalized.layoutId}`,
    `Merchant currency (all prices must use it): ${currencyLabel(normalized.currency)}`,
    `Source locale: ${normalized.sourceLocale}`
  ].filter(Boolean);
  return values.join('\n');
}

export function applyGenerationContract(storeData, rawContext = {}) {
  if (!storeData?.store || !Array.isArray(storeData.categories) || !Array.isArray(storeData.products)) {
    return storeData;
  }

  const context = normalizeGenerationContext(rawContext, rawContext);
  const store = storeData.store;

  // Explicit merchant choices are authoritative. Blank values mean Auto and
  // allow the generator/registry to choose an appropriate design.
  if (context.storeName) store.name = context.storeName;
  if (context.industry) store.industry = context.industry;
  if (context.theme) store.theme = context.theme;
  if (context.designPreset) store.designPreset = context.designPreset;
  if (context.layoutId) {
    store.designSettings = {
      ...(store.designSettings && typeof store.designSettings === 'object' ? store.designSettings : {}),
      layoutId: context.layoutId
    };
  }

  store.defaultLocale = context.sourceLocale;
  store.enabledLocales = [context.sourceLocale];
  store.designVersion = DESIGN_VERSION;

  applyStoreDesignFields(store, {
    storeType: context.storeType,
    name: store.name,
    description: store.description,
    industry: store.industry,
    keywords: store.keywords
  });

  // The active registry owns the exact persisted design version. Store Studio
  // itself remains contract v3 even while legacy v1/v2 records are normalized.
  store.designVersion = DESIGN_VERSION;
  storeData.storeType = context.storeType;
  storeData.sourceLocale = context.sourceLocale;
  storeData.currency = context.currency;
  if (context.whatsappNumber) storeData.whatsappNumber = context.whatsappNumber;
  return storeData;
}
