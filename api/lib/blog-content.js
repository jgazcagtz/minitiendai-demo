import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BLOG_LOCALES = Object.freeze({
  es: Object.freeze({ routePrefix: '/blog/', htmlLang: 'es-MX', hreflang: 'es-MX', label: 'Español' }),
  en: Object.freeze({ routePrefix: '/en/blog/', htmlLang: 'en', hreflang: 'en', label: 'English' }),
  pt: Object.freeze({ routePrefix: '/pt/blog/', htmlLang: 'pt-BR', hreflang: 'pt-BR', label: 'Português' })
});

export const BLOG_LOCALE_KEYS = Object.freeze(Object.keys(BLOG_LOCALES));
export const BLOG_CATEGORIES = Object.freeze([
  'entrepreneurship',
  'store-creation',
  'ecommerce-best-practices',
  'digital-menu',
  'online-sales'
]);

const BLOG_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BLOG_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// A truncated-file guard, not an editorial word-count target.
const MIN_ARTICLE_WORDS = 300;

export const GROCERY_ROUTES = Object.freeze({ es: '/tienda-de-abarrotes-online/', en: '/en/grocery-store-online/', pt: '/pt/mercadinho-online/' });
export const HARDWARE_ROUTES = Object.freeze({ es: '/ferreteria-online/', en: '/en/hardware-store-online/', pt: '/pt/loja-de-ferragens-online/' });
export const HELP_ROUTES = Object.freeze({ es: '/kb.html', en: '/en/kb.html', pt: '/pt/kb.html' });

/** Links are data, never arbitrary HTML. Keep published content safe to render. */
export function safeContentUrl(value, { image = false } = {}) {
  if (typeof value !== 'string' || [...value].some((character) => character.charCodeAt(0) <= 32 || character === '\\')) throw new TypeError('[blog] invalid content URL');
  if (value.startsWith('/') && !value.startsWith('//')) {
    if (image && !value.startsWith('/assets/images/')) throw new TypeError('[blog] images must be local editorial assets');
    return value;
  }
  if (!image) {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  }
  throw new TypeError('[blog] content URL must be root-relative or HTTPS');
}

function validateLink(link, label) {
  assertString(link?.label, `${label}.label`);
  safeContentUrl(link?.href);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const blogDirectory = join(repoRoot, 'content', 'blog');

function assertString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`[blog] ${label} must be a non-empty string`);
  }
}

function assertDate(value, label) {
  assertString(value, label);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !BLOG_DATE_PATTERN.test(value) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new TypeError(`[blog] ${label} must use a valid YYYY-MM-DD date`);
  }
}

function articleTextParts(translation = {}) {
  const sectionParts = Array.isArray(translation.sections)
    ? translation.sections.flatMap((section) => [
      section?.heading,
      ...(Array.isArray(section?.paragraphs) ? section.paragraphs : []),
      ...(Array.isArray(section?.bullets) ? section.bullets : [])
    ])
    : Array.isArray(translation.content) ? translation.content : [];
  const faqParts = Array.isArray(translation.faq)
    ? translation.faq.flatMap((item) => [item?.question, item?.answer])
    : [];
  return [...sectionParts, ...faqParts].filter((value) => typeof value === 'string');
}

export function blogTranslationWordCount(translation) {
  return articleTextParts(translation)
    .join(' ')
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .length;
}

