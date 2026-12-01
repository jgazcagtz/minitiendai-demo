import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');

describe('premium store and dashboard regression contracts', () => {
  it('enriches every AI/template creation path and persists attribution', () => {
    const quick = read('api/generate-store.js');
    const wizard = read('api/ai-wizard.js');
    const create = read('api/stores/create.js');
    const schema = read('api/lib/prompts.js');

    expect(quick).toContain('enrichProductsWithPhotos');
    expect(wizard).toContain('enrichProductsWithPhotos');
    expect(create).toContain("source === 'ai' || source === 'template'");
    expect(create).toContain('productDoc.imageCredit = product.imageCredit');
    expect(create.indexOf('preflightIdempotencySnap')).toBeLessThan(create.indexOf('enrichProductsWithPhotos(products'));
    expect(create).toContain('maxProducts: MAX_ENRICHED_PRODUCTS');
    expect(create).toContain('maxRequests: 4');
    expect(schema).toContain('imageSearchQuery');
  });

  it('uses one premium media renderer in every storefront product surface', () => {
    const html = read('store.html');
    const renderer = read('js/store-render.js');
    const store = read('js/store.js');
    const sheet = read('js/store-product-sheet.js');
    const media = read('js/store-media.js');

    expect(html).toContain('js/store-media.js');
    expect(renderer.match(/StoreMedia\.render/g)?.length || 0).toBeGreaterThanOrEqual(2);
    expect(store).toContain("window.StoreMedia.render(product, { sizes:");
    expect(sheet).toContain('window.StoreMedia.render(product');
    expect(media).toContain('product-photo-credit');
    expect(media).toContain('data-product-media-fallback');
  });

  it('contains branded hero fallbacks inside the product-media frame', () => {
    const presets = read('css/store/design-presets.css');
    const heroMedia = presets.slice(
      presets.indexOf('.store-hero-product-media {'),
      presets.indexOf('.store-hero-product-media img')
    );
    expect(heroMedia).toContain('position: relative');
    expect(heroMedia).toContain('overflow: hidden');
  });

  it('makes real store IDs win over stale preview state and never falls back to demo inventory', () => {
    const store = read('js/store.js');
    expect(store).toContain('if (storeId || customHostStorefront)');
    expect(store).toContain("sessionStorage.removeItem('aiGeneratedStore')");
    expect(store).not.toContain("if (firebaseError.code === 'unavailable' || firebaseError.message.includes('no disponible')) {\n        demoStore()");
  });

  it('keeps store-dependent dashboard sections gated and store switching isolated', () => {
    const dashboard = read('js/dashboard.js');
    const business = read('js/dashboard-business.js');
    expect(dashboard).toContain("'orders', 'products', 'categories', 'reviews', 'import', 'store', 'deploy', 'analytics', 'marketing'");
    expect(business).toContain('container.sectionOrder = requestedOrder.filter');
    expect(business).toContain('field.value = value');
    expect(business).toContain('if (currentStore?.id && frame.dataset.storeId !== currentStore.id)');
    expect(business).toContain('frame.dataset.storeId = currentStore.id');
    expect(business).toContain("preview.innerHTML = ''");
  });

  it('matches the authenticated Telegram API contract without browser bot tokens', () => {
    const html = read('dashboard.html');
    const dashboard = read('js/dashboard.js');
    expect(html).not.toContain('store-telegram-bot-token');
    expect(html).toContain('@minitiendai_bot');
    expect(html).toContain('no lo pegues ni lo guardes en el navegador');
    expect(dashboard).toContain("window.StoreApi.authenticatedRequest('/api/telegram-notify'");
    expect(dashboard).toContain('storeId: targetStoreId');
    expect(dashboard).not.toContain('telegramConfig:');
  });

  it('pins async saves and uploads to the business that initiated them', () => {
    const dashboard = read('js/dashboard.js');
    const products = read('js/dashboard-products.js');
    expect(dashboard).toContain('const targetStoreId = targetStore?.id');
    // Settings persist server-side, addressed to the business that initiated
    // the save (the direct .doc(targetStoreId) store write is gone).
    expect(dashboard).toContain('body: { storeId: targetStoreId, settings: settingsPayload }');
    expect(products).toContain('const targetStoreId = currentStore?.id');
    expect(products).toContain('storeId: targetStoreId');
    expect(products).toContain('deleteOwnedStorageImage(uploadedImageUrl, targetStoreId)');
  });

  it('keeps product/order dashboard state visible after local actions', () => {
    const dashboard = read('js/dashboard.js');
    const realtime = read('js/dashboard-realtime.js');
    const products = read('js/dashboard-products.js');
    const orders = read('js/dashboard-orders.js');

    expect(dashboard).toContain('window.products = Array.isArray(products)');
    expect(realtime.match(/syncDashboardGlobals/g)?.length || 0).toBeGreaterThanOrEqual(5);
    expect(products).toContain('function commitLocalProduct');
    expect(products).toContain('commitLocalProduct(docRef.id, productData)');
    expect(orders).toContain('function openOrderDetailFromAction');
    expect(orders).toContain("data-action=\"openOrderDetailFromAction\" data-arg1=\"event\" data-arg2=\"${order.id}\"");
    expect(orders).toContain("window.openOrderDetailFromAction = openOrderDetailFromAction");
  });

  it('replaces Storage objects via delete + create on fresh paths (audit B3)', () => {
    const rules = read('storage.rules');
    const products = read('js/dashboard-products.js');
    // Objects are immutable: create is allowlisted, overwrite denied outright.
    expect(rules).toContain('allow create:');
    expect(rules).toContain('allow update: if false');
    expect(rules).toContain("request.resource.contentType in ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']");
    expect(rules).toContain('allow delete:');
    expect(products).toContain('await deleteOwnedStorageImage(previousImageUrl, targetStoreId)');
    expect(products).toContain('await deleteOwnedStorageImage(uploadedImageUrl, targetStoreId)');
  });
});
