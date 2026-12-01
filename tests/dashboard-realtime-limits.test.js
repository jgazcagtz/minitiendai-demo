import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/dashboard-realtime.js', import.meta.url), 'utf8');

// dashboard-realtime.js is a classic script that shares mutable globals
// (orders, products, listeners) with dashboard.js and rebinds them (cleanup
// does `orders = []`). In the browser those are script-scope globals, so the
// harness mirrors that with globalThis instead of function parameters; the
// module is evaluated with new Function (vm is blocked for new test files).
const MUTABLE_GLOBALS = [
  'products',
  'categories',
  'orders',
  'currentStore',
  'currentUser',
  'allBusinesses',
  'productsListener',
  'categoriesListener',
  'storeListener',
  'ordersListener'
];
const savedGlobals = new Map(MUTABLE_GLOBALS.map((name) => [name, globalThis[name]]));

afterAll(() => {
  for (const [name, value] of savedGlobals) {
    if (value === undefined) delete globalThis[name];
    else globalThis[name] = value;
  }
});

function createRuntime({ initialOrders = [], productsSnapshotSize = 3 } = {}) {
  const calls = { renderOrders: 0, renderProducts: 0, notifications: [] };
  const listeners = { products: null, categories: null, store: null, orders: null };
  const queryLog = [];
  const noticeParent = {
    children: [],
    insertBefore(node) {
      this.children.push(node);
    }
  };

  function makeQuery(kind, collection) {
    const state = { kind, collection, wheres: [], orderBy: null, limit: null, snapshotHandlers: [] };
    const query = {
      where(field, op, value) {
        state.wheres.push({ field, op, value });
        return query;
      },
      orderBy(field, direction) {
        state.orderBy = { field, direction };
        return query;
      },
      limit(value) {
        state.limit = value;
        return query;
      },
      onSnapshot(handler) {
        state.snapshotHandlers.push(handler);
        listeners[kind] = state;
        return () => { listeners[kind] = null; };
      },
      doc() {
        return {
          onSnapshot(handler) {
            listeners.store = state;
            state.docHandler = handler;
            return () => {};
          }
        };
      },
      get: async () => ({ exists: true, id: 'store-1', data: () => ({}) })
    };
    queryLog.push(state);
    return query;
  }

  const firebase = {
    firestore: () => ({
      collection(name) {
        const kind = name === 'products' || name === 'categories' || name === 'orders' ? name : 'store';
        return makeQuery(kind, name);
      }
    })
  };

  function createNoticeElement() {
    const node = {
      tagName: 'p',
      className: '',
      textContent: '',
      attrs: {},
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      remove() {
        noticeParent.children = noticeParent.children.filter((child) => child !== node);
      }
    };
    Object.defineProperty(node, 'id', {
      get: () => node.nodeId,
      set: (value) => {
        node.nodeId = value;
      }
    });
    return node;
  }

  const document = {
    documentElement: { lang: 'es' },
    hidden: false,
    getElementById(id) {
      if (id === 'products-grid') {
        return { id: 'products-grid', parentNode: noticeParent };
      }
      if (id === 'products-truncation-notice') {
        return noticeParent.children.find((child) => child.id === id) || null;
      }
      if (id === 'orders-section') {
        return { classList: { contains: () => true } };
      }
      return null;
    },
    createElement: createNoticeElement,
    addEventListener: () => {},
    body: null
  };

  const window = {
    addEventListener: () => {},
    DashboardFeatures: { isLoaded: () => true },
    syncDashboardGlobals: () => {},
    renderOrders: () => { calls.renderOrders += 1; },
    updateOrdersStats: () => {},
    renderProducts: () => { calls.renderProducts += 1; },
    renderCategories: () => {},
    populateCategorySelect: () => {},
    showNotification: (message) => { calls.notifications.push(message); },
    MiniTiendGrowth: { record: () => {} },
    loadOrders: () => {},
    cleanupRealTimeListeners: null,
    setupRealTimeListeners: null,
    setupPageVisibilityOptimization: null
  };

  Object.assign(globalThis, {
    products: [],
    categories: [],
    orders: [...initialOrders],
    currentStore: { id: 'store-1' },
    currentUser: { uid: 'user-1' },
    allBusinesses: [{ id: 'store-1' }],
    productsListener: null,
    categoriesListener: null,
    storeListener: null,
    ordersListener: null
  });

  new Function(
    'window',
    'document',
    'firebase',
    'showSkeleton',
    'updateDashboardStats',
    'updateGuidanceSteps',
    'populateStoreForm',
    'updateStoreUrl',
    source
  )(
    window,
    document,
    firebase,
    () => {},
    () => {},
    () => {},
    () => {},
    () => {}
  );

  function snapshotDoc(id, data) {
    return { id, data: () => data };
  }

  return {
    window,
    calls,
    listeners,
    queryLog,
    noticeParent,
    get orders() {
      return globalThis.orders;
    },
    snapshotDoc,
    orderChangesSnapshot: (changes) => ({ docChanges: () => changes, size: changes.length }),
    productsSnapshot: (docs) => ({ docs, size: productsSnapshotSize, docChanges: () => [] })
  };
}

