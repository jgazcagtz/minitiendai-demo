import fs from 'node:fs';
import vm from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ chat: vi.fn(), limits: vi.fn(), photos: vi.fn() }));
vi.mock('../api/lib/auth-middleware.js', () => ({
  handleCors: () => false, checkCsrf: () => true, verifyAuth: async () => ({ uid: 'owner' }), checkRateLimit: async () => true,
  sanitizePrompt: value => typeof value === 'string' ? value.trim() : '', getRequestId: () => 'wizard-test',
  sendError: (res, { status, code }) => res.status(status).json({ ok: false, error: { code } }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }), checkAiContentSafety: () => ({ safe: true })
}));
vi.mock('../api/lib/ai-providers.js', () => ({
  callChat: mocks.chat, pipeSSEToResponse: vi.fn(),
  extractJson: text => { try { return JSON.parse(text); } catch { return null; } }
}));
vi.mock('../api/lib/store-limits.js', () => ({ checkStoreLimit: mocks.limits }));
vi.mock('../api/lib/product-images.js', () => ({
  enrichProductsWithPhotos: mocks.photos,
  sanitizeImageSearchQuery: query => String(query || '').trim().slice(0, 160)
}));
const { default: handler } = await import('../api/ai-wizard.js');
const store = () => ({ store: { name: 'Ferretería Luna', industry: 'Ferretería' }, categories: [{ name: 'Herramientas' }], products: [
  { name: 'Martillo 16 oz', price: 165, categoryIndex: 0 },
  { name: 'Desarmador plano', price: 45, categoryIndex: 0 },
  { name: 'Cinta métrica 5 m', price: 85, categoryIndex: 0 },
  { name: 'Llave ajustable 8 pulgadas', price: 120, categoryIndex: 0 }
] });
async function api(body, content) {
  mocks.chat.mockResolvedValue({ content: typeof content === 'string' ? content : JSON.stringify(content), provider: 'fixture', model: 'fixture' });
  const res = { status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await handler({ method: 'POST', url: '/api/ai-wizard', headers: {}, body }, res);
  return res;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.limits.mockResolvedValue({ allowed: true });
  mocks.photos.mockImplementation(async products => products);
});

describe('guided generation response contracts', () => {
  it.each([0, 5, '4', 1.5, null])('rejects invalid step %s before calling a provider', async step => {
    expect((await api({ step }, store())).statusCode).toBe(400);
    expect(mocks.chat).not.toHaveBeenCalled();
  });
  it.each([
    null, {}, { store: {}, categories: [], products: [] },
    { ...store(), products: {} }, { ...store(), products: [null] },
    { ...store(), categories: [null] }, { ...store(), products: [{ name: 'Martillo', price: -1, categoryIndex: 0 }] },
    { ...store(), products: [{ name: 'Martillo', price: 165, categoryIndex: 8 }] },
    { ...store(), products: [{ name: 'Martillo', price: 165, categoryIndex: 0.5 }] }
  ])('never previews malformed generated data %#', async payload => {
    const res = await api({ step: 4 }, payload);
    expect(res.body.type).toBe('generation_error');
    expect(res.body.storeData).toBeUndefined();
    expect(mocks.photos).not.toHaveBeenCalled();
  });
  it.each(['', '   '])('rejects empty conversation without advancing its history', async content => {
    expect((await api({ step: 2 }, content)).statusCode).toBe(502);
  });
  it.each(['es', 'en', 'pt'])('preserves merchant context and valid catalog in %s', async language => {
    const res = await api({ step: 4, language, context: { storeName: 'Merchant name', sourceLocale: language } }, store());
    expect(res.body).toMatchObject({ type: 'generation_complete', storeData: { store: { name: 'Merchant name', defaultLocale: language } } });
    expect(mocks.photos).toHaveBeenCalledTimes(1);
  });
});

function wizardClient() {
  const messages = [], suggestions = [], previews = [];
  const auth = { currentUser: { uid: 'owner', getIdToken: async () => 'fixture-token' } };
  const context = vm.createContext({ window: { aiGenerationData: {}, location: { hostname: 'example.test' } },
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }, firebase: { auth: () => auth },
    fetch: vi.fn(), AbortController, setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), console: { warn() {}, error() {} }
  });
  vm.runInContext(fs.readFileSync(new URL('../js/ai-wizard-ui.js', import.meta.url), 'utf8'), context);
  context.recordMessage = (...args) => messages.push(args);
  context.recordSuggestions = value => suggestions.push(value);
  context.recordPreview = value => previews.push(value);
  vm.runInContext('addWizardMessage = recordMessage; addWizardSuggestions = recordSuggestions; showWizardStorePreview = recordPreview; wizardState.step = 2; wizardState.language = "en";', context);
  return { context, auth, messages, suggestions, previews,
    run: input => { context.input = input; return vm.runInContext('callWizardAPI(input)', context); },
    state: () => vm.runInContext('wizardState', context) };
}
const conversation = { success: true, type: 'conversation', message: 'Choose categories', nextStep: 3, conversationHistory: [{ role: 'assistant', content: 'Choose categories' }] };
const response = body => ({ ok: true, json: async () => body });

