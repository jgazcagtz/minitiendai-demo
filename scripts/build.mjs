import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import { transform as transformJs } from 'esbuild';
import { transform as transformCss } from 'lightningcss';
import {
  assertNoClassicScriptDeclarationCollisions,
  findAdjacentClassicScriptRuns
} from './lib/classic-script-declarations.mjs';
import { renderStoreThemeCss } from './lib/render-store-theme-css.mjs';
import { expandHtmlPartials } from './lib/html-partials.mjs';
import { assertProductionFeatureParity } from './lib/release-feature-flags.mjs';
import { injectFirebaseClientConfig, resolveFirebaseClientBuildConfig } from './lib/firebase-client-config.mjs';
import { createStorefrontAssetVersion } from './lib/storefront-asset-version.mjs';
import {
  BLOG_LOCALES,
  BLOG_POSTS,
  HELP_ROUTES,
  blogAlternateLinks,
  blogIndexPath,
  blogTranslationWordCount,
  localizedBlogPost
} from '../api/lib/blog-content.js';
import {
  grocerySolutionData, hardwareSolutionData, renderSolutionLinks, renderArticleExtras, renderContentLinks,
  renderEditorialImage, renderEditorialMeta, renderMarginWorksheet, renderSources, renderStarterCta
} from './lib/render-growth-content.mjs';
import { LANDING_ROUTES } from '../js/i18n-content.js';
import { renderLandingPage } from '../api/lib/seo-content.js';
import {
  HELP_ARTICLES,
  HELP_CATEGORY_COPY,
  HELP_CATEGORY_IDS,
  HELP_LOCALES,
  HELP_PAGE_COPY,
  getLocalizedHelpArticle
} from '../api/lib/help-content.js';
import {
  AFFILIATE_LINK_REL,
  AFFILIATE_PLACEMENTS,
  HOSTINGER_AFFILIATE_URL,
  isHostingerAffiliateReady,
  getHostingerAffiliateCopy,
  renderHostingerAffiliateCard
} from '../js/affiliate-config.js';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
const SITE = 'https://minitiendai.com';
const buildId = createHash('sha256').update(`${Date.now()}`).digest('hex').slice(0, 12);
await import('../js/store-design-registry.js');
const generatedThemeCss = renderStoreThemeCss(globalThis.StoreDesign);
const generatedLandingPages = [];
const generatedBlogPages = [];
const firebaseClientDescriptor = resolveFirebaseClientBuildConfig(process.env);

async function readJsSource(file) {
  return injectFirebaseClientConfig(file, await readFile(join(root, file), 'utf8'), firebaseClientDescriptor);
}

async function readCssSource(file) {
  if (file.replaceAll('\\', '/') === 'css/themes.css') return generatedThemeCss;
  return readFile(join(root, file), 'utf8');
}

async function filesIn(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...(await filesIn(path)));
    else output.push(path);
  }
  return output;
}

const htmlFiles = (await readdir(root)).filter((file) => extname(file) === '.html');
const expandedHtmlFiles = new Map();

for (const htmlFile of htmlFiles) {
  const sourceFile = join(root, htmlFile);
  const html = await expandHtmlPartials(await readFile(sourceFile, 'utf8'), { root, sourceFile });
  const runs = findAdjacentClassicScriptRuns(html);
  for (let runIndex = 0; runIndex < runs.length; runIndex += 1) {
    const sources = await Promise.all(runs[runIndex].map(async ({ src }) => {
      const sourcePath = src.replace(/^\//, '').split('?')[0];
      return { sourcePath, source: await readJsSource(sourcePath) };
    }));
    assertNoClassicScriptDeclarationCollisions({
      htmlFile,
      runIndex: runIndex + 1,
      sources
    });
  }
  expandedHtmlFiles.set(htmlFile, html);
}

assertProductionFeatureParity({
  dashboardHtml: expandedHtmlFiles.get('dashboard.html'),
  environment: process.env
});

const storefrontAssets = await createStorefrontAssetVersion({
  html: expandedHtmlFiles.get('store.html'),
  loaderSource: await readFile(join(root, 'js/store-lazy-features.js'), 'utf8'),
  readAsset: asset => asset.endsWith('.js') ? readJsSource(asset) : readFile(join(root, asset), 'utf8')
});
expandedHtmlFiles.set('store.html', expandedHtmlFiles.get('store.html').replace(
  /<head>/i,
  `<head>\n  <meta name="storefront-asset-version" content="${storefrontAssets.version}">`
));

// Preserve the last known-good dist when a preflight gate fails.
await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'assets', 'build'), { recursive: true });

// Build-time-only modules: imported by this script and by serverless code
// (api/lib/seo-content.js bundles from repo source), never referenced by any
// HTML at runtime — keep them out of the deployed bundle entirely.
const JS_DEPLOY_EXCLUDE = new Set(['js/i18n-content.js']);

for (const directory of ['assets', 'css', 'js']) {
  await cp(join(root, directory), join(dist, directory), { recursive: true });
}
for (const excluded of JS_DEPLOY_EXCLUDE) {
  await rm(join(dist, excluded), { force: true });
}
await writeFile(join(dist, 'css', 'themes.css'), generatedThemeCss);
for (const file of ['manifest.json', 'offline.html', 'logo-minitiendai.png', 'logo-minitiendai.webp', 'llms.txt', 'humans.txt', '9670fd450eb22f1a0a4d663deb1204e4.html']) {
  await cp(join(root, file), join(dist, file));
}

const emittedCss = [];
const emittedJs = [];
const surfaceCss = new Map();

async function bundleClassicScriptRuns(html, htmlFile) {
  const runs = findAdjacentClassicScriptRuns(html);

  let output = html;
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index];
    const sources = await Promise.all(run.map(async ({ src }) => {
      const clean = src.replace(/^\//, '').split('?')[0];
      return `/* ${clean} */\n${await readJsSource(clean)}\n;`;
    }));
    const result = await transformJs(sources.join('\n'), {
      loader: 'js',
      minifyIdentifiers: false,
      minifySyntax: true,
      minifyWhitespace: true,
      target: ['es2020']
    });
    const hash = createHash('sha256').update(result.code).digest('hex').slice(0, 10);
    const outputName = `${basename(htmlFile, '.html')}-scripts-${index + 1}-${hash}.js`;
    await writeFile(join(dist, 'assets', 'build', outputName), result.code);
    const publicPath = `/assets/build/${outputName}`;
    emittedJs.push(publicPath);
    const defer = run[0].execution === 'defer' ? ' defer' : '';
    output = `${output.slice(0, run[0].start)}<script src="${publicPath}"${defer}></script>${output.slice(run.at(-1).end)}`;
  }
  return output;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderHelpCategoryLinks(locale) {
  return HELP_CATEGORY_IDS
    .filter((categoryId) => HELP_ARTICLES.some((article) => article.category === categoryId))
    .map((categoryId) => `<a href="#cat-${categoryId}" class="kb-quick-link">
      <i class="fas fa-book-open" aria-hidden="true"></i>
      <span>${escapeHtml(HELP_CATEGORY_COPY[categoryId][locale])}</span>
    </a>`)
    .join('\n');
}

