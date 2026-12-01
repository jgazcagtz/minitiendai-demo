import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const publicationSource = readFileSync(join(repoRoot, 'js/store-publication.js'), 'utf8');
const capabilitiesSource = readFileSync(join(repoRoot, 'js/store-capabilities.js'), 'utf8');
const onboardingSource = readFileSync(join(repoRoot, 'js/dashboard-init.js'), 'utf8');
const deploySource = readFileSync(join(repoRoot, 'js/dashboard-deploy.js'), 'utf8');

function createFakeElement(tagName = 'div') {
  const classNames = new Set();
  let text = '';
  const element = {
    tagName: tagName.toUpperCase(),
    id: '',
    className: '',
    children: [],
    attributes: {},
    disabled: false,
    title: '',
    parentNode: null,
    classList: {
      toggle(name, force) {
        if (force) classNames.add(name);
        else classNames.delete(name);
      },
      contains(name) {
        return classNames.has(name);
      }
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name];
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    appendChild(child) {
      this.children.push(child);
      child.parentNode = this;
      return child;
    },
    insertBefore(child) {
      this.children.unshift(child);
      child.parentNode = this;
      return child;
    },
    focus: vi.fn()
  };

  Object.defineProperty(element, 'textContent', {
    get() {
      return text;
    },
    set(value) {
      text = String(value);
      if (value === '') this.children = [];
    }
  });

  return element;
}

function createDocument(elements = {}) {
  return {
    readyState: 'loading',
    addEventListener: vi.fn(),
    createElement: vi.fn(tagName => createFakeElement(tagName)),
    getElementById: vi.fn(id => elements[id] || null),
    execCommand: vi.fn()
  };
}

function loadDeployModule({ store = null, products = [], storedProducts = products, document, integratedPaymentsReady = false } = {}) {
  const updates = [];
  const showNotification = vi.fn();
  const showSection = vi.fn();
  const testDocument = document || createDocument();

  const context = {
    console,
    URL,
    currentStore: store,
    products,
    document: testDocument,
    navigator: { clipboard: { writeText: vi.fn(() => Promise.resolve()) } },
    showNotification,
    showSection,
    showSupportModal: vi.fn(),
    firebase: {
      firestore: () => ({
        collection: collectionName => {
          if (collectionName === 'products') {
            return {
              where: () => ({
                get: async () => ({
                  docs: storedProducts.map((product, index) => ({
                    id: product.id || `product-${index}`,
                    data: () => product
                  }))
                })
              })
            };
          }
          if (collectionName === 'stores') {
            return {
              doc: storeId => ({
                update: async data => updates.push({ storeId, data })
              })
            };
          }
          throw new Error(`Unexpected collection: ${collectionName}`);
        }
      })
    }
  };
  context.window = context;
  context.StoreApi = { authenticatedRequest: vi.fn(async (_path, { body, method }) => {
    if (method === 'GET') return { storeId: store?.id, integratedPaymentsReady };
    updates.push({ storeId: body.storeId, data: context.MiniTiendAIStorePublication.createPublicationUpdate(body.published ? 'published' : 'draft', new Date()) });
    return { firstPublication: false };
  }) };
  context.location = { origin: 'https://example.test' };

  vm.createContext(context);
  vm.runInContext(publicationSource, context, { filename: 'js/store-publication.js' });
  vm.runInContext(capabilitiesSource, context, { filename: 'js/store-capabilities.js' });
  vm.runInContext(deploySource, context, { filename: 'js/dashboard-deploy.js' });

  return { context, updates, showNotification, showSection, document: testDocument };
}