describe('guided wizard client recovery', () => {
  it('prevents duplicate requests and retries the exact failed merchant input', async () => {
    const client = wizardClient();
    let reject;
    client.context.fetch.mockImplementationOnce(() => new Promise((_, no) => { reject = no; })).mockResolvedValueOnce(response(conversation));
    const pending = client.run('I sell screws by the box');
    await new Promise(setImmediate);
    await client.run('duplicate');
    expect(client.context.fetch).toHaveBeenCalledTimes(1);
    reject(Error('provider down'));
    await pending;
    vm.runInContext('handleWizardChipClick("retry")', client.context);
    await new Promise(setImmediate);
    expect(JSON.parse(client.context.fetch.mock.calls[1][1].body).userInput).toBe('I sell screws by the box');
    expect(client.state().isLoading).toBe(false);
  });
  it.each(['user', 'context', 'mode'])('discards a delayed response after changing %s', async changed => {
    const client = wizardClient();
    let resolve;
    client.context.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const pending = client.run('Hardware store');
    await new Promise(setImmediate);
    if (changed === 'user') client.auth.currentUser = { uid: 'another-user' };
    if (changed === 'context') client.context.window.aiGenerationData = { storeName: 'Another business' };
    if (changed === 'mode') vm.runInContext('switchAIMode("quick")', client.context);
    resolve(response(conversation));
    await pending;
    expect(client.messages).toHaveLength(0);
    expect(client.state().conversationHistory).toHaveLength(0);
    expect(client.state().isLoading).toBe(false);
  });
  it('keeps its deadline until the response body has finished', async () => {
    const client = wizardClient();
    let resolve;
    client.context.fetch.mockResolvedValue({ ok: true, json: () => new Promise(yes => { resolve = yes; }) });
    const pending = client.run('Hardware store');
    await new Promise(setImmediate);
    expect(client.context.clearTimeout).not.toHaveBeenCalled();
    resolve(conversation);
    await pending;
    expect(client.context.clearTimeout).toHaveBeenCalledTimes(1);
  });
  it.each([{ success: true, type: 'generation_error', message: 'Please retry' }, { success: true, type: 'generation_complete', storeData: { store: { name: 'Empty' }, categories: [], products: [] } }])('retains the prior draft after malformed final output %#', async body => {
    const client = wizardClient();
    const previous = store();
    client.state().storeData = previous;
    client.context.fetch.mockResolvedValue(response(body));
    await client.run('Generate');
    expect(client.state().storeData).toBe(previous);
    expect(client.previews).toHaveLength(0);
    expect(client.suggestions.at(-1)[0].id).toBe('retry');
  });
});

describe('design direction payload contract', () => {
  it('skipping the picker leaves the generation payload identical to today', () => {
    const client = wizardClient();
    const payload = vm.runInContext('getWizardCreationContext()', client.context);
    expect(payload.theme).toBe('');
    expect(payload.designPreset).toBe('');
    expect(payload.layoutId).toBe('');
  });
  it('a picked direction rides the generation payload', () => {
    const client = wizardClient();
    vm.runInContext('wizardState.designDirection = { id: "fresh-menu", theme: "cyan", designPreset: "fresh", layoutId: "menu" };', client.context);
    const payload = vm.runInContext('getWizardCreationContext()', client.context);
    expect(payload).toMatchObject({ theme: 'cyan', designPreset: 'fresh', layoutId: 'menu' });
  });
  it('the picked direction wins over stale runtime design values', () => {
    const client = wizardClient();
    client.context.window.aiGenerationData = { theme: 'red', designPreset: 'essentials', layoutId: 'market' };
    vm.runInContext('wizardState.designDirection = { id: "spec-catalog", theme: "indigo", designPreset: "tech", layoutId: "catalog" };', client.context);
    const payload = vm.runInContext('getWizardCreationContext()', client.context);
    expect(payload).toMatchObject({ theme: 'indigo', designPreset: 'tech', layoutId: 'catalog' });
  });
  it('clearing back to "let the AI choose" restores the unmodified payload', () => {
    const client = wizardClient();
    client.context.window.aiGenerationData = { theme: 'red', designPreset: 'essentials', layoutId: 'market' };
    vm.runInContext('wizardState.designDirection = { id: "fresh-menu", theme: "cyan", designPreset: "fresh", layoutId: "menu" };', client.context);
    vm.runInContext('wizardState.designDirection = null;', client.context);
    const payload = vm.runInContext('getWizardCreationContext()', client.context);
    expect(payload).toMatchObject({ theme: 'red', designPreset: 'essentials', layoutId: 'market' });
  });
});