function renderHelpArticle(article, locale) {
  const localized = getLocalizedHelpArticle(article, locale);
  const copy = HELP_PAGE_COPY[locale];
  const affiliateCard = article.id === 'custom-domain-connect'
    ? renderHostingerAffiliateCard(locale, {
      placement: AFFILIATE_PLACEMENTS.KNOWLEDGE_BASE_DOMAIN,
      headingId: 'kb-hostinger-domain-title',
      className: 'kb-hostinger-affiliate-card'
    })
    : '';
  return `<article class="kb-accordion-item" id="${localized.anchor}" data-help-id="${article.id}">
    <button type="button" class="kb-accordion-trigger" aria-expanded="false" aria-controls="${localized.anchor}-panel">
      <span class="kb-accordion-title">${escapeHtml(localized.title)}</span>
      <i class="fas fa-chevron-down" aria-hidden="true"></i>
    </button>
    <div class="kb-accordion-content" id="${localized.anchor}-panel" hidden>
      <div class="kb-accordion-body">
        <p class="kb-article-summary">${escapeHtml(localized.summary)}</p>
        ${localized.body.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('\n')}
        <h3 class="kb-steps-title">${escapeHtml(copy.steps)}</h3>
        <ol>${localized.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
        ${affiliateCard}
        <div class="kb-article-meta">
          <span>${escapeHtml(copy.updated)} ${escapeHtml(article.updatedAt)}</span>
          <a href="/dashboard.html#${escapeHtml(article.destination)}">${escapeHtml(copy.openDashboard)}</a>
        </div>
      </div>
    </div>
  </article>`;
}

function renderHelpCategories(locale) {
  return HELP_CATEGORY_IDS.map((categoryId) => {
    const articles = HELP_ARTICLES.filter((article) => article.category === categoryId);
    if (articles.length === 0) return '';
    return `<section class="kb-category" id="cat-${categoryId}">
      <div class="kb-category-header">
        <span class="kb-category-icon" aria-hidden="true"><i class="fas fa-book-open"></i></span>
        <h2>${escapeHtml(HELP_CATEGORY_COPY[categoryId][locale])}</h2>
      </div>
      <div class="kb-accordion">${articles.map((article) => renderHelpArticle(article, locale)).join('\n')}</div>
    </section>`;
  }).join('\n');
}

function serializeInlineJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function renderKnowledgeBasePage(template, locale = 'es') {
  const affiliate = isHostingerAffiliateReady() ? Object.fromEntries(HELP_LOCALES.map((language) => [language, {
    ...getHostingerAffiliateCopy(language),
    href: HOSTINGER_AFFILIATE_URL,
    rel: AFFILIATE_LINK_REL,
    placement: AFFILIATE_PLACEMENTS.KNOWLEDGE_BASE_DOMAIN
  }])) : {};
  const data = serializeInlineJson({
    articles: HELP_ARTICLES,
    categoryIds: HELP_CATEGORY_IDS,
    categoryCopy: HELP_CATEGORY_COPY,
    pageCopy: HELP_PAGE_COPY,
    affiliate
  });
  const copy = HELP_PAGE_COPY[locale];
  let rendered = template
    .replace('<!--KB_CATEGORY_LINKS-->', renderHelpCategoryLinks(locale))
    .replace('<!--KB_ARTICLES-->', renderHelpCategories(locale))
    .replace('<!--KB_DATA-->', data);
  rendered = rendered.replace(/<html lang="[^"]*"/, `<html lang="${copy.htmlLang}"`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(copy.pageTitle)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeHtml(copy.description)}">`)
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${SITE + HELP_ROUTES[locale]}">\n${Object.entries(HELP_ROUTES).map(([lang, route]) => `<link rel="alternate" hreflang="${HELP_PAGE_COPY[lang].htmlLang}" href="${SITE + route}">`).join('\n')}\n<link rel="alternate" hreflang="x-default" href="${SITE}/kb.html">`);
  const kbSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: copy.htmlLang,
    mainEntity: HELP_ARTICLES.map((article) => {
      const localized = getLocalizedHelpArticle(article, locale);
      return {
        '@type': 'Question',
        name: localized.title,
        acceptedAnswer: { '@type': 'Answer', text: localized.summary }
      };
    })
  };
  rendered = rendered.replace('</head>', `<script type="application/ld+json">${serializeInlineJson(kbSchema)}</script>\n</head>`);
  const fields = { 'kb-eyebrow': 'eyebrow', 'kb-heading': 'heading', 'kb-intro': 'intro', 'kb-no-results-title': 'noResultsTitle', 'kb-no-results-text': 'noResultsText', 'kb-footer-note': 'footer' };
  for (const [id, key] of Object.entries(fields)) {
    rendered = rendered.replace(new RegExp(`(<[^>]+id="${id}"[^>]*>)[^<]*(<)`), `$1${escapeHtml(copy[key])}$2`);
  }
  rendered = rendered.replace(/placeholder="Buscar dominios, productos, pedidos…"/, `placeholder="${escapeHtml(copy.searchPlaceholder)}"`)
    .replace(/(<label[^>]+for="kb-search"[^>]*>)[^<]*/, `$1${escapeHtml(copy.searchLabel)}`)
    .replace(/aria-label="Categorías de ayuda"/, `aria-label="${copy.categoryNav}"`)
    .replace(/aria-label="Volver arriba"/, `aria-label="${copy.backToTop}"`)
    .replace(/(src|href)="((?:js|css|logo-minitiendai)[^"]*)"/g, '$1="/$2"');
  const ui = {
    es: { skip: 'Saltar al contenido', home: 'MiniTiendAI, inicio', language: 'Idioma', theme: 'Cambiar al modo oscuro', terms: 'Términos', privacy: 'Privacidad' },
    en: { skip: 'Skip to content', home: 'MiniTiendAI, home', language: 'Language', theme: 'Switch to dark mode', terms: 'Terms', privacy: 'Privacy' },
    pt: { skip: 'Pular para o conteúdo', home: 'MiniTiendAI, início', language: 'Idioma', theme: 'Mudar para modo escuro', terms: 'Termos', privacy: 'Privacidade' }
  }[locale];
  rendered = rendered.replace('Saltar al contenido</a>', `${ui.skip}</a>`)
    .replace('aria-label="MiniTiendAI, inicio"', `aria-label="${ui.home}"`)
    .replace('aria-label="Idioma"', `aria-label="${ui.language}"`)
    .replace('aria-label="Cambiar al modo oscuro"', `aria-label="${ui.theme}"`)
    .replace('>Términos</a>', `>${ui.terms}</a>`).replace('>Privacidad</a>', `>${ui.privacy}</a>`)
    .replace('>Ir a Soporte</a>', `>${copy.support}</a>`)
    .replace(/<button\b[^>]*data-kb-locale="(es|en|pt)"[^>]*>/g, (tag, lang) => tag.replace(/aria-pressed="(?:true|false)"/, `aria-pressed="${lang === locale}"`).replace(/class="kb-lang-btn(?: active)?"/, `class="kb-lang-btn${lang === locale ? ' active' : ''}"`));
  if (locale !== 'es') rendered = rendered.replace('href="/" class="kb-logo"', `href="/${locale}/" class="kb-logo"`);
  if (!rendered.includes('src="/js/growth.js"')) rendered = rendered.replace('</head>', '<script defer src="/js/growth.js"></script>\n</head>');
  return rendered;
}

