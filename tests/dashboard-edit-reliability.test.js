import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as espree from 'espree';

const sources = Object.fromEntries(['dashboard', 'dashboard-business', 'dashboard-products'].map(name => [
  name, readFileSync(new URL(`../js/${name}.js`, import.meta.url), 'utf8')
]));

function functionsFrom(name, names) {
  const source = sources[name];
  return espree.parse(source, { ecmaVersion: 'latest', sourceType: 'script', range: true }).body
    .filter(node => node.type === 'FunctionDeclaration' && names.includes(node.id.name))
    .map(node => source.slice(...node.range)).join('\n');
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function createHarness() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const attributes = {};
      elements.set(id, {
        id, name: id, tagName: 'INPUT', type: 'text', value: '', files: [], checked: false,
        dataset: {}, style: {}, hidden: false, disabled: false, innerHTML: 'Guardar', textContent: '',
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        setAttribute: (name, value) => { attributes[name] = value; },
        removeAttribute: name => { delete attributes[name]; },
        getAttribute: name => attributes[name], focus: vi.fn()
      });
    }
    return elements.get(id);
  }
  const settingsIds = [
    'name', 'description', 'email', 'phone', 'address', 'theme', 'design-preset', 'industry', 'keywords',
    'hours', 'instagram', 'facebook', 'tiktok', 'twitter', 'youtube', 'linkedin', 'paypal-me',
    'mercadopago-link', 'telegram-chat-id', 'logo-file', 'seo-title', 'seo-description', 'seo-slogan',
    'seo-social-bio', 'seo-whatsapp'
  ].map(id => `store-${id}`).concat([
    'shipping-enabled', 'shipping-flat-rate', 'shipping-free-threshold', 'shipping-pickup-enabled',
    'shipping-pickup-address'
  ]);
  const productIds = ['name', 'description', 'short-description', 'seo-keywords', 'category', 'ai-suggested-price']
    .map(id => `product-${id}`);
  const couponIds = ['code', 'discount-type', 'discount-value', 'min-order', 'expiry', 'max-uses', 'active', 'editing-id']
    .map(id => `coupon-${id}`);
  [...settingsIds, ...productIds, ...couponIds].forEach(element);
  const forms = {};
  for (const [prefix, ids] of [['store', settingsIds], ['product', productIds], ['coupon', couponIds]]) {
    const form = element(`${prefix}-form`);
    form.querySelector = selector => selector === 'button[type="submit"]'
      ? element(`${prefix}-submit-btn`) : element(selector.replace(/^#/, ''));
    form.querySelectorAll = () => ids.map(element);
    form.reset = vi.fn();
    forms[prefix] = form;
  }
  element('store-name').value = 'Original store';
  element('store-email').value = 'qa@example.test';
  element('store-phone').value = '+525500000000';
  element('store-logo-file').type = 'file';
  element('product-name').value = 'Coffee';
  element('product-description').value = 'Merchant description';
  element('product-category').options = [{ textContent: 'General' }];
  element('product-category').selectedIndex = 0;
  element('product-category').value = 'category-1';
  element('coupon-code').value = 'SAVE10';
  element('coupon-discount-type').value = 'percentage';
  element('coupon-discount-value').value = '10';
  element('coupon-active').checked = true;
  forms.product.dataset.operationKey = 'product-first-open';
  const update = vi.fn(async () => {});
  const add = vi.fn(async () => ({ id: 'coupon-1' }));
  const collection = vi.fn(() => ({
    doc: vi.fn(() => ({ update, collection, get: async () => ({}) })),
    add, orderBy: () => ({ get: async () => ({ docs: [] }) })
  }));
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, success: true, data: {} }) }));
  const targetStore = { id: 'store-1', name: 'Original store', industry: 'Coffee', language: 'es' };
  // Settings persist through /api/stores/settings; tests gate that call when
  // they need the save in flight (replacing the old direct Firestore write).
  let settingsWriteGate = null;
  const context = {
    console: { error: vi.fn(), warn: vi.fn() }, Date, JSON, Array, Set, Map, parseFloat, parseInt,
    currentStore: targetStore, products: [], categories: [], currentEditingProductId: null,
    // saveStoreSettings checks the owner's other businesses for duplicate names.
    allBusinesses: [],
    document: { getElementById: element, documentElement: { lang: 'es' } },
    FormData: class { get() { return ''; } }, fetch,
    firebase: { firestore: () => ({ collection }) },
    showLoadingButton: () => () => {}, showSuccessButton: vi.fn(), showNotification: vi.fn(),
    addSuccessAnimation: vi.fn(), updateStoreUrl: vi.fn(), updateStoreStatusWorkspace: vi.fn(),
    collectStoreSeoData: () => null, getDashboardIdToken: async () => 'fixture-token',
    getDashboardAuthToken: async () => 'fixture-token',
    setStoreSeoLoading: vi.fn(), setStoreSeoStatus: vi.fn(),
    setProductAiLoading: vi.fn(), setProductAiStatus: vi.fn(), renderProductSuggestedPrice: vi.fn(),
    closeCouponModal: vi.fn(), loadCoupons: vi.fn(async () => {}),
    normalizeDashboardStoreDesign: () => ({ theme: 'red', designPreset: 'essentials' }),
    escapeHtml: value => value,
    enhanceStoreSettingsPanels: vi.fn(), renderStoreSettingsDesignControls: vi.fn(),
    updateStoreSettingsDesignState: vi.fn(),
    window: { currentStore: targetStore, MiniTiendAISocial: { normalizeSocialProfile: (_, value) => value },
      StoreApi: { authenticatedRequest: vi.fn(async (path, options) => {
        if (path === '/api/stores/settings' && settingsWriteGate) {
          const gate = settingsWriteGate;
          settingsWriteGate = null;
          await gate.promise;
        }
        return { ok: true };
      }) } }
  };
  vm.createContext(context);
  vm.runInContext(functionsFrom('dashboard', [
    'saveStoreSettings', 'saveCoupon', 'handleCouponFormSubmit', 'generateStoreSeoWithAI', 'applyStoreSeoData'
  ]) + '\n' + functionsFrom('dashboard-business', [
    'getSettingsFormSnapshot', 'markSettingsFormDirty', 'markSettingsFormClean', 'populateStoreForm'
  ]) + '\n' + functionsFrom('dashboard-products', [
    'getProductAiFormSnapshot', 'generateProductWithAI', 'applyProductAiData', 'getSelectedProductCategoryName'
  ]), context);
  context.window.getSettingsFormSnapshot = context.getSettingsFormSnapshot;
  context.window.markSettingsFormClean = context.markSettingsFormClean;
  context.window.markSettingsFormDirty = context.markSettingsFormDirty;
  context.window.markDashboardModalDirty = vi.fn();
  context.setDashboardModalOperationState = (modal, state) => {
    const target = typeof modal === 'string' ? element(modal) : modal;
    target.dataset.operationState = state;
    forms.coupon.dataset.operationState = state;
  };
  context.markSettingsFormClean();
  forms.store.dataset.settingsStoreId = targetStore.id;
  const event = prefix => ({ preventDefault() {}, target: forms[prefix] });
  return { context, element, forms, update, add, fetch, event,
    rename: context.window.StoreApi.authenticatedRequest,
    apiCalls: context.window.StoreApi.authenticatedRequest,
    gateSettings: () => { const gate = deferred(); settingsWriteGate = gate; return gate; } };
}

