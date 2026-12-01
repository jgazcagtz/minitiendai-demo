import { FieldValue } from 'firebase-admin/firestore';
import { mutateOwnerOrder } from '../../../api/lib/order-inventory.js';
import { collectStoreReport } from '../../../api/lib/store-report.js';
import { getPublicationReadiness, publishStore } from '../../../api/stores/publish.js';
import { confirmStoreFacts } from '../../../api/stores/review.js';
import { E2E_ORIGIN } from '../helpers/origin.js';

const LOCAL_ORIGIN = E2E_ORIGIN;

function installFirebaseFixture(options = {}) {
  localStorage.setItem('minitiendai_tutorial_seen', 'true');
  localStorage.setItem('minitiendai_tutorial_dismissed', 'true');
  // App-focused scenarios start after a necessary-only choice. Consent UI
  // scenarios can opt into a fresh prompt and retain their actual choice flow.
  if (options.showConsentBanner !== true && localStorage.getItem('minitiendai_cookies_accepted') === null) {
    localStorage.setItem('minitiendai_cookies_accepted', 'false');
  }

  const timestamp = value => ({
    toDate: () => new Date(value),
    toMillis: () => new Date(value).getTime()
  });
  let serverTimestampSequence = 0;
  const serverTimestamp = () => {
    const value = new Date(Date.parse('2025-01-02T00:00:00.000Z') + serverTimestampSequence).toISOString();
    serverTimestampSequence += 1;
    return timestamp(value);
  };
  const deletedField = Object.freeze({ __syntheticDelete: true });
  const state = {
    writes: [],
    addDelayMs: 80,
    failNextOrderQueryGet: 0,
    records: {
      users: new Map([[
        'qa-user',
        {
          uid: 'qa-user',
          email: 'qa@example.test',
          subscriptionStatus: 'free',
          storesCreated: 1,
          storeCount: 1,
          aiFeatureUsed: false,
          aiGenerationCount: 0,
          isSuperAdmin: false
        }
      ]]),
      stores: new Map([[
        'store-1',
        {
          userId: 'qa-user',
          ownerId: 'qa-user',
          name: 'Negocio sintético',
          description: 'Fixture local sin red',
          email: 'qa@example.test',
          phone: '+525500000000',
          address: 'Ciudad de México',
          industry: 'Comercio',
          storeType: 'store',
          theme: 'red',
          designPreset: '',
          lifecycleStatus: 'active',
          active: true,
          // W3: the domain center (and any premium-gated surface) exercises the
          // premium path by default; specs that need a free store override it.
          ...(options.premiumStore === false ? {} : {
            plan: 'premium',
            premiumUntil: timestamp('2030-01-01T00:00:00.000Z'),
            premiumSource: 'pilot'
          }),
          publicationStatus: options.publishedStore === true ? 'published' : 'draft',
          published: options.publishedStore === true,
          deployed: options.publishedStore === true,
          views: 0,
          createdAt: timestamp('2025-01-01T00:00:00.000Z'),
          updatedAt: timestamp('2025-01-01T00:00:00.000Z')
        }
      ]]),
      categories: new Map([[
        'category-1',
        {
          storeId: 'store-1',
          userId: 'qa-user',
          name: 'General',
          description: 'Categoría de prueba',
          createdAt: timestamp('2025-01-01T00:00:00.000Z')
        }
      ]]),
      products: options.seedProduct ? new Map([[
        'product-1',
        {
          storeId: 'store-1',
          userId: 'qa-user',
          ownerId: 'qa-user',
          categoryId: 'category-1',
          categoryName: 'General',
          name: 'Producto sintético',
          description: 'Producto disponible para pedidos locales',
          price: 125,
          available: true,
          createdAt: timestamp('2025-01-01T00:00:00.000Z'),
          updatedAt: timestamp('2025-01-01T00:00:00.000Z')
        }
      ]]) : new Map(),
      orders: new Map()
    }
  };

  if (options.emptyStores) {
    state.records.stores.clear(); state.records.categories.clear(); state.records.products.clear();
    state.records.users.get('qa-user').storeCount = 0;
    state.records.users.get('qa-user').storesCreated = 0;
  }

  const collectionRecords = path => {
    if (!state.records[path]) state.records[path] = new Map();
    return state.records[path];
  };
  const cloneData = data => ({ ...data });

  class FakeDocumentReference {
    constructor(path, id) {
      this.path = path;
      this.id = id;
    }

    get fullPath() {
      return `${this.path}/${this.id}`;
    }

    collection(name) {
      return new FakeQuery(`${this.fullPath}/${name}`);
    }

    async get() {
      return makeDocumentSnapshot(this.path, this.id, collectionRecords(this.path).get(this.id));
    }

    async set(data, options = {}) {
      if (this.path === 'products' || this.path === 'categories') {
        await new Promise(resolve => setTimeout(resolve, state.addDelayMs));
      }
      const records = collectionRecords(this.path);
      const previous = records.get(this.id) || {};
      records.set(this.id, options.merge ? { ...previous, ...data } : cloneData(data));
      recordWrite('set', this.path, this.id, data);
    }

    async update(data) {
      const records = collectionRecords(this.path);
      const previous = records.get(this.id) || {};
      const next = { ...previous };
      Object.entries(data).forEach(([key, value]) => {
        if (value === deletedField || value?.__syntheticDelete) delete next[key];
        else next[key] = value;
      });
      records.set(this.id, next);
      recordWrite('update', this.path, this.id, data);
    }

    async delete() {
      collectionRecords(this.path).delete(this.id);
      recordWrite('delete', this.path, this.id, null);
    }

    onSnapshot(onValue) {
      const timer = setTimeout(() => {
        void this.get().then(onValue);
      }, 0);
      return () => clearTimeout(timer);
    }
  }

  function makeDocumentSnapshot(path, id, data) {
    return {
      id,
      ref: new FakeDocumentReference(path, id),
      exists: data !== undefined,
      data: () => data === undefined ? undefined : cloneData(data),
      get: field => data?.[field]
    };
  }

  function makeQuerySnapshot(path, entries) {
    const docs = entries.map(([id, data]) => makeDocumentSnapshot(path, id, data));
    return {
      docs,
      empty: docs.length === 0,
      size: docs.length,
      forEach: callback => docs.forEach(callback),
      docChanges: () => docs.map(doc => ({ type: 'added', doc }))
    };
  }

  function recordWrite(operation, collection, id, data) {
    state.writes.push({
      operation,
      collection,
      id,
      data: data && { ...data },
      at: Date.now()
    });
  }

  class FakeQuery {
    constructor(path, filters = [], limitCount = null) {
      this.path = path;
      this.filters = filters;
      this.limitCount = limitCount;
    }

    doc(id = `doc-${collectionRecords(this.path).size + 1}`) {
      return new FakeDocumentReference(this.path, id);
    }

    where(field, operation, value) {
      return new FakeQuery(this.path, [...this.filters, { field, operation, value }], this.limitCount);
    }

    orderBy() {
      return this;
    }

    limit(count) {
      return new FakeQuery(this.path, this.filters, count);
    }

    startAfter() {
      return this;
    }

    matchingEntries() {
      let entries = [...collectionRecords(this.path).entries()];
      for (const { field, operation, value } of this.filters) {
        entries = entries.filter(([, data]) => {
          if (operation === '==') return data?.[field] === value;
          if (operation === 'in') return Array.isArray(value) && value.includes(data?.[field]);
          if (operation === 'array-contains') return Array.isArray(data?.[field]) && data[field].includes(value);
          return true;
        });
      }
      return this.limitCount === null ? entries : entries.slice(0, this.limitCount);
    }

    async get() {
      if (this.path === 'orders' && state.failNextOrderQueryGet > 0) {
        state.failNextOrderQueryGet -= 1;
        const error = new Error('Synthetic post-save order reconciliation failure');
        error.code = 'unavailable';
        throw error;
      }
      return makeQuerySnapshot(this.path, this.matchingEntries());
    }

    onSnapshot(onValue) {
      const timer = setTimeout(() => {
        onValue(makeQuerySnapshot(this.path, this.matchingEntries()));
      }, 0);
      return () => clearTimeout(timer);
    }

    async add(data) {
      const id = `${this.path.replace(/\W/g, '-')}-${collectionRecords(this.path).size + 1}`;
      await new Promise(resolve => setTimeout(resolve, state.addDelayMs));
      collectionRecords(this.path).set(id, cloneData(data));
      recordWrite('add', this.path, id, data);
      return new FakeDocumentReference(this.path, id);
    }
  }

  const db = {
    settings() {},
    enablePersistence: () => Promise.resolve(),
    collection: path => new FakeQuery(path),
    batch: () => {
      const operations = [];
      return {
        set: (ref, data) => operations.push(() => ref.set(data)),
        update: (ref, data) => operations.push(() => ref.update(data)),
        delete: ref => operations.push(() => ref.delete()),
        commit: async () => {
          for (const operation of operations) await operation();
        }
      };
    },
    runTransaction: async callback => {
      const operations = [];
      const result = await callback({
        get: ref => ref.get(),
        getAll: (...refs) => Promise.all(refs.map(ref => ref.get())),
        set: (ref, data, options) => operations.push(() => ref.set(data, options)),
        update: (ref, data) => operations.push(() => ref.update(data)),
        delete: ref => operations.push(() => ref.delete())
      });
      for (const operation of operations) await operation();
      return result;
    }
  };

  const user = {
    uid: 'qa-user',
    email: 'qa@example.test',
    displayName: 'QA User',
    emailVerified: true,
    getIdToken: async () => 'synthetic-token',
    getIdTokenResult: async () => ({ claims: { admin: false } }),
    reload: async () => {},
    sendEmailVerification: async () => {},
    updateProfile: async () => {}
  };
  const auth = {
    currentUser: user,
    getRedirectResult: async () => ({ user: null }),
    onAuthStateChanged(callback) {
      const timer = setTimeout(() => callback(user), 0);
      return () => clearTimeout(timer);
    },
    signOut: async () => {},
    setPersistence: async () => {},
    signInWithEmailAndPassword: async () => ({ user }),
    createUserWithEmailAndPassword: async () => ({ user }),
    sendPasswordResetEmail: async () => {},
    signInWithPopup: async () => ({ user })
  };
  // Match the compat SDK's cold start: the namespace is available before
  // firebase.js creates the default app at DOMContentLoaded.
  const firebaseApps = [];
  state.firebaseCallsBeforeInitialization = [];
  function requireFirebaseApp(service) {
    if (firebaseApps.length > 0) return;
    state.firebaseCallsBeforeInitialization.push(service);
    throw new Error(`Firebase: No Firebase App '[DEFAULT]' has been created (${service}).`);
  }
  const authFactory = () => {
    requireFirebaseApp('auth');
    return auth;
  };
  authFactory.GoogleAuthProvider = class GoogleAuthProvider {};
  authFactory.Auth = { Persistence: { LOCAL: 'local' } };

  const storageReference = {
    child: () => storageReference,
    put: async () => ({ ref: storageReference }),
    getDownloadURL: async () => 'https://fixture.invalid/image.webp',
    delete: async () => {}
  };
  const storage = { ref: () => storageReference };
  const firestoreFactory = () => {
    requireFirebaseApp('firestore');
    return db;
  };
  firestoreFactory.FieldValue = {
    serverTimestamp,
    delete: () => deletedField,
    increment: amount => ({ __syntheticIncrement: amount })
  };
  firestoreFactory.CACHE_SIZE_UNLIMITED = -1;
  const storageFactory = () => {
    requireFirebaseApp('storage');
    return storage;
  };

  window.firebase = {
    apps: firebaseApps,
    initializeApp: () => {
      const app = { name: '[DEFAULT]' };
      firebaseApps.push(app);
      return app;
    },
    auth: authFactory,
    firestore: firestoreFactory,
    storage: storageFactory
  };
  window.__syntheticDashboard = state;
}

