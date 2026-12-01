import { sanitizePrompt } from './auth-middleware.js';

// Provider schemas are advisory on fallback providers. Accept only bounded
// text before placing generated copy in the existing response fields.
export function cleanAiText(value, maxLength = 2000) {
  return typeof value === 'string' ? sanitizePrompt(value, { maxLength }) : '';
}

export function cleanAiKeywords(value, maxItems = 20) {
  return Array.isArray(value)
    ? [...new Set(value.map(item => cleanAiText(item, 80)).filter(Boolean))].slice(0, maxItems)
    : [];
}

export function isAiObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
