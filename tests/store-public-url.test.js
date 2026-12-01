import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/store-public-url.js', import.meta.url), 'utf8');

function loadUrlApi(origin = 'https://minitiendai.com') {
  const context = { location: { origin }, URL, URLSearchParams };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: 'js/store-public-url.js' });
  return context.MiniTiendaStoreUrl;
}

describe('public store URL resolver', () => {
  it('uses only an active validated custom domain', () => {
    const api = loadUrlApi();
    expect(api.publicStoreUrl({ id: 'store 1', customDomain: 'shop.example.mx', customDomainStatus: 'active' }))
      .toBe('https://shop.example.mx/');
    expect(api.publicStoreUrl({ id: 'store 1', customDomain: 'shop.example.mx', customDomainStatus: 'pending' }))
      .toBe('https://minitiendai.com/tienda/store%201');
  });

  it('keeps authenticated previews on the platform host', () => {
    const api = loadUrlApi();
    expect(api.publicStoreUrl({ id: 'abc', customDomain: 'shop.example.mx', customDomainStatus: 'active' }, { preview: true }))
      .toBe('https://minitiendai.com/store.html?id=abc&preview=1');
  });

  it('adds supported non-default locales without accepting arbitrary query data', () => {
    const api = loadUrlApi();
    const store = { id: 'abc', customDomain: 'shop.example.mx', customDomainStatus: 'active' };
    expect(api.publicStoreUrl(store, { locale: 'pt-BR' })).toBe('https://shop.example.mx/?lang=pt');
    expect(api.publicStoreUrl(store, { locale: 'xx<script>' })).toBe('https://shop.example.mx/');
  });
});
