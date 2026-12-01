import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
const root = new URL('../', import.meta.url);
const source = fs.readFileSync(new URL('js/ai-assistant.js', root), 'utf8');
function quickClient(generate) {
  const queued = [];
  const fields = { prompt: { value: 'A cafe with coffee' }, whatsapp: { value: '123' } };
  const state = { isGenerating: false, retryCount: 0, currentLanguage: 'es', generationHistory: [] };
  const context = vm.createContext({ window: { currentUser: { uid: 'owner' }, location: { search: '' }, aiGenerationData: {} },
    document: { getElementById: id => id.includes('whatsapp') ? fields.whatsapp : fields.prompt, querySelectorAll: () => [], querySelector: () => null },
    aiAssistantState: state, AI_ASSISTANT_CONFIG: { maxRetries: 3 }, URLSearchParams,
    normalizeGeneratedStoreData: x => x, generateStoreWithAI: generate,
    setAIGeneratingState: value => { state.isGenerating = value; }, showAIModal: () => {}, showAINotification: () => {}, aiText: x => x,
    setInterval: () => 1, clearInterval: () => {}, setTimeout: (fn, ms) => { queued.push({ fn, ms }); return 1; }, clearTimeout: () => {},
    showSuccessAnimation: () => {}, console: { error: () => {} }
  });
  vm.runInContext(source.slice(source.indexOf('async function handleGenerateStore('), source.indexOf('function showSuccessAnimation(')), context);
  return { run: () => vm.runInContext('handleGenerateStore()', context), queued, state, context, fields };
}
describe('StoreCraft request lifecycle', () => {
  it('does not automatically retry a failed billable generation', async () => {
    const generate = vi.fn().mockRejectedValue(Error('provider failed'));
    const client = quickClient(generate);
    await client.run();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(client.queued.filter(timer => timer.ms === 2000)).toHaveLength(0);
    expect(client.state.isGenerating).toBe(false);
  });
  it('prevents duplicate requests while generation is pending', async () => {
    let reject;
    const generate = vi.fn(() => new Promise((_, no) => { reject = no; }));
    const client = quickClient(generate);
    const first = client.run();
    const second = client.run();
    expect(generate).toHaveBeenCalledTimes(1);
    reject(Error('provider failed'));
    await Promise.all([first, second]);
  });
  it('uses the latest normalized WhatsApp number after asynchronous access preparation', async () => {
    const generate = vi.fn().mockResolvedValue({ store: { name: 'Fresh store' }, products: [], categories: [] });
    const client = quickClient(generate);
    let resolveAccess;
    client.context.window.LandingRuntime = {
      prepareGeneration: () => new Promise(resolve => { resolveAccess = resolve; })
    };
    const pending = client.run();
    expect(generate).not.toHaveBeenCalled();
    client.fields.whatsapp.value = '  +525500000002  ';
    resolveAccess(true);
    await pending;

    expect(generate).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledWith('A cafe with coffee', 'es', 'store',
      expect.objectContaining({ whatsappNumber: '+525500000002' }), 'owner');
    expect(client.context.window.generatedStoreData).toMatchObject({
      store: { name: 'Fresh store' }, whatsappNumber: '+525500000002'
    });
    expect(client.state.generationHistory).toHaveLength(1);
  });
  it.each(['user', 'prompt', 'context', 'whatsapp'])('preserves previous generated content after %s changes', async changed => {
    let resolve;
    const client = quickClient(() => new Promise(yes => { resolve = yes; }));
    const original = { store: { name: 'Original draft' } };
    client.context.window.generatedStoreData = original;
    const pending = client.run();
    if (changed === 'user') client.context.window.currentUser = { uid: 'another-owner' };
    if (changed === 'prompt') client.fields.prompt.value = 'Newer merchant edits';
    if (changed === 'context') client.context.window.aiGenerationData = { storeType: 'menu', whatsappNumber: '987' };
    if (changed === 'whatsapp') client.fields.whatsapp.value = '987';
    resolve({ store: { name: 'Outdated store' }, products: [], categories: [] });
    await pending;
    expect(client.context.window.generatedStoreData).toBe(original);
  });
});

function marketingClient() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', style: {}, children: [], disabled: false,
      _html: '', get innerHTML() { return this._html; }, set innerHTML(value) { this._html = value; this.children = []; },
      appendChild(child) { this.children.push(child); }, querySelectorAll: () => [],
      addEventListener: () => {}, setAttribute: () => {}, removeAttribute: () => {} });
    return elements.get(id);
  };
  const user = { uid: 'owner', getIdToken: async () => 'fixture-token' };
  const fetch = vi.fn();
  const notices = [];
  const context = vm.createContext({ window: { currentStore: { id: 'first', language: 'en' } },
    document: { getElementById: element, querySelectorAll: () => [], createElement: () => element(`new-${elements.size}`), documentElement: { lang: 'en' } },
    firebase: { auth: () => ({ currentUser: user }) }, fetch, AbortController,
    setTimeout: () => 1, clearTimeout: () => {}, showNotification: value => notices.push(value),
    escapeHtml: String, console: { error: () => {}, warn: () => {} }
  });
  vm.runInContext(fs.readFileSync(new URL('js/dashboard-marketing.js', root), 'utf8'), context);
  return { context, element, fetch, notices, run: type => context.window.generateMarketingContent(type || 'story') };
}
const marketingSuccess = text => ({ ok: true, json: async () => ({ ok: true, content: [{ label: 'Story', text }] }) });
describe('Marketing request lifecycle', () => {
  it('does not clear previous useful results when regeneration fails', async () => {
    const client = marketingClient();
    client.fetch.mockResolvedValueOnce(marketingSuccess('Original copy')).mockRejectedValueOnce(Error('provider unavailable'));
    await client.run();
    expect(client.element('marketing-results-list').children).toHaveLength(1);
    await client.run();
    expect(client.element('marketing-results-list').children).toHaveLength(1);
    expect(client.element('marketing-results').style.display).toBe('block');
  });
  it('prevents duplicate marketing requests', async () => {
    const client = marketingClient();
    let resolve;
    client.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const first = client.run();
    const second = client.run();
    await new Promise(setImmediate);
    expect(client.fetch).toHaveBeenCalledTimes(1);
    resolve(marketingSuccess('Fresh copy'));
    await Promise.all([first, second]);
  });
  it('discards a response after the active store changes', async () => {
    const client = marketingClient();
    let resolve;
    client.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const pending = client.run();
    await new Promise(setImmediate);
    client.context.window.currentStore = { id: 'second', language: 'en' };
    resolve(marketingSuccess('Wrong merchant copy'));
    await pending;
    expect(client.element('marketing-results-list').children).toHaveLength(0);
  });
  it('discards a response when the merchant edits the request context', async () => {
    const client = marketingClient();
    let resolve;
    client.fetch.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const pending = client.run();
    await new Promise(setImmediate);
    client.element('marketing-context-input').value = 'Updated offer terms';
    resolve(marketingSuccess('Outdated terms'));
    await pending;
    expect(client.element('marketing-results-list').children).toHaveLength(0);
  });
});
