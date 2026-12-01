import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HELP_LOCALES = Object.freeze(['es', 'en', 'pt']);

export const HELP_CATEGORY_IDS = Object.freeze([
  'getting-started',
  'catalog',
  'sales',
  'studio',
  'publishing',
  'commerce',
  'integrations',
  'growth',
  'privacy',
  'support'
]);

export const HELP_DESTINATIONS = Object.freeze([
  'overview',
  'ai-assistant',
  'orders',
  'customers',
  'products',
  'categories',
  'import',
  'reviews',
  'store',
  'deploy',
  'analytics',
  'marketing',
  'support'
]);

export const HELP_CATEGORY_COPY = Object.freeze({
  'getting-started': Object.freeze({ es: 'Primeros pasos', en: 'Getting started', pt: 'Primeiros passos' }),
  catalog: Object.freeze({ es: 'Catálogo', en: 'Catalog', pt: 'Catálogo' }),
  sales: Object.freeze({ es: 'Ventas y clientes', en: 'Sales and customers', pt: 'Vendas e clientes' }),
  studio: Object.freeze({ es: 'Store Studio', en: 'Store Studio', pt: 'Store Studio' }),
  publishing: Object.freeze({ es: 'Publicación y dominios', en: 'Publishing and domains', pt: 'Publicação e domínios' }),
  commerce: Object.freeze({ es: 'Pagos y entrega', en: 'Payments and delivery', pt: 'Pagamentos e entrega' }),
  integrations: Object.freeze({ es: 'Integraciones', en: 'Integrations', pt: 'Integrações' }),
  growth: Object.freeze({ es: 'Crecimiento', en: 'Growth', pt: 'Crescimento' }),
  privacy: Object.freeze({ es: 'Privacidad y datos', en: 'Privacy and data', pt: 'Privacidade e dados' }),
  support: Object.freeze({ es: 'Solución y soporte', en: 'Troubleshooting and support', pt: 'Solução e suporte' })
});

export const HELP_PAGE_COPY = Object.freeze({
  es: Object.freeze({
    htmlLang: 'es-MX',
    pageTitle: 'Centro de ayuda | MiniTiendAI',
    description: 'Guías verificadas de MiniTiendAI para crear, publicar y administrar tu tienda en español, inglés y portugués.',
    eyebrow: 'Guías verificadas',
    heading: '¿Cómo podemos ayudarte?',
    intro: 'Encuentra instrucciones actualizadas para administrar tu tienda.',
    searchLabel: 'Buscar en el centro de ayuda',
    searchPlaceholder: 'Buscar dominios, productos, pedidos…',
    categoryNav: 'Categorías de ayuda',
    updated: 'Actualizado',
    steps: 'Pasos',
    openDashboard: 'Abrir esta sección en el dashboard',
    noResultsTitle: 'No encontramos una guía',
    noResultsText: 'Prueba otras palabras o abre Soporte desde tu dashboard.',
    support: 'Ir a Soporte',
    resultOne: '1 guía encontrada',
    resultMany: '{count} guías encontradas',
    footer: 'La disponibilidad de funciones depende de lo que muestre tu cuenta.',
    backToTop: 'Volver arriba',
    dashboard: 'Dashboard'
  }),
  en: Object.freeze({
    htmlLang: 'en',
    pageTitle: 'Help Center | MiniTiendAI',
    description: 'Verified MiniTiendAI guides for creating, publishing, and managing your store in Spanish, English, and Portuguese.',
    eyebrow: 'Verified guides',
    heading: 'How can we help?',
    intro: 'Find current instructions for managing your store.',
    searchLabel: 'Search the help center',
    searchPlaceholder: 'Search domains, products, orders…',
    categoryNav: 'Help categories',
    updated: 'Updated',
    steps: 'Steps',
    openDashboard: 'Open this section in the dashboard',
    noResultsTitle: 'We could not find a guide',
    noResultsText: 'Try different words or open Support from your dashboard.',
    support: 'Go to Support',
    resultOne: '1 guide found',
    resultMany: '{count} guides found',
    footer: 'Feature availability depends on what your account displays.',
    backToTop: 'Back to top',
    dashboard: 'Dashboard'
  }),
  pt: Object.freeze({
    htmlLang: 'pt-BR',
    pageTitle: 'Central de ajuda | MiniTiendAI',
    description: 'Guias verificados do MiniTiendAI para criar, publicar e administrar sua loja em espanhol, inglês e português.',
    eyebrow: 'Guias verificados',
    heading: 'Como podemos ajudar?',
    intro: 'Encontre instruções atuais para administrar sua loja.',
    searchLabel: 'Pesquisar na central de ajuda',
    searchPlaceholder: 'Pesquisar domínios, produtos, pedidos…',
    categoryNav: 'Categorias de ajuda',
    updated: 'Atualizado',
    steps: 'Passos',
    openDashboard: 'Abrir esta seção no painel',
    noResultsTitle: 'Não encontramos um guia',
    noResultsText: 'Tente outras palavras ou abra Suporte no painel.',
    support: 'Ir para Suporte',
    resultOne: '1 guia encontrado',
    resultMany: '{count} guias encontrados',
    footer: 'A disponibilidade de recursos depende do que sua conta exibe.',
    backToTop: 'Voltar ao topo',
    dashboard: 'Painel'
  })
});

