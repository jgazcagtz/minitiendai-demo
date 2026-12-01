import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertStoreNameAvailable,
  findActiveStoreNameConflict,
  normalizeStoreNameKey
} from '../api/lib/store-limits.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

describe('store name uniqueness key', () => {
  it('trims, collapses inner whitespace and case-folds', () => {
    expect(normalizeStoreNameKey('  COMBOS\tVilla   Clara ')).toBe('combos villa clara');
    expect(normalizeStoreNameKey('TACOS EL GÜERO')).toBe('tacos el güero');
    expect(normalizeStoreNameKey(null)).toBe('');
    expect(normalizeStoreNameKey('   ')).toBe('');
  });

  it('detects duplicates among active stores only (archived names are reusable)', () => {
    const stores = [
      { id: 'a', name: 'Combos Villa Clara', lifecycleStatus: 'active' },
      { id: 'b', name: 'Tacos El Güero' },
      { id: 'c', name: 'combos   villa clara', lifecycleStatus: 'archived' },
      { id: 'd', name: 'Menú Doña Lupe', lifecycleStatus: 'deleting' }
    ];
    // The live "Combos Villa Clara" (a) collides with any case/space variant.
    expect(findActiveStoreNameConflict(stores, 'COMBOS VILLA CLARA')?.id).toBe('a');
    expect(findActiveStoreNameConflict(stores, '  combos   villa clara ')?.id).toBe('a');
    // The archived twin (c) frees the name: with (a) removed nothing conflicts.
    expect(findActiveStoreNameConflict(stores.filter(s => s.id !== 'a'), 'Combos Villa Clara')).toBeNull();
    // Deleting stores never conflict either.
    expect(findActiveStoreNameConflict(stores, 'Menú doña lupe')).toBeNull();
    // Legacy stores without lifecycleStatus are active by default.
    expect(findActiveStoreNameConflict(stores, 'tacos EL güero')?.id).toBe('b');
    // storeName is the legacy name field and still participates.
    expect(findActiveStoreNameConflict([{ id: 'x', storeName: 'Tacos El Güero' }], 'tacos el güero')?.id).toBe('x');
  });

  it('excludes the store being renamed from its own conflict check', () => {
    const stores = [{ id: 'self', name: 'La Esquina' }, { id: 'other', name: 'La Central' }];
    expect(findActiveStoreNameConflict(stores, 'La Esquina', { excludeStoreId: 'other' })?.id).toBe('self');
    expect(findActiveStoreNameConflict(stores, 'La Esquina', { excludeStoreId: 'self' })).toBeNull();
  });
});

describe('assertStoreNameAvailable', () => {
  it('rejects with a clear 409 carrying the submitted name', () => {
    const stores = [{ id: 'a', name: 'Combos Villa Clara' }];
    try {
      assertStoreNameAvailable(stores, '  combos VILLA clara ');
      throw new Error('should have thrown');
    } catch (error) {
      expect(error.status).toBe(409);
      expect(error.code).toBe('store_name_already_used');
      // The message echoes the name exactly as the merchant submitted it.
      expect(error.message).toContain('"combos VILLA clara"');
      expect(error.message).toContain('nombre diferente');
    }
  });

  it('allows distinct names and names only used by archived stores', () => {
    expect(() => assertStoreNameAvailable([{ id: 'a', name: 'Otra Tienda' }], 'Combos Villa Clara')).not.toThrow();
    expect(() => assertStoreNameAvailable(
      [{ id: 'a', name: 'Combos Villa Clara', lifecycleStatus: 'archived' }],
      'Combos Villa Clara'
    )).not.toThrow();
  });
});

describe('server enforcement in POST /api/stores/create', () => {
  const source = read('api/stores/create.js');

  it('checks the name in the preflight, before contacting the photo provider', () => {
    const checkIndex = source.indexOf('assertStoreNameAvailable(preflightStores, store.name)');
    expect(checkIndex).toBeGreaterThan(-1);
    expect(checkIndex).toBeGreaterThan(source.indexOf('assertStoreCreationAllowed(user, preflightUserData'));
    expect(checkIndex).toBeLessThan(source.indexOf('enrichProductsWithPhotos('));
  });

  it('repeats the name check inside the transaction for race safety', () => {
    const transactionCheck = source.indexOf('assertStoreNameAvailable(existingStores, store.name)');
    expect(transactionCheck).toBeGreaterThan(-1);
    expect(transactionCheck).toBeGreaterThan(source.indexOf('const limit = assertStoreCreationAllowed'));
  });
});

describe('client enforcement', () => {
  it('saveStoreSettings rejects a duplicate rename before any write leaves the browser', () => {
    const dashboard = read('js/dashboard.js');
    const guardIndex = dashboard.indexOf('const nameConflict = (allBusinesses || []).find');
    expect(guardIndex).toBeGreaterThan(-1);
    // Guard runs inside saveStoreSettings, before the rename endpoint call
    // and the server-mediated /api/stores/settings save.
    expect(guardIndex).toBeGreaterThan(dashboard.indexOf('async function saveStoreSettings'));
    expect(guardIndex).toBeLessThan(dashboard.indexOf("'/api/stores/rename'"));
    // It ignores the store being renamed and archived siblings…
    expect(dashboard.slice(guardIndex, guardIndex + 700)).toContain('business.id !== targetStoreId');
    expect(dashboard.slice(guardIndex, guardIndex + 700)).toContain('isStoreActive?.(business) !== false');
    // …and fails loudly in the UI with the field focused and marked invalid.
    expect(dashboard.slice(guardIndex, guardIndex + 1200)).toContain("setAttribute('aria-invalid', 'true')");
    expect(dashboard.slice(guardIndex, guardIndex + 1200)).toContain('nameField.focus()');
    expect(dashboard.slice(guardIndex, guardIndex + 1200)).toContain('Ya tienes otro negocio activo llamado');
  });

  it('the dashboard creation funnel pre-checks and surfaces the duplicate-name copy', () => {
    const business = read('js/dashboard-business.js');
    // Single funnel: every dashboard creation path fails fast locally with
    // the same coded error the API would return.
    expect(business).toContain('function findActiveBusinessNameConflict');
    const funnelIndex = business.indexOf('async function createBusinessViaApi');
    const guardIndex = business.indexOf('findActiveBusinessNameConflict(store?.name)', funnelIndex);
    expect(guardIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeLessThan(business.indexOf('window.StoreApi.createStore({', funnelIndex));
    // The failed-state catches show the server/local message instead of a
    // generic "no pudimos crear" for this specific rejection.
    const codedSurfacing = business.split("error?.code === 'store_name_already_used' && error.message").length - 1;
    expect(codedSurfacing).toBeGreaterThanOrEqual(2);
  });
});
