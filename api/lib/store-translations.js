import { createHash } from 'node:crypto';
import { normalizeProductCopy } from './product-copy.js';

export const TRANSLATION_BATCH_SIZE = 25;
const FIELDS = Object.freeze({ store: ['name', 'description'], product: ['name', 'description', 'shortDescription'], category: ['name', 'description'] });
const text = value => typeof value === 'string' ? value.trim().slice(0, 2000) : '';

export function translationSource(kind, entity = {}) {
  const copy = Object.fromEntries(FIELDS[kind].map(field => [field, text(entity[field])]));
  if (kind === 'product') {
    const productCopy = normalizeProductCopy(entity.description, entity.shortDescription);
    copy.description = text(productCopy.description);
    copy.shortDescription = text(productCopy.shortDescription);
  }
  if (kind === 'store') {
    copy.merchandising = Object.fromEntries(['heroHeadline', 'heroSubheadline', 'announcement'].map(field => [field, text(entity.merchandising?.[field])]));
    copy.seo = { metaTitle: text(entity.seo?.metaTitle || entity.seo?.title), metaDescription: text(entity.seo?.metaDescription || entity.seo?.description) };
  }
  return copy;
}

export function translationFingerprint(kind, entity) {
  return createHash('sha256').update(JSON.stringify(translationSource(kind, entity))).digest('hex');
}

// Only text can cross the AI boundary; truncated answers remain pending.
export function validateTranslationCopy(kind, source, candidate) {
  const expected = translationSource(kind, source);
  const input = candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : {};
  function pick(shape, value) {
    const result = {};
    for (const [key, original] of Object.entries(shape)) {
      if (typeof original === 'object') result[key] = pick(original, value?.[key]);
      else {
        const translated = text(value?.[key]);
        if (original && !translated) throw new Error(`Missing translated field: ${key}`);
        if (original && translated) result[key] = translated;
      }
    }
    return result;
  }
  return pick(expected, input);
}

export function pendingTranslationIsCurrent(kind, entity, locale, sourceLocale) {
  const pending = entity?.pendingTranslations?.[locale];
  if (!pending || (sourceLocale && pending.sourceLocale !== sourceLocale)
    || pending.sourceHash !== translationFingerprint(kind, entity)) return false;
  try { validateTranslationCopy(kind, entity, pending.copy); return true; } catch { return false; }
}

export function translationProgress(entities, locale) {
  const sourceLocale = entities.find(item => item.kind === 'store')?.data.defaultLocale || 'es';
  const completed = entities.filter(item => pendingTranslationIsCurrent(item.kind, item.data, locale, sourceLocale)).length;
  return { total: entities.length, completed, remaining: entities.length - completed, readyForReview: completed === entities.length };
}

export function translationReviewHash(entities, locale) {
  return createHash('sha256').update(JSON.stringify(entities.map(item => [
    item.kind, item.id, item.kind === 'store' ? item.data.defaultLocale || 'es' : null,
    translationFingerprint(item.kind, item.data), item.data.pendingTranslations?.[locale]?.copy || null
  ]))).digest('hex');
}
