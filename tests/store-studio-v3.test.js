import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  applyGenerationContract,
  normalizeGenerationContext,
  STORE_GENERATION_CONTRACT_VERSION
} from '../api/lib/store-generation-contract.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function loadStoreStudio(overrides = {}) {
  const values = new Map();
  const window = {
    document: { documentElement: { lang: 'es' } },
    currentUser: { uid: 'merchant-1' },
    localStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key)
    },
    sessionStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key)
    },
    crypto: { randomUUID: () => 'operation-1' },
    dispatchEvent: () => {}
  };
  Object.assign(window, overrides);
  vm.runInNewContext(readRepoFile('js/store-studio.js'), {
    window,
    CustomEvent: class CustomEvent {
      constructor(type, options) {
        this.type = type;
        this.detail = options?.detail;
      }
    },
    Date
  });
  return { api: window.StoreStudio, values };
}

describe('Store Studio v3 creation contract', () => {
  it('stores a versioned draft per signed-in user and keeps one operation key', () => {
    const { api, values } = loadStoreStudio();
    const first = api.write({ businessName: 'Café Norte', whatsappNumber: '+52 55 1234 5678' }, 'merchant-1');
    const second = api.write({ step: 3 }, 'merchant-1');

    expect(first.operationKey).toBe('studio-operation-1');
    expect(second.operationKey).toBe(first.operationKey);
    expect(second.businessName).toBe('Café Norte');
    expect(second.whatsappNumber).toBe('+52 55 1234 5678');
    expect([...values.keys()]).toEqual(['minitiendai:creation-draft:v2:merchant-1']);
  });

  it('does not access Firebase Auth before a default app exists', () => {
    let authCalls = 0;
    const { api, values } = loadStoreStudio({
      currentUser: null,
      firebase: {
        apps: [],
        auth() {
          authCalls += 1;
          throw new Error("No Firebase App '[DEFAULT]'");
        }
      }
    });

    expect(() => api.write({ sourceLocale: 'en' })).not.toThrow();
    expect(authCalls).toBe(0);
    expect(values.size).toBe(0);
  });

  it('uses Firebase Auth as the draft owner after the default app initializes', () => {
    const { api, values } = loadStoreStudio({
      currentUser: null,
      firebase: {
        apps: [{}],
        auth: () => ({ currentUser: { uid: 'firebase-merchant' } })
      }
    });

    api.write({ businessName: 'Tienda lista' });
    expect([...values.keys()]).toEqual(['minitiendai:creation-draft:v2:firebase-merchant']);
  });

  it('returns three deterministic industry directions without catalog mutations', () => {
    const { api } = loadStoreStudio();
    const first = api.getSurpriseDirections('Tecnología', 'store');
    const second = api.getSurpriseDirections('Tecnología', 'store');

    expect(first).toEqual(second);
    expect(first).toHaveLength(3);
    expect(new Set(first.map(direction => direction.layoutId)).size).toBe(3);
    first.forEach(direction => {
      expect(Object.keys(direction)).not.toContain('products');
      expect(Object.keys(direction)).not.toContain('categories');
      expect(Object.keys(direction)).not.toContain('prices');
    });
  });

  it('keeps explicit merchant design choices and enables only the source locale', () => {
    const generated = {
      store: {
        name: 'AI name',
        description: 'Generated description',
        industry: 'General',
        theme: 'red',
        designPreset: 'essentials'
      },
      categories: [{ name: 'One' }],
      products: [{ name: 'Product', price: 100 }]
    };

    const result = applyGenerationContract(generated, {
      storeType: 'menu',
      sourceLocale: 'pt',
      storeName: 'Nome escolhido',
      industry: 'Gastronomia',
      theme: 'cyan',
      designPreset: 'premium',
      layoutId: 'showcase',
      whatsappNumber: '+55 11 99999 0000'
    });

    expect(STORE_GENERATION_CONTRACT_VERSION).toBe(3);
    expect(result.store).toMatchObject({
      name: 'Nome escolhido',
      industry: 'Gastronomia',
      theme: 'cyan',
      designPreset: 'premium',
      defaultLocale: 'pt',
      enabledLocales: ['pt'],
      designSettings: expect.objectContaining({ layoutId: 'showcase' })
    });
    expect(result.whatsappNumber).toBe('+55 11 99999 0000');
    expect(result.storeType).toBe('menu');
  });

  it('treats blank or invalid design choices as Auto', () => {
    expect(normalizeGenerationContext({
      sourceLocale: 'de',
      theme: 'not-a-theme',
      designPreset: 'not-a-preset',
      layoutId: 'not-a-layout'
    })).toMatchObject({ sourceLocale: 'es', theme: '', designPreset: '', layoutId: '' });
  });

  it('keeps untouched industry on Auto so AI or a content kit may recommend it', () => {
    const { api } = loadStoreStudio();
    expect(api.defaultDraft().industry).toBe('');
    expect(readRepoFile('dashboard.html')).toContain('value="" data-i18n="studio-industry-auto"');
    expect(readRepoFile('js/dashboard-business.js')).toContain("let businessIndustry = formData.get('business-industry')?.trim() || '';");
    expect(readRepoFile('js/dashboard-business.js')).not.toContain("formData.get('business-industry') || 'Comercio'");
    expect(readRepoFile('js/dashboard-business.js')).toContain('if (templateData.industry && !businessIndustry)');
  });
});

