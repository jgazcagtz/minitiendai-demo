import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANDING_COPY, LANDING_SECTIONS } from '../js/i18n-content.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function selectValues(html, id) {
  const match = new RegExp(`<select[^>]*id="${id}"[\\s\\S]*?</select>`).exec(html);
  expect(match, `Missing select #${id}`).toBeTruthy();
  return [...match[0].matchAll(/<option value="([^"]*)">/g)].map((option) => option[1]);
}

describe('creation-first landing contract', () => {
  const index = readRepoFile('index.html');
  const creationCss = readRepoFile('css/landing/creation-first.css');
  const runtime = readRepoFile('js/landing-runtime.js');
  const aiAssistant = readRepoFile('js/ai-assistant.js');
  const localePrepaint = readRepoFile('js/locale-prepaint.js');

  it('keeps one unified creation path and two truthful live demos', () => {
    expect(index).toContain('id="ai-create-store-btn"');
    expect(index).toContain('id="cta-create-store"');
    expect(index).toContain('href="/store.html?demo=restaurant&amp;lang=es"');
    expect(index).toContain('href="/store.html?demo=boutique&amp;lang=es"');
    expect(index).not.toContain('id="create-menu-btn"');
    expect(index).not.toContain('demo=tech');
    expect(index.match(/data-post-auth-intent="open-ai-assistant"/g)).toHaveLength(2);
    expect(index.match(/data-landing-demo/g)).toHaveLength(2);
    expect(index.match(/<h1\b/gi)).toHaveLength(1);
  });

  it('uses the approved semantic DOM order without CSS reordering', () => {
    const sections = ['hero', 'demos', 'steps', 'benefits', 'offer', 'faq', 'final-cta'];
    for (const section of sections) {
      expect(index).toContain(`data-landing-section="${section}"`);
    }
    const positions = sections.map((section) => index.indexOf(`data-landing-section="${section}"`));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(index).toContain('<main class="main-content" id="main-content" tabindex="-1">');
    expect(index).toContain('href="#main-content" class="skip-link"');
    expect(creationCss).not.toMatch(/\border\s*:/);
  });

  it('keeps the approved hero contract and dictionary parity in every locale', () => {
    expect(LANDING_COPY.es['hero-title']).toBe('Crea tu tienda online o menú digital con IA');
    expect(LANDING_COPY.en['hero-title']).toBe('Create your online store or digital menu with AI');
    expect(LANDING_COPY.pt['hero-title']).toBe('Crie sua loja online ou cardápio digital com IA');
    expect(Object.keys(LANDING_COPY.es).sort()).toEqual(Object.keys(LANDING_COPY.en).sort());
    expect(Object.keys(LANDING_COPY.es).sort()).toEqual(Object.keys(LANDING_COPY.pt).sort());
    for (const locale of ['es', 'en', 'pt']) {
      expect(LANDING_SECTIONS[locale].demos).toContain('data-demo-id="boutique"');
      expect(LANDING_SECTIONS[locale].demos).toContain('data-demo-id="restaurant"');
      expect(LANDING_SECTIONS[locale].demos).not.toContain('data-demo-id="tech"');
    }
  });

  it('resolves every interpolated section string and omits absent optional metadata', () => {
    for (const locale of ['es', 'en', 'pt']) {
      for (const [name, markup] of Object.entries(LANDING_SECTIONS[locale])) {
        expect(markup, `${locale}.${name}`).not.toContain('undefined');
        expect(markup, `${locale}.${name}`).not.toContain('NaN');
      }
      // infoUpdated is intentionally undefined in every locale: the reviewed-on
      // line is optional metadata and must disappear, never render a placeholder.
      expect(LANDING_SECTIONS[locale].offer).not.toContain('landing-info-updated');
    }
  });

  it('keeps one concise hero proposition and a single-row mobile header', () => {
    expect(index).not.toContain('hero-answer-first');
    expect(index.match(/class="hero-description"/g)).toHaveLength(1);
    expect(index).not.toContain('answer-first');
    // Language and the labeled login stay reachable inside the nav panel, so
    // the mobile header keeps one row: logo, theme toggle, menu.
    const navMarkup = index.match(/<nav class="landing-nav"[\s\S]*?<\/nav>/)?.[0];
    expect(navMarkup).toBeTruthy();
    expect(navMarkup).toContain('language-switcher');
    expect(navMarkup).toContain('id="login-btn"');
    expect(navMarkup).toContain('data-i18n="header-login"');
    const headerMarkup = index.match(/<header class="header">[\s\S]*?<\/header>/)?.[0];
    expect(headerMarkup).toContain('dark-mode-toggle');
    expect(headerMarkup).toContain('id="landing-nav-toggle"');
  });

  it('provides accessible mobile disclosures and an idempotent AI loader boundary', () => {
    expect(index).toContain('id="landing-nav-toggle"');
    expect(index).toContain('aria-controls="landing-navigation"');
    expect(index).toContain('id="landing-help-panel" role="dialog"');
    expect(creationCss).toContain('min-height: 44px');
    expect(creationCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(creationCss).toContain('html:not(.js) .proof-tabs');
    expect(runtime).toContain("document.addEventListener('keydown', (event) => {");
    expect(runtime).toContain("event.key === 'Escape'");
    expect(runtime).toContain('let authRuntimePromise = null');
    expect(runtime).toContain('let firestoreRuntimePromise = null');
    expect(runtime).toContain('let aiRuntimePromise = null');
    expect(runtime).toContain('function ensureAuthRuntime');
    expect(runtime).toContain('function ensureAiRuntime');
    expect(runtime).toContain('function ensureFirestoreRuntime');
    expect(runtime).toContain('function recoverAuthRuntime');
    expect(runtime).toContain('function recoverFirestoreRuntime');
    expect(runtime).toContain('function recoverAiRuntime');
    expect(runtime.indexOf('firebase-firestore-compat.js')).toBeGreaterThan(runtime.indexOf('const FIRESTORE_ASSETS'));
    expect(runtime.indexOf('firebase-firestore-compat.js')).toBeLessThan(runtime.indexOf('const AI_ASSETS'));
    expect(runtime).toContain('removeLegacyLandingAuthBindings');
    expect(runtime).toContain('function loadStylesheet');
    expect(runtime).toContain("{ src: '/js/loading-screen.js' }");
    expect(runtime).toContain('requestIdleCallback');
    expect(index).not.toContain('<script src="/js/auth.js"></script>');
    expect(index).not.toContain('firebase-app-compat.js');
    expect(index).not.toContain('<script src="/js/i18n.js"></script>');
    expect(aiAssistant).toContain("window.openModal(modal, {");
    expect(aiAssistant).toContain('restoreFocus: options.restoreFocus || null');
    expect(aiAssistant).toContain('window.closeModal(modal)');
    expect(aiAssistant).toContain("pt: Object.freeze({");
    expect(aiAssistant).toContain('window.initializeStoreCraftAIRuntime = initializeStoreCraftAIRuntime');
    expect(aiAssistant).toContain('function initializeStoreCraftAIRuntime');
    expect(localePrepaint).toContain('if (isStaticLanding)');
    expect(localePrepaint.indexOf("classList.remove('locale-pending')")).toBeLessThan(
      localePrepaint.indexOf("classList.add('locale-pending')")
    );
  });

  it('describes provider integrations with explicit availability and separate fees in every locale', () => {
    for (const locale of ['es', 'en', 'pt']) {
      const offer = LANDING_SECTIONS[locale].offer;
      for (const provider of ['Stripe', 'Mercado Pago', 'PayPal']) expect(offer).toContain(`<li>${provider}</li>`);
      expect(offer).toContain('0%');
      expect(offer).toContain('1%');
      expect(offer).toContain('MXN');
      expect(offer).toMatch(/habilitación y aprobación|enablement and approval|habilitação e aprovação/);
      const integrated = offer.match(/<article class="landing-payment-option landing-payment-option--integrated">[\s\S]*?<\/article>/)?.[0];
      expect(integrated).toMatch(/Cobra en tu cuenta|Paid to your account|Receba em sua conta/);
      expect(integrated).toMatch(/tarifas del proveedor adicionales|Provider fees are additional|tarifas do provedor adicionais/i);
    }
    expect(index).toContain('sujetos a habilitación y aprobación');
  });
});

describe('dashboard workflow and settings contract', () => {
  const dashboard = readRepoFile('dashboard.html');
  const dashboardJs = readRepoFile('js/dashboard.js');
  const dashboardBusiness = readRepoFile('js/dashboard-business.js');

  it('groups merchant navigation by workflow and removes mixed-language order labels', () => {
    for (const [key, label] of [
      ['dashboard-group-home', 'Inicio'],
      ['dashboard-group-create', 'Crear'],
      ['dashboard-group-sell', 'Vender'],
      ['dashboard-group-store', 'Tienda'],
      ['dashboard-group-grow', 'Crecer'],
      ['dashboard-group-help', 'Ayuda']
    ]) {
      expect(dashboard).toContain(`class="nav-group-label" data-i18n="${key}">${label}</li>`);
    }
    expect(dashboard).not.toContain('Pedidos / Orders');
    expect(dashboardJs).not.toContain("orders: 'Pedidos / Orders'");
    expect(dashboard).toContain('workflow-mobile-grid');
    expect(dashboard).toContain('mobile-section-group');
  });

  it('derives the dashboard next action from existing client state', () => {
    expect(dashboard).toContain('id="store-status-workspace"');
    expect(dashboard).toContain('id="store-status-primary-action"');
    expect(dashboardJs).toContain('function deriveStoreStage');
    expect(dashboardJs).toContain("'no-store'");
    expect(dashboardJs).toContain("'empty-draft'");
    expect(dashboardJs).toContain("'ready-draft'");
    expect(dashboardJs).toContain('published');
    expect(dashboardJs).toContain('window.deriveStoreStage = deriveStoreStage');
  });

  it('keeps every store settings input id while adding accessible panels and visual design controls', () => {
    for (const id of [
      'store-name',
      'store-logo-file',
      'store-type',
      'store-description',
      'store-theme',
      'store-design-preset',
      'store-email',
      'store-phone',
      'store-seo-title',
      'store-instagram',
      'shipping-enabled'
    ]) {
      expect(dashboard).toContain(`id="${id}"`);
    }

    expect(selectValues(dashboard, 'store-design-preset')).toEqual([
      'essentials',
      'boutique',
      'catalog',
      'fresh',
      'premium',
      'playful',
      'tech',
      'wellness',
      'abarrotes'
    ]);
    expect(dashboardBusiness).toContain('function enhanceStoreSettingsPanels');
    expect(dashboardBusiness).toContain('settings-panel-general');
    expect(dashboardBusiness).toContain('settings-panel-brand');
    expect(dashboardBusiness).toContain('settings-panel-sales');
    expect(dashboardBusiness).toContain('settings-panel-seo');
    expect(dashboardBusiness).toContain('settings-panel-merchandising');
    expect(dashboardBusiness).toContain('store-design-visual-controls');
    expect(dashboardBusiness).toContain('storefront-mini-preview');
  });
});

describe('storefront runtime composition contract', () => {
  const storeHtml = readRepoFile('store.html');
  const storeRender = readRepoFile('js/store-render.js');
  const designCss = readRepoFile('css/store/design-presets.css');

  it('does not depend on third-party scroll animation libraries for visible content', () => {
    expect(storeHtml).not.toMatch(/animate\.min\.css|aos\.css|aos\.js|animate__/i);
    expect(storeRender).not.toContain('data-aos');
    expect(storeRender).not.toContain('AOS.refresh');
  });

  it('renders family-specific storefront composition and a hero product fallback', () => {
    for (const family of ['layout-balanced', 'layout-editorial', 'layout-catalog', 'layout-lively']) {
      expect(designCss).toContain(family);
    }
    expect(storeRender).toContain('store-hero-featured-product');
    expect(storeRender).toContain('getStoreHeroProduct');
  });
});