const HELP_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HELP_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HELP_SEARCH_MIN_SCORE = 5;
const HELP_SEARCH_STOPWORDS = Object.freeze({
  es: new Set(['a', 'al', 'como', 'con', 'cual', 'de', 'del', 'el', 'en', 'es', 'esta', 'este', 'hago', 'la', 'las', 'lo', 'los', 'me', 'mi', 'para', 'por', 'puedo', 'que', 'quiero', 'se', 'su', 'un', 'una', 'y']),
  en: new Set(['a', 'an', 'and', 'are', 'can', 'could', 'do', 'does', 'for', 'from', 'how', 'i', 'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'please', 'the', 'this', 'to', 'want', 'what', 'when', 'where', 'which', 'with', 'you']),
  pt: new Set(['a', 'ao', 'como', 'com', 'da', 'de', 'do', 'dos', 'e', 'em', 'eu', 'meu', 'minha', 'o', 'os', 'para', 'por', 'posso', 'que', 'quero', 'se', 'um', 'uma'])
});
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const helpDirectory = join(repoRoot, 'content', 'help');

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`[help] ${label} must be a non-empty string`);
  }
}

function assertStringArray(value, label, minimum = 1) {
  if (!Array.isArray(value) || value.length < minimum) {
    throw new TypeError(`[help] ${label} must contain at least ${minimum} item${minimum === 1 ? '' : 's'}`);
  }
  value.forEach((item, index) => assertNonEmptyString(item, `${label}[${index}]`));
}

function assertValidDate(value, label) {
  assertNonEmptyString(value, label);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !HELP_DATE_PATTERN.test(value)
    || Number.isNaN(parsed.getTime())
    || parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new TypeError(`[help] ${label} must use a valid YYYY-MM-DD date`);
  }
}

function validateTranslation(translation, label) {
  if (!translation || typeof translation !== 'object' || Array.isArray(translation)) {
    throw new TypeError(`[help] ${label} is required`);
  }
  assertNonEmptyString(translation.title, `${label}.title`);
  assertNonEmptyString(translation.summary, `${label}.summary`);
  assertStringArray(translation.body, `${label}.body`);
  assertStringArray(translation.steps, `${label}.steps`);
  assertStringArray(translation.keywords, `${label}.keywords`, 4);
}

export function validateHelpArticle(article, file = 'inline.json') {
  const label = `content/help/${file}`;
  if (!article || typeof article !== 'object' || Array.isArray(article)) {
    throw new TypeError(`[help] ${label} must contain an object`);
  }
  assertNonEmptyString(article.id, `${label}.id`);
  if (!HELP_ID_PATTERN.test(article.id)) {
    throw new TypeError(`[help] ${label}.id must be lowercase kebab-case`);
  }
  if (!HELP_CATEGORY_IDS.includes(article.category)) {
    throw new TypeError(`[help] ${label}.category is not supported: ${article.category}`);
  }
  assertValidDate(article.updatedAt, `${label}.updatedAt`);
  if (!HELP_DESTINATIONS.includes(article.destination)) {
    throw new TypeError(`[help] ${label}.destination is not an allowlisted dashboard section`);
  }
  for (const locale of HELP_LOCALES) {
    validateTranslation(article.translations?.[locale], `${label}.translations.${locale}`);
  }
  return Object.freeze({
    ...article,
    translations: Object.freeze({ ...article.translations })
  });
}

