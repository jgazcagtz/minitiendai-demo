import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translationFingerprint, translationSource, validateTranslationCopy } from '../api/lib/store-translations.js';
import { sanitizeStorefrontStore } from '../api/lib/storefront-dto.js';
import { renderStoreSeo } from '../api/lib/seo-content.js';

const mocks = vi.hoisted(() => ({ db: null, callChat: vi.fn(), uid: 'owner' }));
vi.mock('../api/lib/auth-middleware.js', () => ({
  handleCors: () => false, checkCsrf: () => true, getRequestId: () => 'test',
  verifyAuth: async () => ({ uid: mocks.uid }), checkRateLimit: async () => true,
  checkAiContentSafety: () => ({ safe: true }), sanitizePrompt: value => value,
  getFirestoreDb: () => mocks.db,
  FieldValue: { serverTimestamp: () => 'timestamp', arrayUnion: value => ({ union: value }) },
  sendError: (res, data) => { res.status = data.status; res.body = data; },
  sendOk: (res, data) => { res.status = 200; res.body = data; }
}));
vi.mock('../api/lib/ai-providers.js', () => ({ callChat: (...args) => mocks.callChat(...args), extractJson: JSON.parse }));
const { default: handler } = await import('../api/stores/translate.js');

function database(productCount = 60, categoryCount = 30) {
  const values = new Map([['stores/store', { userId: 'owner', defaultLocale: 'es', enabledLocales: ['es'], name: 'Tienda', description: 'Mi tienda', seo: { title: 'Título antiguo', description: 'Descripción antigua' } }]]);
  for (let i = 0; i < productCount; i++) values.set(`products/p${String(i).padStart(3, '0')}`, { storeId: 'store', name: `Producto ${i}`, description: `Descripción ${i}`, price: 17.5, stock: 12 });
  for (let i = 0; i < categoryCount; i++) values.set(`categories/c${String(i).padStart(3, '0')}`, { storeId: 'store', name: `Categoría ${i}`, description: 'Descripción' });
  function update(path, patch) {
    const value = values.get(path);
    for (const [key, data] of Object.entries(patch)) {
      const parts = key.split('.');
      const last = parts.pop();
      let target = value;
      parts.forEach(part => { target[part] ||= {}; target = target[part]; });
      target[last] = data?.union ? [...new Set([...(target[last] || []), data.union])] : structuredClone(data);
    }
  }
  function ref(path) {
    return { path, id: path.split('/')[1], get: async () => snapshot(path), update: async patch => update(path, patch) };
  }
  function snapshot(path) {
    return { id: path.split('/')[1], ref: ref(path), exists: values.has(path), data: () => structuredClone(values.get(path)) };
  }
  return {
    values,
    collection(name) {
      const query = { filters: [], count: Infinity, cursor: '',
        doc: id => ref(`${name}/${id}`),
        where(field, op, value) { this.filters.push([field, value]); return this; },
        orderBy() { return this; }, limit(count) { this.count = count; return this; },
        startAfter(doc) { this.cursor = doc.id; return this; },
        async get() {
          const docs = [...values.entries()].filter(([key, value]) => key.startsWith(`${name}/`) && key.split('/')[1] > this.cursor && this.filters.every(([field, wanted]) => value[field] === wanted))
            .sort(([a], [b]) => a.localeCompare(b)).slice(0, this.count).map(([path]) => snapshot(path));
          return { docs };
        }
      };
      return query;
    },
    async runTransaction(callback) {
      const writes = [];
      await callback({ get: item => item.get(), getAll: async (...refs) => refs.map(item => snapshot(item.path)), update: (item, patch) => writes.push([item.path, patch]) });
      writes.forEach(([path, patch]) => update(path, patch));
    }
  };
}

function translated(value) {
  if (typeof value === 'string') return value ? `Translated ${value}` : '';
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, translated(item)]));
}
async function call(action = 'translate', extra = {}) {
  const res = {};
  await handler({ method: 'POST', body: { storeId: 'store', targetLocale: 'pt', action, ...extra } }, res);
  return res;
}