function validateTranslation(translation, label) {
  if (!translation || typeof translation !== 'object' || Array.isArray(translation)) {
    throw new TypeError(`[blog] ${label} is required`);
  }
  for (const field of ['slug', 'title', 'description', 'summary', 'cta']) {
    assertString(translation[field], `${label}.${field}`);
  }
  if (!BLOG_ID_PATTERN.test(translation.slug)) {
    throw new TypeError(`[blog] ${label}.slug must be lowercase kebab-case`);
  }
  if (!Array.isArray(translation.sections) || translation.sections.length < 6) {
    throw new TypeError(`[blog] ${label}.sections must contain at least 6 semantic sections`);
  }
  translation.sections.forEach((section, sectionIndex) => {
    const sectionLabel = `${label}.sections[${sectionIndex}]`;
    assertString(section?.heading, `${sectionLabel}.heading`);
    if (!Array.isArray(section?.paragraphs) || section.paragraphs.length === 0) {
      throw new TypeError(`[blog] ${sectionLabel}.paragraphs must contain at least one paragraph`);
    }
    section.paragraphs.forEach((paragraph, paragraphIndex) => {
      assertString(paragraph, `${sectionLabel}.paragraphs[${paragraphIndex}]`);
    });
    if (section.bullets !== undefined) {
      if (!Array.isArray(section.bullets) || section.bullets.length === 0) {
        throw new TypeError(`[blog] ${sectionLabel}.bullets must be a non-empty array when provided`);
      }
      section.bullets.forEach((bullet, bulletIndex) => {
        assertString(bullet, `${sectionLabel}.bullets[${bulletIndex}]`);
      });
    }
    if (section.links !== undefined) {
      if (!Array.isArray(section.links)) throw new TypeError(`[blog] ${sectionLabel}.links must be an array`);
      section.links.forEach((link, index) => validateLink(link, `${sectionLabel}.links[${index}]`));
    }
    if (section.image) {
      safeContentUrl(section.image.src, { image: true });
      assertString(section.image.alt, `${sectionLabel}.image.alt`);
      for (const field of ['width', 'height']) {
        if (!Number.isInteger(section.image[field]) || section.image[field] < 1) throw new TypeError(`[blog] invalid image ${field}`);
      }
    }
  });
  if (translation.answer !== undefined) assertString(translation.answer, `${label}.answer`);
  if (translation.sources !== undefined) {
    if (!Array.isArray(translation.sources)) throw new TypeError(`[blog] ${label}.sources must be an array`);
    translation.sources.forEach((link, index) => validateLink(link, `${label}.sources[${index}]`));
  }
  if (!Array.isArray(translation.faq) || translation.faq.length < 3) {
    throw new TypeError(`[blog] ${label}.faq must contain at least 3 questions`);
  }
  translation.faq.forEach((item, itemIndex) => {
    assertString(item?.question, `${label}.faq[${itemIndex}].question`);
    assertString(item?.answer, `${label}.faq[${itemIndex}].answer`);
  });
  const wordCount = blogTranslationWordCount(translation);
  if (wordCount < MIN_ARTICLE_WORDS) {
    throw new TypeError(`[blog] ${label} must contain at least ${MIN_ARTICLE_WORDS} article words; received ${wordCount}`);
  }
}

export function validateBlogPost(post, file = 'inline.json') {
  const label = `content/blog/${file}`;
  if (!post || typeof post !== 'object' || Array.isArray(post)) {
    throw new TypeError(`[blog] ${label} must contain an object`);
  }
  assertString(post.id, `${label}.id`);
  if (!BLOG_ID_PATTERN.test(post.id)) {
    throw new TypeError(`[blog] ${label}.id must be lowercase kebab-case`);
  }
  assertString(post.category, `${label}.category`);
  if (!BLOG_CATEGORIES.includes(post.category)) {
    throw new TypeError(`[blog] ${label}.category is not supported: ${post.category}`);
  }
  assertDate(post.publishedAt, `${label}.publishedAt`);
  assertDate(post.updatedAt, `${label}.updatedAt`);
  if (post.reviewedAt) assertDate(post.reviewedAt, `${label}.reviewedAt`);
  if (post.author) {
    assertString(post.author.name, `${label}.author.name`);
    safeContentUrl(post.author.url);
  }
  if (post.starter) {
    for (const field of ['topic', 'templateId', 'method', 'storeType']) assertString(post.starter[field], `${label}.starter.${field}`);
    if (!['ai', 'template', 'manual', 'import'].includes(post.starter.method)) throw new TypeError('[blog] invalid starter method');
    if (!['store', 'menu'].includes(post.starter.storeType)) throw new TypeError('[blog] invalid starter store type');
  }
  for (const locale of BLOG_LOCALE_KEYS) {
    validateTranslation(post.translations?.[locale], `${label}.translations.${locale}`);
  }
  return Object.freeze({
    ...post,
    translations: Object.freeze({ ...post.translations })
  });
}

