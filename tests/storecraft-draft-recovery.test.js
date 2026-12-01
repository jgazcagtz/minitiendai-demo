import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const studioSource = fs.readFileSync(new URL('js/store-studio.js', root), 'utf8');
const storeSource = fs.readFileSync(new URL('js/store.js', root), 'utf8');
const assistantSource = fs.readFileSync(new URL('js/ai-assistant.js', root), 'utf8');

function createStorage() {
  const values = new Map();
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
}

function loadStudio({ localStorageArea, sessionStorageArea }) {
  const window = {
    document: { documentElement: { lang: 'es' } },
    currentUser: { uid: 'merchant-1' },
    localStorage: localStorageArea,
    sessionStorage: sessionStorageArea,
    crypto: { randomUUID: () => 'operation-1' },
    dispatchEvent: () => {}
  };
  const context = vm.createContext({ window, CustomEvent: class {}, Date });
  vm.runInContext(studioSource, context);
  return window.StoreStudio;
}

describe('Store Studio draft recovery (v2)', () => {
  it('recovers the brief, design choices and generated package after a reload', () => {
    const localStorageArea = createStorage();
    const first = loadStudio({ localStorageArea, sessionStorageArea: createStorage() });
    first.write({ businessName: 'Café Norte', theme: 'red', layoutId: 'editorial' }, 'merchant-1');
    first.saveGeneratedPackage({
      store: { name: 'Café Norte' },
      categories: [{ name: 'Bebidas' }],
      products: [{ name: 'Capuchino', price: 45, categoryIndex: 0, priceStatus: 'ai_suggested' }],
      review: { required: true, reasons: ['ai_catalog', 'ai_prices'] }
    }, 'merchant-1');

    // A "reload" is a fresh runtime over the same persisted storage.
    const second = loadStudio({ localStorageArea, sessionStorageArea: createStorage() });
    const draft = second.read('merchant-1');
    expect(draft.version).toBe(2);
    expect(draft.businessName).toBe('Café Norte');
    expect(draft.theme).toBe('red');
    expect(draft.layoutId).toBe('editorial');
    expect(second.readGeneratedPackage('merchant-1')).toMatchObject({
      store: { name: 'Café Norte' },
      products: [{ name: 'Capuchino', price: 45, priceStatus: 'ai_suggested' }]
    });
  });

  it('keeps accounts isolated and clears a draft on demand (sign-out)', () => {
    const localStorageArea = createStorage();
    const studio = loadStudio({ localStorageArea, sessionStorageArea: createStorage() });
    studio.write({ businessName: 'Negocio A' }, 'merchant-1');
    studio.write({ businessName: 'Negocio B' }, 'merchant-2');

    expect(studio.read('merchant-2').businessName).toBe('Negocio B');
    expect(studio.read('merchant-1').businessName).toBe('Negocio A');

    studio.clear('merchant-1');
    expect(studio.read('merchant-1').businessName).toBe('');
    expect(studio.read('merchant-2').businessName).toBe('Negocio B');
  });

  it('bounds persisted drafts: huge generated packages are trimmed, not dropped silently', () => {
    const localStorageArea = createStorage();
    const studio = loadStudio({ localStorageArea, sessionStorageArea: createStorage() });
    const manyProducts = Array.from({ length: 60 }, (_, index) => ({
      name: `Producto ${index}`,
      description: 'x'.repeat(500),
      price: 10
    }));
    studio.saveGeneratedPackage({ store: { name: 'Bounded' }, categories: [{ name: 'Gral' }], products: manyProducts }, 'merchant-1');
    const persisted = JSON.parse(localStorageArea.values.get('minitiendai:creation-draft:v2:merchant-1'));
    expect(persisted.generatedPackage.products.length).toBeLessThanOrEqual(30);
    expect(persisted.generatedPackage.products[0].description.length).toBeLessThanOrEqual(500);
    expect(persisted.businessName ?? '').toBeDefined();
  });

  it('migrates a v1 session draft once, without losing the brief', () => {
    const localStorageArea = createStorage();
    const sessionStorageArea = createStorage();
    sessionStorageArea.values.set(
      'minitiendai:creation-draft:v1:merchant-1',
      JSON.stringify({ version: 1, step: 3, businessName: 'Legacy', theme: 'cyan' })
    );
    const studio = loadStudio({ localStorageArea, sessionStorageArea });
    const draft = studio.read('merchant-1');
    expect(draft.version).toBe(2);
    expect(draft.businessName).toBe('Legacy');
    expect(draft.theme).toBe('cyan');
    expect(sessionStorageArea.values.has('minitiendai:creation-draft:v1:merchant-1')).toBe(false);
  });

  it('survives blocked storage: reads fall back to defaults without throwing', () => {
    const broken = {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
      removeItem() { throw new Error('blocked'); }
    };
    const studio = loadStudio({ localStorageArea: broken, sessionStorageArea: broken });
    expect(() => studio.write({ businessName: 'Still usable' }, 'merchant-1')).not.toThrow();
    expect(studio.read('merchant-1').businessName).toBe('');
  });
});