const BLOG_INDEX_COPY = {
  es: {
    title: 'Blog de MiniTiendAI',
    description: 'Guías prácticas sobre emprendimiento, comercio electrónico, catálogos digitales y ventas online para pequeños negocios.',
    eyebrow: 'Guías para vender mejor',
    heading: 'Aprende a publicar una tienda clara y compartible',
    intro: 'Contenido práctico para validar una idea, crear un catálogo útil y convertir conversaciones con clientes en un proceso de venta ordenado.',
    readMore: 'Leer guía',
    back: 'Volver al blog',
    ctaTitle: 'Convierte la guía en una tienda real',
    ctaText: 'Crea una base editable con IA y ajusta productos, categorías y diseño antes de publicar.',
    cta: 'Crear mi tienda gratis',
    published: 'Publicado',
    readingTime: '{minutes} min de lectura',
    languageNav: 'Idiomas del blog',
    faqTitle: 'Preguntas frecuentes',
    relatedTitle: 'Continúa aprendiendo',
    home: 'Inicio',
    blog: 'Blog'
  },
  en: {
    title: 'MiniTiendAI Blog',
    description: 'Practical guides to entrepreneurship, accessible e-commerce, digital catalogs, and online sales for small businesses.',
    eyebrow: 'Guides to sell better',
    heading: 'Build a clearer path from business idea to online sale',
    intro: 'Practical content to validate an idea, create a useful catalog, and turn customer conversations into an organized sales process.',
    readMore: 'Read guide',
    back: 'Back to blog',
    ctaTitle: 'Turn the guide into a real store',
    ctaText: 'Create an editable AI foundation and adjust products, categories, and design before publishing.',
    cta: 'Create my free store',
    published: 'Published',
    readingTime: '{minutes} min read',
    languageNav: 'Blog languages',
    faqTitle: 'Frequently asked questions',
    relatedTitle: 'Keep learning',
    home: 'Home',
    blog: 'Blog'
  },
  pt: {
    title: 'Blog da MiniTiendAI',
    description: 'Guias práticos sobre empreendedorismo, comércio eletrônico, catálogos digitais e vendas online para pequenos negócios.',
    eyebrow: 'Guias para vender melhor',
    heading: 'Crie um caminho mais claro da ideia de negócio até a venda online',
    intro: 'Conteúdo prático para validar uma ideia, criar um catálogo útil e transformar conversas com clientes em um processo de vendas organizado.',
    readMore: 'Ler guia',
    back: 'Voltar ao blog',
    ctaTitle: 'Transforme o guia em uma loja real',
    ctaText: 'Crie uma base editável com IA e ajuste produtos, categorias e design antes de publicar.',
    cta: 'Criar minha loja grátis',
    published: 'Publicado',
    readingTime: '{minutes} min de leitura',
    languageNav: 'Idiomas do blog',
    faqTitle: 'Perguntas frequentes',
    relatedTitle: 'Continue aprendendo',
    home: 'Início',
    blog: 'Blog'
  }
};

const BLOG_CATEGORY_COPY = Object.freeze({
  es: Object.freeze({
    entrepreneurship: 'Emprendimiento',
    'store-creation': 'Comercio electrónico',
    'ecommerce-best-practices': 'Buenas prácticas',
    'digital-menu': 'Menús digitales',
    'online-sales': 'Ventas online'
  }),
  en: Object.freeze({
    entrepreneurship: 'Entrepreneurship',
    'store-creation': 'E-commerce',
    'ecommerce-best-practices': 'Best practices',
    'digital-menu': 'Digital menus',
    'online-sales': 'Online sales'
  }),
  pt: Object.freeze({
    entrepreneurship: 'Empreendedorismo',
    'store-creation': 'Comércio eletrônico',
    'ecommerce-best-practices': 'Boas práticas',
    'digital-menu': 'Cardápios digitais',
    'online-sales': 'Vendas online'
  })
});

function landingPath(locale) {
  if (locale === 'en') return '/en/';
  if (locale === 'pt') return '/pt/';
  return '/';
}

function absolute(pathname) {
  return SITE + pathname;
}

function routeOutputFile(route) {
  const clean = route.replace(/^\/+/, '');
  return join(dist, clean, 'index.html');
}

function renderAlternateTags(post = null) {
  return [
    ...blogAlternateLinks(post).map((alternate) =>
      `<link rel="alternate" hreflang="${alternate.hreflang}" href="${absolute(alternate.path)}">`
    ),
    `<link rel="alternate" hreflang="x-default" href="${absolute(post ? blogAlternateLinks(post)[0].path : blogIndexPath('es'))}">`
  ].join('\n    ');
}