describe('Store Studio v3 dashboard integration', () => {
  const dashboard = readRepoFile('dashboard.html');
  const business = readRepoFile('js/dashboard-business.js');
  const dashboardJs = readRepoFile('js/dashboard.js');
  const assistant = readRepoFile('js/ai-assistant.js');
  const wizard = readRepoFile('js/ai-wizard-ui.js');
  const wizardApi = readRepoFile('api/ai-wizard.js');
  const generatorApi = readRepoFile('api/generate-store.js');
  const receiver = readRepoFile('js/store-design-preview.js');
  const i18n = readRepoFile('js/i18n.js');

  it('is deliberately feature-gated with a complete legacy fallback', () => {
    expect(dashboard).toContain('data-feature-store-studio-v3="true"');
    expect(dashboard).toContain('js/feature-flags.js');
    expect(dashboard).toContain('js/store-studio.js');
    expect(business).toContain("isEnabled?.('storeStudioV3') === true");
    expect(business).toContain("if (!isStoreStudioEnabled() && options.showCreationPrompt !== false)");
    expect(business).toContain("if (panel.id !== 'store-studio-review') panel.hidden = false");
    expect(dashboardJs).toContain('window.StoreStudio.claimFirstRun(currentUser?.uid)');
  });

  it('renders four progressive steps and a sandboxed real-store preview contract', () => {
    expect(dashboard.match(/data-studio-step-button="[1-4]"/g)).toHaveLength(4);
    expect(dashboard).toContain('data-preview-src="/store.html?demo=ai-generated&amp;preview=1"');
    expect(dashboard).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(dashboard).toContain('data-preview-viewport="mobile"');
    expect(dashboard).toContain('data-preview-viewport="desktop"');
    expect(business).toContain("type: STORE_STUDIO_PREVIEW_MESSAGE");
    expect(business).toContain('payload: { store }');
    expect(business).toContain("postStoreDesignPreview(document.getElementById('store-studio-preview'), getStoreStudioPreviewStore())");
    expect(business).toContain('frame.contentWindow.postMessage');
    expect(business).toContain('window.location.origin');
    expect(receiver).toContain("event.origin !== root.location.origin || event.source !== root.parent");
    expect(receiver).toContain("message.type !== MESSAGE_TYPE || message.version !== VERSION");
  });

  it('keeps the chosen source language available for reviewed multilingual templates', () => {
    expect(dashboard).toContain('id="business-source-helper"');
    expect(business).toContain('sourceLocale.disabled = false');
    expect(business).not.toContain("sourceLocale.value = 'es'");
    expect(business).toContain('getTemplateById(selectedTemplateId, getCreationSourceLocale())');
    expect(business).toContain('defaultLocale: templateData?.defaultLocale || getCreationSourceLocale()');
  });

  it('moves focus into Review and exposes Surprise Me selection to assistive technology', () => {
    expect(dashboard).toContain('id="store-studio-review-title" tabindex="-1"');
    expect(business).toMatch(/nextStep === 4\s+\? document\.getElementById\('store-studio-review-title'\)/);
    expect(business).toContain('aria-pressed="false"');
    // Selection changes are exercised through real direction/color clicks in
    // store-studio-responsive.spec.js, without coupling this gate to variable names.
  });

  it('localizes all new progress, preview, navigation, and review copy in ES/EN/PT', () => {
    const keys = [
      'studio-progress-aria', 'studio-step-business', 'studio-step-content', 'studio-step-design',
      'studio-step-review', 'studio-source-locale', 'studio-source-helper-template', 'studio-surprise', 'studio-preview-title',
      'studio-preview-controls-aria', 'studio-preview-mobile', 'studio-preview-desktop',
      'studio-preview-iframe-title', 'studio-review-title', 'studio-back', 'studio-next'
    ];
    keys.forEach(key => {
      const matches = i18n.match(new RegExp(`['"]${key}['"]\\s*:`, 'g')) || [];
      expect(matches, `${key} must exist for es, en, and pt`).toHaveLength(3);
    });
  });

  it('uses one shared v3 normalizer and stable wizard actions while preserving WhatsApp', () => {
    expect(generatorApi).toContain("from './lib/store-generation-contract.js'");
    expect(wizardApi).toContain("from './lib/store-generation-contract.js'");
    expect(wizardApi).toContain("{ id: 'save', label: 'Salvar' }");
    expect(wizard).toContain("['save', 'edit', 'preview', 'regenerate']");
    expect(wizard).toContain("chip.dataset.actionId = normalized.id || 'message'");
    expect(wizard).toContain('whatsappNumber: context.whatsappNumber');
    // WhatsApp must never be blanked in the creation payload. The only empty
    // literals allowed are the wizard state init and the post-save reset —
    // the save flow itself collects the number first (retention 2026-11:
    // wizard stores used to arrive with no order channel at all).
    const emptyWhatsApp = wizard.match(/whatsappNumber: ''/g) || [];
    expect(emptyWhatsApp.length).toBeLessThanOrEqual(2);
    expect(wizard).toContain('whatsappNumber: runtime.whatsappNumber || draft.whatsappNumber || wizardState.whatsappNumber');
    expect(wizard).toContain('await ensureWizardWhatsApp(');
    expect(wizard).toContain('window.showBusinessCreationModal?.()');
    expect(assistant).toContain('enabledLocales: [sourceLocale]');
    expect(assistant).toContain('designSettings: normalizedDesign.designSettings');
  });

  it('keeps creation idempotent and reports authoritative persisted counts', () => {
    expect(business).toContain("state === 'saving' || state === 'saved'");
    expect(assistant).toContain('if (aiAssistantState.isSaving) return');
    expect(assistant).toContain('Number.isInteger(creation.categoryCount) ? creation.categoryCount : categories.length');
    expect(assistant).toContain('Number.isInteger(creation.productCount) ? creation.productCount : products.length');
  });
});
