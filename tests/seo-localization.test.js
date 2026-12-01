import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANDING_COPY, LANDING_ROUTES } from '../js/i18n-content.js';
import { renderLandingPage, renderStoreSeo } from '../api/lib/seo-content.js';
import {
  BLOG_POSTS,
  blogIndexPath,
  blogPostPath,
  blogTranslationWordCount,
  getBlogSitemapEntries,
  localizedBlogPost,
  validateBlogPost
} from '../api/lib/blog-content.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function rendered(locale) {
  return renderLandingPage(readRepoFile('index.html'), locale);
}

function countMatches(value, pattern) {
  return (value.match(pattern) || []).length;
}

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('trilingual landing SEO contract', () => {
  const es = rendered('es');
  const en = rendered('en');
  const pt = rendered('pt');

  it('keeps locale dictionaries in parity and exposes stable locale routes', () => {
    expect(Object.keys(LANDING_COPY.es).sort()).toEqual(Object.keys(LANDING_COPY.en).sort());
    expect(Object.keys(LANDING_COPY.es).sort()).toEqual(Object.keys(LANDING_COPY.pt).sort());
    expect(LANDING_ROUTES).toEqual({ es: '/', en: '/en/', pt: '/pt/' });
  });

  it('renders one localized H1 with canonical and reciprocal hreflang metadata', () => {
    expect(countMatches(es, /<h1\b/gi)).toBe(1);
    expect(countMatches(en, /<h1\b/gi)).toBe(1);
    expect(countMatches(pt, /<h1\b/gi)).toBe(1);
    // The hero title is pre-split into per-word spans by the build (scroll-FX
    // reveal), so match its visible text after stripping tags.
    const visible = (html) => html.replace(/<[^>]+>/g, '');
    expect(visible(es)).toContain(LANDING_COPY.es['hero-title']);
    expect(visible(en)).toContain(LANDING_COPY.en['hero-title']);
    expect(visible(pt)).toContain(LANDING_COPY.pt['hero-title']);
    expect(es).toContain('<link rel="canonical" href="https://minitiendai.com/">');
    expect(en).toContain('<link rel="canonical" href="https://minitiendai.com/en/">');
    expect(pt).toContain('<link rel="canonical" href="https://minitiendai.com/pt/">');
    for (const locale of ['es-MX', 'en', 'pt-BR', 'x-default']) {
      expect(es).toContain('hreflang="' + locale + '"');
      expect(en).toContain('hreflang="' + locale + '"');
      expect(pt).toContain('hreflang="' + locale + '"');
    }
    expect(es).toContain('<html lang="es-MX"');
    expect(en).toContain('<html lang="en"');
    expect(pt).toContain('<html lang="pt-BR"');
  });

  it('uses one valid schema graph whose FAQ copy is visible on the page', () => {
    for (const html of [es, en, pt]) {
      expect(countMatches(html, /type="application\/ld\+json"/g)).toBe(1);
      const match = html.match(
        /<script type="application\/ld\+json" id="landing-structured-data">([\s\S]*?)<\/script>/
      );
      expect(match).toBeTruthy();
      const schema = JSON.parse(match[1]);
      const faq = schema['@graph'].find((item) => (
        Array.isArray(item['@type']) ? item['@type'].includes('FAQPage') : item['@type'] === 'FAQPage'
      ));
      const howTo = schema['@graph'].find((item) => item['@type'] === 'HowTo');
      const webSite = schema['@graph'].find((item) => item['@type'] === 'WebSite');
      const webPage = schema['@graph'].find((item) => (
        Array.isArray(item['@type']) ? item['@type'].includes('WebPage') : item['@type'] === 'WebPage'
      ));
      expect(faq.mainEntity).toHaveLength(9);
      expect(howTo.step).toHaveLength(3);
      expect(webSite['@id']).toBe('https://minitiendai.com/#website');
      expect(webPage.inLanguage).toBe(
        html.includes('<html lang="pt-BR"') ? 'pt-BR' : (html.includes('<html lang="en"') ? 'en' : 'es-MX')
      );
      expect(html).toContain(howTo.name);
      faq.mainEntity.forEach((item) => {
        expect(html).toContain(item.name);
        expect(html).toContain(item.acceptedAnswer.text);
      });
      expect(html).not.toContain('SearchAction');
      expect(html).not.toContain('"totalTime"');
    }
  });

  it('uses real social assets and removes unsupported acquisition claims', () => {
    const imageMatch = es.match(/<meta property="og:image" content="([^"]+)"/);
    expect(imageMatch).toBeTruthy();
    const imagePath = new URL(imageMatch[1]).pathname.replace(/^\//, '');
    expect(existsSync(join(repoRoot, imagePath))).toBe(true);
    expect(existsSync(join(repoRoot, 'logo-minitiendai.png'))).toBe(true);

    const unsupported =
      /15,000|300%|150%|80%|60 segundos|60 seconds|generaci[oó]n ilimitada|unlimited generation|inventario centralizado|gesti[oó]n de mesas|soporte 24\/7/i;
    expect(es.match(/<main[\s\S]*?<\/main>/)?.[0] || '').not.toMatch(unsupported);
    expect(en.match(/<main[\s\S]*?<\/main>/)?.[0] || '').not.toMatch(unsupported);
  });

  it('keeps rendered Spanish accents correct and English acquisition copy unmixed', () => {
    const spanishText = visibleText(es.match(/<main[\s\S]*?<\/main>/)?.[0] || '');
    expect(spanishText).not.toMatch(
      /\b(Catalogo|Categorias|Diseno|accion|Analiticas|Resenas|descripcion|direccion|recoleccion|todavia|vacio)\b/
    );

    const englishText = visibleText(en.match(/<main[\s\S]*?<\/main>/)?.[0] || '');
    expect(englishText).not.toMatch(/¿|Completamente Gratis|Pedidos directos|Crear mi tienda|Catálogo|Categorías/);
  });

  it('removes recent dashboard mojibake and misspelled visible labels', () => {
    const dashboard = readRepoFile('dashboard.html');
    const dashboardJs = readRepoFile('js/dashboard.js');
    const businessJs = readRepoFile('js/dashboard-business.js');
    for (const forbidden of [
      'IntegraciÃ',
      'Elige una accion',
      '>Categorias<',
      '>Resenas<',
      '>Diseno y datos<',
      '>Analiticas<',
      "'Empieza aqui'",
      "'Borrador vacio'",
      'Catalogo listo para vender'
    ]) {
      expect(dashboard + dashboardJs + businessJs).not.toContain(forbidden);
    }
  });

  it('updates the manifest, cache, and canonical host redirect contract', () => {
    const manifest = JSON.parse(readRepoFile('manifest.json'));
    const sw = readRepoFile('sw.js');
    const vercel = readRepoFile('vercel.json');
    expect(manifest.description).toContain('menú digital editable');
    expect(sw).toContain("CACHE_VERSION = 'prod-2026-11-20'");
    expect(sw).toContain("'/en/'");
    expect(sw).toContain("'/pt/'");
    expect(sw).not.toContain("'/js/i18n-content.js'");
    expect(vercel).toContain('"value": "www.minitiendai.com"');
    expect(vercel).toContain('"destination": "https://minitiendai.com/:path*"');
  });

  it('defines static blog routes and localized article metadata', () => {
    expect(blogIndexPath('es')).toBe('/blog/');
    expect(blogIndexPath('en')).toBe('/en/blog/');
    expect(blogIndexPath('pt')).toBe('/pt/blog/');
    expect(new Set(BLOG_POSTS.map((post) => post.id)).size).toBe(BLOG_POSTS.length);
    expect(BLOG_POSTS.map((post) => post.publishedAt)).toEqual(
      [...BLOG_POSTS].map((post) => post.publishedAt).sort().reverse()
    );
    const routes = new Set();
    for (const post of BLOG_POSTS) {
      for (const locale of ['es', 'en', 'pt']) {
        const route = blogPostPath(post, locale);
        expect(route).toMatch(locale === 'es' ? /^\/blog\/.+\/$/ : new RegExp(`^/${locale}/blog/.+/$`));
        expect(routes.has(route)).toBe(false);
        routes.add(route);
        const translation = post.translations[locale];
        expect(translation.title).toBeTruthy();
        expect(translation.description).toBeTruthy();
        expect(translation.summary).toBeTruthy();
        expect(translation.sections.length).toBeGreaterThanOrEqual(6);
        expect(translation.faq.length).toBeGreaterThanOrEqual(3);
        expect(blogTranslationWordCount(translation)).toBeGreaterThanOrEqual(300);
      }
    }
    expect(getBlogSitemapEntries()).toHaveLength(3 + BLOG_POSTS.length * 3);
    expect(getBlogSitemapEntries().map((entry) => entry.loc)).toContain('/pt/blog/');
  });

  it('links every landing locale to its blog and never falls back to Spanish article copy', () => {
    expect(es).toContain('href="/blog/">Blog</a>');
    expect(en).toContain('href="/en/blog/">Blog</a>');
    expect(pt).toContain('href="/pt/blog/">Blog</a>');
    const missingEnglish = {
      id: 'missing-english',
      translations: { es: { slug: 'solo-es', title: 'Solo español' } }
    };
    expect(localizedBlogPost(missingEnglish, 'en')).toBeNull();
    expect(() => blogPostPath(missingEnglish, 'en')).toThrow(/missing en slug/);
  });

  it('rejects calendar dates that JavaScript would otherwise normalize', () => {
    const invalid = JSON.parse(JSON.stringify(BLOG_POSTS[0]));
    invalid.publishedAt = '2026-02-31';
    expect(() => validateBlogPost(invalid, 'invalid-date.json')).toThrow(/valid YYYY-MM-DD/);
  });

  it('emits store hreflang alternates only for locales with store translations', () => {
    const seo = renderStoreSeo({
      storeId: 'demo',
      storeData: {
        publicationStatus: 'published',
        name: 'Demo',
        defaultLocale: 'es',
        enabledLocales: ['es', 'en', 'pt'],
        translations: {
          en: { name: 'Demo store' },
          pt: { name: 'Loja demo' }
        }
      }
    });
    expect(seo).toContain('rel="canonical" href="https://minitiendai.com/tienda/demo"');
    expect(seo).toContain('hreflang="es-MX" href="https://minitiendai.com/tienda/demo"');
    expect(seo).toContain('hreflang="en" href="https://minitiendai.com/tienda/demo?lang=en"');
    expect(seo).toContain('hreflang="pt-BR" href="https://minitiendai.com/tienda/demo?lang=pt"');

    const untranslated = renderStoreSeo({
      storeId: 'demo',
      storeData: {
        publicationStatus: 'published',
        name: 'Demo',
        defaultLocale: 'es',
        enabledLocales: ['es', 'pt'],
        translations: {}
      }
    });
    expect(untranslated).not.toContain('hreflang="pt-BR"');
  });
});
