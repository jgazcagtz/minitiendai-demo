import { MERCHANDISING_LIMITS } from './store-design.js';

function cleanText(value, maxLength) {
  return Array.from(String(value || ''))
    .map(function (char) {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? ' ' : char;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function cleanTextList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return value
    .map(function (item) { return cleanText(item, maxLength); })
    .filter(Boolean)
    .slice(0, maxItems);
}

export function sanitizeStoreMerchandising(value) {
  if (!value || typeof value !== 'object') return null;

  const merchandising = {
    heroHeadline: cleanText(value.heroHeadline, MERCHANDISING_LIMITS.heroHeadline),
    heroSubheadline: cleanText(value.heroSubheadline, MERCHANDISING_LIMITS.heroSubheadline),
    announcement: cleanText(value.announcement, MERCHANDISING_LIMITS.announcement),
    trustBadges: cleanTextList(value.trustBadges, MERCHANDISING_LIMITS.trustBadgeMaxItems, MERCHANDISING_LIMITS.trustBadgeMaxLength),
    featuredProductNames: cleanTextList(value.featuredProductNames, MERCHANDISING_LIMITS.featuredMaxItems, MERCHANDISING_LIMITS.featuredMaxLength)
  };

  const hasContent = merchandising.heroHeadline ||
    merchandising.heroSubheadline ||
    merchandising.announcement ||
    merchandising.trustBadges.length > 0 ||
    merchandising.featuredProductNames.length > 0;

  return hasContent ? merchandising : null;
}