describe('dashboard settings preserve merchant edits around asynchronous saves', () => {
  it('keeps newer edits dirty after the submitted snapshot is saved', async () => {
    const h = createHarness();
    const gate = h.gateSettings();
    h.element('store-name').value = 'Submitted name';
    h.context.markSettingsFormDirty();
    const saving = h.context.saveStoreSettings(h.event('store'));
    h.element('store-name').value = 'Newer merchant edit';
    h.context.markSettingsFormDirty();
    gate.resolve();
    await saving;
    // The name travels through the transactional rename endpoint; the rest of
    // the settings persist through /api/stores/settings (no direct write).
    expect(h.rename).toHaveBeenCalledWith('/api/stores/rename',
      expect.objectContaining({ body: expect.objectContaining({ name: 'Submitted name', storeId: 'store-1' }) }));
    const settingsCall = h.apiCalls.mock.calls.find(([path]) => path === '/api/stores/settings');
    expect(settingsCall).toBeTruthy();
    expect(settingsCall[1].body.settings.name).toBeUndefined();
    expect(settingsCall[1].body.settings.updatedAt).toBeUndefined();
    expect(settingsCall[1].body.settings.storeType).toBeUndefined();
    expect(h.update).not.toHaveBeenCalled();
    expect(h.element('store-name').value).toBe('Newer merchant edit');
    expect(h.forms.store.dataset.dirty).toBe('true');
    expect(h.element('settings-save-bar').hidden).toBe(false);
    h.element('store-name').value = 'Submitted name';
    h.context.markSettingsFormDirty();
    expect(h.forms.store.dataset.dirty).toBe('false');
  });

  it('does not overwrite dirty same-store fields when a realtime snapshot repopulates the form', () => {
    const h = createHarness();
    h.element('store-name').value = 'Unsaved merchant name';
    h.context.markSettingsFormDirty();
    h.context.currentStore = { id: 'store-1', name: 'Server name' };
    h.context.populateStoreForm();
    expect(h.element('store-name').value).toBe('Unsaved merchant name');
    expect(h.forms.store.dataset.dirty).toBe('true');
  });

  it('leaves a different store dirty when the original store finishes saving', async () => {
    const h = createHarness();
    const gate = h.gateSettings();
    const saving = h.context.saveStoreSettings(h.event('store'));
    h.context.currentStore = { id: 'store-2', name: 'Other store' };
    h.element('store-name').value = 'Other store';
    h.context.markSettingsFormClean();
    h.forms.store.dataset.settingsStoreId = 'store-2';
    h.element('store-name').value = 'Other store unsaved';
    h.context.markSettingsFormDirty();
    gate.resolve();
    await saving;
    expect(h.forms.store.dataset.dirty).toBe('true');
    expect(h.element('settings-save-bar').hidden).toBe(false);
  });

  it('deduplicates pending saves and keeps failed edits available for retry', async () => {
    const h = createHarness();
    const gate = h.gateSettings();
    h.element('store-name').value = 'Retry me';
    h.context.markSettingsFormDirty();
    const first = h.context.saveStoreSettings(h.event('store'));
    const duplicate = h.context.saveStoreSettings(h.event('store'));
    // Rename + settings round-trips precede the (now server-mediated) write.
    await vi.waitFor(() => expect(h.apiCalls.mock.calls.filter(([path]) => path === '/api/stores/settings')).toHaveLength(1));
    gate.reject(new Error('Offline'));
    await Promise.all([first, duplicate]);
    expect(h.forms.store.dataset.dirty).toBe('true');
    expect(h.element('store-name').value).toBe('Retry me');
    await h.context.saveStoreSettings(h.event('store'));
    expect(h.forms.store.dataset.dirty).toBe('false');
  });
});