// Browser fixtures exercise the same server behavior against an isolated map.
// Transaction races are verified separately with the real Firestore emulator.
function fixtureValue(value) {
  if (value?.isEqual && value.isEqual(FieldValue.serverTimestamp())) return { __fixtureTimestamp: true };
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(fixtureValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fixtureValue(item)]));
  return value;
}
function createFixtureServerDb(page) {
  let queue = Promise.resolve();
  function doc(path) {
    return { path, id: path.split('/').at(-1), collection: name => query(`${path}/${name}`),
      async get() {
        const data = await page.evaluate(path => {
          const parts = path.split('/'); const id = parts.pop();
          const value = window.__syntheticDashboard.records[parts.join('/')]?.get(id);
          function serialize(item) {
            if (item?.toDate) return item.toDate().toISOString();
            if (Array.isArray(item)) return item.map(serialize);
            if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, serialize(value)]));
            return item;
          }
          return value === undefined ? null : serialize(value);
        }, path);
        return { id: this.id, ref: this, exists: data !== null, data: () => data };
      } };
  }
  function query(path, filters = [], max = null, orderField = null, direction = 'asc', cursor = null) {
    return { path, doc: id => doc(`${path}/${id}`), select() { return this; },
      where: (field, op, value) => query(path, [...filters, [typeof field === 'string' ? field : '__name__', op, fixtureValue(value)]], max, orderField, direction, cursor),
      orderBy: (field, dir) => query(path, filters, max, field, dir, cursor),
      limit: count => query(path, filters, count, orderField, direction, cursor),
      startAfter: snap => query(path, filters, max, orderField, direction, snap.id),
      count() { const q = this; return { get: async () => { const snap = await q.get(); return { data: () => ({ count: snap.size }) }; } }; },
      async get() {
        const rows = await page.evaluate(({ path, filters, max, orderField, direction, cursor }) => {
          const serialize = value => value?.toDate ? value.toDate().toISOString() : Array.isArray(value) ? value.map(serialize)
            : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, value]) => [key, serialize(value)])) : value;
          let entries = [...(window.__syntheticDashboard.records[path] || new Map())].map(([id, data]) => ({ id, ...serialize(data) }));
          entries = entries.filter(row => filters.every(([field, op, value]) => {
            const actual = field === '__name__' ? row.id : row[field];
            return op === '==' ? actual === value : op === '>=' ? actual >= value : op === '<=' ? actual <= value : op === '<' ? actual < value : false;
          }));
          if (orderField) entries.sort((a, b) => String(a[orderField]).localeCompare(String(b[orderField])) * (direction === 'desc' ? -1 : 1) || a.id.localeCompare(b.id));
          if (cursor) entries = entries.slice(entries.findIndex(row => row.id === cursor) + 1);
          return max === null ? entries : entries.slice(0, max);
        }, { path, filters, max, orderField, direction, cursor });
        const docs = rows.map(({ id, ...data }) => ({ id, ref: doc(`${path}/${id}`), exists: true, data: () => data }));
        return { docs, size: docs.length, empty: docs.length === 0 };
      } };
  }
  return { collection: path => query(path),
    async runTransaction(callback) {
      const execute = async () => {
        const writes = [];
        const result = await callback({ get: ref => ref.get(),
          getAll: (...refs) => Promise.all(refs.map(ref => ref.get())),
          set: (ref, data) => writes.push({ operation: 'set', path: ref.path, data: fixtureValue(data) }),
          update: (ref, data) => writes.push({ operation: 'update', path: ref.path, data: fixtureValue(data) }),
          delete: ref => writes.push({ operation: 'delete', path: ref.path }) });
        await page.evaluate(writes => {
          const state = window.__syntheticDashboard;
          const hydrate = value => {
            if (value?.__fixtureTimestamp) { const time = new Date().toISOString(); return { toDate: () => new Date(time), toMillis: () => Date.parse(time) }; }
            if (Array.isArray(value)) return value.map(hydrate);
            return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, value]) => [key, hydrate(value)])) : value;
          };
          const applyDotted = (target, key, value) => {
            if (!key.includes('.')) { target[key] = value; return; }
            const [head, ...rest] = key.split('.');
            target[head] = { ...(target[head] && typeof target[head] === 'object' ? target[head] : {}) };
            applyDotted(target[head], rest.join('.'), value);
          };
          for (const write of writes) {
            const parts = write.path.split('/'); const id = parts.pop(); const path = parts.join('/');
            const records = state.records[path] || (state.records[path] = new Map());
            const data = hydrate(write.data);
            if (write.operation === 'delete') records.delete(id);
            else {
              // Firestore update() writes dotted paths as nested fields.
              const next = write.operation === 'update' ? { ...records.get(id) } : {};
              Object.entries(data).forEach(([key, value]) => applyDotted(next, key, value));
              records.set(id, next);
            }
            state.writes.push({ operation: write.operation, collection: path, id, data, at: Date.now() });
          }
        }, writes);
        return result;
      };
      const result = queue.then(execute); queue = result.catch(() => {}); return result;
    } };
}

