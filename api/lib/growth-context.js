const TOPICS = new Set(['free-store', 'create-store', 'first-sales', 'product-selection', 'grocery', 'hardware', 'catalog', 'digital-menu', 'business-validation']);
const LOCALES = new Set(['es', 'en', 'pt']);
const METHODS = new Set(['ai', 'template', 'manual', 'import']);

// Optional content attribution only. Never persist arbitrary campaign text, URLs,
// customer details or AI prompts with this acquisition contract.
export function normalizeGrowthContext(value) {
  if (!value || value.consented !== true || !TOPICS.has(value.topic) || !LOCALES.has(value.locale)) return null;
  const context = { topic: value.topic, locale: value.locale, consented: true };
  if (METHODS.has(value.method)) context.method = value.method;
  if (typeof value.templateId === 'string' && /^[a-z0-9_-]{1,50}$/.test(value.templateId)) context.templateId = value.templateId;
  return context;
}