// Fallback social card image for pages without an editorial photo. Same
// platform asset the landing ships (api/lib/seo-content.js SOCIAL_IMAGE_PATH);
// WhatsApp link previews go dead without an absolute og:image.
const SOCIAL_FALLBACK_IMAGE = '/assets/images/landing/boutique-demo-960.jpg';
const SOCIAL_FALLBACK_IMAGE_ALT = Object.freeze({
  es: 'Vitrina de una tienda en línea creada con MiniTiendAI',
  en: 'Showcase of an online store created with MiniTiendAI',
  pt: 'Vitrine de uma loja online criada com MiniTiendAI'
});

function renderBlogShell({ locale, title, description, canonicalPath, schema, body, alternates, editorialImage: suppliedImage }) {
  const meta = BLOG_LOCALES[locale];
  const editorialImage = suppliedImage || schema.post?.translations?.[locale]?.sections.find((section) => section.image)?.image;
  // Every page carries a large preview image: the article's own editorial
  // photo when it has one, otherwise the platform social card.
  const socialImage = editorialImage
    ? { src: editorialImage.src, alt: editorialImage.alt }
    : { src: SOCIAL_FALLBACK_IMAGE, alt: SOCIAL_FALLBACK_IMAGE_ALT[locale] || SOCIAL_FALLBACK_IMAGE_ALT.es };
  return `<!doctype html>
<html lang="${meta.htmlLang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="author" content="MiniTiendAI">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <link rel="canonical" href="${absolute(canonicalPath)}">
  ${alternates || renderAlternateTags(schema.post || null)}
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:type" content="${schema.post ? 'article' : 'website'}">
  <meta property="og:url" content="${absolute(canonicalPath)}">
  <meta property="og:site_name" content="MiniTiendAI">
  <meta property="og:locale" content="${{ es: 'es_MX', en: 'en_US', pt: 'pt_BR' }[locale]}">
  ${Object.keys(BLOG_LOCALES).filter((lang) => lang !== locale).map((lang) => `<meta property="og:locale:alternate" content="${{ es: 'es_MX', en: 'en_US', pt: 'pt_BR' }[lang]}">`).join('\n  ')}
  <meta property="og:image" content="${absolute(socialImage.src)}"><meta property="og:image:alt" content="${escapeHtml(socialImage.alt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${absolute(socialImage.src)}"><meta name="twitter:image:alt" content="${escapeHtml(socialImage.alt)}">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iNCIgZmlsbD0iI2ZmMzEzMSIvPgo8c3ZnIHg9IjgiIHk9IjgiIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJ3aGl0ZSI+CjxwYXRoIGQ9Ik0xMiAyQzEzLjEgMiAxNCAyLjkgMTQgNFY2QzE1LjEgNiAxNiA2LjkgMTYgOFYxMEMxNy4xIDEwIDE4IDEwLjkgMTggMTJWMTRDMTkuMSAxNCAyMCAxNC45IDIwIDE2VjE4QzIxLjEgMTggMjIgMTguOSAyMiAyMEgyQzIuOSAyMCAyIDE5LjEgMiAxOFYxNkMzIDE2IDQgMTUuMSA0IDE0VjEyQzUgMTIgNiAxMS4xIDYgMTBWOEM3IDggOCA3LjEgOCA2VjRDOSA0IDEwIDMuMSAxMCAySDEyWiIvPgo8L3N2Zz4KPC9zdmc+">
  <link rel="stylesheet" href="/css/blog.css">
  <script src="/js/gtag-init.js"></script>
  <script defer src="/js/growth.js"></script>
  <script src="/js/sw-register.js" defer></script>
  <script type="module" src="/js/content-tools.js"></script>
  <script type="module" src="/js/affiliate-config.js"></script>
  <script type="application/ld+json">${JSON.stringify(schema.data).replace(/</g, '\\u003c')}</script>
</head>
<body>
  ${body}
</body>
</html>`;
}

function renderBlogLanguageNav(currentLocale, copy, post = null) {
  return `<nav class="blog-lang" aria-label="${escapeHtml(copy.languageNav)}">
    ${blogAlternateLinks(post).map((alternate) => (
      `<a href="${alternate.path}"${alternate.locale === currentLocale ? ' aria-current="page"' : ''}>${BLOG_LOCALES[alternate.locale].label}</a>`
    )).join('\n    ')}
  </nav>`;
}

