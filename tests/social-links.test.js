import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSocialProfile } from '../api/lib/social-links.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

describe('social profile normalization', () => {
  it.each([
    ['instagram', '@shop.name', 'https://instagram.com/shop.name'],
    ['instagram', 'instagram.com/shop.name', 'https://instagram.com/shop.name'],
    ['tiktok', 'tiktok.com/@shop_name', 'https://tiktok.com/@shop_name'],
    ['twitter', 'https://twitter.com/shop', 'https://x.com/shop'],
    ['youtube', 'youtube.com/channel/UC123_test', 'https://youtube.com/channel/UC123_test'],
    ['linkedin', 'linkedin.com/in/person-name', 'https://linkedin.com/in/person-name']
  ])('normalizes %s profile %s', (platform, input, expected) => {
    expect(normalizeSocialProfile(platform, input)).toBe(expected);
  });

  it('rejects unsupported and unsafe URLs', () => {
    expect(normalizeSocialProfile('instagram', 'javascript:alert(1)')).toBe('');
    expect(normalizeSocialProfile('tiktok', 'https://evil.example/@shop')).toBe('');
  });

  it('wires normalization into dashboard save and storefront rendering', () => {
    const dashboard = readFileSync(join(root, 'dashboard.html'), 'utf8');
    const store = readFileSync(join(root, 'store.html'), 'utf8');
    const render = readFileSync(join(root, 'js/store-render.js'), 'utf8');
    const cart = readFileSync(join(root, 'js/cart.js'), 'utf8');
    expect(dashboard).toContain('js/social-links.js');
    expect(store).toContain('js/social-links.js');
    expect(render).toContain('MiniTiendAISocial.normalizeSocialProfile');
    expect(cart).toContain("cartCount.setAttribute('aria-label', label)");
  });
});
