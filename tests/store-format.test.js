import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/store-format.js', import.meta.url), 'utf8');

function loadFormat({ locale = 'es', currency = 'MXN' } = {}) {
  const sandbox = {
    Intl,
    document: { documentElement: { lang: locale } },
    storeData: { currency },
    StoreLocale: { getLocale: () => locale }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(source, context);
  return context.StoreFormat;
}

describe('store currency formatting', () => {
  it('uses the active storefront locale and currency through Intl.NumberFormat', () => {
    const format = loadFormat({ locale: 'en', currency: 'USD' });
    expect(format.formatMoney(1234.5)).toBe(new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2
    }).format(1234.5));
    expect(format.formatDiscount(10)).toBe(format.formatMoney(-10));
  });

  it('supports product currency overrides and defaults invalid legacy values to MXN', () => {
    const format = loadFormat({ locale: 'pt', currency: 'not-money' });
    expect(format.currentCurrency()).toBe('MXN');
    expect(format.currentCurrency({ currency: 'EUR' })).toBe('EUR');
    expect(format.normalizeCurrency('$$$')).toBe('MXN');
  });

  it('keeps zero-decimal currencies without forced cents', () => {
    const format = loadFormat({ locale: 'es', currency: 'CLP' });
    const clp = format.formatMoney(1500);
    expect(clp).toBe('$1,500'); // zero-decimal convention, no forced ".00"
    // A two-decimal currency keeps its own cents.
    expect(loadFormat({ locale: 'es', currency: 'MXN' }).formatMoney(1500)).toBe('$1,500.00');
  });

  it('exposes the shared store currency list for pickers', () => {
    const format = loadFormat({ locale: 'es' });
    expect(format.STORE_CURRENCIES).toContain('MXN');
    expect(format.STORE_CURRENCIES).toContain('EUR');
    expect(format.STORE_CURRENCIES).toContain('COP');
    expect(format.STORE_CURRENCIES).not.toContain('JPY');
    expect(format.isStoreCurrency('PEN')).toBe(true);
    expect(format.isStoreCurrency('XXX')).toBe(false);
  });
});