describe('coupon persistence feedback', () => {
  it.each(['create', 'update'])('preserves the %s form when persistence fails', async mode => {
    const h = createHarness();
    if (mode === 'update') h.element('coupon-editing-id').value = 'coupon-1';
    (mode === 'update' ? h.update : h.add).mockRejectedValueOnce(new Error('Offline'));
    await h.context.handleCouponFormSubmit(h.event('coupon'));
    expect(h.context.closeCouponModal).not.toHaveBeenCalled();
    expect(h.element('coupon-code').value).toBe('SAVE10');
    expect(h.element('coupon-submit-btn').disabled).toBe(false);
  });

  it('deduplicates pending submissions and closes only after a successful write', async () => {
    const h = createHarness();
    const write = deferred();
    h.add.mockReturnValue(write.promise);
    const first = h.context.handleCouponFormSubmit(h.event('coupon'));
    const second = h.context.handleCouponFormSubmit(h.event('coupon'));
    expect(h.add).toHaveBeenCalledTimes(1);
    expect(h.element('coupon-modal').dataset.operationState).toBe('saving');
    expect(h.context.closeCouponModal).not.toHaveBeenCalled();
    write.resolve({ id: 'coupon-1' });
    await Promise.all([first, second]);
    expect(h.context.closeCouponModal).toHaveBeenCalledTimes(1);
  });
});