function formatDate(value, locale) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return '';
  const formatterLocale = locale === 'pt' ? 'pt-BR' : (locale === 'en' ? 'en-US' : 'es-MX');
  return new Intl.DateTimeFormat(formatterLocale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function categoryLabel(category, locale) {
  return BLOG_CATEGORY_COPY[locale]?.[category] || category;
}

function readingTime(article, copy) {
  const minutes = Math.max(1, Math.ceil(blogTranslationWordCount(article) / 220));
  return copy.readingTime.replace('{minutes}', String(minutes));
}

function renderArticleSections(article) {
  return article.sections.map((section, index) => {
    const headingId = `article-section-${index + 1}`;
    const bullets = Array.isArray(section.bullets) && section.bullets.length > 0
      ? `<ul>${section.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join('')}</ul>`
      : '';
    return `<section class="blog-article-section" aria-labelledby="${headingId}">
          <h2 id="${headingId}">${escapeHtml(section.heading)}</h2>
          ${section.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('\n          ')}
          ${bullets}
          ${renderContentLinks(section.links)}
          ${renderEditorialImage(section.image)}
        </section>`;
  }).join('\n        ');
}

function renderArticleFaq(article, copy) {
  if (!Array.isArray(article.faq) || article.faq.length === 0) return '';
  return `<section class="blog-faq" aria-labelledby="blog-faq-title">
        <h2 id="blog-faq-title">${escapeHtml(copy.faqTitle)}</h2>
        ${article.faq.map((item) => `<details>
          <summary>${escapeHtml(item.question)}</summary>
          <p>${escapeHtml(item.answer)}</p>
        </details>`).join('\n        ')}
      </section>`;
}

function relatedPosts(currentPost, locale) {
  if (currentPost.relatedIds?.length) return currentPost.relatedIds.map((id) => BLOG_POSTS.find((candidate) => candidate.id === id)).filter(Boolean).slice(0, 2).map((candidate) => localizedBlogPost(candidate, locale));
  return BLOG_POSTS
    .filter((candidate) => candidate.id !== currentPost.id)
    .sort((left, right) => Number(right.category === currentPost.category) - Number(left.category === currentPost.category))
    .slice(0, 2)
    .map((candidate) => localizedBlogPost(candidate, locale));
}

function renderRelatedPosts(currentPost, locale, copy) {
  const posts = relatedPosts(currentPost, locale);
  if (posts.length === 0) return '';
  return `<section class="blog-related" aria-labelledby="blog-related-title">
        <h2 id="blog-related-title">${escapeHtml(copy.relatedTitle)}</h2>
        <div class="blog-related-grid">
          ${posts.map((post) => `<article>
            <p class="blog-meta">${escapeHtml(categoryLabel(post.category, locale))}</p>
            <h3><a href="${post.path}">${escapeHtml(post.localized.title)}</a></h3>
            <p>${escapeHtml(post.localized.summary)}</p>
          </article>`).join('\n          ')}
        </div>
      </section>`;
}

function renderBlogAffiliateCard(locale, placement, headingId) {
  return renderHostingerAffiliateCard(locale, {
    placement,
    headingId,
    className: 'blog-hostinger-affiliate-card'
  });
}

function renderBlogIndex(locale) {
  const copy = BLOG_INDEX_COPY[locale];
  const posts = BLOG_POSTS.map((post) => localizedBlogPost(post, locale)).filter(Boolean);
  const path = blogIndexPath(locale);
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Blog',
    name: copy.title,
    description: copy.description,
    url: absolute(path),
    inLanguage: BLOG_LOCALES[locale].htmlLang,
    blogPost: posts.map((post) => ({
      '@type': 'BlogPosting',
      headline: post.localized.title,
      description: post.localized.description,
      url: absolute(post.path),
      inLanguage: BLOG_LOCALES[locale].htmlLang,
      articleSection: categoryLabel(post.category, locale),
      wordCount: blogTranslationWordCount(post.localized),
      datePublished: post.publishedAt,
      dateModified: post.updatedAt || post.publishedAt
    }))
  };
  return renderBlogShell({
    locale,
    title: copy.title,
    description: copy.description,
    canonicalPath: path,
    schema: { data: schema },
    body: `<header class="blog-hero">
      <a class="blog-brand" href="${landingPath(locale)}">Mini<span>Tiend</span>AI</a>
      ${renderBlogLanguageNav(locale, copy)}
      <p class="blog-eyebrow">${escapeHtml(copy.eyebrow)}</p>
      <h1>${escapeHtml(copy.heading)}</h1>
      <p>${escapeHtml(copy.intro)}</p>
    </header>
    <main class="blog-main">
      ${renderSolutionLinks(locale)}
      <section class="blog-grid" aria-label="${escapeHtml(copy.title)}">
        ${posts.map((post) => `<article class="blog-card">
          <p class="blog-card-meta"><span>${escapeHtml(categoryLabel(post.category, locale))}</span><span>${escapeHtml(readingTime(post.localized, copy))}</span></p>
          <p class="blog-meta">${escapeHtml(copy.published)} ${escapeHtml(formatDate(post.publishedAt, locale))}</p>
          <h2><a href="${post.path}">${escapeHtml(post.localized.title)}</a></h2>
          <p>${escapeHtml(post.localized.summary)}</p>
          <a class="blog-link" href="${post.path}">${escapeHtml(copy.readMore)}</a>
        </article>`).join('\n        ')}
      </section>
      ${renderBlogAffiliateCard(locale, AFFILIATE_PLACEMENTS.BLOG_HUB, `blog-hostinger-hub-${locale}-title`)}
      <section class="blog-cta">
        <h2>${escapeHtml(copy.ctaTitle)}</h2>
        <p>${escapeHtml(copy.ctaText)}</p>
        ${renderStarterCta(locale, copy.cta)}
      </section>
    </main>`
  });
}

function renderBlogArticle(post, locale) {
  const copy = BLOG_INDEX_COPY[locale];
  const localized = localizedBlogPost(post, locale);
  const article = localized.localized;
  const articleUrl = absolute(localized.path);
  const blogUrl = absolute(blogIndexPath(locale));
  const articleCategory = categoryLabel(post.category, locale);
  const wordCount = blogTranslationWordCount(article);
  const faqSchema = {
    '@type': 'FAQPage',
    mainEntity: article.faq.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer }
    }))
  };
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BlogPosting',
        headline: article.title,
        description: article.description,
        articleSection: articleCategory,
        wordCount,
        datePublished: post.publishedAt,
        dateModified: post.updatedAt || post.publishedAt,
        inLanguage: BLOG_LOCALES[locale].htmlLang,
        ...(article.sections.find((section) => section.image)?.image ? { image: absolute(article.sections.find((section) => section.image).image.src) } : {}),
        author: { '@type': 'Organization', name: post.author?.name || 'MiniTiendAI', url: absolute(HELP_ROUTES[locale]) },
        publisher: { '@type': 'Organization', name: 'MiniTiendAI', logo: { '@type': 'ImageObject', url: absolute('/logo-minitiendai.png') } },
        mainEntityOfPage: articleUrl
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: copy.home, item: absolute(landingPath(locale)) },
          { '@type': 'ListItem', position: 2, name: copy.blog, item: blogUrl },
          { '@type': 'ListItem', position: 3, name: article.title, item: articleUrl }
        ]
      },
      faqSchema
    ]
  };
  return renderBlogShell({
    locale,
    title: article.title + ' | MiniTiendAI',
    description: article.description,
    canonicalPath: localized.path,
    schema: { data: schema, post },
    body: `<header class="blog-hero blog-hero--article">
      <a class="blog-brand" href="${landingPath(locale)}">Mini<span>Tiend</span>AI</a>
      ${renderBlogLanguageNav(locale, copy, post)}
      <a class="blog-back" href="${blogIndexPath(locale)}">${escapeHtml(copy.back)}</a>
      <p class="blog-card-meta"><span>${escapeHtml(articleCategory)}</span><span>${escapeHtml(readingTime(article, copy))}</span></p>
      <p class="blog-eyebrow">${escapeHtml(copy.published)} ${escapeHtml(formatDate(post.publishedAt, locale))}</p>
      <h1>${escapeHtml(article.title)}</h1>
      <p>${escapeHtml(article.description)}</p>
      ${renderEditorialMeta(post, locale)}
    </header>
    <main class="blog-main">
      ${renderArticleExtras(article, locale)}
      <article class="blog-article">
        ${renderArticleSections(article)}
      </article>
      ${post.worksheet === 'margin' ? renderMarginWorksheet(locale) : ''}
      ${renderSources(article, locale)}
      ${renderArticleFaq(article, copy)}
      ${renderRelatedPosts(post, locale, copy)}
      ${renderBlogAffiliateCard(locale, AFFILIATE_PLACEMENTS.BLOG_ARTICLE, `blog-hostinger-${post.id}-${locale}-title`)}
      <section class="blog-cta">
        <h2>${escapeHtml(copy.ctaTitle)}</h2>
        <p>${escapeHtml(copy.ctaText)}</p>
        ${renderStarterCta(locale, article.cta || copy.cta, post.starter)}
      </section>
    </main>`
  });
}

