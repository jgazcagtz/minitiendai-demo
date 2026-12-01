import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  callChat: vi.fn()
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  handleCors: () => false,
  checkCsrf: () => true,
  verifyAuth: async () => ({ uid: 'owner-1' }),
  checkRateLimit: async () => true,
  sanitizePrompt: (value, { maxLength = 5000 } = {}) => String(value ?? '').slice(0, maxLength).trim(),
  getRequestId(_req, res) {
    res.setHeader('x-request-id', 'product-copy-test');
    return 'product-copy-test';
  },
  sendError(res, { status, code, message, requestId }) {
    return res.status(status).json({ ok: false, error: { code, message }, requestId });
  },
  sendOk(res, payload) {
    return res.status(200).json({ ok: true, ...payload });
  },
  checkAiContentSafety: () => ({ safe: true })
}));

vi.mock('../api/lib/ai-providers.js', () => ({
  callChat: mocks.callChat,
  extractJson(content) {
    try {
      return JSON.parse(content);
    } catch {
      return null;
    }
  }
}));

const { default: handler } = await import('../api/ai-products.js');

function request() {
  return {
    method: 'POST',
    headers: {},
    body: {
      productName: 'Micrófono',
      categoryName: 'Audio',
      language: 'es',
      mode: 'generate'
    }
  };
}

function response() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

beforeEach(() => {
  mocks.callChat.mockReset();
});

describe('AI product copy response recovery', () => {
  it('recovers complete copy fields from truncated structured content', async () => {
    mocks.callChat.mockResolvedValue({
      content: '{"description":"Descripción recuperada.","shortDescription":"Resumen recuperado.","suggestedPrice":{"currency',
      provider: 'test-provider',
      model: 'test-model'
    });
    const res = response();

    await handler(request(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      success: true,
      parseFallback: true,
      data: {
        description: 'Descripción recuperada.',
        shortDescription: 'Resumen recuperado.'
      }
    });
    expect(res.body.data.description).not.toContain('{"description"');
  });

  it('rejects unrecoverable structured content instead of returning raw JSON', async () => {
    mocks.callChat.mockResolvedValue({
      content: 'Here is the JSON:\n{"description":',
      provider: 'test-provider',
      model: 'test-model'
    });
    const res = response();

    await handler(request(), res);

    expect(res.statusCode).toBe(502);
    expect(res.body).toMatchObject({
      ok: false,
      error: { code: 'product_generation_invalid' }
    });
  });

  it('keeps ordinary prose as the graceful fallback', async () => {
    mocks.callChat.mockResolvedValue({
      content: 'Descripción directa y legible.',
      provider: 'test-provider',
      model: 'test-model'
    });
    const res = response();

    await handler(request(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      success: true,
      parseFallback: true,
      data: { description: 'Descripción directa y legible.' }
    });
  });
});
