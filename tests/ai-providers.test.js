import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { callChat, extractJson, getAttemptTimeoutMs, resolveModel, PROVIDER_METADATA } from '../api/lib/ai-providers.js';

// Default (non-env) endpoints mirrored from the module — the runtime map with
// env-derived baseUrl values is intentionally not exported (audit A5).
const DEFAULT_BASE_URLS = {
  cerebras: 'https://api.cerebras.ai/v1',
  glm: 'https://api.z.ai/api/paas/v4',
  deepseek: 'https://api.deepseek.com/v1'
};

describe('extractJson', () => {
  it('returns null for falsy input', () => {
    expect(extractJson(null)).toBeNull();
    expect(extractJson(undefined)).toBeNull();
    expect(extractJson('')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(extractJson(42)).toBeNull();
    expect(extractJson(true)).toBeNull();
  });

  it('parses valid JSON directly', () => {
    const obj = { name: 'Test', items: [1, 2, 3] };
    expect(extractJson(JSON.stringify(obj))).toEqual(obj);
  });

  it('parses JSON wrapped in ```json fences', () => {
    const json = '{"key": "value"}';
    const text = `Here is the result:\n\`\`\`json\n${json}\n\`\`\`\nDone!`;
    expect(extractJson(text)).toEqual({ key: 'value' });
  });

  it('parses JSON wrapped in ``` fences without language tag', () => {
    const json = '{"key": "value"}';
    const text = `\`\`\`\n${json}\n\`\`\``;
    expect(extractJson(text)).toEqual({ key: 'value' });
  });

  it('extracts JSON via greedy brace match as fallback', () => {
    const text = 'Sure! Here is the store: {"name": "Mi Tienda", "products": []} and that is all.';
    expect(extractJson(text)).toEqual({ name: 'Mi Tienda', products: [] });
  });

  it('handles nested braces in greedy match', () => {
    const obj = { store: { name: 'Test', config: { theme: 'dark' } } };
    const text = `Result: ${JSON.stringify(obj)} end.`;
    expect(extractJson(text)).toEqual(obj);
  });

  it('returns null when no valid JSON found', () => {
    expect(extractJson('This is just plain text with no JSON')).toBeNull();
  });

  it('returns null for malformed JSON even with braces', () => {
    expect(extractJson('Here is {broken: json} data')).toBeNull();
  });

  it('handles JSON arrays at top level', () => {
    const arr = [{ id: 1 }, { id: 2 }];
    expect(extractJson(JSON.stringify(arr))).toEqual(arr);
  });

  it('handles JSON with special characters in strings', () => {
    const obj = { name: 'Café & Más', desc: 'Comida "rica"' };
    expect(extractJson(JSON.stringify(obj))).toEqual(obj);
  });

  it('handles deeply nested fenced JSON', () => {
    const deep = {
      store: {
        categories: [
          { name: 'A', products: [{ name: 'P1', price: 9.99 }] }
        ]
      }
    };
    const text = `\`\`\`json\n${JSON.stringify(deep, null, 2)}\n\`\`\``;
    expect(extractJson(text)).toEqual(deep);
  });
});

const AI_TASKS = ['chatbot', 'products', 'seo', 'marketing', 'wizard_conv', 'wizard_final', 'generate_store', 'dashboard_support'];

describe('approved provider models', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('exposes only Cerebras, GLM and DeepSeek', () => {
    expect(Object.keys(PROVIDER_METADATA)).toEqual(['cerebras', 'glm', 'deepseek']);
    expect(resolveModel('poe', 'chatbot')).toBeUndefined();
    expect(resolveModel('nonexistent', 'chatbot')).toBeUndefined();
    expect(resolveModel('constructor', 'chatbot')).toBeUndefined();
  });

  it.each([...AI_TASKS, 'unknown_task'])('pins the approved models for %s', task => {
    expect(resolveModel('cerebras', task)).toBe('gpt-oss-120b');
    expect(resolveModel('glm', task)).toBe('glm-4.5-flash');
    expect(resolveModel('deepseek', task)).toBe('deepseek-flash');
  });

  it('cannot be redirected to retired or expensive models by legacy overrides', async () => {
    vi.stubEnv('CEREBRAS_DEFAULT_MODEL', 'retired-llama');
    vi.stubEnv('CEREBRAS_CHATBOT_MODEL', 'costlier-model');
    vi.stubEnv('DEEPSEEK_CHATBOT_MODEL', 'deepseek-reasoner');
    vi.stubEnv('DEEPSEEK_GENERATE_MODEL', 'deepseek-v4-flash');
    vi.resetModules();
    const router = await import('../api/lib/ai-providers.js');
    for (const task of AI_TASKS) {
      expect(router.resolveModel('cerebras', task)).toBe('gpt-oss-120b');
      expect(router.resolveModel('deepseek', task)).toBe('deepseek-flash');
    }
  });
});