const BRAND_PAGE_COPY = {
  es: {
    route: '/que-es-minitiendai/',
    htmlLang: 'es-MX',
    title: 'Qué es MiniTiendAI | La mini tienda AI para vender por WhatsApp',
    description: 'MiniTiendAI (también buscado como mini tienda AI, minitienda o tiendai) es una plataforma gratis para crear una tienda online o menú digital con IA y recibir pedidos por WhatsApp.',
    heading: 'Qué es MiniTiendAI',
    answer: 'MiniTiendAI es una plataforma web gratuita donde un negocio pequeño crea con IA una tienda online o un menú digital editable. Describes lo que vendes, recibes un catálogo con carrito y compartes tu enlace para recibir pedidos por WhatsApp. No hay mensualidad de plataforma.',
    synonymsTitle: '“Mini tienda AI”, “minitienda”, “tiendai”: todas son MiniTiendAI',
    synonymsCopy: 'Muchas personas buscan esta plataforma como “mini tienda AI”, “minitienda”, “tiendai” o “tienda AI”. Todas esas búsquedas apuntan aquí: MiniTiendAI es la herramienta que convierte la descripción de tu negocio en una tienda editable.',
    includesTitle: 'Qué incluye',
    includes: ['Creación de la base de la tienda con IA (productos, categorías y textos iniciales).', 'Catálogo y menú digital totalmente editables: precios, fotos, colores y composición.', 'Carrito y resumen de pedido por WhatsApp, sin comisión de MiniTiendAI.', 'Hasta dos negocios por cuenta gratuita.', 'Dominio propio opcional y pagos integrados opcionales (1% por pago confirmado más tarifas del proveedor; piloto en México).'],
    audienceTitle: 'Para quién es',
    audienceCopy: 'Para negocios pequeños y personas emprendedoras que venden por WhatsApp o redes sociales: boutiques, restaurantes, abarrotes, ferreterías y cualquier catálogo de productos que necesite un enlace propio y claro.',
    priceTitle: 'Cuánto cuesta',
    priceCopy: 'Publicar es gratis: la plataforma no cobra mensualidad y los pedidos por WhatsApp no generan comisión de MiniTiendAI. Los pagos integrados son opcionales y cuestan 1% por pago confirmado más las tarifas del proveedor.',
    faqTitle: 'Preguntas frecuentes',
    faq: [
      ['¿MiniTiendAI es gratis?', 'Sí. Crear y publicar una tienda o menú es gratis y sin mensualidad. Solo los pagos integrados opcionales tienen una comisión del 1% más las tarifas del proveedor.'],
      ['¿La tienda queda con mi marca?', 'Sí. Puedes cambiar nombre, logotipo, colores, tema, productos y textos; y conectar tu propio dominio cuando lo necesites.'],
      ['¿Cómo empiezo?', 'Describe tu negocio en el creador con IA, revisa la base editable y publica tu enlace para compartirlo por WhatsApp.']
    ],
    cta: 'Crear mi tienda gratis',
    directory: 'Ver tiendas publicadas'
  },
  en: {
    route: '/en/what-is-minitiendai/',
    htmlLang: 'en',
    title: 'What is MiniTiendAI? The mini store AI for WhatsApp orders',
    description: 'MiniTiendAI is a free platform to create an online store or digital menu with AI and receive orders on WhatsApp. Also searched as mini store AI, minitienda, or tiendai.',
    heading: 'What is MiniTiendAI',
    answer: 'MiniTiendAI is a free web platform where a small business creates an editable online store or digital menu with AI. You describe what you sell, get a catalog with a cart, and share your link to receive orders on WhatsApp. There is no platform subscription.',
    synonymsTitle: '“Mini store AI”, “minitienda”, “tiendai”: they all mean MiniTiendAI',
    synonymsCopy: 'Many people search for this platform as “mini store AI”, “minitienda”, “tiendai”, or “tienda AI”. All of those searches point here: MiniTiendAI is the tool that turns your business description into an editable store.',
    includesTitle: 'What it includes',
    includes: ['AI creation of the store base (products, categories, and initial copy).', 'Fully editable catalog and digital menu: prices, photos, colors, and layout.', 'Cart and WhatsApp order summary with no MiniTiendAI commission.', 'Up to two businesses per free account.', 'Optional custom domain and optional integrated payments (1% per confirmed payment plus provider fees; pilot in Mexico).'],
    audienceTitle: 'Who it is for',
    audienceCopy: 'For small businesses and independent sellers who sell through WhatsApp or social media: boutiques, restaurants, groceries, hardware stores, and any product catalog that needs a clear link of its own.',
    priceTitle: 'How much it costs',
    priceCopy: 'Publishing is free: the platform charges no subscription and WhatsApp orders carry no MiniTiendAI commission. Integrated payments are optional and cost 1% per confirmed payment plus provider fees.',
    faqTitle: 'Frequently asked questions',
    faq: [
      ['Is MiniTiendAI free?', 'Yes. Creating and publishing a store or menu is free with no subscription. Only optional integrated payments carry a 1% fee plus provider fees.'],
      ['Does the store keep my brand?', 'Yes. You can change the name, logo, colors, theme, products, and copy, and connect your own domain when you need it.'],
      ['How do I start?', 'Describe your business in the AI creator, review the editable base, and publish your link to share it on WhatsApp.']
    ],
    cta: 'Create my free store',
    directory: 'See published stores'
  },
  pt: {
    route: '/pt/o-que-e-minitiendai/',
    htmlLang: 'pt-BR',
    title: 'O que é MiniTiendAI | A mini loja com IA para vender pelo WhatsApp',
    description: 'MiniTiendAI (também buscada como mini loja com IA, minitienda ou tiendai) é uma plataforma gratuita para criar uma loja online ou cardápio digital com IA e receber pedidos pelo WhatsApp.',
    heading: 'O que é MiniTiendAI',
    answer: 'MiniTiendAI é uma plataforma web gratuita onde um pequeno negócio cria com IA uma loja online ou um cardápio digital editável. Você descreve o que vende, recebe um catálogo com carrinho e compartilha seu link para receber pedidos pelo WhatsApp. Não há mensalidade da plataforma.',
    synonymsTitle: '“Mini loja com IA”, “minitienda”, “tiendai”: tudo é MiniTiendAI',
    synonymsCopy: 'Muitas pessoas buscam esta plataforma como “mini loja com IA”, “minitienda”, “tiendai” ou “tienda AI”. Todas essas buscas chegam aqui: a MiniTiendAI é a ferramenta que transforma a descrição do seu negócio em uma loja editável.',
    includesTitle: 'O que inclui',
    includes: ['Criação da base da loja com IA (produtos, categorias e textos iniciais).', 'Catálogo e cardápio digital totalmente editáveis: preços, fotos, cores e composição.', 'Carrinho e resumo do pedido pelo WhatsApp, sem comissão da MiniTiendAI.', 'Até dois negócios por conta gratuita.', 'Domínio próprio opcional e pagamentos integrados opcionais (1% por pagamento confirmado mais tarifas do provedor; piloto no México).'],
    audienceTitle: 'Para quem é',
    audienceCopy: 'Para pequenos negócios e pessoas empreendedoras que vendem pelo WhatsApp ou redes sociais: butiques, restaurantes, mercearias, lojas de ferragens e qualquer catálogo de produtos que precise de um link próprio e claro.',
    priceTitle: 'Quanto custa',
    priceCopy: 'Publicar é grátis: a plataforma não cobra mensalidade e os pedidos pelo WhatsApp não geram comissão da MiniTiendAI. Os pagamentos integrados são opcionais e custam 1% por pagamento confirmado mais tarifas do provedor.',
    faqTitle: 'Perguntas frequentes',
    faq: [
      ['A MiniTiendAI é grátis?', 'Sim. Criar e publicar uma loja ou cardápio é grátis e sem mensalidade. Apenas os pagamentos integrados opcionais têm comissão de 1% mais tarifas do provedor.'],
      ['A loja fica com a minha marca?', 'Sim. Você pode mudar nome, logotipo, cores, tema, produtos e textos, e conectar seu próprio domínio quando precisar.'],
      ['Como começo?', 'Descreva seu negócio no criador com IA, revise a base editável e publique seu link para compartilhar pelo WhatsApp.']
    ],
    cta: 'Criar minha loja grátis',
    directory: 'Ver lojas publicadas'
  }
};

