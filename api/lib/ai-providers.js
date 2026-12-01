/**
 * MiniTiendAI — Unified AI Provider Router
 *
 * Providers (in configurable priority order):
 *   1. Cerebras (wafer-scale inference, fastest throughput)
 *   2. GLM (glm-4.5-flash, free tier — before the paid fallback)
 *   3. DeepSeek (low-cost general-purpose)
 *
 * All providers expose an OpenAI-compatible Chat Completions API, so the
 * router just swaps baseURL + model + API key and forwards the request.
 *
 * Exports:
 *   - callChat({ task, messages, temperature, maxTokens, jsonMode, jsonSchema, signal })
 *       → returns a full string (non-streaming).
 *   - streamChat({ task, messages, ..., onToken })
 *       → streams deltas via onToken; resolves with the final concatenated string.
 *   - pipeSSEToResponse(res, { task, messages, ... })
 *       → forwards provider SSE directly to an HTTP response for lowest latency.
 *   - PROVIDER_METADATA (serializable introspection: name/model/capabilities only)
 */

// One approved model per provider for every AI feature. Pin these rather than
// honoring legacy per-task env overrides that can select retired/costlier models.
// Verified 2026-09-21: gpt-oss-120b is Cerebras's cheapest public API model
// ($0.35/M input, $0.75/M output); deepseek-flash is the current Flash alias.
// 2026-10: glm-4.5-flash runs on z.ai's OpenAI-compatible endpoint (free tier)
// and slots before DeepSeek so the paid provider is only the last fallback.
// https://www.cerebras.ai/pricing
// https://api-docs.deepseek.com/updates/
// https://docs.z.ai/

// Serializable, secret-free provider metadata (audit A5). This is the ONLY
// exported provider map: the internal PROVIDERS object below carries env-derived
// baseUrl values and apiKey getters, so exporting it risks leaking
// CEREBRAS_API_KEY/DEEPSEEK_API_KEY material if anything JSON-serializes it.
export const PROVIDER_METADATA = Object.freeze({
    cerebras: Object.freeze({ name: 'cerebras', model: 'gpt-oss-120b', supportsJsonMode: true, supportsJsonSchema: true, supportsStreaming: true }),
    glm: Object.freeze({ name: 'glm', model: 'glm-4.5-flash', supportsJsonMode: true, supportsJsonSchema: false, supportsStreaming: true }),
    deepseek: Object.freeze({ name: 'deepseek', model: 'deepseek-flash', supportsJsonMode: true, supportsJsonSchema: false, supportsStreaming: true })
});

const PROVIDERS = {
    cerebras: {
        ...PROVIDER_METADATA.cerebras,
        baseUrl: process.env.CEREBRAS_BASE_URL || 'https://api.cerebras.ai/v1',
        apiKey: () => process.env.CEREBRAS_API_KEY
    },
    glm: {
        ...PROVIDER_METADATA.glm,
        baseUrl: process.env.GLM_BASE_URL || 'https://api.z.ai/api/paas/v4',
        apiKey: () => process.env.GLM_API_KEY || process.env.ZAI_API_KEY || null
    },
    deepseek: {
        ...PROVIDER_METADATA.deepseek,
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: () => process.env.DEEPSEEK_API_KEY
    }
};

// Provider error bodies can echo API keys or user content back. Error messages
// carry status + provider only; the body is exposed exclusively when
// AI_DEBUG_ERRORS is explicitly enabled (audit A5).
function providerHttpErrorMessage(providerName, status, bodyText) {
    if (process.env.AI_DEBUG_ERRORS === '1' || process.env.AI_DEBUG_ERRORS === 'true') {
        return `${providerName} ${status}: ${String(bodyText || '').slice(0, 300)}`;
    }
    return `${providerName} ${status}`;
}

// ─── Circuit breaker (per-instance, resets on cold start) ────────────────────

const circuitState = {};
const CIRCUIT_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 60_000;

function recordFailure(provider) {
    const s = circuitState[provider] || (circuitState[provider] = { failures: 0, lastFailure: 0 });
    s.failures++;
    s.lastFailure = Date.now();
}

function recordSuccess(provider) {
    circuitState[provider] = { failures: 0, lastFailure: 0 };
}

function isCircuitOpen(provider) {
    const s = circuitState[provider];
    if (!s || s.failures < CIRCUIT_THRESHOLD) return false;
    if (Date.now() - s.lastFailure > CIRCUIT_COOLDOWN_MS) {
        s.failures = CIRCUIT_THRESHOLD - 1;
        return false;
    }
    return true;
}