describe('dashboard publish readiness', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requires identity, an orderable product and an operational order channel', () => {
    const { context } = loadDeployModule();
    const store = {
      id: 'store-1',
      name: 'Casa Norte',
      description: 'Decoración artesanal',
      phone: '+52 55 1234 5678'
    };

    const ready = context.evaluatePublishReadiness(store, [{ name: 'Florero', price: 20, available: true, stock: 2 }]);
    expect(ready.ready).toBe(true);
    expect(ready.missing).toHaveLength(0);

    const missing = context.evaluatePublishReadiness(
      { id: 'store-1', name: 'Casa Norte', description: '', phone: '' },
      [{ name: 'Florero', price: 20, available: true, stock: 0 }]
    );
    expect(missing.ready).toBe(false);
    expect(Array.from(missing.missing, check => check.id)).toEqual(['identity', 'products', 'channel']);
  });

  it('does not treat email or social profiles as order channels', () => {
    const { context } = loadDeployModule();
    const products = [{ name: 'Florero', price: 20, available: true, stock: 2 }];
    const contactOnly = {
      id: 'store-1',
      name: 'Casa Norte',
      description: 'Decoración artesanal',
      email: 'ventas@example.com',
      instagram: 'https://instagram.com/casanorte',
      facebook: 'https://facebook.com/casanorte'
    };

    expect(context.evaluatePublishReadiness(contactOnly, products).ready).toBe(false);
    expect(context.evaluatePublishReadiness({ ...contactOnly, paypalMeLink: 'paypal.me/casanorte' }, products).ready).toBe(true);
    expect(context.evaluatePublishReadiness({ ...contactOnly, mercadoPagoLink: 'https://mpago.la/example' }, products).ready).toBe(true);
  });

  it('renders a visible checklist and disables publishing while items are missing', () => {
    const panel = createFakeElement();
    panel.id = 'publish-readiness-panel';
    const button = createFakeElement('button');
    button.id = 'deploy-btn';
    const document = createDocument({
      'publish-readiness-panel': panel,
      'deploy-btn': button
    });
    const { context } = loadDeployModule({ document });

    const readiness = context.evaluatePublishReadiness(null, []);
    context.renderPublishReadiness(readiness);

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(panel.getAttribute('data-ready')).toBe('false');
    expect(panel.children[0].textContent).toBe('Antes de publicar');
    // Legacy/merchant stores see the four checklist items without a review
    // blocker; the AI-review item only blocks stores that carry aiReview.
    expect(panel.children[2].children).toHaveLength(4);
  });

  it('blocks publishing until AI-suggested facts are confirmed, with an inline confirm action', () => {
    const panel = createFakeElement();
    panel.id = 'publish-readiness-panel';
    const button = createFakeElement('button');
    button.id = 'deploy-btn';
    const document = createDocument({
      'publish-readiness-panel': panel,
      'deploy-btn': button
    });
    const { context } = loadDeployModule({ document });
    const products = [{ name: 'Café de olla', price: 45, available: true }];
    const base = {
      id: 'ai-store', name: 'Café Luna', description: 'Café de especialidad',
      whatsappNumber: '+525500000001'
    };

    const pending = context.evaluatePublishReadiness({ ...base, aiReview: { required: true, factsConfirmed: false } }, products);
    expect(pending.ready).toBe(false);
    expect(pending.missing.map(check => check.id)).toEqual(['review']);
    context.renderPublishReadiness(pending);
    const reviewItem = panel.children[2].children.find(item => item.children.some(child => child.className === 'publish-readiness-review-actions'));
    expect(reviewItem).toBeTruthy();

    const confirmed = context.evaluatePublishReadiness({ ...base, aiReview: { required: true, factsConfirmed: true } }, products);
    expect(confirmed.ready).toBe(true);
    const legacy = context.evaluatePublishReadiness(base, products);
    expect(legacy.ready).toBe(true);
  });

  it('never writes deployed=true when authoritative products are unavailable', async () => {
    const store = {
      id: 'store-1',
      name: 'Casa Norte',
      description: 'Decoración artesanal',
      email: 'ventas@example.com'
    };
    const { context, updates, showNotification, showSection } = loadDeployModule({
      store,
      products: [{ name: 'Producto local', price: 20, available: true }],
      storedProducts: []
    });

    await expect(context.deployStore()).resolves.toBe(false);
    expect(updates).toHaveLength(0);
    expect(showNotification).toHaveBeenCalledWith(
      expect.stringContaining('al menos un producto disponible'),
      'warning'
    );
    expect(showSection).toHaveBeenCalledWith('deploy');
    expect(store.deployed).not.toBe(true);
  });

  it('publishes only after the authoritative checklist passes', async () => {
    const store = {
      id: 'store-1',
      name: 'Casa Norte',
      description: 'Decoración artesanal',
      phone: '+52 55 1234 5678'
    };
    const availableProduct = { name: 'Florero', price: 20, available: true, stock: 3 };
    const { context, updates } = loadDeployModule({
      store,
      products: [availableProduct],
      storedProducts: [availableProduct]
    });

    await expect(context.deployStore()).resolves.toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0].storeId).toBe('store-1');
    expect(updates[0].data.deployed).toBe(true);
    expect(updates[0].data.published).toBe(true);
    expect(updates[0].data.publicationStatus).toBe('published');
    expect(typeof updates[0].data.deployedAt.getTime).toBe('function');
    expect(store.deployed).toBe(true);
    expect(store.publicationStatus).toBe('published');
  });

  it('allows an existing store to return to draft without applying publish readiness', async () => {
    const store = { id: 'store-1', name: '', description: '', deployed: true };
    const { context, updates } = loadDeployModule({ store, products: [], storedProducts: [] });

    await expect(context.undeployStore()).resolves.toBe(true);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({
      storeId: 'store-1',
      data: {
        publicationStatus: 'draft',
        publicationStatusUpdatedAt: expect.anything(),
        deployed: false,
        deployedAt: null,
        published: false,
        publishedAt: null
      }
    });
    expect(typeof updates[0].data.publicationStatusUpdatedAt.getTime).toBe('function');
    expect(store.deployed).toBe(false);
    expect(store.publicationStatus).toBe('draft');
  });

  it('publishes a draft with server-verified integrated payments and no manual contact channel', async () => {
    const store = { id: 'store-1', name: 'Casa Norte', description: 'Decoración artesanal', currency: 'MXN' };
    const { context, updates } = loadDeployModule({ store, integratedPaymentsReady: true,
      products: [{ name: 'Florero', price: 20, stock: 2 }] });
    expect(context.evaluatePublishReadiness(store, context.products).ready).toBe(false);
    await expect(context.deployStore()).resolves.toBe(true);
    expect(context.StoreApi.authenticatedRequest).toHaveBeenCalledWith('/api/stores/publish?storeId=store-1', { method: 'GET' });
    expect(updates).toHaveLength(1);
    expect(context.hasVerifiedPublicationPaymentChannel(store)).toBe(true);
  });

  it('ignores client payment readiness claims and stops when checkout is not enabled', async () => {
    const store = { id: 'store-1', name: 'Casa Norte', description: 'Decoración artesanal', integratedPaymentsReady: true };
    const { context, updates } = loadDeployModule({ store, products: [{ name: 'Florero', price: 20, stock: 2 }] });
    await expect(context.deployStore()).resolves.toBe(false);
    expect(updates).toHaveLength(0);
    expect(context.hasVerifiedPublicationPaymentChannel(store)).toBe(false);
  });

  it('does not carry verified payment readiness across stores or currencies', async () => {
    const store = { id: 'store-1', name: 'Casa Norte', description: 'Decoración artesanal' };
    const { context } = loadDeployModule({ store, integratedPaymentsReady: true,
      products: [{ name: 'Florero', price: 20, stock: 2 }] });
    await context.refreshVerifiedPublishReadiness();
    expect(context.hasVerifiedPublicationPaymentChannel(store)).toBe(true);
    expect(context.hasVerifiedPublicationPaymentChannel({ ...store, id: 'store-2' })).toBe(false);
    expect(context.hasVerifiedPublicationPaymentChannel({ ...store, currency: 'USD' })).toBe(false);
  });

  it('clears earlier payment readiness when a fresh server check fails', async () => {
    const store = { id: 'store-1', name: 'Casa Norte', description: 'Decoración artesanal' };
    const { context, updates } = loadDeployModule({ store, integratedPaymentsReady: true,
      products: [{ name: 'Florero', price: 20, stock: 2 }] });
    await context.refreshVerifiedPublishReadiness();
    context.StoreApi.authenticatedRequest.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(context.deployStore()).resolves.toBe(false);
    expect(context.hasVerifiedPublicationPaymentChannel(store)).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it('does not publish or render the old store after the user switches during verification', async () => {
    const store = { id: 'store-1', name: 'Casa Norte', description: 'Decoración artesanal' };
    const { context, updates } = loadDeployModule({ store, integratedPaymentsReady: true,
      products: [{ name: 'Florero', price: 20, stock: 2 }] });
    let finish;
    context.StoreApi.authenticatedRequest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const publishing = context.deployStore();
    context.currentStore = { ...store, id: 'store-2' };
    finish({ storeId: 'store-1', integratedPaymentsReady: true });
    await expect(publishing).resolves.toBe(false);
    expect(updates).toHaveLength(0);
    expect(context.hasVerifiedPublicationPaymentChannel(context.currentStore)).toBe(false);
  });
});

