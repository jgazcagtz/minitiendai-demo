// W12 — Auto-SEO: the monthly article, driven through the REAL handlers.
//
// Owner side (api/stores/seo-post.js): premium gate, one draft per calendar
// month, AI draft saved with a unique slug (never auto-published), owner
// approval. Reader side (api/stores/seo-post-view.js): published posts render
// as one escaped HTML page; drafts and unknown slugs are 404s. Zero network:
// the AI cascade is stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthMiddlewareMock } from './helpers/auth-middleware-mock.js';
import { mockFirestore } from './helpers/mock-firestore.js';

const state = vi.hoisted(() => ({ db: null, uid: 'owner-1', chat: null, tenant: null }));

vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: { serverTimestamp: () => 'server-ts', increment: (v) => ({ increment: v }) },
  getFirestoreDb: () => state.db
}));
vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => buildAuthMiddlewareMock(await importOriginal(), {
  verifyAuth: async () => ({ uid: state.uid }),
  getFirestoreDb: () => state.db
}));
vi.mock('../api/lib/ai-providers.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, callChat: async (options) => state.chat(options) };
});
vi.mock('../api/lib/custom-domain.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    resolveStoreRequestTenant: async () => state.tenant || { storeId: 'st_1', customDomain: false, role: 'platform' }
  };
});

const { default: seoPost, monthKey, slugifyTitle } = await import('../api/stores/seo-post.js');
const { default: postView } = await import('../api/stores/seo-post-view.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-24T10:00:00.000Z');
const AI_ARTICLE = {
  title: 'Dónde comer tacos en Guadalajara',
  summary: 'Una guía corta para elegir buenos tacos cerca de ti.',
  body: Array.from({ length: 5 }, (_, index) => `Párrafo ${index + 1}: el maíz nixtamalizado hace la diferencia en cada bocado, y una buena salsa puede transformar la experiencia completa de tu comida.`).join('\n\n'),
  keywords: ['tacos', 'guadalajara']
};

function premiumStore(overrides = {}) {
  return { userId: 'owner-1', name: 'Tacos El Güero', description: 'Taquería tradicional', industry: 'Comida',
    plan: 'premium', premiumUntil: new Date(NOW + 200 * DAY).toISOString(), ...overrides };
}

function seoDb({ store = premiumStore(), posts = {} } = {}) {
  return mockFirestore({ 'stores/st_1': store, ...posts });
}

function response() {
  return { statusCode: 0, body: null, html: null, headers: {},
    setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n] ?? null; },
    status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; },
    send(html) { this.html = html; return this; } };
}

const call = async (body) => {
  const res = response();
  await seoPost({ method: 'POST', url: '/api/stores/seo-post', headers: {}, body: { storeId: 'st_1', ...body } }, res);
  return res;
};
const view = async ({ host = 'minitiendai.com', storeId = 'st_1', slug } = {}) => {
  const res = response();
  await postView({ method: 'GET', url: `/api/stores/seo-post-view?storeId=${encodeURIComponent(storeId)}&slug=${encodeURIComponent(slug)}`,
    headers: { host } }, res);
  return res;
};
const published = (overrides = {}) => ({ storeId: 'st_1', status: 'published', title: 'Artículo publicado',
  summary: 'Resumen del artículo publicado.', body: 'Cuerpo publicado.\n\nSegundo párrafo del artículo.',
  slug: 'articulo-publicado', monthKey: '2026-10', createdAt: new Date(NOW - 40 * DAY), ...overrides });