describe('existing product and SEO AI assistance', () => {
  it.each([[], [null, 42, {}, ' '], null])('preserves merchant keywords and text when a partial product response has no usable replacements (%j)', generatedKeywords => {
    const h = createHarness();
    h.element('product-seo-keywords').value = 'merchant, coffee';
    h.element('product-short-description').value = 'Merchant short copy';
    h.context.applyProductAiData({ description: {}, shortDescription: ' ', seoKeywords: generatedKeywords });
    expect(h.element('product-description').value).toBe('Merchant description');
    expect(h.element('product-short-description').value).toBe('Merchant short copy');
    expect(h.element('product-seo-keywords').value).toBe('merchant, coffee');
  });

  it.each([[], [null, 42, {}, ' '], null])('preserves merchant keywords and text while applying a useful partial SEO response (%j)', generatedKeywords => {
    const h = createHarness();
    h.element('store-keywords').value = 'merchant, coffee';
    h.element('store-seo-title').value = 'Merchant title';
    h.element('store-seo-social-bio').value = 'Merchant biography';
    h.context.applyStoreSeoData({ metaTitle: {}, socialBio: ' ', metaDescription: 'Useful new description', keywords: generatedKeywords });
    expect(h.element('store-seo-title').value).toBe('Merchant title');
    expect(h.element('store-seo-social-bio').value).toBe('Merchant biography');
    expect(h.element('store-keywords').value).toBe('merchant, coffee');
    expect(h.element('store-seo-description').value).toBe('Useful new description');
  });

  it('applies supported keyword strings and preserves existing SEO aliases', () => {
    const h = createHarness();
    h.context.applyProductAiData({ description: 'Useful copy', seoKeywords: [' coffee ', null, 'beans', ''] });
    h.context.applyStoreSeoData({ metaTitle: {}, seoTitle: 'Useful legacy title', keywords: [' fresh ', {}, 'coffee'] });
    expect(h.element('product-description').value).toBe('Useful copy');
    expect(h.element('product-seo-keywords').value).toBe('coffee, beans');
    expect(h.element('store-seo-title').value).toBe('Useful legacy title');
    expect(h.element('store-keywords').value).toBe('fresh, coffee');
  });

  for (const feature of ['product', 'seo']) {
    const run = h => feature === 'product' ? h.context.generateProductWithAI('enhance') : h.context.generateStoreSeoWithAI();
    const outputId = feature === 'product' ? 'product-description' : 'store-seo-title';
    const payload = feature === 'product' ? { description: 'AI description' } : { metaTitle: 'AI title' };
    const response = () => ({ ok: true, json: async () => ({ ok: true, success: true, data: payload }) });

    it(`${feature}: does not overwrite newer edits and sends one request while pending`, async () => {
      const h = createHarness();
      const request = deferred();
      h.fetch.mockReturnValue(request.promise);
      const first = run(h);
      const second = run(h);
      await vi.waitFor(() => expect(h.fetch).toHaveBeenCalled());
      expect(h.fetch).toHaveBeenCalledTimes(1);
      h.element(outputId).value = 'Newer merchant text';
      request.resolve(response());
      await Promise.all([first, second]);
      expect(h.element(outputId).value).toBe('Newer merchant text');
    });

    it(`${feature}: does not apply a response to another selected store`, async () => {
      const h = createHarness();
      const request = deferred();
      h.fetch.mockReturnValue(request.promise);
      const generating = run(h);
      await Promise.resolve();
      const previous = h.element(outputId).value;
      h.context.currentStore = { id: 'store-2' };
      h.context.window.currentStore = h.context.currentStore;
      request.resolve(response());
      await generating;
      expect(h.element(outputId).value).toBe(previous);
    });

    it(`${feature}: applies unchanged-form output and marks it unsaved`, async () => {
      const h = createHarness();
      h.fetch.mockResolvedValue(response());
      await run(h);
      expect(h.element(outputId).value).toBe(feature === 'product' ? 'AI description' : 'AI title');
      if (feature === 'product') expect(h.context.window.markDashboardModalDirty).toHaveBeenCalledWith('product-modal');
      else expect(h.forms.store.dataset.dirty).toBe('true');
    });
  }

  it('does not apply product output to a reopened editor', async () => {
    const h = createHarness();
    const request = deferred();
    h.fetch.mockReturnValue(request.promise);
    const generating = h.context.generateProductWithAI('enhance');
    await Promise.resolve();
    h.forms.product.dataset.operationKey = 'product-second-open';
    request.resolve({ ok: true, json: async () => ({ ok: true, success: true, data: { description: 'Stale' } }) });
    await generating;
    expect(h.element('product-description').value).toBe('Merchant description');
  });
});