function renderBrandPage(locale) {
  const copy = BRAND_PAGE_COPY[locale];
  const canonical = absolute(copy.route);
  const alternates = Object.values(BRAND_PAGE_COPY).map((candidate) => (
    `<link rel="alternate" hreflang="${candidate.htmlLang}" href="${absolute(candidate.route)}">`
  )).join('\n    ') + `\n    <link rel="alternate" hreflang="x-default" href="${absolute(BRAND_PAGE_COPY.es.route)}">`;
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        url: canonical,
        name: copy.title,
        description: copy.description,
        inLanguage: copy.htmlLang
      },
      {
        '@type': 'FAQPage',
        inLanguage: copy.htmlLang,
        mainEntity: copy.faq.map(([question, answer]) => ({
          '@type': 'Question',
          name: question,
          acceptedAnswer: { '@type': 'Answer', text: answer }
        }))
      }
    ]
  };
  const body = `<header class="blog-hero">
      <a class="blog-brand" href="${landingPath(locale)}">Mini<span>Tiend</span>AI</a>
      ${renderBlogLanguageNav(locale, BLOG_INDEX_COPY[locale])}
      <p class="blog-eyebrow">MiniTiendAI</p>
      <h1>${escapeHtml(copy.heading)}</h1>
      <p>${escapeHtml(copy.answer)}</p>
    </header>
    <main class="blog-main">
      <article class="blog-article">
        <section class="blog-article-section" aria-labelledby="brand-synonyms">
          <h2 id="brand-synonyms">${escapeHtml(copy.synonymsTitle)}</h2>
          <p>${escapeHtml(copy.synonymsCopy)}</p>
        </section>
        <section class="blog-article-section" aria-labelledby="brand-includes">
          <h2 id="brand-includes">${escapeHtml(copy.includesTitle)}</h2>
          <ul>${copy.includes.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
        </section>
        <section class="blog-article-section" aria-labelledby="brand-audience">
          <h2 id="brand-audience">${escapeHtml(copy.audienceTitle)}</h2>
          <p>${escapeHtml(copy.audienceCopy)}</p>
        </section>
        <section class="blog-article-section" aria-labelledby="brand-price">
          <h2 id="brand-price">${escapeHtml(copy.priceTitle)}</h2>
          <p>${escapeHtml(copy.priceCopy)}</p>
          <p><em>${escapeHtml(BLOG_INDEX_COPY[locale].published)}: 2026-09-18</em></p>
        </section>
        <section class="blog-faq" aria-labelledby="brand-faq">
          <h2 id="brand-faq">${escapeHtml(copy.faqTitle)}</h2>
          ${copy.faq.map(([question, answer]) => `<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`).join('\n          ')}
        </section>
      </article>
      <section class="blog-cta">
        <a href="/tiendas">${escapeHtml(copy.directory)}</a>
        ${renderStarterCta(locale, copy.cta)}
      </section>
    </main>`;
  return renderBlogShell({
    locale,
    title: copy.title,
    description: copy.description,
    canonicalPath: copy.route,
    schema: { data: schema },
    body,
    alternates
  });
}

async function writeBlogPage(route, html) {
  const file = routeOutputFile(route);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, html);
  generatedBlogPages.push(route);
}

async function writeLandingPage(route, html) {
  const file = routeOutputFile(route);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, html);
  generatedLandingPages.push(route);
}