export async function installSyntheticDashboard(page, options = {}) {
  let domainState = null;
  const fixtureDb = createFixtureServerDb(page);
  const telemetry = {
    storeCreateRequests: [],
    storeCreateRecords: new Map(),
    domainRequests: [],
    dashboardAssistantRequests: []
  };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === LOCAL_ORIGIN) {
      if (['/api/orders/mutate', '/api/stores/report', '/api/stores/publish'].includes(url.pathname)) {
        try {
          const user = { uid: 'qa-user' };
          let result;
          if (url.pathname === '/api/stores/report') result = { report: await collectStoreReport(fixtureDb, user, Object.fromEntries(url.searchParams)) };
          else if (url.pathname === '/api/stores/publish' && route.request().method() === 'GET') {
            result = await getPublicationReadiness(fixtureDb, user, url.searchParams.get('storeId'));
          }
          else {
            const payload = route.request().postDataJSON();
            if (url.pathname === '/api/orders/mutate') {
              await new Promise(resolve => setTimeout(resolve, options.orderMutationDelayMs ?? 80));
              result = await mutateOwnerOrder(fixtureDb, user, payload);
            } else result = await publishStore(fixtureDb, user, payload.storeId, payload.published);
          }
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...result }) });
        } catch (error) {
          await route.fulfill({ status: error.status || 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: error.code || 'fixture_server_failed', message: error.message } }) });
        }
        return;
      }

      // Settings saves are server-mediated since aec686f (the P0 rules
      // hotfix): the dashboard POSTs { storeId, settings } instead of
      // writing Firestore. Apply the payload through the fixture transaction
      // so specs keep observing real `records.stores` writes (2026-11-16 —
      // this missing mock 503'd every settings save and broke persona
      // persistence checks).
      if (url.pathname === '/api/stores/settings' && route.request().method() === 'POST') {
        try {
          const payload = route.request().postDataJSON() || {};
          const storeId = String(payload.storeId || '');
          if (storeId) {
            await fixtureDb.runTransaction(transaction => {
              transaction.update(fixtureDb.collection('stores').doc(storeId), payload.settings || {});
            });
          }
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
        } catch (error) {
          await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'fixture_settings_failed', message: error.message } }) });
        }
        return;
      }

      if (url.pathname === '/api/stores/create' && options.storeCreateApi) {
        const payload = route.request().postDataJSON();
        const idempotencyKey = String(payload?.idempotencyKey || '');
        telemetry.storeCreateRequests.push(payload);
        let record = telemetry.storeCreateRecords.get(idempotencyKey);
        if (!record) {
          record = {
            storeId: `store-api-${telemetry.storeCreateRecords.size + 1}`,
            idempotencyKey,
            payload
          };
          telemetry.storeCreateRecords.set(idempotencyKey, record);
        }
        await page.evaluate(({ storeId, payload }) => {
          const state = window.__syntheticDashboard;
          if (state.records.stores.has(storeId)) return;
          const timestamp = window.firebase.firestore.FieldValue.serverTimestamp();
          state.records.stores.set(storeId, { ...(payload.store || {}), userId: 'qa-user', ownerId: 'qa-user',
            storeType: payload.store?.storeType || 'store', creationSource: payload.source || 'manual',
            lifecycleStatus: 'active', milestoneSchemaVersion: 1, firstPublicationStatus: 'not_yet_published',
            publicationStatus: 'draft', published: false, deployed: false, views: 0,
            // Mirrors the server-side creation contract in api/stores/create:
            // AI creations carry the server-owned review state that blocks
            // publication until the merchant confirms the suggested facts.
            ...(payload.source === 'ai' ? { aiReview: {
              required: true,
              reasons: Array.isArray(payload.store?.review?.reasons) ? payload.store.review.reasons : ['ai_catalog'],
              catalogIllustrative: true,
              factsConfirmed: false,
              confirmedAt: null,
              setAt: new Date().toISOString()
            } } : {}),
            createdAt: timestamp, updatedAt: timestamp });
          const categories = new Map();
          (payload.categories || []).forEach((category, index) => {
            const id = `${storeId}-category-${index + 1}`;
            categories.set(category.clientId || category.id || category.name, id);
            state.records.categories.set(id, { ...category, storeId, userId: 'qa-user', ownerId: 'qa-user', createdAt: timestamp });
          });
          (payload.products || []).forEach((product, index) => {
            const id = `${storeId}-product-${index + 1}`;
            state.records.products.set(id, { ...product, storeId, userId: 'qa-user', ownerId: 'qa-user',
              categoryId: categories.get(product.categoryId || product.categoryClientId) || product.categoryId || '', createdAt: timestamp });
          });
          const user = state.records.users.get('qa-user');
          if (user) { user.storeCount = state.records.stores.size; user.storesCreated = (user.storesCreated || 0) + 1; }
        }, { storeId: record.storeId, payload });
        await new Promise(resolve => setTimeout(resolve, options.storeCreateDelayMs ?? 80));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, storeId: record.storeId })
        });
        return;
      }
      if (url.pathname === '/api/stores/review' && options.storeReviewApi) {
        try {
          const payload = route.request().postDataJSON();
          const result = await confirmStoreFacts(fixtureDb, { uid: 'qa-user' }, String(payload?.storeId || ''));
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...result }) });
        } catch (error) {
          await route.fulfill({ status: error.status || 500, contentType: 'application/json',
            body: JSON.stringify({ ok: false, error: { code: error.code || 'fixture_review_failed', message: error.message } }) });
        }
        return;
      }
      if (url.pathname === '/api/ai-products' && options.productAiData) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, success: true, data: options.productAiData })
        });
        return;
      }
      if (options.customDomainApi && url.pathname === '/api/domains/status') {
        telemetry.domainRequests.push({ method: route.request().method(), pathname: url.pathname });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, domain: domainState })
        });
        return;
      }
      if (options.customDomainApi && url.pathname === '/api/domains/connect') {
        const method = route.request().method();
        const payload = route.request().postDataJSON();
        telemetry.domainRequests.push({ method, pathname: url.pathname, payload });
        if (method === 'DELETE') {
          domainState = { ...domainState, status: 'disconnected', records: [] };
        } else {
          domainState = {
            storeId: payload.storeId,
            hostname: payload.hostname,
            includeWww: payload.includeWww,
            status: 'ownership_required',
            records: [
              {
                type: 'TXT',
                name: '_minitienda-verification',
                value: 'minitienda-verification=fixture-proof',
                purpose: 'ownership'
              },
              { type: 'A', name: '@', value: '76.76.21.21', purpose: 'routing' }
            ]
          };
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, domain: domainState })
        });
        return;
      }
      if (options.dashboardAssistant && url.pathname === '/api/dashboard-assistant') {
        const payload = route.request().postDataJSON();
        telemetry.dashboardAssistantRequests.push({
          payload,
          authorization: route.request().headers().authorization,
          requestedWith: route.request().headers()['x-requested-with']
        });
        if (options.dashboardAssistantStatus) {
          await route.fulfill({
            status: options.dashboardAssistantStatus,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: options.dashboardAssistantStatus === 429 ? 'rate_limit_exceeded' : 'assistant_unavailable' } })
          });
          return;
        }
        const sources = [{ id: 'publishing-and-domains', title: 'Publicar y conectar un dominio', url: '/kb.html#help-publishing-and-domains' }];
        const actions = [{ id: 'navigate-deploy', type: 'navigate', target: 'deploy', label: 'Publicar' }];
        const answer = options.dashboardAssistantAnswer || 'Publica tu tienda primero. Después conecta el dominio y agrega únicamente los registros DNS mostrados. <img src=x onerror=alert(1)>';
        const body = options.dashboardAssistantFallback
          ? [
              `event: meta\ndata: ${JSON.stringify({ requestId: 'fixture-request', sources, actions })}\n`,
              `event: fallback\ndata: ${JSON.stringify({ answer, degraded: true, code: 'provider_unavailable' })}\n`,
              `event: done\ndata: ${JSON.stringify({ degraded: true })}\n`
            ].join('\n')
          : [
              `event: meta\ndata: ${JSON.stringify({ requestId: 'fixture-request', sources, actions })}\n`,
              `event: delta\ndata: ${JSON.stringify({ text: answer.slice(0, Math.ceil(answer.length / 2)) })}\n`,
              `event: delta\ndata: ${JSON.stringify({ text: answer.slice(Math.ceil(answer.length / 2)) })}\n`,
              `event: done\ndata: ${JSON.stringify({ degraded: false })}\n`
            ].join('\n');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          headers: { 'Cache-Control': 'private, no-store' },
          body
        });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        // Premium sprint APIs (W0/W10/W12/W14/W15): mocks so the Premium
        // section, campaign card, agent and WhatsApp cards work offline.
        if (options.premiumApis && url.pathname === '/api/agent-link') {
          if (options.premiumStore === false) {
            await route.fulfill({ status: 403, contentType: 'application/json',
              body: JSON.stringify({ ok: false, error: { code: 'premium_required', message: 'Premium' } }) });
          } else {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, url: 'https://t.me/MiniTiendAIFixtureBot?start=st-store-1', active: true }) });
          }
          return;
        }
        if (options.premiumApis && url.pathname === '/api/twilio-verify') {
          await route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ ok: true, connected: options.twilioConnected === true,
              webhookUrl: 'https://minitiendai.com/api/twilio-webhook' }) });
          return;
        }
        if (options.premiumApis && url.pathname === '/api/stores/seo-post') {
          await route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ ok: true, posts: [], monthKey: '2026-11' }) });
          return;
        }
        if (options.premiumApis && url.pathname === '/api/marketing-campaign') {
          const payload = route.request().postDataJSON() || {};
          if (options.premiumStore === false) {
            await route.fulfill({ status: 403, contentType: 'application/json',
              body: JSON.stringify({ ok: false, error: { code: 'premium_required', message: 'Premium' } }) });
          } else if (payload.action === 'preview') {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, audienceCount: 3, totalOptIns: 3, cap: { allowed: true, retryAfterMs: 0 }, dailyRunHourUtc: 14, maxScheduleDays: 60, maxScheduled: 3 }) });
          } else if (payload.action === 'list') {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, campaigns: [], cap: { allowed: true, retryAfterMs: 0 } }) });
          } else if (payload.action === 'send') {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, status: 'sent', sent: 3, failed: 0, skipped: 0, recipients: 3 }) });
          }
          return;
        }
        if (options.premiumApis && url.pathname === '/api/premium/checkout') {
          if (options.premiumStore === false) {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, url: 'https://checkout.stripe.com/c/pay_fixture_test' }) });
          } else {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, alreadyPremium: true }) });
          }
          return;
        }
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'synthetic_no_network' })
        });
        return;
      }
      await route.continue();
      return;
    }
    if (options.landingAuthRuntime === true && url.hostname === 'www.gstatic.com'
      && /^\/firebasejs\/10\.14\.1\/firebase-(app|auth|firestore)-compat\.js$/.test(url.pathname)) {
      // The SDK is already supplied by installFirebaseFixture. Let the real
      // landing lazy-loader complete before it runs local Firebase/Auth setup.
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* Synthetic Firebase SDK is installed before page scripts. */' });
      return;
    }
    if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/qrcode/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: `window.QRCode={toCanvas:function(value,options,callback){
          var canvas=document.createElement('canvas');
          canvas.width=options.width||280;canvas.height=options.height||280;
          callback(null,canvas);
        }};`
      });
      return;
    }
    if (options.premiumApis && url.hostname === 'checkout.stripe.com') {
      // The dashboard redirects to Stripe Checkout; serve a stub page so the
      // navigation succeeds offline.
      await route.fulfill({ status: 200, contentType: 'text/html',
        body: '<!DOCTYPE html><html><head><title>Stripe Checkout (fixture)</title></head><body></body></html>' });
      return;
    }
    await route.abort('blockedbyclient');
  });
  await page.addInitScript(installFirebaseFixture, {
    emptyStores: options.emptyStores === true,
    seedProduct: options.seedProduct === true,
    publishedStore: options.publishedStore === true,
    showConsentBanner: options.showConsentBanner === true,
    // Forwarded: without this, a "free store" spec silently ran against the
    // default premium store (the in-page builder already honors the flag).
    premiumStore: options.premiumStore !== false
  });
  if (options.customDomainApi) {
    // The domain center is flag-gated in production; e2e opts it in.
    await page.addInitScript(() => {
      window.__MINITIENDA_FEATURE_FLAGS__ = { ...(window.__MINITIENDA_FEATURE_FLAGS__ || {}), customDomains: true };
    });
  }
  return telemetry;
}

export async function openSyntheticDashboard(page) {
  await page.goto('/dashboard.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => (
    window.currentStore?.id === 'store-1' &&
    typeof window.requestCloseDashboardModal === 'function' &&
    document.getElementById('initial-loading')?.style.display === 'none'
  ));
}

export async function expectGeneratedDashboardBundle(page, expect) {
  const bundleContract = await page.evaluate(() => ({
    generatedBundles: Array.from(document.scripts)
      .map(script => new URL(script.src, document.baseURI).pathname)
      .filter(pathname => /^\/assets\/build\/dashboard-scripts-\d+-[a-f0-9]{10}\.js$/.test(pathname)),
    rawDashboardScript: Array.from(document.scripts)
      .some(script => new URL(script.src, document.baseURI).pathname === '/js/dashboard.js')
  }));
  expect(bundleContract.generatedBundles.length).toBeGreaterThan(0);
  expect(bundleContract.rawDashboardScript).toBe(false);
}