beforeEach(() => {
  mocks.db = database(); mocks.uid = 'owner'; mocks.callChat.mockReset();
  mocks.callChat.mockImplementation(async ({ messages }) => ({ content: JSON.stringify({ items: JSON.parse(messages[1].content).map(item => ({ key: item.key, copy: translated(item.copy) })) }) }));
});

describe('catalog translation drafts', () => {
  it('resumes bounded batches across 60 products and 30 categories, then enables only reviewed complete content', async () => {
    expect((await call('status')).body).toMatchObject({ total: 91, completed: 0, remaining: 91, enabled: false });
    for (const count of [25, 50, 75, 91]) {
      const result = await call();
      expect(result.status).toBe(200);
      expect(result.body.completed).toBe(count);
      expect(JSON.parse(mocks.callChat.mock.calls.at(-1)[0].messages[1].content).length).toBeLessThanOrEqual(25);
      expect(mocks.db.values.get('stores/store').enabledLocales).toEqual(['es']);
      expect(mocks.db.values.get('products/p000').translations).toBeUndefined();
    }
    expect((await call('activate')).status).toBe(409);
    const status = await call('status');
    expect(status.body.review).toHaveLength(25);
    expect(status.body.nextReviewOffset).toBe(25);
    expect((await call('activate', { reviewed: true, reviewHash: status.body.reviewHash })).status).toBe(200);
    for (const [path, value] of mocks.db.values) {
      expect(value.translations.pt.name).toBeTruthy();
      if (path.startsWith('products/')) expect(value).toMatchObject({ price: 17.5, stock: 12 });
    }
    expect(mocks.db.values.get('stores/store')).toMatchObject({ enabledLocales: ['es', 'pt'], translations: { pt: { seo: { metaTitle: 'Translated Título antiguo', metaDescription: 'Translated Descripción antigua' } } } });
    // Publication is validated server-side and intentionally absent from the
    // public DTO; provide that server context when checking localized SEO.
    const publicStore = { ...sanitizeStorefrontStore('store', mocks.db.values.get('stores/store')), publicationStatus: 'published' };
    const seo = renderStoreSeo({ storeId: 'store', storeData: publicStore, locale: 'pt' });
    expect(seo).toContain('<title>Translated Título antiguo</title>');
    expect(seo).toContain('name="description" content="Translated Descripción antigua"');
    expect(seo.replaceAll('&amp;', '&')).toContain('rel="canonical" href="https://minitiendai.com/tienda/store?lang=pt"');
  });

  it('retains completed entries on a partial answer and retries missing entries without publishing', async () => {
    mocks.db = database(2, 0);
    mocks.callChat.mockImplementationOnce(async ({ messages }) => ({ content: JSON.stringify({ items: JSON.parse(messages[1].content).slice(0, 2).map(item => ({ key: item.key, copy: translated(item.copy) })) }) }));
    expect((await call()).body).toMatchObject({ completed: 2, remaining: 1, failedCount: 1 });
    expect((await call()).body).toMatchObject({ completed: 3, remaining: 0 });
    expect(JSON.parse(mocks.callChat.mock.calls[1][0].messages[1].content)).toHaveLength(1);
  });

  it('rejects stale review and retranslates only changed text while stock changes do not invalidate copy', async () => {
    mocks.db = database(1, 0);
    await call();
    const reviewed = (await call('status')).body;
    const product = mocks.db.values.get('products/p000');
    product.stock = 4;
    expect((await call('status')).body.readyForReview).toBe(true);
    product.description = 'Nueva descripción';
    expect((await call('activate', { reviewed: true, reviewHash: reviewed.reviewHash })).status).toBe(409);
    expect((await call()).body.remaining).toBe(0);
    expect(JSON.parse(mocks.callChat.mock.calls.at(-1)[0].messages[1].content)).toHaveLength(1);
    expect((await call('activate', { reviewed: true, reviewHash: reviewed.reviewHash })).status).toBe(409);
  });

  it('checks ownership and rejects the source language before using the provider', async () => {
    mocks.uid = 'other';
    expect((await call()).status).toBe(403);
    mocks.uid = 'owner';
    expect((await call('translate', { targetLocale: 'es' })).status).toBe(400);
    expect(mocks.callChat).not.toHaveBeenCalled();
  });

  it('does not save stale provider output when source text changes while the request is in flight', async () => {
    mocks.db = database(1, 0);
    mocks.callChat.mockImplementationOnce(async ({ messages }) => {
      mocks.db.values.get('products/p000').description = 'Changed while waiting';
      return { content: JSON.stringify({ items: JSON.parse(messages[1].content).map(item => ({ key: item.key, copy: translated(item.copy) })) }) };
    });
    expect((await call()).body).toMatchObject({ completed: 1, remaining: 1, failedCount: 1 });
    expect(mocks.db.values.get('products/p000').pendingTranslations).toBeUndefined();
  });

  it('does not replace a completed draft with a late overlapping provider answer', async () => {
    mocks.db = database(1, 0);
    let finishFirst;
    let started;
    const waiting = new Promise(resolve => { started = resolve; });
    mocks.callChat.mockImplementationOnce(async ({ messages }) => {
      started();
      await new Promise(resolve => { finishFirst = resolve; });
      const items = JSON.parse(messages[1].content).map(item => ({ key: item.key, copy: translated(item.copy) }));
      return { content: JSON.stringify({ items }) };
    });
    const first = call();
    await waiting;
    await call();
    const reviewed = (await call('status')).body.reviewHash;
    finishFirst();
    expect((await first).body.productCount).toBe(0);
    expect((await call('status')).body.reviewHash).toBe(reviewed);
  });

  it('rechecks ownership and catalog membership after the provider returns', async () => {
    mocks.db = database(1, 0);
    mocks.callChat.mockImplementationOnce(async ({ messages }) => {
      mocks.db.values.get('products/p000').storeId = 'another-store';
      return { content: JSON.stringify({ items: JSON.parse(messages[1].content).map(item => ({ key: item.key, copy: translated(item.copy) })) }) };
    });
    expect((await call()).status).toBe(200);
    expect(mocks.db.values.get('products/p000').pendingTranslations).toBeUndefined();
    mocks.db = database(1, 0);
    mocks.callChat.mockImplementationOnce(async ({ messages }) => {
      mocks.db.values.get('stores/store').userId = 'another-owner';
      return { content: JSON.stringify({ items: JSON.parse(messages[1].content).map(item => ({ key: item.key, copy: translated(item.copy) })) }) };
    });
    expect((await call()).status).toBe(403);
    expect([...mocks.db.values.values()].every(data => !data.pendingTranslations)).toBe(true);
  });

  it('invalidates every draft and refuses in-flight output when the catalog source language changes', async () => {
    mocks.db = database(1, 0);
    await call();
    const reviewed = (await call('status')).body;
    mocks.db.values.get('stores/store').defaultLocale = 'en';
    expect((await call('status')).body).toMatchObject({ completed: 0, remaining: 2 });
    expect((await call('activate', { reviewed: true, reviewHash: reviewed.reviewHash })).status).toBe(409);
    mocks.callChat.mockImplementationOnce(async ({ messages }) => {
      mocks.db.values.get('stores/store').defaultLocale = 'es';
      return { content: JSON.stringify({ items: JSON.parse(messages[1].content).map(item => ({ key: item.key, copy: translated(item.copy) })) }) };
    });
    expect((await call()).body.code).toBe('translation_catalog_changed');
    expect(mocks.db.values.get('products/p000').pendingTranslations.pt.sourceLocale).toBe('es');
  });

  it('refuses to enable a catalog changed between review and the activation transaction', async () => {
    mocks.db = database(1, 0);
    await call();
    const reviewHash = (await call('status')).body.reviewHash;
    const originalTransaction = mocks.db.runTransaction;
    mocks.db.runTransaction = async callback => {
      mocks.db.values.set('products/new-item', { storeId: 'store', name: 'Added during activation', description: 'New', price: 10, stock: 7 });
      return originalTransaction(callback);
    };
    expect((await call('activate', { reviewed: true, reviewHash })).status).toBe(409);
    expect(mocks.db.values.get('stores/store').enabledLocales).toEqual(['es']);
    expect(mocks.db.values.get('products/p000').translations).toBeUndefined();
  });

  it('atomically replaces an already-enabled language and preserves active copy when the transaction fails', async () => {
    mocks.db = database(2, 0);
    for (const data of mocks.db.values.values()) data.translations = { pt: { name: 'Previously published', description: 'Previous description' } };
    mocks.db.values.get('stores/store').enabledLocales.push('pt');
    await call();
    const reviewHash = (await call('status')).body.reviewHash;
    const run = mocks.db.runTransaction;
    mocks.db.runTransaction = async callback => {
      // Firestore aborts every queued write on an error, even after validation.
      await callback({ get: item => item.get(), update() { throw new Error('Simulated commit failure'); } });
    };
    expect((await call('activate', { reviewed: true, reviewHash })).status).toBe(502);
    expect([...mocks.db.values.values()].every(data => data.translations.pt.name === 'Previously published')).toBe(true);
    mocks.db.runTransaction = run;
    expect((await call('activate', { reviewed: true, reviewHash })).status).toBe(200);
    expect([...mocks.db.values.values()].every(data => data.translations.pt.name.startsWith('Translated '))).toBe(true);
  });

  it('rejects activation over 400 entities before writing any published translation', async () => {
    mocks.db = database(400, 0);
    for (const [path, data] of mocks.db.values) {
      const kind = path.startsWith('stores/') ? 'store' : 'product';
      data.pendingTranslations = { pt: { sourceLocale: 'es', sourceHash: translationFingerprint(kind, data), copy: translated(translationSource(kind, data)) } };
    }
    const reviewHash = (await call('status')).body.reviewHash;
    expect((await call('activate', { reviewed: true, reviewHash })).body.code).toBe('translation_activation_too_large');
    expect([...mocks.db.values.values()].every(data => !data.translations)).toBe(true);
  });

  it('reads legacy SEO aliases but allows only actual populated copy fields in output', () => {
    const source = { name: 'Store', price: 20, stock: 1, seo: { title: 'Old', description: 'Old summary' } };
    expect(translationSource('store', source).seo).toEqual({ metaTitle: 'Old', metaDescription: 'Old summary' });
    expect(validateTranslationCopy('product', source, { name: 'Loja', price: 1, stock: 999, description: 'Invented' })).toEqual({ name: 'Loja' });
    expect(translationFingerprint('product', source)).toBe(translationFingerprint('product', { ...source, stock: 999 }));
    expect(() => validateTranslationCopy('product', source, {})).toThrow('name');
  });
});

