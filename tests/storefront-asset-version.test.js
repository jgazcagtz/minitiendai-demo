import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createStorefrontAssetVersion } from '../scripts/lib/storefront-asset-version.mjs';

const loaderSource = readFileSync(new URL('../js/store-lazy-features.js', import.meta.url), 'utf8');

describe('storefront lazy asset release identity', () => {
  it('is deterministic and changes for markup or a lazy dependency without including external assets', async () => {
    const input = {
      html: '<html>checkout</html>',
      loaderSource: "loadStyle('css/store/checkout.css'); loadScript('js/demo-loader.js?v=2'); loadStyle('css/store/checkout.css'); loadScript('https://cdn.example.test/qr.js');",
      readAsset: async asset => `content of ${asset}`
    };
    const first = await createStorefrontAssetVersion(input);
    expect(first.assets).toEqual(['css/store/checkout.css', 'js/demo-loader.js']);
    expect(await createStorefrontAssetVersion(input)).toEqual(first);
    expect((await createStorefrontAssetVersion({ ...input, html: '<html>new form</html>' })).version).not.toBe(first.version);
    expect((await createStorefrontAssetVersion({ ...input, readAsset: async asset => `${asset}: new content` })).version).not.toBe(first.version);
  });

  it.each([
    ['https://shop.example.test/store.html?id=store-1', '0123456789abcdef'],
    ['https://shop.example.test/tienda/store-1?lang=en', '0123456789abcdef'],
    ['https://shop.example.test/tienda/store-1/', '0123456789abcdef'],
    ['https://shop.example.test/tienda/store-1', ''],
    ['https://shop.example.test/tienda/store-1/', 'invalid'],
    ['https://custom-shop.example.test/', '0123456789abcdef']
  ])('loads origin-root local assets once from %s with version %s and preserves queries', async (baseURI, version) => {
    const suffix = /^[a-f0-9]{16}$/.test(version) ? `?asset-version=${version}` : '';
    const nodes = [{ tagName: 'script', src: 'js/cart-checkout.js', dataset: { loaded: 'true' } }];
    const document = {
      baseURI,
      readyState: 'loading',
      querySelector(selector) {
        if (selector === 'meta[name="storefront-asset-version"]') return { content: version };
        const match = selector.match(/^(script|link)\[(src|href)="([^"]+)"\]$/);
        return match ? nodes.find(node => node.tagName === match[1] && node[match[2]] === match[3]) || null : null;
      },
      addEventListener() {},
      createElement(tagName) {
        const listeners = new Map();
        return { tagName, dataset: {}, addEventListener: (type, callback) => listeners.set(type, callback), listeners };
      },
      head: {
        appendChild(node) {
          nodes.push(node);
          queueMicrotask(() => node.listeners.get('load')());
        }
      }
    };
    const window = { matchMedia: () => ({ matches: false }) };
    vm.runInNewContext(loaderSource, { document, window, URL, Map, Promise, console });
    await Promise.all([window.ensureStoreCheckout(), window.ensureStoreCheckout()]);
    await Promise.all([window.ensureStoreDemoData(), window.ensureStoreSearch()]);
    const scripts = nodes.filter(node => node.tagName === 'script').map(node => node.src);
    expect(scripts.filter(src => src === `/js/cart-checkout.js${suffix}`)).toHaveLength(1);
    expect(scripts).toContain(`/js/demo-loader.js?v=2${suffix.replace('?', '&')}`);
    expect(scripts).toContain(`/js/store-search.js${suffix}`);
    expect(nodes.filter(node => node.tagName === 'link').map(node => node.href)).toContain(`/css/store/checkout.css${suffix}`);
  });
});