function readHelpArticles() {
  if (!existsSync(helpDirectory)) return [];
  const articles = readdirSync(helpDirectory)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => {
      try {
        return validateHelpArticle(JSON.parse(readFileSync(join(helpDirectory, file), 'utf8')), file);
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new SyntaxError(`[help] content/help/${file} contains invalid JSON: ${error.message}`, { cause: error });
        }
        throw error;
      }
    });

  const ids = new Set();
  for (const article of articles) {
    if (ids.has(article.id)) throw new TypeError(`[help] duplicate article id: ${article.id}`);
    ids.add(article.id);
  }
  return articles;
}

export const HELP_ARTICLES = Object.freeze(readHelpArticles());

export function normalizeHelpLocale(locale) {
  const value = String(locale || '').trim().toLowerCase();
  if (value === 'pt' || value.startsWith('pt-') || value.startsWith('pt_')) return 'pt';
  if (value === 'en' || value.startsWith('en-') || value.startsWith('en_')) return 'en';
  return 'es';
}

export function normalizeHelpText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getLocalizedHelpArticle(articleOrId, locale = 'es') {
  const article = typeof articleOrId === 'string'
    ? HELP_ARTICLES.find((candidate) => candidate.id === articleOrId)
    : articleOrId;
  if (!article) return null;
  const language = normalizeHelpLocale(locale);
  const translation = article.translations?.[language];
  if (!translation) return null;
  const anchor = `help-${article.id}`;
  return Object.freeze({
    id: article.id,
    category: article.category,
    updatedAt: article.updatedAt,
    destination: article.destination,
    locale: language,
    title: translation.title,
    summary: translation.summary,
    body: Object.freeze([...translation.body]),
    steps: Object.freeze([...translation.steps]),
    keywords: Object.freeze([...translation.keywords]),
    anchor,
    url: `${language === 'es' ? '' : `/${language}`}/kb.html#${anchor}`
  });
}

function scoreArticle(article, normalizedQuery, queryTokens) {
  const title = normalizeHelpText(article.title);
  const summary = normalizeHelpText(article.summary);
  const keywords = article.keywords.map(normalizeHelpText);
  const body = normalizeHelpText([...article.body, ...article.steps].join(' '));
  let score = 0;
  if (title.includes(normalizedQuery)) score += 16;
  if (summary.includes(normalizedQuery)) score += 8;
  if (keywords.some((keyword) => keyword === normalizedQuery)) score += 14;
  for (const token of queryTokens) {
    if (title.split(' ').includes(token)) score += 6;
    if (keywords.some((keyword) => keyword.split(' ').includes(token))) score += 5;
    if (summary.split(' ').includes(token)) score += 3;
    if (body.split(' ').includes(token)) score += 1;
  }
  return score;
}

export function searchHelpArticles(query, locale = 'es', { limit = 3 } = {}) {
  const language = normalizeHelpLocale(locale);
  const normalizedQuery = normalizeHelpText(query);
  if (!normalizedQuery) return [];
  const stopwords = HELP_SEARCH_STOPWORDS[language];
  const queryTokens = [...new Set(normalizedQuery.split(' ').filter((token) => (
    token.length > 1 && !stopwords.has(token)
  )))];
  if (queryTokens.length === 0) return [];
  const boundedLimit = Math.max(1, Math.min(3, Number(limit) || 3));
  return HELP_ARTICLES
    .map((article) => getLocalizedHelpArticle(article, language))
    .map((article) => ({ article, score: scoreArticle(article, normalizedQuery, queryTokens) }))
    .filter(({ score }) => score >= HELP_SEARCH_MIN_SCORE)
    .sort((left, right) => right.score - left.score || left.article.id.localeCompare(right.article.id))
    .slice(0, boundedLimit)
    .map(({ article }) => article);
}