// Priority may be pinned per task (AI_PROVIDER_PRIORITY_CHATBOT=deepseek,...)
// so conversational features can ride a different provider than JSON-heavy
// generation without splitting the router. Falls back to the global order.
export function getProviderPriority(task = null) {
    const taskKey = typeof task === 'string' && task
        ? `AI_PROVIDER_PRIORITY_${task.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`
        : null;
    const raw = (taskKey && process.env[taskKey]) || process.env.AI_PROVIDER_PRIORITY || 'cerebras,glm,deepseek';
    return [...new Set(raw.split(',').map((s) => s.trim().toLowerCase()))]
        .filter((name) => Object.hasOwn(PROVIDERS, name));
}

function getConfiguredProviders({ task = null, streaming = false } = {}) {
    return getProviderPriority(task).filter((providerName) => {
        const provider = PROVIDERS[providerName];
        if (!provider || (streaming && !provider.supportsStreaming)) return false;
        return Boolean(provider.apiKey());
    });
}

/**
 * Split the remaining request budget across providers that have not yet been
 * attempted. `timeoutMs` is an overall deadline, not a fresh allowance for
 * every fallback provider. The PRIMARY provider gets a floor (up to 35s,
 * never more than 70% of what is left) — an even split starved the first
 * attempt and cascaded to fallbacks on healthy but slow generations
 * (ui-audit 2026-10-17 P5) while still leaving fallbacks a slice.
 */
export function getAttemptTimeoutMs(deadlineAt, remainingProviders, now = Date.now()) {
    const remainingMs = Math.max(0, deadlineAt - now);
    if (remainingMs === 0) return 0;
    const evenShare = Math.floor(remainingMs / Math.max(1, remainingProviders));
    const primaryFloor = Math.min(35_000, Math.floor(remainingMs * 0.7));
    return Math.max(1, Math.min(remainingMs, Math.max(evenShare, primaryFloor)));
}

function createAttemptController(parentSignal, timeoutMs) {
    const controller = new AbortController();
    const abortFromParent = () => {
        if (!controller.signal.aborted) {
            controller.abort(parentSignal?.reason || new Error('request_aborted'));
        }
    };

    if (parentSignal?.aborted) {
        abortFromParent();
    } else if (parentSignal) {
        parentSignal.addEventListener('abort', abortFromParent, { once: true });
    }

    const timer = setTimeout(() => {
        if (!controller.signal.aborted) controller.abort(new Error('ai_deadline_exceeded'));
    }, timeoutMs);

    return {
        signal: controller.signal,
        cleanup() {
            clearTimeout(timer);
            parentSignal?.removeEventListener?.('abort', abortFromParent);
        }
    };
}

export function resolveModel(provider) {
    return Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider].model : undefined;
}

/**
 * Safe runtime introspection for operator tooling (ai-smoke, health probes):
 * names of the providers with credentials configured. Returns no key material
 * and no env-derived base URLs.
 */
export function listConfiguredProviders() {
    return Object.keys(PROVIDERS).filter((name) => Boolean(PROVIDERS[name].apiKey()));
}

function normalizeUsage(usage) {
    if (!usage || typeof usage !== 'object') return null;
    const tokenCount = (value) => {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
        return value;
    };
    const normalized = {
        promptTokens: tokenCount(usage.prompt_tokens),
        completionTokens: tokenCount(usage.completion_tokens),
        totalTokens: tokenCount(usage.total_tokens)
    };
    return Object.values(normalized).some((value) => value !== null) ? normalized : null;
}

// ─── Core: build request body ─────────────────────────────────────────────────

function buildBody({ provider, task, messages, temperature, maxTokens, jsonMode, jsonSchema, stream }) {
    const body = {
        model: resolveModel(provider, task),
        messages,
        temperature: temperature ?? 0.7,
        max_tokens: maxTokens ?? 1000,
        stream: !!stream
    };

    // DeepSeek enables thinking by default. These interactive copy/chat tasks
    // budget tokens for the visible answer, so hidden reasoning can otherwise
    // consume the whole budget and produce an empty or truncated response.
    // https://api-docs.deepseek.com/guides/thinking_mode/
    if (provider === 'deepseek') body.thinking = { type: 'disabled' };

    if (jsonSchema && PROVIDERS[provider].supportsJsonSchema) {
        body.response_format = {
            type: 'json_schema',
            json_schema: {
                name: jsonSchema.name || 'response',
                schema: jsonSchema.schema,
                strict: jsonSchema.strict !== false
            }
        };
    } else if (jsonMode && PROVIDERS[provider].supportsJsonMode) {
        body.response_format = { type: 'json_object' };
        // JSON mode only promises syntactically valid JSON. Providers without
        // native JSON Schema support still need the expected field names and
        // types, otherwise they invent a shape our clients cannot consume.
        if (jsonSchema?.schema) {
            body.messages = [
                { role: 'system', content: `Return only JSON matching this schema. Preserve its exact field names and types:\n${JSON.stringify(jsonSchema.schema)}` },
                ...messages
            ];
        }
    }

    return body;
}