describe('generated-store preview envelope (store.js)', () => {
  function loadReader(sessionStorageArea) {
    const sliced = storeSource.slice(
      storeSource.indexOf('const AI_PREVIEW_STORAGE_KEY'),
      storeSource.indexOf('function demoStore')
    );
    const context = vm.createContext({
      sessionStorage: sessionStorageArea,
      Date
    });
    vm.runInContext(sliced, context);
    return vm.runInContext('readAIPreviewPackage', context);
  }

  it('reads a valid envelope without consuming it, so reloads recover the package', () => {
    const storage = createStorage();
    const envelope = { version: 1, uid: 'merchant-1', savedAt: Date.now(), package: { store: { name: 'Café' }, categories: [], products: [] } };
    storage.values.set('minitiendai:ai-store-preview:v1', JSON.stringify(envelope));
    const read = loadReader(storage);
    expect(read()).toMatchObject({ store: { name: 'Café' } });
    expect(read()).toMatchObject({ store: { name: 'Café' } });
  });

  it('expires stale envelopes instead of rendering month-old packages', () => {
    const storage = createStorage();
    storage.values.set('minitiendai:ai-store-preview:v1', JSON.stringify({
      version: 1, uid: 'merchant-1', savedAt: Date.now() - 25 * 60 * 60 * 1000,
      package: { store: { name: 'Old' }, categories: [], products: [] }
    }));
    expect(loadReader(storage)()).toBeNull();
    expect(storage.values.has('minitiendai:ai-store-preview:v1')).toBe(false);
  });

  it.each([
    ['missing package', null],
    ['malformed json', '{{{'],
    ['wrong version', JSON.stringify({ version: 9, package: { store: { name: 'X' } } })]
  ])('rejects a %s envelope without falling back to demo content', (_name, raw) => {
    const storage = createStorage();
    if (raw !== null) storage.values.set('minitiendai:ai-store-preview:v1', raw);
    expect(loadReader(storage)()).toBeNull();
  });
});

describe('review editor price provenance (ai-assistant.js)', () => {
  function loadEditor() {
    const start = assistantSource.indexOf('function setAIReviewEditValue(');
    const end = assistantSource.indexOf('function setAIMerchField(');
    const generatedBadgeStart = assistantSource.indexOf('function generatedPriceBadge(');
    const generatedBadgeEnd = assistantSource.indexOf('function aiPreviewPriceHtml(');
    const context = vm.createContext({
      window: {
        generatedStoreData: {
          store: {},
          categories: [{ name: 'A' }, { name: 'B' }],
          products: [
            { name: 'P1', price: 100, priceStatus: 'ai_suggested', categoryIndex: 0 },
            { name: 'P2', price: null, priceStatus: 'unconfirmed', categoryIndex: 0 }
          ]
        }
      },
      aiText: key => key,
      escapeHtml: value => String(value)
    });
    vm.runInContext(assistantSource.slice(generatedBadgeStart, generatedBadgeEnd), context);
    vm.runInContext(assistantSource.slice(start, end), context);
    return {
      context,
      edit: (index, field, value) => vm.runInContext(
        `setAIReviewEditValue({ getAttribute: () => '${field}', setAttribute() {}, removeAttribute() {},`
        + ` closest: () => ({ getAttribute: () => '${index}', querySelector: () => ({ innerHTML: '' }) }) }, ${JSON.stringify(value)})`,
        context
      )
    };
  }

  it('marks an explicitly entered price as a merchant fact', () => {
    const editor = loadEditor();
    editor.edit(0, 'product.price', 149.5);
    const product = editor.context.window.generatedStoreData.products[0];
    expect(product).toMatchObject({ price: 149.5, priceStatus: 'merchant_set' });
  });

  it('keeps a cleared price explicitly unconfirmed instead of inventing one', () => {
    const editor = loadEditor();
    editor.edit(0, 'product.price', '');
    const product = editor.context.window.generatedStoreData.products[0];
    expect(product).toMatchObject({ price: null, priceStatus: 'unconfirmed' });
  });

  it('rejects negative prices and clamps category edits to real categories', () => {
    const editor = loadEditor();
    editor.edit(0, 'product.price', -10);
    expect(editor.context.window.generatedStoreData.products[0].priceStatus).toBe('ai_suggested');
    editor.edit(0, 'product.categoryIndex', 1);
    expect(editor.context.window.generatedStoreData.products[0].categoryIndex).toBe(1);
    editor.edit(0, 'product.categoryIndex', 7);
    expect(editor.context.window.generatedStoreData.products[0].categoryIndex).toBe(1);
  });
});
