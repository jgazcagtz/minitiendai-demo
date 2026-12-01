import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const gallerySource = readFileSync(new URL('../js/landing-template-gallery.js', import.meta.url), 'utf8');
const galleryCss = readFileSync(new URL('../css/landing/template-gallery.css', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const landingContent = readFileSync(new URL('../js/i18n-content.js', import.meta.url), 'utf8');
const templatesSource = readFileSync(new URL('../js/templates.js', import.meta.url), 'utf8');
const thumbnailsSource = readFileSync(new URL('../js/store-design-thumbnails.js', import.meta.url), 'utf8');

describe('landing template gallery contract', () => {
  it('renders only the exposed card slice instead of clipping every card', () => {
    // The collapsed gallery used to render all 26 cards and hide them with
    // max-height + overflow, leaving offscreen CTAs keyboard-focusable.
    expect(gallerySource).toContain('INITIAL_CARD_COUNT');
    expect(gallerySource).toContain('catalogCards.slice(0, visibleCount)');
    expect(gallerySource).not.toContain('is-collapsed');
    expect(galleryCss).not.toContain('is-collapsed');
    expect(galleryCss).not.toContain('max-height: 1250px');
  });

  it('exposes an accessible expansion toggle with accurate state that preserves focus', () => {
    expect(gallerySource).toContain("setAttribute('aria-expanded', String(galleryExpanded))");
    expect(gallerySource).toContain("setAttribute('aria-controls', GRID_ID)");
    // The toggle stays in the DOM after expanding (becomes show-fewer) so the
    // focused control never disappears mid-interaction.
    expect(gallerySource).toContain("button.focus()");
    expect(gallerySource).toMatch(/showFewer/);
    // Locale tables carry both toggle labels for es/en/pt.
    for (const locale of ['es', 'en', 'pt']) {
      expect(gallerySource).toMatch(new RegExp(`showAll: '[^']+', showFewer: '[^']+'`));
      expect(gallerySource.toLowerCase()).toContain(locale);
    }
  });

  it('keeps a localized loading state and a recoverable retry state on failure', () => {
    // A load failure must not silently remove the section.
    expect(gallerySource).not.toContain('section.hidden = true');
    expect(gallerySource).toContain('data-gallery-retry');
    expect(gallerySource).toContain('errorTitle');
    expect(gallerySource).toContain('role="alert"');
    // Loading feedback is announced politely.
    expect(gallerySource).toContain('role="status"');
    // Failed catalog scripts leave the DOM so retry can reload them.
    expect(gallerySource).toMatch(/script\.remove\(\)/);
  });

  it('hands the shared thumbnail contract its localized state labels', () => {
    expect(gallerySource).toContain('loadingLabel: text(\'thumbnailLoading\')');
    expect(gallerySource).toContain('failedLabel: text(\'thumbnailFailed\')');
  });

  it('bounds the grid by available width at narrow viewports', () => {
    expect(galleryCss).toContain('minmax(min(100%, 250px), 1fr)');
  });

  it('keeps the gallery section lazily booted behind the scroll gate', () => {
    // Perf sprint 2026-10-31 contract: the catalog scripts never boot before
    // the visitor approaches the section.
    expect(gallerySource).toContain('IntersectionObserver');
    expect(gallerySource).toContain("rootMargin: '600px 0px'");
    expect(indexHtml).not.toContain('src="/js/templates.js"');
  });

  it('gallery CTA template starters keep the explicit template intent', () => {
    expect(gallerySource).toContain('data-method="template"');
    expect(gallerySource).toContain('data-template-id');
  });

  it('previews every template with its own catalog slice through the v4 bridge', () => {
    // Root cause of the 2026-11-14 audit: all cards previewed the restaurant
    // demo because the bridge carried presentation fields only. Each card now
    // ships a bounded catalog slice (name, categories, first products).
    expect(gallerySource).toContain('catalog: buildTemplateCatalog(template)');
    expect(gallerySource).toContain('function buildTemplateCatalog');
    expect(gallerySource).toMatch(/\.slice\(0, 6\)/);
    expect(gallerySource).toMatch(/\.slice\(0, 8\)/);
    expect(thumbnailsSource).toContain('const VERSION = 4');

    // Image-less starters render emoji tiles; every template in the catalog
    // registry must have its row so no card falls back to generic tiles.
    const templateIds = [...templatesSource.matchAll(/^\s+id: '([a-z-]+)',/gm)].map(match => match[1]);
    expect(templateIds.length).toBeGreaterThanOrEqual(26);
    // eslint-disable-next-line no-regex-spaces -- matches the source's literal two-space indentation
    const emojiTable = /const TEMPLATE_PRODUCT_EMOJI = Object\.freeze\(\{([\s\S]*?)\n  \}\);/.exec(gallerySource);
    expect(emojiTable, 'TEMPLATE_PRODUCT_EMOJI table not found').not.toBeNull();
    for (const id of templateIds) {
      expect(emojiTable[1], `emoji row missing for ${id}`).toMatch(new RegExp(`'${id}'\\s*:`));
    }
  });

  it('localized landing pages mark the final AI CTA as an explicit AI intent', () => {
    expect(landingContent).toContain('id="cta-create-store"');
    expect(landingContent).toMatch(/cta-create-store[^>]*data-post-auth-intent="open-ai-assistant" data-method="ai"/);
  });
});
