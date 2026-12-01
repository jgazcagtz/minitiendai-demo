import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const source = readFileSync(join(repoRoot, 'js/admin-dashboard.js'), 'utf8');

const resolverBlock = source.slice(
  source.indexOf('const DELETED_STORE_LABEL'),
  source.indexOf('// Render orders')
);

describe('admin order lists resolve storeId against current stores', () => {
  it('defines the deleted-store label and a terminal cache for lookups', () => {
    expect(resolverBlock).toContain("const DELETED_STORE_LABEL = 'Tienda eliminada'");
    expect(resolverBlock).toContain("cached?.state === 'deleted'");
    expect(resolverBlock).toContain("cached?.state === 'known'");
    // A pending lookup renders the placeholder and never fires a second get.
    expect(resolverBlock).toContain("if (cached?.state === 'pending') return 'N/A';");
  });

  it('uses the loaded stores table as the fast path', () => {
    expect(resolverBlock).toContain('const loaded = allStores.find(s => s.id === storeId);');
    // A named store found in the table resolves immediately (storeName is the
    // legacy name field) without touching Firestore.
    expect(resolverBlock).toContain('String(loaded.name || loaded.storeName || \'\').trim()');
  });

  it('resolves unknown ids once against the stores collection', () => {
    expect(resolverBlock).toContain("firebase.firestore().collection('stores').doc(storeId).get()");
    // exists:false (a permanently deleted store — super admins can read the
    // missing doc cleanly) becomes "Tienda eliminada"; an existing doc with a
    // name becomes a known label.
    expect(resolverBlock).toContain("name ? { state: 'known', name } : { state: 'deleted' }");
  });

  it('re-renders the visible rows with the last query after resolving', () => {
    expect(resolverBlock).toContain('renderOrders(lastOrdersRenderArgs.searchTerm, lastOrdersRenderArgs.filter)');
    // Only when the resolved store is actually listed, and the cache makes
    // the second pass terminal — the refresh cannot loop.
    expect(resolverBlock).toContain('allOrders.some(order => order.storeId === storeId)');
  });

  it('never claims a deletion on lookup failure and retries later', () => {
    expect(resolverBlock).toContain('orderStoreLabelCache.delete(storeId)');
    // The failure branch must not set the deleted state: it only drops the
    // pending entry.
    expect(resolverBlock).not.toMatch(/catch[\s\S]{0,200}state: 'deleted'/);
  });

  it('renders every order row through the resolver and records the query', () => {
    const renderBlock = source.slice(
      source.indexOf('function renderOrders'),
      source.indexOf('// Render payments')
    );
    expect(renderBlock).toContain('lastOrdersRenderArgs = { searchTerm, filter };');
    expect(renderBlock).toContain('const storeName = resolveOrderStoreLabel(order.storeId);');
    // The old raw fallbacks are gone.
    expect(source).not.toContain("store?.name || 'N/A'");
  });

  it('routes the order detail modal through the same resolution', () => {
    const modalContract = source.slice(
      source.indexOf('function viewOrderDetails'),
      source.indexOf('function viewPaymentDetails')
    );
    expect(modalContract).toContain('resolveOrderStoreLabel(order.storeId)');
  });
});
