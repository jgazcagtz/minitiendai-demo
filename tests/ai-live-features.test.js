// Opt-in provider verification. Real HTTP calls use only the synthetic catalog
// below. Authentication, quotas and persistence stay in memory; this suite must
// never connect to Firestore or publish/send generated content.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = await vi.hoisted(async () => {
  const enabled = process.env.MINITIEND_AI_LIVE_SMOKE === '1';
  if (enabled) {
    const { loadEnvFile } = await import('../scripts/lib/load-env.mjs');
    loadEnvFile(process.env.MINITIEND_AI_ENV_FILE || '.env.local');
  }
  return { enabled, db: null };
});

vi.mock('../api/lib/auth-middleware.js', async importOriginal => ({
  ...await importOriginal(),
  handleCors: () => false,
  checkCsrf: () => true,
  verifyAuth: async () => ({ uid: 'ai-smoke-owner', admin: false }),
  checkRateLimit: async () => true,
  getFirestoreDb: () => fixture.db,
  FieldValue: { serverTimestamp: () => 'synthetic-timestamp', arrayUnion: value => ({ union: value }) }
}));
vi.mock('../api/lib/store-limits.js', () => ({ checkStoreLimit: async () => ({ allowed: true }) }));
// Keep store-generation provider checks independent of image-search availability.
// The final case separately exercises the real Openverse adapter.
vi.mock('../api/lib/product-images.js', async importOriginal => ({
  ...await importOriginal(), enrichProductsWithPhotos: async products => products
}));

const { default: products } = await import('../api/ai-products.js');
const { default: seo } = await import('../api/ai-seo.js');
const { default: marketing } = await import('../api/ai-marketing.js');
const { default: generate } = await import('../api/generate-store.js');
const { default: wizard } = await import('../api/ai-wizard.js');
const { default: chatbot } = await import('../api/chatbot.js');
const { default: assistant } = await import('../api/dashboard-assistant.js');
const { default: translate } = await import('../api/stores/translate.js');
const { searchOpenverseImage } = await import('../api/lib/product-images.js');

function syntheticDatabase() {
  const values = new Map([
    ['stores/ai-smoke', { userId: 'ai-smoke-owner', name: 'Café Prueba', description: 'Café y pan para llevar.', currency: 'MXN', defaultLocale: 'es', enabledLocales: ['es'], publicationStatus: 'published', isPublished: true }],
    ['categories/coffee', { storeId: 'ai-smoke', name: 'Bebidas', description: 'Café caliente.' }],
    ['products/coffee', { storeId: 'ai-smoke', name: 'Café americano', description: 'Café caliente de 250 ml.', price: 55, stock: 12, available: true }]
  ]);
  function snapshot(path) {
    return { id: path.split('/')[1], ref: ref(path), exists: values.has(path), data: () => structuredClone(values.get(path)) };
  }
  function ref(path) { return { path, id: path.split('/')[1], get: async () => snapshot(path) }; }
  return {
    values,
    collection(name) {
      const query = {
        filters: [], maximum: Infinity,
        doc: id => ref(`${name}/${id}`),
        where(field, _op, value) { this.filters.push([field, value]); return this; },
        orderBy() { return this; }, limit(value) { this.maximum = value; return this; },
        count() { return { get: async () => ({ data: () => ({ count: 1 }) }) }; },
        async get() {
          return { docs: [...values.entries()]
            .filter(([path, value]) => path.startsWith(`${name}/`) && this.filters.every(([field, expected]) => value[field] === expected))
            .slice(0, this.maximum).map(([path]) => snapshot(path)) };
        }
      };
      return query;
    },
    async runTransaction(callback) {
      const changes = [];
      await callback({ get: item => item.get(), getAll: async (...refs) => refs.map(item => snapshot(item.path)), update: (item, patch) => changes.push([item.path, patch]) });
      for (const [path, patch] of changes) {
        for (const [key, value] of Object.entries(patch)) {
          const parts = key.split('.');
          const final = parts.pop();
          let target = values.get(path);
          for (const part of parts) { target[part] ||= {}; target = target[part]; }
          target[final] = value?.union ? [...new Set([...(target[final] || []), value.union])] : structuredClone(value);
        }
      }
    }
  };
}

async function invoke(handler, body, { stream = false } = {}) {
  const started = Date.now();
  const response = {
    statusCode: 200, headers: {}, chunks: [],
    setHeader(key, value) { this.headers[key] = value; }, getHeader(key) { return this.headers[key]; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; },
    flushHeaders() {}, write(value) { this.chunks.push(value); }, end() { this.ended = true; }
  };
  await handler({ method: 'POST', url: '/api/live-smoke', headers: { host: 'minitiendai.com', accept: stream ? 'text/event-stream' : 'application/json', 'x-request-id': 'synthetic-live-smoke' }, body }, response);
  expect(response.statusCode, JSON.stringify(response.body?.error)).toBe(200);
  if (stream) {
    expect(response.ended).toBe(true);
    expect(response.chunks.join('')).not.toMatch(/"error"|event: error/);
  } else {
    expect(response.body?.ok).not.toBe(false);
    expect(response.body?.fallback).not.toBe(true);
    expect(response.body?.degraded).not.toBe(true);
  }
  console.log(`[ai-live] ${body.contentType || body.mode || body.action || body.step || 'response'} locale=${body.language || body.targetLocale || 'es'} provider=${response.body?.provider || 'stream-or-grounded-assistant'} elapsedMs=${Date.now() - started}`);
  return response;
}

