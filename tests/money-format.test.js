// Money formatting truth (audit W6-4b): js/store-format.js is the shared
// formatter feeding storefront cards/cart/checkout and the owner/buyer
// notification surfaces. CLP/COP are zero-decimal, pt resolves to pt-BR, and
// the narrowSymbol display keeps WhatsApp-friendly strings.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

// The formatter is a classic-script IIFE that publishes window.StoreFormat.
// Evaluate it against a stub root (no vm — plain Function boundary).
function loadStoreFormat(root) {
  const source = readFileSync(join(repoRoot, 'js/store-format.js'), 'utf8');
  new Function('window', source)(root);
  return root.StoreFormat;
}

describe('StoreFormat money formatting', () => {
  it('resolves locale tags: pt -> pt-BR, es -> es-MX, en -> en-US, unknown -> es-MX', () => {
    const StoreFormat = loadStoreFormat({});
    expect(StoreFormat.LOCALE_TAGS).toEqual({ es: 'es-MX', en: 'en-US', pt: 'pt-BR' });
    expect(StoreFormat.normalizeLocale('pt')).toBe('pt-BR');
    expect(StoreFormat.normalizeLocale('pt-BR')).toBe('pt-BR');
    expect(StoreFormat.normalizeLocale('en-US')).toBe('en-US');
    expect(StoreFormat.normalizeLocale('fr')).toBe('es-MX');
    expect(StoreFormat.normalizeLocale(null)).toBe('es-MX');
  });

  it('CLP and PYG render zero decimals — never forced .00 cents', () => {
    const StoreFormat = loadStoreFormat({});
    const clp = StoreFormat.formatMoney(1234.56, { currency: 'CLP', locale: 'es-MX' });
    const pyg = StoreFormat.formatMoney(987654.32, { currency: 'PYG', locale: 'es-MX' });
    expect(clp).toMatch(/\d$/);
    expect(pyg).toMatch(/\d$/);
    expect(clp).not.toMatch(/[.,]\d{2}$/);
    expect(pyg).not.toMatch(/[.,]\d{2}$/);

    // MXN keeps its two-decimal convention.
    expect(StoreFormat.formatMoney(1234.5, { currency: 'MXN', locale: 'es-MX' })).toMatch(/[.,]\d{2}$/);

    // COP's fraction digits follow the runtime's CLDR data (older ICU: 2
    // digits, CLDR 46+: 0). Pin the FORMATTER against whatever Intl itself
    // resolves — a deliberate COP change must update Intl expectations, not
    // accidentally differ from the platform's own convention.
    const copDigits = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'COP' })
      .resolvedOptions().minimumFractionDigits;
    const cop = StoreFormat.formatMoney(9876.54, { currency: 'COP', locale: 'es-MX' });
    if (copDigits === 0) {
      expect(cop).not.toMatch(/[.,]\d{2}$/);
    } else {
      expect(cop).toMatch(/[.,]\d{2}$/);
    }
  });

  it('uses the narrow currency symbol (WhatsApp-friendly, no "US" prefix on USD)', () => {
    const StoreFormat = loadStoreFormat({});
    const usd = StoreFormat.formatMoney(50, { currency: 'USD', locale: 'es-MX' });
    expect(usd).not.toMatch(/US\s?\$/);
    expect(usd).toContain('$');
    expect(usd).toContain('50');
  });

  it('normalizes unsupported or malformed currency codes to MXN (fail-closed default)', () => {
    const StoreFormat = loadStoreFormat({});
    expect(StoreFormat.normalizeCurrency('XYZ')).toBe('MXN');
    expect(StoreFormat.normalizeCurrency('usd')).toBe('USD');
    expect(StoreFormat.normalizeCurrency('')).toBe('MXN');
    expect(StoreFormat.normalizeCurrency(null)).toBe('MXN');
    expect(StoreFormat.isStoreCurrency('MXN')).toBe(true);
    expect(StoreFormat.isStoreCurrency('PYG')).toBe(true);
    expect(StoreFormat.isStoreCurrency('XYZ')).toBe(false);
  });

  it('formats non-finite amounts as zero and discounts as negative money', () => {
    const StoreFormat = loadStoreFormat({});
    expect(StoreFormat.formatMoney('not-a-number', { currency: 'MXN', locale: 'es-MX' }))
      .toBe(StoreFormat.formatMoney(0, { currency: 'MXN', locale: 'es-MX' }));
    const discount = StoreFormat.formatDiscount(25, { currency: 'MXN', locale: 'es-MX' });
    expect(discount).toContain('-');
    expect(discount).toContain('25');
    expect(StoreFormat.formatDiscount(-40, { currency: 'MXN', locale: 'es-MX' }))
      .toBe(StoreFormat.formatDiscount(40, { currency: 'MXN', locale: 'es-MX' }));
  });

  it('picks the locale from the live storefront state when no override is given', () => {
    const StoreFormat = loadStoreFormat({
      StoreLocale: { getLocale: () => 'pt' },
      storeData: { currency: 'BRL' },
      document: { documentElement: { lang: 'en' } }
    });
    expect(StoreFormat.currentLocale()).toBe('pt-BR');
    expect(StoreFormat.currentCurrency()).toBe('BRL');
    // storeData.defaultLocale backs the locale when StoreLocale is absent.
    const fallback = loadStoreFormat({ storeData: { defaultLocale: 'en' } });
    expect(fallback.currentLocale()).toBe('en-US');
  });
});