// ─── Core: non-streaming call with provider cascade ───────────────────────────

export async function callChat(opts = {}) {
    const {
        task = 'products',
        messages,
        temperature,
        maxTokens,
        jsonMode,
        jsonSchema,
        signal,
        timeoutMs = 45_000
    } = opts;

    const priority = getConfiguredProviders({ task });
    const errors = [];
    const deadlineAt = Date.now() + Math.max(1, Number(timeoutMs) || 45_000);

    for (let index = 0; index < priority.length; index++) {
        const providerName = priority[index];
        const provider = PROVIDERS[providerName];
        if (isCircuitOpen(providerName)) { errors.push(`${providerName}: circuit open`); continue; }

        const attemptTimeoutMs = getAttemptTimeoutMs(deadlineAt, priority.length - index);
        if (attemptTimeoutMs <= 0 || signal?.aborted) break;
        const attempt = createAttemptController(signal, attemptTimeoutMs);

        try {
            const resp = await fetch(`${provider.baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${provider.apiKey()}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(buildBody({
                    provider: providerName,
                    task,
                    messages,
                    temperature,
                    maxTokens,
                    jsonMode,
                    jsonSchema,
                    stream: false
                })),
                signal: attempt.signal
            });

            if (!resp.ok) {
                const txt = await resp.text().catch(() => '');
                throw new Error(providerHttpErrorMessage(providerName, resp.status, txt));
            }

            const data = await resp.json();
            const content = data.choices?.[0]?.message?.content ?? '';
            // A successful HTTP response can still contain no usable answer
            // (for example, when a reasoning model exhausts its token budget).
            // Let the next configured provider recover instead of stopping the
            // cascade and showing an empty result to the merchant.
            if (typeof content !== 'string' || !content.trim()) {
                throw new Error(`${providerName}: empty response`);
            }
            recordSuccess(providerName);
            return {
                content,
                provider: providerName,
                model: data.model || resolveModel(providerName, task),
                usage: normalizeUsage(data.usage)
            };
        } catch (err) {
            recordFailure(providerName);
            const reason = attempt.signal.aborted && !signal?.aborted
                ? 'deadline exceeded'
                : (err.message || 'provider failed');
            errors.push(`${providerName}: ${reason}`);
        } finally {
            attempt.cleanup();
        }
    }

    const msg = errors.length ? errors.join(' | ') : 'No providers configured';
    const error = new Error(`All AI providers failed: ${msg}`);
    error.providerErrors = errors;
    throw error;
}

// ─── Streaming: fetch a SSE stream + forward / collect ────────────────────────

/**
 * Opens a streaming Chat Completions call to the first available provider and
 * returns the raw `fetch` Response so the caller can pipe it or iterate it.
 */
async function openStream(opts = {}) {
    const {
        task = 'chatbot',
        messages,
        temperature,
        maxTokens,
        jsonMode,
        jsonSchema,
        signal,
        timeoutMs = 55_000
    } = opts;

    const priority = getConfiguredProviders({ task, streaming: true });
    const errors = [];
    const deadlineAt = Date.now() + Math.max(1, Number(timeoutMs) || 55_000);

    for (let index = 0; index < priority.length; index++) {
        const providerName = priority[index];
        const provider = PROVIDERS[providerName];
        if (isCircuitOpen(providerName)) { errors.push(`${providerName}: circuit open`); continue; }

        const attemptTimeoutMs = getAttemptTimeoutMs(deadlineAt, priority.length - index);
        if (attemptTimeoutMs <= 0 || signal?.aborted) break;
        const attempt = createAttemptController(signal, attemptTimeoutMs);

        try {
            const resp = await fetch(`${provider.baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${provider.apiKey()}`,
                    'Content-Type': 'application/json',
                    'Accept': 'text/event-stream'
                },
                body: JSON.stringify(buildBody({
                    provider: providerName,
                    task,
                    messages,
                    temperature,
                    maxTokens,
                    jsonMode,
                    jsonSchema,
                    stream: true
                })),
                signal: attempt.signal
            });

            if (!resp.ok) {
                const txt = await resp.text().catch(() => '');
                throw new Error(providerHttpErrorMessage(providerName, resp.status, txt));
            }

            // Keep the deadline active while the body is consumed. Otherwise a
            // provider can send headers and hold the serverless function open.
            // streamChat records success only after receiving usable content;
            // headers alone must not reset repeated empty-stream failures.
            return {
                response: resp,
                provider: providerName,
                model: resolveModel(providerName, task),
                cleanup: attempt.cleanup
            };
        } catch (err) {
            attempt.cleanup();
            recordFailure(providerName);
            const reason = attempt.signal.aborted && !signal?.aborted
                ? 'deadline exceeded'
                : (err.message || 'provider failed');
            errors.push(`${providerName}: ${reason}`);
        }
    }

    const msg = errors.length ? errors.join(' | ') : 'No streaming providers configured';
    const error = new Error(`All streaming providers failed: ${msg}`);
    error.providerErrors = errors;
    throw error;
}

/**
 * Iterate an SSE chat-completions stream, calling onToken(deltaText) per chunk.
 * Returns the full concatenated text.
 */
export async function streamChat(opts = {}) {
    const { onToken } = opts;
    const { response, provider, model, cleanup } = await openStream(opts);
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let full = '';
    let usage = null;

    function consumeLine(line) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) return;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') return;
        let json;
        try {
            json = JSON.parse(payload);
        } catch {
            return; // Ignore malformed provider frames.
        }
        if (json.usage) usage = normalizeUsage(json.usage);
        const delta = json.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
            full += delta;
            if (onToken) onToken(delta);
        }
    }

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) consumeLine(line);
        }
        // Some gateways close after the final data frame without a newline.
        consumeLine(buffer + decoder.decode());
        if (!full.trim()) throw new Error(`${provider}: empty streaming response`);
        recordSuccess(provider);
    } catch (error) {
        recordFailure(provider);
        throw error;
    } finally {
        cleanup();
        reader.releaseLock?.();
    }

    return { content: full, provider, model, usage };
}

/**
 * Pipe a provider SSE stream directly to an HTTP response — lowest client
 * latency. Wraps each token in our own simpler event shape:
 *
 *   data: {"t":"<delta>"}\n\n
 *   ...
 *   data: {"done":true,"provider":"cerebras","model":"gpt-oss-120b"}\n\n
 */
export async function pipeSSEToResponse(res, opts = {}) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let provider = null;
    let model = null;
    let full = '';

    try {
        const { content, provider: p, model: m } = await streamChat({
            ...opts,
            onToken: (delta) => {
                full += delta;
                res.write(`data: ${JSON.stringify({ t: delta })}\n\n`);
            }
        });
        provider = p;
        model = m;
        res.write(`data: ${JSON.stringify({ done: true, provider, model, length: content.length })}\n\n`);
        // Optional structured trailer: lets a caller attach the same processed
        // payload its classic JSON path would have returned (e.g. the wizard's
        // suggestions/nextStep) after the token stream, before the stream ends.
        if (typeof opts.finalFrame === 'function') {
            try {
                const frame = opts.finalFrame({ content, provider, model });
                if (frame) res.write(`data: ${JSON.stringify({ result: frame })}\n\n`);
            } catch (error) {
                console.error('SSE final frame failed:', error.message);
                res.write(`data: ${JSON.stringify({ error: 'final_frame_failed' })}\n\n`);
            }
        }
    } catch (err) {
        console.error('AI stream failed:', err.message);
        const code = /deadline|abort|timeout/i.test(err.message || '')
            ? 'ai_timeout'
            : 'ai_stream_failed';
        res.write(`data: ${JSON.stringify({ error: code })}\n\n`);
    } finally {
        res.end();
    }

    return { content: full, provider, model };
}

// ─── Utility: robust JSON extraction (fallback when provider can't honor json_schema) ─

export function extractJson(text) {
    if (!text || typeof text !== 'string') return null;
    // Try direct parse first (when json_object was honored)
    try {
        return JSON.parse(text);
    } catch { /* fallthrough */ }
    // Strip ```json fences
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenced) {
        try { return JSON.parse(fenced[1]); } catch { /* fallthrough */ }
    }
    // Greedy brace match
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first !== -1 && last > first) {
        try { return JSON.parse(text.slice(first, last + 1)); } catch { /* noop */ }
    }
    return null;
}
