import { describe, expect, it } from 'vitest';
import { renderPage } from '../api/store-directory.js';

// Pure-render contract for the public store directory (2026-11 growth
// sprint): a newest-first section built from sitemap lastmod, and a thin-
// content guard that keeps a nearly empty directory out of the index while
// leaving its links crawlable.
const store = (id, lastmod = null) => ({
  url: `https://minitiendai.com/tienda/${id}`,
  name: `Tienda ${id}`,
  lastmod
});

describe('store directory page', () => {
  it('renders a newest-stores section ordered by lastmod, capped at 8', () => {
    const stores = [
      store('antigua', '2026-01-01'),
      store('mediana', '2026-06-01'),
      store('reciente', '2026-11-15'),
      ...Array.from({ length: 10 }, (_, index) => store(`bulk-${index}`, `2026-10-${String(index + 1).padStart(2, '0')}`))
    ];
    const html = renderPage('es', stores);
    expect(html).toContain('id="new-stores-heading"');
    expect(html).toContain('Tiendas nuevas');
    const newestSection = html.slice(html.indexOf('new-stores-heading'), html.indexOf('<p class="meta">'));
    // Most recent store (2026-11-15) leads the section…
    const firstLink = newestSection.match(/href="([^"]+)"/);
    expect(firstLink[1]).toBe('https://minitiendai.com/tienda/reciente');
    // …and the section holds at most NEW_STORES_LIMIT entries while the full
    // list below still carries every store.
    expect((newestSection.match(/<li>/g) || []).length).toBe(8);
    expect((html.match(/<li>/g) || []).length).toBe(stores.length + 8);
  });

  it('stays noindex,follow until the directory has enough stores to avoid thin content', () => {
    const thin = renderPage('es', [store('a'), store('b')]);
    expect(thin).toContain('<meta name="robots" content="noindex, follow">');
    const healthy = renderPage('es', [store('a'), store('b'), store('c'), store('d'), store('e')]);
    expect(healthy).toContain('<meta name="robots" content="index, follow, max-image-preview:large">');
  });

  it('omits the newest section when no store has a comparable date', () => {
    const html = renderPage('es', [store('sin-fecha'), store('otra')]);
    expect(html).not.toContain('new-stores-heading');
    expect(html).toContain('noindex, follow');
  });
});