describe('W4 free-tier translation quota (one extra published language; premium unlimited)', () => {
  it('a free store with one enabled extra language answers 403 premium_required for a second language', async () => {
    mocks.db = database(2, 1);
    mocks.db.values.get('stores/store').enabledLocales = ['es', 'pt'];
    const res = {};
    await handler({ method: 'POST', body: { storeId: 'store', targetLocale: 'en', action: 'translate' } }, res);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('premium_required');
  });

  it('re-translating the already-enabled extra language stays free', async () => {
    mocks.db = database(2, 1);
    mocks.db.values.get('stores/store').enabledLocales = ['es', 'pt'];
    const res = await call('translate', { targetLocale: 'pt' });
    // beforeEach seeds a complete callChat answer, so the batch completes.
    expect(res.status).toBe(200);
  });

  it('a premium store translates any es/en/pt target', async () => {
    mocks.db = database(2, 1);
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    Object.assign(mocks.db.values.get('stores/store'), { plan: 'premium', premiumUntil: future, enabledLocales: ['es', 'pt'] });
    const res = await call('translate', { targetLocale: 'en' });
    expect(res.status, `body=${JSON.stringify(res.body)}`).toBe(200);
  });

  it('status stays readable for free stores with an enabled language', async () => {
    mocks.db = database(2, 1);
    mocks.db.values.get('stores/store').enabledLocales = ['es', 'pt'];
    const res = await call('status', { targetLocale: 'en' });
    expect(res.status).toBe(200);
  });
});
