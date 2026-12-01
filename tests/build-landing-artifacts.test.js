import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANDING_COPY, LANDING_ROUTES } from '../js/i18n-content.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const LOCALES = [
  { locale: 'es', htmlLang: 'es-MX', canonical: 'https://minitiendai.com/', file: 'dist/index.html' },
  { locale: 'en', htmlLang: 'en', canonical: 'https://minitiendai.com/en/', file: 'dist/en/index.html' },
  { locale: 'pt', htmlLang: 'pt-BR', canonical: 'https://minitiendai.com/pt/', file: 'dist/pt/index.html' }
];

function readOutput(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function assetTopology(html) {
  return {
    stylesheets: [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi)]
      .map((match) => match[1]),
    scripts: [...html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi)]
      .map((match) => match[1])
  };
}

beforeAll(() => {
  execFileSync(process.execPath, ['scripts/build.mjs'], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 110_000
  });
}, 120_000);

describe('localized landing build artifacts', () => {
  it('emits complete no-JavaScript HTML for every canonical locale route', () => {
    expect(LANDING_ROUTES).toEqual({ es: '/', en: '/en/', pt: '/pt/' });

    for (const { locale, htmlLang, canonical, file } of LOCALES) {
      expect(existsSync(join(repoRoot, file))).toBe(true);
      const html = readOutput(file);
      expect(html).toContain(`<html lang="${htmlLang}"`);
      expect(html).toContain(`<link rel="canonical" href="${canonical}">`);
      // The hero title is pre-split into per-word spans by the build, so
      // match its visible text after stripping tags.
      expect(html.replace(/<[^>]+>/g, '')).toContain(LANDING_COPY[locale]['hero-title']);
      expect(html).toContain(`placeholder="${LANDING_COPY[locale]['ai-prompt-placeholder']}"`);
      expect(html).toContain(`placeholder="${LANDING_COPY[locale]['ai-whatsapp-placeholder']}"`);
      expect(html).toContain(`placeholder="${LANDING_COPY[locale]['auth-email-placeholder']}"`);
      expect(html).toContain(LANDING_COPY[locale]['consent-title']);
      expect((html.match(/<h1\b/gi) || [])).toHaveLength(1);
      expect(html).toMatch(new RegExp(
        `<a[^>]*class="lang-btn active"[^>]*data-lang="${locale}"[^>]*aria-current="page"[^>]*>`
      ));
      expect(html).toContain(`/store.html?demo=boutique&amp;lang=${locale}`);
      expect(html).toContain(`/store.html?demo=restaurant&amp;lang=${locale}`);
      expect(html).not.toContain('__SURFACE_CSS_');
      expect(html).not.toContain('src="/js/i18n.js"');
      expect(html).not.toContain('onclick="loadDemoStore');
    }
  });

  it('applies one identical optimized asset topology to ES, EN, and PT-BR', () => {
    const topologies = LOCALES.map(({ file }) => assetTopology(readOutput(file)));
    expect(topologies[1]).toEqual(topologies[0]);
    expect(topologies[2]).toEqual(topologies[0]);
    expect(topologies[0].stylesheets.filter((href) => href.startsWith('/css/'))).toEqual([]);
    expect(topologies[0].stylesheets.filter((href) => /^\/assets\/build\/index-[a-f0-9]+\.css$/.test(href)))
      .toHaveLength(1);
  });

  it('records unique hashed assets and all locale routes in the build manifest and precache', () => {
    const manifest = JSON.parse(readOutput('dist/build-manifest.json'));
    expect(new Set(manifest.css).size).toBe(manifest.css.length);
    expect(new Set(manifest.js).size).toBe(manifest.js.length);
    expect(manifest.precache).toEqual(expect.arrayContaining(Object.values(LANDING_ROUTES)));
    expect(manifest.css).toEqual(expect.arrayContaining([
      expect.stringMatching(/^\/assets\/build\/index-[a-f0-9]+\.css$/)
    ]));
  });

  it('renders every generated landing page free of unresolved interpolation', () => {
    for (const { locale, file } of LOCALES) {
      const html = readOutput(file);
      // Scripts may legitimately contain the identifier; the rendered markup may not.
      const markup = html
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[\s\S]*?<\/style>/gi, '');
      expect(markup, `${locale} markup`).not.toMatch(/\b(undefined|NaN)\b/);
      expect(markup, `${locale} optional metadata`).not.toContain('landing-info-updated');
      expect(markup, `${locale} single proposition`).not.toContain('hero-answer-first');
    }
  });

  it('keeps the hero trust line honest in every locale: free, no card, exact 1% fee', () => {
    for (const locale of ['es', 'en', 'pt']) {
      const line = LANDING_COPY[locale]['hero-reassurance'];
      expect(line, `${locale} keeps the integrated-payments fee exact`).toContain('1%');
      expect(line, `${locale} keeps free-to-start claim`).toMatch(/gratis|free|grátis/i);
      expect(line.length, `${locale} trust line length`).toBeLessThanOrEqual(80);
      for (const other of ['es', 'en', 'pt']) {
        if (other === locale) continue;
        expect(line).not.toBe(LANDING_COPY[other]['hero-reassurance']);
      }
    }
  });

  it('renders the full nine-item FAQ on every locale and keeps the static source in sync', () => {
    const indexSource = readFileSync(join(repoRoot, 'index.html'), 'utf8');
    for (const { locale, file } of LOCALES) {
      const html = readOutput(file);
      expect((html.match(/class="landing-faq-item"/g) || []).length, `${locale} FAQ items`).toBe(9);
      expect(html).toContain(LANDING_COPY[locale]['faq-9-question']);
    }
    // index.html is only the es source shell, but it must not drift from the
    // section renderer: same item count, no stale copy.
    expect((indexSource.match(/class="landing-faq-item"/g) || []).length).toBe(9);
    expect(indexSource).toContain(LANDING_COPY.es['faq-9-question']);
    expect(indexSource).toContain(LANDING_COPY.es['hero-reassurance']);
  });
});
