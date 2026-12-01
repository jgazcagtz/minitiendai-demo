import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function readRepoFile(path) {
  return readFileSync(join(repoRoot, path), 'utf8');
}

describe('store/menu creation contract', () => {
  const auth = readRepoFile('js/auth.js');
  const aiAssistant = readRepoFile('js/ai-assistant.js');
  const dashboardBusiness = readRepoFile('js/dashboard-business.js');
  const dashboard = readRepoFile('dashboard.html');
  const dashboardJs = readRepoFile('js/dashboard.js');
  const rules = readRepoFile('firestore.rules');

  it('allows any two active businesses and preserves the requested type', () => {
    expect(auth).toContain("const requestedType = storeType === 'menu' ? 'menu' : 'store'");
    expect(auth).not.toContain('store_type_exists');
    expect(auth).toContain('activeStoreCount >= 2');
    expect(aiAssistant).toContain("const requestedType = storeType === 'menu' ? 'menu' : 'store'");
    expect(aiAssistant).not.toContain('store_type_exists');
    expect(aiAssistant).toContain('activeStoreCount >= 2');
  });

  it('routes all client creation paths through the authenticated central API', () => {
    expect(auth).toContain('storeCount: 0');
    expect(auth).toContain('window.StoreApi.createStore');
    expect(dashboardBusiness).toContain('createBusinessViaApi');
    expect(aiAssistant).toContain('window.StoreApi.createStore');
    expect(auth).not.toContain(".collection('stores')\n      .add(defaultStore)");
    expect(dashboardBusiness).not.toContain(".add(businessData)");
    expect(aiAssistant).not.toContain("window.db.collection('stores').add");
  });

  it('centralizes all store creation on the server and denies counter tampering', () => {
    const storeRules = rules.slice(rules.indexOf('match /stores/{storeId}'), rules.indexOf('// ─── Products'));
    expect(storeRules).toContain('allow create: if false;');
    // Counter tampering is denied structurally: user updates are allow-listed
    // on changed keys, so storeCount/storesCreated are unreachable client-side.
    expect(rules).toContain("'termsAcceptedAt', 'termsVersion', 'privacyAcceptedAt', 'privacyVersion'");
    expect(rules).toContain('Creation is centralized in POST /api/stores/create');
  });

  it('keeps store type immutable from settings saves', () => {
    expect(dashboard).toMatch(/<select[^>]*id="store-type"[^>]*disabled/);
    expect(dashboardBusiness).toContain("storeTypeField.disabled = true");
    expect(dashboardJs).toContain("storeType: targetStore.storeType || 'store'");
    expect(dashboardJs).not.toContain("storeType: form.querySelector('#store-type').value");
  });
});

describe('imported product contract', () => {
  const importJs = readRepoFile('js/import.js');

  it('stores raw sanitized product text instead of pre-escaped HTML', () => {
    expect(importJs).toContain('function buildImportedProductData');
    expect(importJs).toContain('name: cleanImportText(productData.name, 120)');
    expect(importJs).not.toContain('name: escapeHtml(productData.name.trim())');
    expect(importJs).not.toContain("description: escapeHtml((productData.description || '').trim())");
  });

  it('keeps import fields aligned with dashboard product metadata', () => {
    for (const field of ['short_description', 'seo_keywords', 'stock', 'variants']) {
      expect(importJs).toContain(`'${field}'`);
    }
    expect(importJs).toContain('shortDescription: cleanImportText(productData.short_description, 180)');
    expect(importJs).toContain('seoKeywords: parseImportKeywords(productData.seo_keywords)');
    expect(importJs).toContain('const stock = parseImportStock(productData.stock)');
    expect(importJs).toContain('const variants = parseImportVariants(productData.variants)');
  });

  it('refreshes dashboard loaders after import before falling back to storefront loaders', () => {
    expect(importJs).toContain("typeof loadProductsManually === 'function'");
    expect(importJs).toContain('window.loadProductsManually');
    expect(importJs).toContain("typeof loadCategoriesManually === 'function'");
    expect(importJs).toContain('window.loadCategoriesManually');
  });
});