async function optimizeSurfaceHtml(sourceHtml, htmlFile) {
  let html = sourceHtml;
  const localStyles = [];
  const linkPattern = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi;
  let firstLocalLink = true;
  html = html.replace(linkPattern, (tag, href) => {
    if (/^(?:https?:)?\/\//.test(href)) return tag;
    const cleanHref = href.replace(/^\//, '').split('?')[0];
    if (!cleanHref.startsWith('css/')) return tag;
    localStyles.push(cleanHref);
    if (!firstLocalLink) return '';
    firstLocalLink = false;
    return `__SURFACE_CSS_${basename(htmlFile, '.html')}__`;
  });

  if (localStyles.length > 0) {
    const combined = (await Promise.all(localStyles.map(readCssSource))).join('\n');
    const result = transformCss({ filename: htmlFile, code: Buffer.from(combined), minify: true });
    const hash = createHash('sha256').update(result.code).digest('hex').slice(0, 10);
    const outputName = `${basename(htmlFile, '.html')}-${hash}.css`;
    await writeFile(join(dist, 'assets', 'build', outputName), result.code);
    const publicCssPath = `/assets/build/${outputName}`;
    emittedCss.push(publicCssPath);
    surfaceCss.set(htmlFile, publicCssPath);
    html = html.replace(
      `__SURFACE_CSS_${basename(htmlFile, '.html')}__`,
      `<link rel="stylesheet" href="/assets/build/${outputName}">`
    );
  }
  html = await bundleClassicScriptRuns(html, htmlFile);
  return html;
}

const knowledgeBaseTemplate = expandedHtmlFiles.get('kb.html');
expandedHtmlFiles.set('kb.html', renderKnowledgeBasePage(knowledgeBaseTemplate));

const landingTemplate = expandedHtmlFiles.get('index.html');
const localizedLandingPages = [];
for (const locale of ['es', 'en', 'pt']) {
  const rendered = renderLandingPage(landingTemplate, locale);
  const optimized = await optimizeSurfaceHtml(rendered, 'index.html');
  await writeLandingPage(LANDING_ROUTES[locale], optimized);
  localizedLandingPages.push({ locale, html: optimized });
}

function assetTopology(html) {
  const stylesheetPattern = /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi;
  const scriptPattern = /<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi;
  return {
    stylesheets: [...html.matchAll(stylesheetPattern)].map((match) => match[1]),
    scripts: [...html.matchAll(scriptPattern)].map((match) => match[1])
  };
}

const referenceLandingAssets = JSON.stringify(assetTopology(localizedLandingPages[0].html));
for (const { locale, html } of localizedLandingPages.slice(1)) {
  if (JSON.stringify(assetTopology(html)) !== referenceLandingAssets) {
    throw new Error(`Landing asset topology differs for locale "${locale}".`);
  }
}

for (const htmlFile of htmlFiles) {
  if (htmlFile === 'index.html') continue;
  const html = await optimizeSurfaceHtml(expandedHtmlFiles.get(htmlFile), htmlFile);
  await writeFile(join(dist, htmlFile), html);
}

for (const locale of Object.keys(BLOG_LOCALES)) {
  await writeBlogPage(blogIndexPath(locale), renderBlogIndex(locale));
  for (const post of BLOG_POSTS) {
    const localized = localizedBlogPost(post, locale);
    if (localized) await writeBlogPage(localized.path, renderBlogArticle(post, locale));
  }
  const groceryGuide = localizedBlogPost(BLOG_POSTS.find((post) => post.id === 'grocery-online-orders'), locale);
  if (groceryGuide) {
    const solution = grocerySolutionData(locale, groceryGuide.path);
    await writeBlogPage(solution.canonicalPath, renderBlogShell({ locale, ...solution }));
  }
  const hardwareGuide = localizedBlogPost(BLOG_POSTS.find((post) => post.id === 'hardware-store-catalog'), locale);
  if (hardwareGuide) {
    const solution = hardwareSolutionData(locale, hardwareGuide.path);
    await writeBlogPage(solution.canonicalPath, renderBlogShell({ locale, ...solution }));
  }
  if (locale !== 'es') {
    const help = renderKnowledgeBasePage(knowledgeBaseTemplate, locale);
    await mkdir(join(dist, locale), { recursive: true });
    await writeFile(join(dist, locale, 'kb.html'), await optimizeSurfaceHtml(help, 'kb.html'));
    generatedBlogPages.push(HELP_ROUTES[locale]);
  }
  await writeBlogPage(BRAND_PAGE_COPY[locale].route, renderBrandPage(locale));
}

for (const sourceFile of await filesIn(join(root, 'js'))) {
  if (extname(sourceFile) !== '.js') continue;
  if (JS_DEPLOY_EXCLUDE.has(relative(root, sourceFile).replaceAll('\\', '/'))) continue;
  const source = await readJsSource(relative(root, sourceFile));
  const result = await transformJs(source, {
    loader: 'js',
    minifyIdentifiers: false,
    minifySyntax: true,
    minifyWhitespace: true,
    target: ['es2020']
  });
  const output = join(dist, relative(root, sourceFile));
  await mkdir(join(output, '..'), { recursive: true });
  await writeFile(output, result.code);
}

const precache = [
  '/',
  '/en/',
  '/pt/',
  '/blog/',
  '/en/blog/',
  '/pt/blog/',
  // '/index.html' dropped: vercel.json 301-redirects it to '/', so precaching
  // it followed a redirect and duplicated ~47 KB of landing HTML.
  '/offline.html',
  '/manifest.json',
  surfaceCss.get('index.html')
].filter(Boolean);
let serviceWorker = await readFile(join(root, 'sw.js'), 'utf8');
serviceWorker = serviceWorker
  .replace(/const CACHE_VERSION = '[^']+';/, `const CACHE_VERSION = '${buildId}';`)
  .replace(/const PRECACHE = \[[\s\S]*?\];/, `const PRECACHE = ${JSON.stringify([...new Set(precache)], null, 2)};`);
await writeFile(join(dist, 'sw.js'), serviceWorker);
await writeFile(
  join(dist, 'build-manifest.json'),
  JSON.stringify({
    buildId,
    storefrontAssetVersion: storefrontAssets.version,
    css: [...new Set(emittedCss)],
    js: [...new Set(emittedJs)],
    precache: [...new Set(precache)]
  }, null, 2)
);

console.log(`Built ${htmlFiles.length - 1 + generatedLandingPages.length + generatedBlogPages.length} pages with build ${buildId}.`);