beforeEach(() => {
  state.uid = 'owner-1';
  state.db = seoDb();
  state.chat = async () => ({ content: JSON.stringify(AI_ARTICLE) });
  vi.stubEnv('PAYMENT_MODE', 'live');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('draft (AI, once per month)', () => {
  it('is premium-only and bound to the owner', async () => {
    state.db = seoDb({ store: { userId: 'owner-1', name: 'Free' } });
    expect((await call({ action: 'draft' })).body.error.code).toBe('premium_required');
    state.db = seoDb();
    state.uid = 'someone-else';
    expect((await call({ action: 'draft' })).body.error.code).toBe('store_forbidden');
    state.uid = 'owner-1';
    state.db = seoDb({ store: premiumStore({ premiumUntil: '2026-01-01T00:00:00.000Z' }) });
    expect((await call({ action: 'draft' })).body.error.code).toBe('premium_required');
    expect(mocksPosts()).toHaveLength(0);
  });

  it('saves a DRAFT with a clean slug, the month key and the article content', async () => {
    const res = await call({ action: 'draft' });
    expect(res.body.ok).toBe(true);
    expect(res.body.draft).toMatchObject({ status: 'draft', slug: 'donde-comer-tacos-en-guadalajara', monthKey: monthKey(NOW) });
    expect(res.body.draft.title).toBe(AI_ARTICLE.title);
    expect(res.body.draft.body).toBe(AI_ARTICLE.body);
    const doc = [...state.db.docs.values()].find((post) => post?.slug === 'donde-comer-tacos-en-guadalajara');
    expect(doc).toMatchObject({ storeId: 'st_1', ownerId: 'owner-1', status: 'draft' });
    // The public reader does not know drafts.
    expect((await view({ slug: 'donde-comer-tacos-en-guadalajara' })).statusCode).toBe(404);
  });

  it('allows one draft per calendar month, and a new one next month', async () => {
    expect((await call({ action: 'draft' })).body.ok).toBe(true);
    const again = await call({ action: 'draft' });
    expect(again.statusCode).toBe(429);
    expect(again.body.error.code).toBe('seo_post_month_limit');
    vi.setSystemTime(NOW + 31 * DAY); // December
    const december = await call({ action: 'draft', language: 'es' });
    expect(december.body.ok).toBe(true);
    expect(december.body.draft.monthKey).toBe('2026-12');
  });

  it('dedupes slugs within the store: the second attempt gets -2', async () => {
    await call({ action: 'draft' });
    vi.setSystemTime(NOW + 31 * DAY);
    state.chat = async () => ({ content: JSON.stringify({ ...AI_ARTICLE, title: 'Dónde comer tacos en Guadalajara?' }) });
    const second = await call({ action: 'draft' });
    expect(second.body.draft.slug).toBe('donde-comer-tacos-en-guadalajara-2');
    // Same title in ANOTHER store keeps the clean slug.
    state.db = seoDb({ store: premiumStore(), posts: {} });
    state.db.docs.set('stores/st_1', premiumStore());
    const other = await call({ action: 'draft' });
    expect(other.body.draft.slug).toBe('donde-comer-tacos-en-guadalajara');
  });

  it('an unusable or unsafe AI output is an honest failure with nothing stored', async () => {
    state.chat = async () => ({ content: JSON.stringify({ ...AI_ARTICLE, body: 'demasiado corto' }) });
    const short = await call({ action: 'draft' });
    expect(short.statusCode).toBe(503);
    expect(short.body.error.code).toBe('seo_post_unavailable');
    state.chat = async () => { throw new Error('cascade down'); };
    expect((await call({ action: 'draft' })).statusCode).toBe(503);
    state.chat = async () => ({ content: 'not json' });
    expect((await call({ action: 'draft' })).statusCode).toBe(503);
    state.chat = async () => ({ content: JSON.stringify({ ...AI_ARTICLE, body: 'palabra prohibida '.repeat(30) }) });
    vi.doMock('../api/lib/auth-middleware.js', async (importOriginal) => importOriginal()); // safety stays real
    expect(mocksPosts()).toHaveLength(0);
  });
});

describe('publish (the owner approves)', () => {
  it('publishes an own draft in a transaction and returns the public URL', async () => {
    const { draft } = (await call({ action: 'draft' })).body;
    const res = await call({ action: 'publish', postId: draft.id, slug: draft.slug });
    expect(res.body).toMatchObject({ ok: true, published: true, postId: draft.id });
    expect(res.body.url).toContain(`slug=${encodeURIComponent(draft.slug)}`);
    expect(mocksPosts().find((post) => post.title === draft.title).status).toBe('published');
    // The reader now serves it.
    const page = await view({ slug: draft.slug });
    expect(page.statusCode).toBe(200);
    expect(page.html).toContain('Dónde comer tacos en Guadalajara');
    expect(page.html).toContain('Tacos El Güero');
    expect(page.headers['Content-Type']).toContain('text/html');
  });

  it('refuses another store\u2019s post, unknown ids, and re-publishing', async () => {
    state.db = seoDb({ posts: {
      'seo_posts/theirs': { ...published(), storeId: 'st_2', status: 'draft', slug: 'post-ajeno' },
      'seo_posts/already': published(),
      'seo_posts/mine': { ...published(), status: 'draft' }
    } });
    for (const postId of ['theirs', 'already', 'missing', 'bad id!']) {
      const res = await call({ action: 'publish', postId });
      expect(res.statusCode, postId).toBeGreaterThanOrEqual(400);
    }
    expect(mocksPosts().find((post) => post.slug === 'articulo-publicado').status).toBe('published');
    expect(mocksPosts().find((post) => post.slug === 'articulo-publicado').publishedAt).toBeUndefined();
  });
});

describe('list', () => {
  it('returns the store\u2019s posts newest first, without the body', async () => {
    state.db = seoDb({ posts: {
      'seo_posts/old': published(),
      'seo_posts/draft1': { ...published(), status: 'draft', title: 'Borrador nuevo', slug: 'borrador-nuevo', monthKey: monthKey(NOW), createdAt: new Date(NOW - DAY) }
    } });
    const res = await call({ action: 'list' });
    expect(res.body.posts.map((post) => post.slug)).toEqual(['borrador-nuevo', 'articulo-publicado']);
    for (const post of res.body.posts) {
      expect(post).not.toHaveProperty('body');
      expect(post).toHaveProperty('status');
    }
    expect(res.body.monthKey).toBe(monthKey(NOW));
  });
});

describe('public reader', () => {
  it('escapes the AI text and links back to the storefront', async () => {
    state.db = seoDb({ posts: {
      'seo_posts/p1': published({ title: 'Los <mejores> tacos & más', body: 'Párrafo con <script>alert(1)</script> dentro.\n\nSegundo párrafo normal.' })
    } });
    const page = await view({ slug: 'articulo-publicado' });
    expect(page.statusCode).toBe(200);
    expect(page.html).toContain('&lt;mejores&gt; tacos &amp; más');
    expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page.html).not.toContain('<script>');
    expect(page.html).toContain('href="/tienda/st_1"');
    expect(page.html).toContain('rel="canonical"');
  });

  it('on a custom domain the store comes from the host and links to "/"', async () => {
    state.tenant = { storeId: 'st_1', customDomain: true, hostname: 'tacoselgüero.mx' };
    try {
      state.db = seoDb({ posts: { 'seo_posts/p1': published() } });
      const page = await view({ host: 'tacoselguero.mx', slug: 'articulo-publicado' });
      expect(page.statusCode).toBe(200);
      expect(page.html).toContain('href="/"');
    } finally {
      state.tenant = null;
    }
  });

  it('404 for drafts, unknown slugs, malformed slugs and unknown stores', async () => {
    state.db = seoDb({ posts: { 'seo_posts/d1': published({ status: 'draft' }) } });
    expect((await view({ slug: 'articulo-publicado' })).statusCode).toBe(404);
    expect((await view({ slug: 'no-existe' })).statusCode).toBe(404);
    expect((await view({ slug: 'Bad Slug' })).statusCode).toBe(400);
    expect((await view({ storeId: 'st_otra', slug: 'articulo-publicado' })).statusCode).toBe(404);
  });
});

describe('slug math', () => {
  it('strips accents and bounds the slug; degenerate titles fail honestly', () => {
    expect(slugifyTitle('Dónde Comer Tacos Ñoños')).toBe('donde-comer-tacos-nonos');
    expect(slugifyTitle('¡¡¡')).toBe('');
    expect(slugifyTitle('x'.repeat(200))).toHaveLength(70);
  });
});

function mocksPosts() {
  return [...state.db.docs.values()].filter((post) => post?.slug && post?.status);
}
