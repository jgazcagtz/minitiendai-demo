import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const loaderSource = readFileSync(new URL('../js/dashboard-feature-loader.js', import.meta.url), 'utf8');
const dashboardHtml = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
const dashboardSource = readFileSync(new URL('../js/dashboard.js', import.meta.url), 'utf8');
const dashboardInitSource = readFileSync(new URL('../js/dashboard-init.js', import.meta.url), 'utf8');
const realtimeSource = readFileSync(new URL('../js/dashboard-realtime.js', import.meta.url), 'utf8');
const businessSource = readFileSync(new URL('../js/dashboard-business.js', import.meta.url), 'utf8');
const analyticsSource = readFileSync(new URL('../js/dashboard-analytics.js', import.meta.url), 'utf8');

function createStatusElement(tagName = 'div') {
  const children = [];
  const attributes = {};
  let ownText = '';
  return {
    tagName, children, dataset: {}, listeners: {}, className: '', hidden: false,
    get textContent() { return ownText + children.map(child => child.textContent).join(''); },
    set textContent(value) { ownText = value; children.length = 0; },
    appendChild(child) { children.push(child); return child; },
    prepend(child) { children.unshift(child); },
    setAttribute(name, value) { attributes[name] = value; },
    getAttribute(name) { return attributes[name] ?? null; },
    removeAttribute(name) { delete attributes[name]; },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    focus: vi.fn(),
    querySelector(selector) {
      const matches = element => {
        if (selector.startsWith('.')) return element.className.split(' ').includes(selector.slice(1));
        const match = selector.match(/^\[data-([a-z-]+)(?:="([^"]*)")?\]$/);
        if (!match) return false;
        const key = match[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        return key in element.dataset && (match[2] === undefined || element.dataset[key] === match[2]);
      };
      for (const child of children) {
        if (matches(child)) return child;
        const descendant = child.querySelector(selector);
        if (descendant) return descendant;
      }
      return null;
    }
  };
}

function createLoaderRuntime({ failOnce = '', desktop = false, locale = 'es-MX', staleContractOnce = '', staleContractAlways = '', poisonOriginalUntilBusted = '' } = {}) {
  const appended = [];
  const attempts = new Map();
  const windowListeners = {};
  const realSupport = vi.fn((...args) => args);
  const realAiPrepare = vi.fn(() => 'ai-ready');
  const realAnalytics = vi.fn(() => 'analytics-ready');

  function exportFeature(src, window) {
    const basePath = src.split('?')[0];
    // Simulates a stale cached copy: the script "loads" but never exports.
    if (staleContractAlways && basePath.endsWith(staleContractAlways)) return;
    if (staleContractOnce && !src.includes('mtrecovery=') && basePath.endsWith(staleContractOnce)) return;
    if (basePath.endsWith('dashboard-support.js')) window.showSupportModal = realSupport;
    if (basePath.endsWith('dashboard-marketing.js')) window.loadMarketing = vi.fn();
    if (basePath.endsWith('ai-assistant.js')) {
      window.StoreCraftAI = {
        initialize: vi.fn(), prepareEmbedded: realAiPrepare, openEmbedded: vi.fn(), setContext: vi.fn(),
        generate: vi.fn(), preview: vi.fn(), save: vi.fn(), close: vi.fn(), open: vi.fn()
      };
    }
    if (basePath.endsWith('ai-wizard-ui.js')) {
      window.switchAIMode = vi.fn();
      window.sendWizardMessage = vi.fn();
      window.selectWizardType = vi.fn();
    }
    if (basePath.endsWith('dashboard-ai-embed.js')) window.initializeEmbeddedAIAssistant = vi.fn();
    if (basePath.endsWith('dashboard-analytics.js')) window.loadAnalytics = realAnalytics;
    if (basePath.endsWith('dashboard-reviews.js')) window.loadDashboardReviews = vi.fn();
    if (basePath.endsWith('templates.js')) {
      window.getTemplateById = vi.fn(id => ({ id }));
      window.getTemplatesByType = vi.fn(type => [{ type }]);
    }
    if (basePath.endsWith('orders.js')) {
      window.exportOrdersToExcel = vi.fn();
      window.createOrderManually = vi.fn();
      window.generateOrderNumber = vi.fn(() => 'PED-1');
    }
    if (basePath.endsWith('dashboard-orders.js')) {
      window.loadOrders = vi.fn();
      window.setupOrderCreationListeners = vi.fn();
    }
  }

  const window = {
    CustomEvent: class CustomEvent {
      constructor(type, options) { this.type = type; this.detail = options.detail; }
    },
    dispatchEvent: vi.fn(),
    showNotification: vi.fn(),
    matchMedia: vi.fn(() => ({ matches: desktop })),
    addEventListener(type, callback) { windowListeners[type] = callback; }
  };
  const head = {
    appendChild(script) {
      script.parentNode = head;
      appended.push(script.src);
      const attempt = (attempts.get(script.src) || 0) + 1;
      attempts.set(script.src, attempt);
      queueMicrotask(() => {
        if (script.src === failOnce && attempt === 1) {
          script.listeners.error?.();
          return;
        }
        if (script.src === poisonOriginalUntilBusted && !script.src.includes('mtrecovery=')) {
          script.listeners.error?.();
          return;
        }
        exportFeature(script.src, window);
        script.listeners.load?.();
      });
      return script;
    }
  };
  const document = {
    head,
    documentElement: { lang: locale },
    getElementById: vi.fn(() => null),
    createElement(tagName) {
      if (tagName !== 'script') return createStatusElement(tagName);
      return {
        async: true,
        crossOrigin: '',
        dataset: {},
        listeners: {},
        parentNode: null,
        src: '',
        addEventListener(type, callback) { this.listeners[type] = callback; },
        remove() { this.parentNode = null; }
      };
    }
  };
  const context = vm.createContext({ console, document, Promise, queueMicrotask, setTimeout, window });
  vm.runInContext(loaderSource, context, { filename: 'js/dashboard-feature-loader.js' });
  return { appended, document, realAiPrepare, realAnalytics, realSupport, window, windowListeners };
}

describe('dashboard feature loader runtime', () => {
  it('preserves a support global adapter and loads its script only once', async () => {
    const runtime = createLoaderRuntime();

    await runtime.window.showSupportModal('technical', 'Ayuda');
    runtime.window.showSupportModal('privacy');

    expect(runtime.appended).toEqual(['js/dashboard-support.js']);
    expect(runtime.realSupport).toHaveBeenNthCalledWith(1, 'technical', 'Ayuda');
    expect(runtime.realSupport).toHaveBeenNthCalledWith(2, 'privacy');
    expect(runtime.window.DashboardFeatures.getState('support').status).toBe('loaded');
  });

  it('loads the three AI scripts sequentially before invoking the real API', async () => {
    const runtime = createLoaderRuntime();

    const result = await runtime.window.StoreCraftAI.prepareEmbedded({ storeType: 'restaurant' });

    expect(runtime.appended).toEqual([
      'js/ai-assistant.js',
      'js/ai-wizard-ui.js',
      'js/dashboard-ai-embed.js'
    ]);
    expect(runtime.realAiPrepare).toHaveBeenCalledWith({ storeType: 'restaurant' });
    expect(result).toBe('ai-ready');
  });

  it('recovers a poisoned script URL by retrying never-evaluated scripts with a cache-busting URL', async () => {
    const runtime = createLoaderRuntime({ poisonOriginalUntilBusted: 'js/ai-assistant.js' });

    const result = await runtime.window.StoreCraftAI.prepareEmbedded({ storeType: 'restaurant' });

    expect(runtime.appended.slice(0, 1)).toEqual(['js/ai-assistant.js']);
    const recoveredPaths = runtime.appended.slice(1).map(src => src.split('?')[0]);
    expect(recoveredPaths).toEqual([
      'js/ai-assistant.js',
      'js/ai-wizard-ui.js',
      'js/dashboard-ai-embed.js'
    ]);
    expect(runtime.appended.slice(1).every(src => src.includes('mtrecovery='))).toBe(true);
    expect(runtime.realAiPrepare).toHaveBeenCalledWith({ storeType: 'restaurant' });
    expect(result).toBe('ai-ready');
    expect(runtime.window.DashboardFeatures.getState('ai').status).toBe('loaded');
  });

  it('never re-evaluates an evaluated script when a stale load misses the contract', async () => {
    const runtime = createLoaderRuntime({ staleContractOnce: 'js/ai-assistant.js' });

    await expect(runtime.window.StoreCraftAI.prepareEmbedded({})).rejects.toThrow(
      'Dashboard feature ai did not provide StoreCraftAI.prepareEmbedded'
    );
    expect(runtime.appended).toEqual([
      'js/ai-assistant.js',
      'js/ai-wizard-ui.js',
      'js/dashboard-ai-embed.js'
    ]);
    expect(runtime.appended.every(src => !src.includes('mtrecovery='))).toBe(true);
    expect(runtime.realAiPrepare).not.toHaveBeenCalled();
    expect(runtime.window.DashboardFeatures.getState('ai').status).toBe('loaded');
  });

  it('reports the contract error without a duplicate evaluation when every load is stale', async () => {
    const runtime = createLoaderRuntime({ staleContractAlways: 'js/ai-assistant.js' });

    await expect(runtime.window.StoreCraftAI.prepareEmbedded({})).rejects.toThrow(
      'Dashboard feature ai did not provide StoreCraftAI.prepareEmbedded'
    );
    expect(runtime.appended).toHaveLength(3);
    expect(runtime.window.DashboardFeatures.getState('ai').status).toBe('loaded');
  });

  it('records a failed request and retries it with a fresh script element', async () => {
    const runtime = createLoaderRuntime({ failOnce: 'js/dashboard-marketing.js' });

    await expect(runtime.window.DashboardFeatures.load('marketing')).rejects.toThrow('dashboard-marketing.js');
    expect(runtime.window.DashboardFeatures.getState('marketing').status).toBe('failed');

    await expect(runtime.window.DashboardFeatures.retry('marketing')).resolves.toBe('marketing');
    expect(runtime.appended).toEqual(['js/dashboard-marketing.js', 'js/dashboard-marketing.js']);
    expect(runtime.window.DashboardFeatures.getState('marketing').status).toBe('loaded');
  });

  it('defers analytics and order utilities until their sections need them', async () => {
    const runtime = createLoaderRuntime();

    await expect(runtime.window.loadAnalytics()).resolves.toBe('analytics-ready');
    await runtime.window.DashboardFeatures.load('orders');

    expect(runtime.appended).toEqual([
      'js/dashboard-analytics.js',
      'js/orders.js',
      'js/dashboard-orders.js'
    ]);
    expect(runtime.realAnalytics).toHaveBeenCalledOnce();
  });

  it('does not own a legacy chatbot or a second commercial floating widget', () => {
    const runtime = createLoaderRuntime({ desktop: true });

    expect(runtime.window.toggleChatbot).toBeUndefined();
    expect(runtime.window.DashboardFeatures.FEATURE_DEFINITIONS.chatbot).toBeUndefined();
    expect(runtime.window.DashboardFeatures.loadDesktopCommercialWidget).toBeUndefined();
    expect(runtime.appended).toEqual([]);
  });

  it.each([
    ['es-MX', 'Cargando reseñas…', 'No pudimos cargar reseñas.', 'Reintentar', 'Listo: reseñas.'],
    ['en-US', 'Loading reviews…', 'We could not load reviews.', 'Try again', 'Ready: reviews.'],
    ['pt-BR', 'Carregando avaliações…', 'Não foi possível carregar avaliações.', 'Tentar novamente', 'Pronto: avaliações.']
  ])('localizes loading, failure, retry and recovery in %s', async (locale, loading, failed, retryLabel, ready) => {
    const runtime = createLoaderRuntime({ locale, failOnce: 'js/dashboard-reviews.js' });
    const container = createStatusElement();
    const pending = runtime.window.DashboardFeatures.load('reviews', { container });
    const status = container.querySelector('[data-dashboard-feature-status="reviews"]');

    expect(status.textContent).toBe(loading);
    expect(container.getAttribute('aria-busy')).toBe('true');
    await expect(pending).rejects.toThrow('dashboard-reviews.js');
    expect(status.getAttribute('role')).toBe('alert');
    expect(status.querySelector('[data-dashboard-feature-message]').textContent).toBe(failed);
    expect(runtime.window.showNotification).toHaveBeenCalledWith(failed, 'error');
    const retry = status.querySelector('.dashboard-feature-retry');
    expect(retry.textContent).toBe(retryLabel);

    retry.listeners.click();
    await vi.waitFor(() => expect(runtime.window.DashboardFeatures.getState('reviews').status).toBe('loaded'));
    expect(status.textContent).toBe(ready);
    expect(status.getAttribute('role')).toBe('status');
    expect(container.getAttribute('aria-busy')).toBeNull();
    expect(runtime.appended).toEqual(['js/dashboard-reviews.js', 'js/dashboard-reviews.js']);
  });

  it('updates a visible failure when language changes without replacing the focused retry action', async () => {
    const runtime = createLoaderRuntime({ locale: 'en', failOnce: 'js/dashboard-reviews.js' });
    const container = createStatusElement();
    await expect(runtime.window.DashboardFeatures.load('reviews', { container })).rejects.toThrow();
    const status = container.querySelector('[data-dashboard-feature-status="reviews"]');
    const retry = status.querySelector('.dashboard-feature-retry');
    status.focus.mockClear();

    runtime.document.documentElement.lang = 'pt-BR';
    runtime.windowListeners.languageChanged();

    expect(status.querySelector('[data-dashboard-feature-message]').textContent).toBe('Não foi possível carregar avaliações.');
    expect(status.querySelector('.dashboard-feature-retry')).toBe(retry);
    expect(retry.textContent).toBe('Tentar novamente');
    expect(status.focus).not.toHaveBeenCalled();
    expect(runtime.appended).toHaveLength(1);
  });
});

describe('dashboard lazy delivery contract', () => {
  const lazySources = [
    'dashboard-products.js', 'dashboard-categories.js', 'dashboard-orders.js',
    'dashboard-ai-embed.js', 'ai-assistant.js', 'ai-wizard-ui.js', 'import.js',
    'dashboard-marketing.js', 'dashboard-tutorial.js', 'dashboard-qr.js',
    'dashboard-support.js', 'dashboard-reviews.js', 'dashboard-analytics.js',
    'orders.js', 'templates.js', 'whatsapp-widget.js',
    'dashboard-payments.js', 'dashboard-domains.js', 'dashboard-deploy.js',
    'store-design-thumbnails.js'
  ];

  it('loads the feature manager before dashboard.js and removes lazy scripts from eager HTML', () => {
    expect(dashboardHtml.indexOf('js/dashboard-feature-loader.js')).toBeLessThan(dashboardHtml.indexOf('js/dashboard.js'));
    for (const source of lazySources) {
      expect(dashboardHtml).not.toContain(`<script src="js/${source}"></script>`);
    }
    expect(dashboardHtml).not.toContain('<script src="https://cdn.jsdelivr.net/npm/qrcode/build/qrcode.min.js"');
    // Eager (not lazy) but deferred with the rest of the dashboard bundle.
    expect(dashboardHtml).toContain('<script defer src="js/dashboard-assistant-widget.js"></script>');
  });

  it('lazy-loads the messaging and storage compat SDKs', () => {
    expect(dashboardHtml).not.toContain('firebase-messaging-compat.js');
    expect(dashboardHtml).not.toContain('firebase-storage-compat.js');
    // Auth and firestore compat stay eager: the dashboard cannot boot without them.
    expect(dashboardHtml).toContain('firebase-auth-compat.js');
    expect(dashboardHtml).toContain('firebase-firestore-compat.js');
    const pushClient = readFileSync(new URL('../js/push-notifications.js', import.meta.url), 'utf8');
    expect(pushClient).toContain('firebase-messaging-compat.js');
    const firebaseClient = readFileSync(new URL('../js/firebase.js', import.meta.url), 'utf8');
    expect(firebaseClient).toContain('firebase-storage-compat.js');
  });

  it('does not initialize AI, import, support, or order forms at dashboard startup', () => {
    expect(dashboardInitSource).not.toContain('ImportFeature.initialize()');
    expect(dashboardInitSource).not.toContain('StoreCraftAI.initialize()');
    expect(dashboardSource).not.toMatch(/\n\s*initializeImport\(\);/);
    expect(dashboardSource).not.toMatch(/\n\s*loadUserSupportMessages\(\);/);
    expect(dashboardSource).not.toMatch(/\n\s*setupOrderCreationListeners\(\);/);
  });

  it('keeps analytics and templates behind their feature adapters', () => {
    expect(dashboardSource).not.toContain('function loadAnalytics()');
    expect(analyticsSource).toContain('root.loadAnalytics = loadAnalytics');
    expect(dashboardSource).toContain('activateDashboardSectionFeature(sectionName, selectedSection)');
    expect(businessSource).toContain("DashboardFeatures?.load('templates'");
    expect(businessSource).toContain('window.loadTemplatesForType = loadTemplatesForType');
  });

  it('keeps realtime subscriptions data-only until a renderer feature is loaded', () => {
    for (const feature of ['products', 'categories', 'orders']) {
      expect(realtimeSource).toContain(`isDashboardFeatureReady('${feature}')`);
    }
    expect(realtimeSource).not.toMatch(/\n\s*renderProducts\(\);/);
    expect(realtimeSource).not.toMatch(/\n\s*renderCategories\(\);/);
    expect(realtimeSource).not.toMatch(/\n\s*renderOrders\(\);/);
  });

  it('exposes loading, error, retry, aria-busy and live status behavior', () => {
    expect(loaderSource).toContain("container.setAttribute('aria-busy', 'true')");
    expect(loaderSource).toContain("status.setAttribute('aria-live', 'polite')");
    expect(loaderSource).toContain("state.status = 'failed'");
    expect(loaderSource).toContain('activateSection');
  });
});
