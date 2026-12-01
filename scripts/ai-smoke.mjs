#!/usr/bin/env node

import { loadEnvFileFromArgs } from './lib/load-env.mjs';

loadEnvFileFromArgs();
const { callChat, listConfiguredProviders } = await import('../api/lib/ai-providers.js');

const configured = listConfiguredProviders();
if (configured.length === 0) throw new Error('No AI providers are configured');

const originalPriority = process.env.AI_PROVIDER_PRIORITY;
for (const [name] of configured) {
  process.env.AI_PROVIDER_PRIORITY = name;
  const result = await callChat({
    task: 'chatbot',
    messages: [{ role: 'user', content: 'Reply with exactly OK.' }],
    temperature: 0,
    // Reasoning-capable models count their internal reasoning against this
    // budget; 16 tokens can finish before emitting the requested visible text.
    maxTokens: 128,
    timeoutMs: 30_000
  });
  if (!result.content?.trim()) throw new Error(`${name} returned an empty response`);
  console.log(`[ai-smoke] provider=${result.provider} model=${result.model} status=ok`);
}

if (originalPriority) process.env.AI_PROVIDER_PRIORITY = originalPriority;
else delete process.env.AI_PROVIDER_PRIORITY;
