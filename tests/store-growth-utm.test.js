// Growth-link attribution (2026-11 growth sprint): every QR print, share
// dialog, share card and storefront footer link carries UTM parameters so
// they stop reporting as "direct". Plain ESM import — the resolver IIFE
// attaches to globalThis, so Node's module scope is enough (no vm).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import '../js/store-public-url.js';

const api = globalThis.MiniTiendaStoreUrl;

describe('publicStoreUrl(store, { utm }) builder', () => {
  it('appends sanitized utm parameters to platform store URLs', () => {
    const store = { id: 'abc' };
    expect(api.publicStoreUrl(store, { utm: { source: 'qr', medium: 'print' } }))
      .toBe('https://minitiendai.com/tienda/abc?utm_source=qr&utm_medium=print');
    expect(api.publicStoreUrl(store, { utm: { source: 'store_share', medium: 'social' } }))
      .toBe('https://minitiendai.com/tienda/abc?utm_source=store_share&utm_medium=social');
  });

  it('keeps the locale parameter next to campaign parameters', () => {
    const store = { id: 'abc', defaultLocale: 'en' };
    expect(api.publicStoreUrl(store, { utm: { source: 'qr', medium: 'print' } }))
      .toBe('https://minitiendai.com/tienda/abc?lang=en&utm_source=qr&utm_medium=print');
  });

  it('supports campaign and content dimensions (footer link shape)', () => {
    const store = { id: 'abc' };
    expect(api.publicStoreUrl(store, { utm: { source: 'store_footer', medium: 'customer_store', campaign: 'creator' } }))
      .toBe('https://minitiendai.com/tienda/abc?utm_source=store_footer&utm_medium=customer_store&utm_campaign=creator');
  });

  it('appends utm parameters on active custom domains', () => {
    const store = { id: 'abc', customDomain: 'shop.example.mx', customDomainStatus: 'active' };
    expect(api.publicStoreUrl(store, { utm: { source: 'qr', medium: 'print' } }))
      .toBe('https://shop.example.mx/?utm_source=qr&utm_medium=print');
  });

  it('slugifies hostile utm values instead of trusting them verbatim', () => {
    const store = { id: 'abc' };
    const url = api.publicStoreUrl(store, { utm: { source: '<script>alert(1)</script>', medium: 'QR Print!' } });
    expect(url).toBe('https://minitiendai.com/tienda/abc?utm_source=script-alert-1-script&utm_medium=qr-print');
    expect(url).not.toMatch(/[<>!]/);
  });

  it('ignores unknown utm keys and empty values', () => {
    const store = { id: 'abc' };
    expect(api.publicStoreUrl(store, { utm: { source: 'qr', term: 'x', medium: '  ' } }))
      .toBe('https://minitiendai.com/tienda/abc?utm_source=qr');
  });

  it('never puts campaign parameters on private preview URLs', () => {
    const store = { id: 'abc', customDomain: 'shop.example.mx', customDomainStatus: 'active' };
    expect(api.publicStoreUrl(store, { preview: true, utm: { source: 'qr', medium: 'print' } }))
      .toBe('https://minitiendai.com/store.html?id=abc&preview=1');
  });

  it('leaves plain public URLs untouched when no utm is requested', () => {
    expect(api.publicStoreUrl({ id: 'abc' })).toBe('https://minitiendai.com/tienda/abc');
    expect(api.publicStoreUrl({ id: 'abc', customDomain: 'shop.example.mx', customDomainStatus: 'active' }))
      .toBe('https://shop.example.mx/');
  });
});

describe('growth surfaces wire the builders (classic-script contract)', () => {
  const qrShare = readFileSync(new URL('../js/store-qr-share.js', import.meta.url), 'utf8');
  const dashboardInit = readFileSync(new URL('../js/dashboard-init.js', import.meta.url), 'utf8');
  const storeHtml = readFileSync(new URL('../store.html', import.meta.url), 'utf8');

  it('storefront QR encodes utm_source=qr&utm_medium=print', () => {
    expect(qrShare).toContain("source: 'qr', medium: 'print'");
    expect(qrShare).toMatch(/QRCode\.toCanvas\(storeUrl/);
  });

  it('storefront share dialog carries utm_source=store_share&utm_medium=social', () => {
    expect(qrShare).toContain("source: 'store_share', medium: 'social'");
    expect(qrShare).toMatch(/navigator\.share/);
  });

  it('dashboard share-card QR carries utm_source=share_card', () => {
    expect(dashboardInit).toContain("source: 'share_card'");
    expect(dashboardInit).toMatch(/publicStoreUrl\(store \|\| activeStore\(\), \{ utm: SHARE_CARD_UTM \}\)/);
  });

  it('store footer credits the platform with a UTM-tagged canonical link', () => {
    expect(storeHtml).toContain('https://minitiendai.com/?utm_source=store_footer&utm_medium=customer_store&utm_campaign=creator');
    expect(storeHtml).not.toContain('https://www.minitiendai.com/');
  });

  it('footer branding stays visible by default (free tier unchanged) and hides only via the premium payload flag', () => {
    const storeJs = readFileSync(new URL('../js/store.js', import.meta.url), 'utf8');
    // W1 contract: the branding element is addressable, visible in static HTML
    // (free stores render exactly as before), and hidden client-side ONLY when
    // the server-side premium flag arrives. The client never decides premium.
    expect(storeHtml).toContain('id="store-footer-branding"');
    expect(storeHtml).not.toMatch(/id="store-footer-branding"[^>]*hidden/);
    expect(storeJs).toContain("payload.store?.hideBranding === true");
    expect(storeJs).toContain("getElementById('store-footer-branding')");
    // The DTO decides server-side from the premium plan (no client plan data).
    const dto = readFileSync(new URL('../api/lib/storefront-dto.js', import.meta.url), 'utf8');
    expect(dto).toContain('isPremiumStore(source)');
    expect(dto).toContain('output.hideBranding = true');
  });

  it('noscript fallback carries no platform branding at all', () => {
    const noscript = storeHtml.match(/<noscript>[\s\S]*?<\/noscript>/g) || [];
    expect(noscript.length).toBeGreaterThan(0);
    for (const block of noscript) {
      expect(block).not.toContain('MiniTiendAI™');
      expect(block).not.toContain('utm_source=store_footer');
    }
  });

  it('noscript fallback hides the infinite loader and offers a WhatsApp contact', () => {
    expect(storeHtml).toMatch(/<noscript>[\s\S]*#store-shell-loader[\s\S]*display:\s*none[\s\S]*<\/noscript>/);
    expect(storeHtml).toMatch(/<noscript>[\s\S]*wa\.me\/14242345402[\s\S]*<\/noscript>/);
  });
});
