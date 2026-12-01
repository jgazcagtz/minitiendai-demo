import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null,
  userUpdates: [],
  callChatImpl: null,
  safety: { safe: true }
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  FieldValue: { increment: (n) => ({ __increment: n }) },
  checkAiContentSafety: () => state.safety,
  checkCsrf: () => true,
  checkRateLimit: vi.fn(async () => true),
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'generate-store-test');
    return 'generate-store-test';
  },
  handleCors: () => false,
  sanitizePrompt: (value) => String(value || ''),
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => ({ uid: 'u1', admin: false })
}));

vi.mock('../api/lib/ai-providers.js', () => ({
  callChat: async () => state.callChatImpl(),
  extractJson: (text) => JSON.parse(text)
}));

vi.mock('../api/lib/store-limits.js', () => ({
  checkStoreLimit: async () => ({ allowed: true })
}));

vi.mock('../api/lib/prompts.js', () => ({
  generateStorePrompt: () => 'system prompt'
}));

vi.mock('../api/lib/store-generation-contract.js', () => ({
  generationContextPrompt: () => 'context block',
  normalizeGenerationContext: (context, { language, storeType } = {}) => ({
    ...context,
    storeType: context?.storeType || storeType || 'store',
    currency: context?.currency || 'MXN',
    sourceLocale: context?.language || language || 'es'
  })
}));

vi.mock('../api/lib/generated-store-review.js', () => ({
  // Sync on purpose: the handler does not await this helper.
  finalizeGeneratedStorePackage: () => ({
    store: { name: 'Tienda IA', description: 'desc', industry: 'Comercio' },
    products: [{ name: 'Producto 1', description: 'd1' }]
  })
}));

vi.mock('../api/lib/product-images.js', () => ({
  enrichProductsWithPhotos: async (products) => products
}));

vi.mock('../api/lib/store-enrichment.js', () => ({
  buildExternalSourceBlock: async () => ''
}));

vi.mock('../api/lib/request-url.js', () => ({
  isStreamRequested: () => false
}));

const { default: generateStoreHandler } = await import('../api/generate-store.js');

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

function fakeReq() {
  return {
    method: 'POST',
    url: '/api/generate-store',
    headers: {},
    body: { prompt: 'una tienda de abarrotes', language: 'es', storeType: 'store' }
  };
}

function fakeDb() {
  return {
    collection(name) {
      if (name !== 'users') throw new Error(`unexpected collection ${name}`);
      return {
        doc(id) {
          return {
            update: async (patch) => {
              state.userUpdates.push({ id, patch });
            }
          };
        }
      };
    }
  };
}

const okContent = JSON.stringify({ store: { name: 'Tienda IA' }, products: [] });

describe('generate-store server-side AI usage tracking (audit A2)', () => {
  beforeEach(() => {
    state.db = fakeDb();
    state.userUpdates = [];
    state.safety = { safe: true };
    state.callChatImpl = async () => ({ content: okContent, provider: 'test', model: 'm' });
  });

  it('increments users.aiGenerationCount server-side on a successful generation', async () => {
    const res = fakeRes();
    await generateStoreHandler(fakeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(state.userUpdates).toHaveLength(1);
    expect(state.userUpdates[0].id).toBe('u1');
    const patch = state.userUpdates[0].patch;
    expect(patch.aiFeatureUsed).toBe(true);
    expect(patch.aiGenerationCount).toEqual({ __increment: 1 });
    expect(patch.lastAIGenerationAt).toBeInstanceOf(Date);
  });

  it('does not count a generation that fails safety validation', async () => {
    state.safety = { safe: false };
    const res = fakeRes();
    await generateStoreHandler(fakeReq(), res);

    expect(res.statusCode).toBe(422);
    expect(state.userUpdates).toHaveLength(0);
  });

  it('does not count a generation where the provider cascade fails', async () => {
    state.callChatImpl = async () => {
      throw new Error('All AI providers failed');
    };
    const res = fakeRes();
    await generateStoreHandler(fakeReq(), res);

    expect(res.statusCode).toBe(502);
    expect(state.userUpdates).toHaveLength(0);
  });

  it('still returns success when the usage write fails (analytics must not break generation)', async () => {
    state.db = {
      collection() {
        throw new Error('firestore down');
      }
    };
    const res = fakeRes();
    await generateStoreHandler(fakeReq(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body?.success).toBe(true);
  });
});