describe.skipIf(!fixture.enabled)('live AI feature smoke with synthetic merchant data', () => {
  beforeEach(() => { fixture.db = syntheticDatabase(); });

  it.each(['es', 'en', 'pt'])('generates and enhances product descriptions in %s', async language => {
    for (const mode of ['generate', 'enhance']) {
      const result = await invoke(products, { productName: 'Café americano', categoryName: 'Bebidas', currentDescription: 'Café caliente de 250 ml.', mode, language });
      expect(result.body.data.description.length).toBeGreaterThan(10);
      expect(result.body.data.description).not.toMatch(/^\s*[[{]/);
      expect(Array.isArray(result.body.data.seoKeywords)).toBe(true);
    }
  }, 70_000);

  it.each(['es', 'en', 'pt'])('generates SEO metadata in %s', async language => {
    const result = await invoke(seo, { storeName: 'Café Prueba', storeDescription: 'Café y pan para llevar.', products: [{ name: 'Café americano' }], language });
    expect(result.body.data.metaTitle.length).toBeGreaterThan(0);
    expect(result.body.data.metaDescription.length).toBeGreaterThan(10);
  }, 35_000);

  it.each([['social_post', 'es'], ['product_highlight', 'en'], ['promotion', 'pt'], ['story', 'es']])('generates %s marketing copy in %s', async (contentType, language) => {
    const result = await invoke(marketing, { storeId: 'ai-smoke', contentType, language, context: 'Only mention the existing products. No discount or delivery offer is supplied.' });
    expect(result.body.content.length).toBeGreaterThan(0);
    expect(result.body.content.every(item => typeof item.text === 'string' && item.text.length)).toBe(true);
  }, 35_000);

  it.each([['store', 'es'], ['menu', 'en']])('generates a complete %s in %s', async (storeType, language) => {
    const result = await invoke(generate, {
      prompt: 'Café Prueba sells coffee and bread. Create four editable example products across drinks and bread categories.',
      storeType, language, context: { storeName: 'Café Prueba', storeType, sourceLocale: language }
    });
    expect(result.body.data.store.name).toBe('Café Prueba');
    expect(result.body.data.products.length).toBeGreaterThanOrEqual(4);
    expect(result.body.data.categories.length).toBeGreaterThan(0);
  }, 60_000);

  it('completes guided conversation steps and the final store in Portuguese', async () => {
    let conversationHistory = [];
    for (const step of [1, 2, 3, 4]) {
      const result = await invoke(wizard, { step, userInput: step === 4 ? 'Gere a loja agora.' : 'Café Prueba vende café e pão. Categorias bebidas e pães. Estilo minimalista.', language: 'pt', conversationHistory, context: { storeName: 'Café Prueba', sourceLocale: 'pt' } });
      conversationHistory = result.body.conversationHistory;
      if (step < 4) expect(result.body.message.length).toBeGreaterThan(0);
      else {
        expect(result.body.type).toBe('generation_complete');
        expect(result.body.storeData.products.length).toBeGreaterThan(0);
      }
    }
  }, 150_000);

  it('answers the storefront catalog question with the stored price', async () => {
    const result = await invoke(chatbot, { storeId: 'ai-smoke', language: 'es', message: '¿Cuánto cuesta el café americano?' });
    expect(result.body.response).toContain('55');
  }, 20_000);

  it('streams a storefront answer', async () => {
    const result = await invoke(chatbot, { storeId: 'ai-smoke', language: 'pt', message: 'Quanto custa o café americano?', stream: true }, { stream: true });
    expect(result.chunks.join('')).toContain('"done":true');
    expect(result.chunks.join('')).toContain('"t":');
  }, 20_000);

  it('grounds dashboard assistance in real help articles', async () => {
    const result = await invoke(assistant, { language: 'en', message: 'How do I create my first store?', activeSection: 'overview' });
    expect(result.body.answer.length).toBeGreaterThan(10);
    expect(result.body.sources.length).toBeGreaterThan(0);
  }, 35_000);

  it('streams grounded dashboard help', async () => {
    const result = await invoke(assistant, { language: 'es', message: '¿Cómo creo mi primera tienda?', activeSection: 'overview' }, { stream: true });
    expect(result.chunks.join('')).toContain('event: delta');
    expect(result.chunks.join('')).toContain('"degraded":false');
  }, 35_000);

  it.each(['en', 'pt'])('translates a catalog draft to %s without enabling it', async targetLocale => {
    const result = await invoke(translate, { storeId: 'ai-smoke', targetLocale, action: 'translate' });
    expect(result.body.completed).toBe(3);
    expect(result.body.remaining).toBe(0);
    expect(fixture.db.values.get('stores/ai-smoke').enabledLocales).toEqual(['es']);
    expect(fixture.db.values.get('products/coffee').price).toBe(55);
  }, 40_000);

  it('finds a commercial-use product photograph with attribution', async () => {
    const result = await searchOpenverseImage('coffee cup', { timeoutMs: 8_000, maxAttempts: 1 });
    expect(result?.imageUrl).toMatch(/^https:\/\//);
    expect(result?.imageCredit).toBeTruthy();
  }, 10_000);
});
