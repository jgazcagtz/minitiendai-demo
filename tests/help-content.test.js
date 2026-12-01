import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HELP_ARTICLES,
  HELP_CATEGORY_IDS,
  HELP_DESTINATIONS,
  HELP_LOCALES,
  getLocalizedHelpArticle,
  searchHelpArticles,
  validateHelpArticle
} from '../api/lib/help-content.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function allTranslationText(article) {
  return HELP_LOCALES.flatMap((locale) => {
    const translation = article.translations[locale];
    return [
      translation.title,
      translation.summary,
      ...translation.body,
      ...translation.steps,
      ...translation.keywords
    ];
  }).join(' ');
}

describe('authoritative help content', () => {
  it('has unique stable IDs, valid anchors, allowlisted categories, and dashboard destinations', () => {
    expect(HELP_ARTICLES.length).toBeGreaterThanOrEqual(18);
    const ids = HELP_ARTICLES.map((article) => article.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const article of HELP_ARTICLES) {
      expect(article.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(HELP_CATEGORY_IDS).toContain(article.category);
      expect(HELP_DESTINATIONS).toContain(article.destination);
      expect(getLocalizedHelpArticle(article, 'es').anchor).toBe(`help-${article.id}`);
      expect(getLocalizedHelpArticle(article, 'es').url).toBe(`/kb.html#help-${article.id}`);
      expect(getLocalizedHelpArticle(article, 'en').url).toBe(`/en/kb.html#help-${article.id}`);
      expect(getLocalizedHelpArticle(article, 'pt').url).toBe(`/pt/kb.html#help-${article.id}`);
    }
  });

  it('requires complete ES, EN, and PT translations', () => {
    for (const article of HELP_ARTICLES) {
      expect(Object.keys(article.translations).sort()).toEqual([...HELP_LOCALES].sort());
      for (const locale of HELP_LOCALES) {
        const translation = article.translations[locale];
        expect(translation.title.trim()).not.toBe('');
        expect(translation.summary.trim()).not.toBe('');
        expect(translation.body.length).toBeGreaterThan(0);
        expect(translation.steps.length).toBeGreaterThan(0);
        expect(translation.keywords.length).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('covers every requested operating area', () => {
    const ids = new Set(HELP_ARTICLES.map((article) => article.id));
    for (const id of [
      'start-account',
      'create-first-store',
      'storecraft-ai',
      'products-categories',
      'import-products',
      'orders-customers',
      'order-lifecycle',
      'store-studio',
      'store-translations',
      'publish-share',
      'custom-domain-connect',
      'payments',
      'shipping',
      'coupons',
      'telegram-notifications',
      'reviews',
      'analytics-marketing',
      'privacy-export',
      'troubleshooting',
      'support'
    ]) {
      expect(ids.has(id), `missing help article ${id}`).toBe(true);
    }
  });

  it('documents the registrar-to-DNS domain journey without stale price or setup claims', () => {
    const article = getLocalizedHelpArticle('custom-domain-connect', 'es');
    expect(article.steps[0]).toMatch(/registrador/i);
    expect(article.steps[1]).toMatch(/publica/i);
    expect(article.steps[2]).toMatch(/Centro de dominios/i);
    expect(article.steps[3]).toMatch(/únicamente los registros DNS exactos/i);
    expect(allTranslationText(HELP_ARTICLES.find(({ id }) => id === article.id)))
      .not.toMatch(/MXN|\$\s*499|automatic setup|configuraci[oó]n autom[aá]tica|configura[cç][aã]o autom[aá]tica/i);
  });

  it('removes retired Telegram, pricing, unlimited-AI, and legacy chatbot claims', () => {
    const corpus = HELP_ARTICLES.map(allTranslationText).join(' ');
    expect(corpus).not.toMatch(/BotFather|bot token|token del bot|token do bot|MXN\s*\$?\s*499|unlimited AI|IA ilimitada|IA ilimitado/i);
    const telegram = getLocalizedHelpArticle('telegram-notifications', 'es');
    expect(telegram.body.join(' ')).toMatch(/no necesitas crear ni entregar credenciales de bot/i);
    expect(telegram.steps.join(' ')).toMatch(/Chat ID/i);
    const storecraft = getLocalizedHelpArticle('storecraft-ai', 'en');
    expect(storecraft.body.join(' ')).toMatch(/limits and availability depend/i);
  });

  it('retrieves relevant articles across accents and locales and returns no unrelated fallback', () => {
    expect(searchHelpArticles('como conecto dominio dns', 'es').map(({ id }) => id))
      .toContain('custom-domain-connect');
    expect(searchHelpArticles('traducao portugues', 'pt').map(({ id }) => id))
      .toContain('store-translations');
    expect(searchHelpArticles('telegram order alert', 'en').map(({ id }) => id))
      .toContain('telegram-notifications');
    expect(searchHelpArticles('zzqv unsupported nonsense', 'es')).toEqual([]);
  });

  it('removes conversational stopwords and excludes weakly related citations', () => {
    expect(searchHelpArticles('How do I connect a custom domain?', 'en').map(({ id }) => id))
      .toEqual(['custom-domain-connect']);
    expect(searchHelpArticles('How can I add products?', 'en').map(({ id }) => id)[0])
      .toBe('products-categories');
    expect(searchHelpArticles('how do I what is the', 'en')).toEqual([]);
  });

  it('rejects incomplete translations and non-allowlisted destinations', () => {
    const incomplete = structuredClone(HELP_ARTICLES[0]);
    incomplete.translations.pt.summary = '';
    expect(() => validateHelpArticle(incomplete, 'incomplete.json')).toThrow(/translations\.pt\.summary/);
    const unsafeDestination = structuredClone(HELP_ARTICLES[0]);
    unsafeDestination.destination = 'javascript:alert(1)';
    expect(() => validateHelpArticle(unsafeDestination, 'unsafe.json')).toThrow(/allowlisted/);
  });

  it('keeps kb.html as a build-rendered route with stable data hooks and plain-text client rendering', () => {
    const html = readFileSync(join(repoRoot, 'kb.html'), 'utf8');
    const client = readFileSync(join(repoRoot, 'js', 'kb.js'), 'utf8');
    const build = readFileSync(join(repoRoot, 'scripts', 'build.mjs'), 'utf8');
    expect(html).toContain('<!--KB_ARTICLES-->');
    expect(html).toContain('id="kb-content-data"');
    expect(build).toContain("expandedHtmlFiles.set('kb.html', renderKnowledgeBasePage");
    expect(client).toContain("item.id = anchor");
    expect(client).toContain('textContent = value');
  });
});