describe('publish celebration + onboarding checklist contract', () => {
  it('replaces the publish toast with the single celebration dialog', () => {
    // The celebration is the primary publish feedback; the plain toast only
    // remains as the graceful-degradation fallback when it is unavailable.
    expect(deploySource).toContain('window.showPublishCelebration(store)');
    expect(deploySource).toContain('} else {');
  });

  it('tracks every new onboarding and celebration CTA under dashboard_cta_click', () => {
    // dashboard.js maps any data-cta-name control to dashboard_cta_click; the
    // checklist renders its step CTAs from the shared onboarding_${id} prefix.
    expect(onboardingSource).toContain('data-cta-name="onboarding_${id}"');
    expect(onboardingSource).toContain('data-cta-name="celebration_view_store"');
    expect(onboardingSource).toContain('data-cta-name="celebration_download_qr"');
    expect(onboardingSource).toContain('data-cta-name="celebration_share_whatsapp"');
    for (const step of ['add_product', 'publish_store', 'copy_link', 'share_whatsapp']) {
      expect(onboardingSource).toContain(`'${step}'`);
    }
  });

  it('persists the onboarding state in localStorage keyed per uid', () => {
    expect(onboardingSource).toContain("'minitiendai:onboarding:'");
    expect(onboardingSource).toContain('markOnboardingStep');
    expect(deploySource).toContain("window.markOnboardingStep?.('copy_link')");
    // Copy and WhatsApp share hooks also complete checklist steps.
    expect(readFileSync(join(repoRoot, 'js/dashboard-qr.js'), 'utf8')).toContain("window.markOnboardingStep?.('copy_link')");
  });
});