describe('glm flash cascade position', () => {
  const originalPriority = process.env.AI_PROVIDER_PRIORITY;

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    if (originalPriority === undefined) delete process.env.AI_PROVIDER_PRIORITY;
    else process.env.AI_PROVIDER_PRIORITY = originalPriority;
  });

  it('defaults to cerebras → glm → deepseek with the free GLM Flash tier before the paid fallback', async () => {
    vi.resetModules();
    delete process.env.AI_PROVIDER_PRIORITY;
    const { getProviderPriority } = await import('../api/lib/ai-providers.js');
    expect(getProviderPriority()).toEqual(['cerebras', 'glm', 'deepseek']);
  });

  it('serves glm-4.5-flash with json_object plus the injected schema when GLM leads the priority', async () => {
    vi.resetModules();
    process.env.AI_PROVIDER_PRIORITY = 'glm,deepseek';
    vi.stubEnv('GLM_API_KEY', 'test-glm');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"name":"Café"}' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const { callChat: isolatedCallChat } = await import('../api/lib/ai-providers.js');
    const messages = [{ role: 'user', content: 'Coffee store' }];
    const schema = { name: 'store', schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } };

    const result = await isolatedCallChat({ task: 'generate_store', messages, jsonMode: true, jsonSchema: schema, maxTokens: 8000 });

    expect(result).toMatchObject({ provider: 'glm', model: 'glm-4.5-flash', content: '{"name":"Café"}' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_BASE_URLS.glm}/chat/completions`);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('glm-4.5-flash');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain(JSON.stringify(schema.schema));
    expect(body.messages.slice(1)).toEqual(messages);
  });
});

describe('provider deadline cascade', () => {
  const originalPriority = process.env.AI_PROVIDER_PRIORITY;
  const originalKeys = {
    cerebras: process.env.CEREBRAS_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY,
    poe: process.env.POE_API_KEY
  };

  beforeEach(() => {
    process.env.AI_PROVIDER_PRIORITY = 'cerebras,deepseek';
    process.env.CEREBRAS_API_KEY = 'test-cerebras';
    process.env.DEEPSEEK_API_KEY = 'test-deepseek';
    process.env.POE_API_KEY = 'test-poe';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (originalPriority === undefined) delete process.env.AI_PROVIDER_PRIORITY;
    else process.env.AI_PROVIDER_PRIORITY = originalPriority;
    for (const [name, value] of Object.entries(originalKeys)) {
      const envName = `${name.toUpperCase()}_API_KEY`;
      if (value === undefined) delete process.env[envName];
      else process.env[envName] = value;
    }
  });

  it('gives the primary provider a 35s floor, then spends what is left', () => {
    // ui-audit 2026-10-17 P5: an even split starved the first attempt.
    expect(getAttemptTimeoutMs(52_000, 3, 1_000)).toBe(35_000);
    // Floor never exceeds 70% of the remaining budget, so fallbacks keep
    // a slice on short deadlines.
    expect(getAttemptTimeoutMs(52_000, 2, 42_000)).toBe(7_000);
    expect(getAttemptTimeoutMs(52_000, 1, 52_000)).toBe(0);
  });

  it.each([
    [undefined, 'cerebras', 'gpt-oss-120b'],
    [' Poe, CEREBRAS ,,cerebras, DEEPSEEK,constructor ', 'cerebras', 'gpt-oss-120b'],
    [' DEEPSEEK,poe,cerebras ', 'deepseek', 'deepseek-flash']
  ])('uses only supported providers for priority %s', async (priority, provider, model) => {
    vi.resetModules();
    const { callChat: isolatedCallChat } = await import('../api/lib/ai-providers.js');
    if (priority === undefined) delete process.env.AI_PROVIDER_PRIORITY;
    else process.env.AI_PROVIDER_PRIORITY = priority;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })));
    vi.stubGlobal('fetch', fetchMock);

    const result = await isolatedCallChat({ task: 'dashboard_support', messages: [{ role: 'user', content: 'Hello' }] });

    expect(result).toMatchObject({ provider, model, content: 'ok' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_BASE_URLS[provider]}/chat/completions`);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ model, temperature: 0.7, max_tokens: 1000, stream: false });
  });

  it('never calls Poe even when its key and legacy priority are configured', async () => {
    process.env.AI_PROVIDER_PRIORITY = 'poe';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(callChat({ messages: [{ role: 'user', content: 'Hello' }] })).rejects.toThrow('No providers configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('attempts each supported provider only once and never falls back to Poe', async () => {
    vi.resetModules();
    const { callChat: isolatedCallChat } = await import('../api/lib/ai-providers.js');
    process.env.AI_PROVIDER_PRIORITY = 'poe,cerebras,cerebras,deepseek,poe,deepseek';
    const fetchMock = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(isolatedCallChat({ messages: [{ role: 'user', content: 'Hello' }] })).rejects.toThrow('All AI providers failed');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${DEFAULT_BASE_URLS.cerebras}/chat/completions`,
      `${DEFAULT_BASE_URLS.deepseek}/chat/completions`
    ]);
  });

  it('keeps native structured output and caller token limits on Cerebras', async () => {
    process.env.AI_PROVIDER_PRIORITY = 'cerebras';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"name":"Café"}' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const schema = { name: 'store', schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false } };

    await callChat({ task: 'generate_store', messages: [{ role: 'user', content: 'Coffee store JSON' }], jsonSchema: schema, jsonMode: true, maxTokens: 500, temperature: 0.2 });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: 'gpt-oss-120b', max_tokens: 500, temperature: 0.2, stream: false });
    expect(body.response_format).toEqual({ type: 'json_schema', json_schema: { ...schema, strict: true } });
  });

  it('falls back through the real router while preserving a successful response', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('temporary failure', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        model: 'deepseek-flash',
        choices: [{ message: { content: 'ok' } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await callChat({ messages: [{ role: 'user', content: 'hello' }], timeoutMs: 3_000 });

    expect(result).toMatchObject({ content: 'ok', provider: 'deepseek', model: 'deepseek-flash' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('gpt-oss-120b');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).model).toBe('deepseek-flash');
  });

  it.each(['', '  \n', null, { unexpected: true }])('recovers from unusable successful response %j with the next provider', async content => {
    vi.resetModules();
    const { callChat: isolatedCallChat } = await import('../api/lib/ai-providers.js');
    process.env.AI_PROVIDER_PRIORITY = 'cerebras,deepseek';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        model: 'deepseek-flash',
        choices: [{ message: { content: 'A usable response' } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await isolatedCallChat({ task: 'chatbot', messages: [{ role: 'user', content: 'hello' }], timeoutMs: 3_000 });

    expect(result).toMatchObject({ content: 'A usable response', provider: 'deepseek' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not multiply the overall timeout by the provider count', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        reject(options.signal.reason || new Error('aborted'));
      }, { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);

    const request = callChat({ messages: [{ role: 'user', content: 'hello' }], timeoutMs: 900 });
    const assertion = expect(request).rejects.toThrow(/All AI providers failed/);
    await vi.advanceTimersByTimeAsync(901);
    await assertion;

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('preserves the final streamed token when the provider closes without a newline', async () => {
    vi.resetModules();
    const { streamChat } = await import('../api/lib/ai-providers.js');
    process.env.AI_PROVIDER_PRIORITY = 'deepseek';
    const payload = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Café listo' } }] })}`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(payload, { headers: { 'Content-Type': 'text/event-stream' } })));
    const onToken = vi.fn();

    const result = await streamChat({ messages: [{ role: 'user', content: 'hello' }], onToken });

    expect(result.content).toBe('Café listo');
    expect(onToken).toHaveBeenCalledExactlyOnceWith('Café listo');
  });

  it('preserves the output schema and disables hidden reasoning for DeepSeek copy requests', async () => {
    vi.resetModules();
    const { callChat: isolatedCallChat } = await import('../api/lib/ai-providers.js');
    process.env.AI_PROVIDER_PRIORITY = 'deepseek';
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"description":"Café"}' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const messages = [{ role: 'system', content: 'Write JSON product copy.' }, { role: 'user', content: 'Coffee' }];
    const schema = { name: 'copy', schema: { type: 'object', properties: { description: { type: 'string' } }, required: ['description'] } };

    await isolatedCallChat({ messages, jsonMode: true, jsonSchema: schema, maxTokens: 500 });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain(JSON.stringify(schema.schema));
    expect(body.messages.slice(1)).toEqual(messages);
    expect(messages).toHaveLength(2);
    expect(body.max_tokens).toBe(500);
  });

  it('reports an empty stream as retryable failure rather than a successful blank answer', async () => {
    vi.resetModules();
    const { pipeSSEToResponse } = await import('../api/lib/ai-providers.js');
    process.env.AI_PROVIDER_PRIORITY = 'deepseek';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('data: {"choices":[{"delta":{}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })));
    const response = { setHeader: vi.fn(), write: vi.fn(), end: vi.fn() };

    await pipeSSEToResponse(response, { messages: [{ role: 'user', content: 'hello' }] });

    expect(response.write).toHaveBeenCalledExactlyOnceWith('data: {"error":"ai_stream_failed"}\n\n');
    expect(response.end).toHaveBeenCalledOnce();
  });

  it('opens the circuit after repeated empty streams despite successful HTTP headers', async () => {
    vi.resetModules();
    const { streamChat } = await import('../api/lib/ai-providers.js');
    process.env.AI_PROVIDER_PRIORITY = 'deepseek';
    const fetchMock = vi.fn(async () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);

    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(streamChat({ messages: [{ role: 'user', content: 'hello' }] })).rejects.toThrow('empty streaming response');
    }
    await expect(streamChat({ messages: [{ role: 'user', content: 'hello' }] })).rejects.toThrow('circuit open');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('provider surface and error hygiene (audit A5)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('exports only serializable metadata — no runtime map with apiKey getters', async () => {
    const serialized = JSON.stringify(PROVIDER_METADATA);
    expect(serialized).not.toMatch(/apiKey|baseUrl|API_KEY|CEREBRAS|DEEPSEEK|ZAI|GLM_API/);
    for (const provider of Object.values(PROVIDER_METADATA)) {
      expect(Object.keys(provider).sort()).toEqual(['model', 'name', 'supportsJsonMode', 'supportsJsonSchema', 'supportsStreaming']);
    }
    const moduleExports = await import('../api/lib/ai-providers.js');
    expect(moduleExports.PROVIDERS).toBeUndefined();
  });

  it('keeps provider response bodies out of thrown error messages', async () => {
    vi.stubEnv('AI_PROVIDER_PRIORITY', 'glm');
    vi.stubEnv('GLM_API_KEY', 'test-glm');
    delete process.env.AI_DEBUG_ERRORS;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized: invalid key sk-test-secret-body', { status: 401 })));

    let thrown;
    try {
      await callChat({ messages: [{ role: 'user', content: 'hi' }] });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown.message).toBe('All AI providers failed: glm: glm 401');
    expect(thrown.message).not.toContain('sk-test-secret-body');
    expect(JSON.stringify(thrown.providerErrors)).not.toContain('sk-test-secret-body');
  });

  it('includes the provider body only when AI_DEBUG_ERRORS is enabled', async () => {
    vi.stubEnv('AI_PROVIDER_PRIORITY', 'glm');
    vi.stubEnv('GLM_API_KEY', 'test-glm');
    vi.stubEnv('AI_DEBUG_ERRORS', '1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized: invalid key sk-test-secret-body', { status: 401 })));

    await expect(callChat({ messages: [{ role: 'user', content: 'hi' }] }))
      .rejects.toThrow('All AI providers failed: glm: glm 401: Unauthorized: invalid key sk-test-secret-body');
  });
});