function readBlogPosts() {
  if (!existsSync(blogDirectory)) return [];
  const posts = readdirSync(blogDirectory)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => {
      try {
        return validateBlogPost(JSON.parse(readFileSync(join(blogDirectory, file), 'utf8')), file);
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new SyntaxError(`[blog] content/blog/${file} contains invalid JSON: ${error.message}`, {
            cause: error
          });
        }
        throw error;
      }
    });

  const ids = new Set();
  const slugsByLocale = Object.fromEntries(BLOG_LOCALE_KEYS.map((locale) => [locale, new Set()]));
  for (const post of posts) {
    if (ids.has(post.id)) throw new TypeError(`[blog] duplicate article id: ${post.id}`);
    ids.add(post.id);
    for (const locale of BLOG_LOCALE_KEYS) {
      const slug = post.translations[locale].slug;
      if (slugsByLocale[locale].has(slug)) {
        throw new TypeError(`[blog] duplicate ${locale} article slug: ${slug}`);
      }
      slugsByLocale[locale].add(slug);
    }
  }

  for (const post of posts) {
    if (post.relatedIds && (!Array.isArray(post.relatedIds) || post.relatedIds.some((id) => id === post.id || !ids.has(id)))) {
      throw new TypeError(`[blog] invalid relatedIds for ${post.id}`);
    }
  }

  return posts.sort((left, right) => (
    right.publishedAt.localeCompare(left.publishedAt) || left.id.localeCompare(right.id)
  ));
}

export const BLOG_POSTS = Object.freeze(readBlogPosts());

export function normalizeBlogLocale(locale) {
  const value = String(locale || '').toLowerCase();
  if (value === 'pt' || value.startsWith('pt-') || value.startsWith('pt_')) return 'pt';
  if (value === 'en' || value.startsWith('en-') || value.startsWith('en_')) return 'en';
  return 'es';
}

export function blogIndexPath(locale) {
  return BLOG_LOCALES[normalizeBlogLocale(locale)].routePrefix;
}

export function localizedBlogPost(post, locale) {
  const lang = normalizeBlogLocale(locale);
  const localized = post?.translations?.[lang];
  if (!localized) return null;
  return Object.freeze({
    ...post,
    locale: lang,
    localized,
    path: blogPostPath(post, lang)
  });
}

export function blogPostPath(post, locale) {
  const lang = normalizeBlogLocale(locale);
  const slug = post?.translations?.[lang]?.slug;
  if (!slug) throw new TypeError(`[blog] missing ${lang} slug for article ${post?.id || 'unknown'}`);
  return BLOG_LOCALES[lang].routePrefix + slug + '/';
}

export function blogAlternateLinks(post = null) {
  return BLOG_LOCALE_KEYS.map((locale) => ({
    locale,
    hreflang: BLOG_LOCALES[locale].hreflang,
    path: post ? blogPostPath(post, locale) : blogIndexPath(locale)
  }));
}

export function getBlogSitemapEntries() {
  const indexEntries = BLOG_LOCALE_KEYS.map((locale) => ({
    loc: blogIndexPath(locale),
    changefreq: 'weekly',
    priority: locale === 'es' ? '0.8' : '0.7',
    alternates: blogAlternateLinks(null)
  }));

  const articleEntries = BLOG_POSTS.flatMap((post) =>
    BLOG_LOCALE_KEYS.map((locale) => ({
      loc: blogPostPath(post, locale),
      lastmod: post.updatedAt || post.publishedAt,
      changefreq: 'monthly',
      priority: '0.6',
      alternates: blogAlternateLinks(post)
    }))
  );

  return Object.freeze([...indexEntries, ...articleEntries]);
}
