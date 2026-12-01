import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const storeJs = fs.readFileSync(path.join(root, 'js', 'store.js'), 'utf8');

describe('storefront client data contract', () => {
  it('loads one API snapshot instead of anonymous Firestore listeners', () => {
    expect(storeJs.match(/\/api\/storefront\?id=/g)).toHaveLength(1);
    expect(storeJs).toContain("await loadStorefrontSnapshot(storeId || '');");
    expect(storeJs).not.toContain('.onSnapshot(');
    expect(storeJs).not.toContain(".collection('products')");
    expect(storeJs).not.toContain(".collection('categories')");
    expect(storeJs).not.toContain(".collection('stores')");
    expect(storeJs).toContain("fetch('/api/store-view'");
  });

  it('resolves custom-host storefronts without weakening platform URL identity', () => {
    expect(storeJs).toContain('function isPlatformStorefrontHost');
    expect(storeJs).toContain("host.endsWith('.vercel.app')");
    expect(storeJs).toContain("const customHostStorefront = !storeId && !demoType && !isPlatformStorefrontHost()");
    expect(storeJs).toContain("? `/api/storefront?id=${encodeURIComponent(storeId)}`");
    expect(storeJs).toContain(": '/api/storefront'");
    expect(storeJs).toContain("if (!storeId && !customHostStorefront)");
  });

  it('retains owner preview auth, localization, cart and render hooks', () => {
    expect(storeJs).toContain("get('preview') === '1'");
    expect(storeJs).toContain('auth.currentUser.getIdToken()');
    expect(storeJs).toContain('window.StoreLocale.configure(window.storeData)');
    expect(storeJs).toContain('window.storeDataCallback(window.storeData)');
    expect(storeJs).toContain('window.setStoreData(window.storeData)');
    expect(storeJs).toContain("new CustomEvent('store-products-loaded'");
    expect(storeJs).toContain('renderProducts();');
    expect(storeJs).toContain('renderCategoriesNav();');
  });

  it('keeps demo and AI-generated session previews off the API path', () => {
    expect(storeJs).toContain("demoType === 'ai-generated'");
    // The generated preview survives reloads through a versioned envelope;
    // a missing or expired handoff never falls back to generic demo content.
    expect(storeJs).toContain("const AI_PREVIEW_STORAGE_KEY = 'minitiendai:ai-store-preview:v1'");
    expect(storeJs).toContain('readAIPreviewPackage()');
    expect(storeJs).toContain("demoStore('ai-generated', storeData)");
    expect(storeJs).toContain('window.getDemoData?.()');
  });
});