describe('dashboard realtime listeners (W1-6)', () => {
  it('bounds the products and orders realtime windows with newest-first ordering', () => {
    const runtime = createRuntime();
    runtime.window.setupRealTimeListeners();
    const productsQuery = runtime.queryLog.find((query) => query.collection === 'products');
    const ordersQuery = runtime.queryLog.find((query) => query.collection === 'orders');
    expect(productsQuery.orderBy).toEqual({ field: 'createdAt', direction: 'desc' });
    expect(productsQuery.limit).toBe(500);
    expect(ordersQuery.orderBy).toEqual({ field: 'createdAt', direction: 'desc' });
    expect(ordersQuery.limit).toBe(200);
    expect(ordersQuery.wheres).toEqual([
      { field: 'ownerId', op: '==', value: 'user-1' },
      { field: 'storeId', op: '==', value: 'store-1' }
    ]);
  });

  it('merges docChanges into paginated history instead of replacing the orders list', () => {
    const historyOrder = { id: 'old-1', createdAt: { toDate: () => new Date('2026-01-01T00:00:00Z') }, status: 'completed' };
    const runtime = createRuntime({ initialOrders: [historyOrder] });
    runtime.window.setupRealTimeListeners();

    const listener = runtime.listeners.orders;
    expect(listener).toBeTruthy();
    // setup -> cleanupRealTimeListeners reset the shared array; rebuild the
    // paginated-history scenario the way loadOrders() leaves it behind.
    globalThis.orders = [historyOrder];

    // Baseline snapshot: the window reports its docs as 'added' changes.
    listener.snapshotHandlers[0](runtime.orderChangesSnapshot([
      { type: 'added', doc: runtime.snapshotDoc('new-1', { createdAt: { toDate: () => new Date('2026-11-01T00:00:00Z') }, status: 'pending' }) }
    ]));
    expect(runtime.orders.map((order) => order.id)).toEqual(['new-1', 'old-1']);

    // A write re-renders through docChanges only; history beyond the window survives.
    expect(runtime.calls.renderOrders).toBe(1);
    listener.snapshotHandlers[0](runtime.orderChangesSnapshot([
      { type: 'modified', doc: runtime.snapshotDoc('old-1', { createdAt: { toDate: () => new Date('2026-01-01T00:00:00Z') }, status: 'cancelled' }) },
      { type: 'added', doc: runtime.snapshotDoc('new-2', { createdAt: { toDate: () => new Date('2026-11-02T00:00:00Z') }, status: 'pending' }) }
    ]));
    expect(runtime.orders.map((order) => order.id)).toEqual(['new-2', 'new-1', 'old-1']);
    expect(runtime.orders.find((order) => order.id === 'old-1').status).toBe('cancelled');
    expect(runtime.calls.renderOrders).toBe(2);

    // Deletions remove only the deleted order.
    listener.snapshotHandlers[0](runtime.orderChangesSnapshot([
      { type: 'removed', doc: runtime.snapshotDoc('new-1', {}) }
    ]));
    expect(runtime.orders.map((order) => order.id)).toEqual(['new-2', 'old-1']);

    // A metadata-only snapshot (no changes) re-renders nothing.
    const rendersBefore = runtime.calls.renderOrders;
    listener.snapshotHandlers[0](runtime.orderChangesSnapshot([]));
    expect(runtime.calls.renderOrders).toBe(rendersBefore);
  });

  it('announces only orders that arrive after the baseline snapshot', () => {
    const runtime = createRuntime();
    runtime.window.setupRealTimeListeners();
    const listener = runtime.listeners.orders;

    listener.snapshotHandlers[0](runtime.orderChangesSnapshot([
      { type: 'added', doc: runtime.snapshotDoc('o-1', { createdAt: { toDate: () => new Date() } }) }
    ]));
    expect(runtime.calls.notifications).toEqual([]);

    listener.snapshotHandlers[0](runtime.orderChangesSnapshot([
      { type: 'added', doc: runtime.snapshotDoc('o-2', { createdAt: { toDate: () => new Date() } }) }
    ]));
    expect(runtime.calls.notifications.length).toBe(1);
  });

  it('surfaces a truncation notice when the products realtime window saturates', () => {
    const runtime = createRuntime({ productsSnapshotSize: 500 });
    runtime.window.setupRealTimeListeners();
    runtime.listeners.products.snapshotHandlers[0](runtime.productsSnapshot([
      runtime.snapshotDoc('p-1', { createdAt: { toDate: () => new Date() } })
    ]));
    const notice = runtime.noticeParent.children.find((child) => child.id === 'products-truncation-notice');
    expect(notice).toBeTruthy();
    expect(notice.textContent).toContain('500');
    expect(notice.textContent).toContain('más recientes');
    expect(notice.attrs.role).toBe('status');

    // Below the limit no notice is created.
    const runtimeSmall = createRuntime({ productsSnapshotSize: 499 });
    runtimeSmall.window.setupRealTimeListeners();
    runtimeSmall.listeners.products.snapshotHandlers[0](runtimeSmall.productsSnapshot([
      runtimeSmall.snapshotDoc('p-1', { createdAt: { toDate: () => new Date() } })
    ]));
    expect(runtimeSmall.noticeParent.children.length).toBe(0);
  });
});
