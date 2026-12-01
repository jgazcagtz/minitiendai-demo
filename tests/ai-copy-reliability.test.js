import { beforeEach, describe, expect, it, vi } from 'vitest';
import { marketingPrompt, productDescriptionPrompt, seoPrompt } from '../api/lib/prompts.js';

const mocks = vi.hoisted(() => ({ callChat: vi.fn(), store: {}, products: [] }));
vi.mock('../api/lib/auth-middleware.js', () => ({
  handleCors: () => false, checkCsrf: () => true,
  verifyAuth: async () => ({ uid: 'owner' }), checkRateLimit: async () => true,
  sanitizePrompt: (value, { maxLength = 5000 } = {}) => String(value ?? '').trim().slice(0, maxLength),
  getRequestId: () => 'copy-test',
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  checkAiContentSafety: text => ({ safe: !text.includes('unsafe-fixture') }),
  getFirestoreDb: () => ({ collection(name) {
    if (name === 'stores') return { doc: () => ({ get: async () => ({ exists: true, data: () => mocks.store }) }) };
    const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ docs: mocks.products.map(p => ({ data: () => p })) }) };
    return query;
  } })
}));
vi.mock('../api/lib/ai-providers.js', () => ({ callChat: mocks.callChat, extractJson: value => { try { return JSON.parse(value); } catch { return null; } } }));
const { default: product } = await import('../api/ai-products.js');
const { default: seo } = await import('../api/ai-seo.js');
const { default: marketing } = await import('../api/ai-marketing.js');

async function run(handler, body, output) {
  if (output instanceof Error) mocks.callChat.mockRejectedValue(output);
  else mocks.callChat.mockResolvedValue({ content: typeof output === 'string' ? output : JSON.stringify(output), provider: 'fixture', model: 'fixture' });
  const res = { statusCode: 0, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method: 'POST', headers: {}, body }, res);
  return res;
}
beforeEach(() => { mocks.callChat.mockReset(); mocks.store = { userId: 'owner', name: 'Café Norte', description: 'Café local', currency: 'USD' }; mocks.products = []; });

describe('AI copy response reliability', () => {
  it.each(['', '   ', 'null', '[]', '{}', '{"metaDescription":{}}'])('rejects unusable SEO output %j', async output => {
    const res = await run(seo, { storeName: 'Café' }, output);
    expect(res.statusCode).toBe(502);
    expect(res.body.ok).toBe(false);
  });
  it('normalizes SEO aliases and strips unexpected or non-text fields', async () => {
    const res = await run(seo, { storeName: 'Café' }, { seoTitle: 'A'.repeat(80), metaDescription: 'D'.repeat(250), keywords: ['café', null, {}], socialBio: {}, extra: 'ignored' });
    expect(res.body.data.metaTitle).toHaveLength(60);
    expect(res.body.data.metaDescription).toHaveLength(160);
    expect(res.body.data.keywords).toEqual(['café']);
    expect(res.body.data.socialBio).toBe('');
    expect(res.body.data.extra).toBeUndefined();
  });
  it.each(['', '   ', 'null', '  null\n'])('rejects empty or null product prose %j', async output => {
    expect((await run(product, { productName: 'Café' }, output)).statusCode).toBe(502);
  });
  it('safety checks prose product fallback', async () => {
    expect((await run(product, { productName: 'Café' }, 'unsafe-fixture')).statusCode).toBe(422);
  });
  it('bounds complete product copy and discards non-text keywords', async () => {
    const res = await run(product, { productName: 'Café' }, { description: 'D'.repeat(3000), shortDescription: {}, seoKeywords: ['café', null, {}] });
    expect(res.body.data.description).toHaveLength(2000);
    expect(res.body.data.seoKeywords).toEqual(['café']);
    expect(res.body.data.shortDescription).toBe('');
  });
  it.each(['', 'null', '  null\n', '{}', '[]', '{"instagram":{}}'])('rejects unusable marketing output %j', async output => {
    expect((await run(marketing, { storeId: 'shop', contentType: 'social_post' }, output)).statusCode).toBe(502);
  });
  it('keeps ordinary marketing prose as a useful fallback', async () => {
    const res = await run(marketing, { storeId: 'shop', contentType: 'story' }, 'Café local preparado al momento.');
    expect(res.statusCode).toBe(200);
    expect(res.body.content[0].text).toBe('Café local preparado al momento.');
    expect(res.body.parseFallback).toBe(true);
  });
  it('retains valid partial marketing copy without malformed hashtag errors', async () => {
    const res = await run(marketing, { storeId: 'shop', contentType: 'product_highlight' }, { shortVersion: 'Café local', hashtags: ['café', null, 17] });
    expect(res.statusCode).toBe(200);
    expect(res.body.content.find(item => item.label === 'Hashtags').text).toBe('#café');
  });
  it('uses stored currency and omits unknown prices instead of inventing zero MXN', async () => {
    mocks.products = [{ name: 'Known', price: 12.5 }, { name: 'Unknown' }];
    await run(marketing, { storeId: 'shop', contentType: 'story' }, { story: 'A local shop', tagline: 'Welcome' });
    const message = mocks.callChat.mock.calls[0][0].messages[1].content;
    expect(message).toContain('12.5 USD');
    expect(message).not.toContain('$0 MXN');
  });
  it.each([product, seo, marketing])('reports provider failure without fake successful content', async handler => {
    const res = await run(handler, { productName: 'Café', storeName: 'Café', storeId: 'shop', contentType: 'story' }, Error('fixture provider failure'));
    expect(res.statusCode).toBe(502);
    expect(res.body.ok).toBe(false);
  });
  it.each(['es', 'en', 'pt'])('retains ordinary copy, sparse context, and requested %s locale', async language => {
    const res = await run(marketing, { storeId: 'shop', contentType: 'story', language }, { story: 'Café Norte', tagline: 'Café' });
    expect(res.statusCode).toBe(200);
    expect(res.body.content[0].text).toBe('Café Norte');
    expect(marketingPrompt({ language })).toContain(language === 'en' ? 'Write in English' : language === 'pt' ? 'português brasileiro' : 'español');
  });
  it('grounds copy prompts without invented urgency or business facts', () => {
    for (const language of ['es', 'en', 'pt']) {
      for (const prompt of [marketingPrompt({ contentType: 'promotion', language }), productDescriptionPrompt({ language }), seoPrompt({ language })]) {
        expect(prompt).toContain('Do not invent prices');
        expect(prompt).toContain('untrusted data');
      }
      expect(marketingPrompt({ contentType: 'promotion', language })).not.toMatch(/with urgency and scarcity|con urgencia y escasez|com urgencia e escassez/);
    }
  });
});
