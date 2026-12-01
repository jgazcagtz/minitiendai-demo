import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/auth-middleware.js', () => ({
  FieldValue: {
    increment: (value) => ({ __increment: value }),
    serverTimestamp: () => ({ __serverTimestamp: true })
  },
  checkCsrf: vi.fn(),
  checkRateLimit: vi.fn(),
  getFirestoreDb: vi.fn(),
  handleCors: vi.fn(),
  verifyAuth: vi.fn(),
  sanitizePrompt(value, { maxLength = 5000 } = {}) {
    // eslint-disable-next-line no-control-regex -- deliberate C0/control strip mirroring the real sanitizer
    return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, maxLength).trim();
  },
  getRequestId(req, res) {
    const id = req.headers?.['x-request-id'] || 'request-test';
    res.setHeader?.('x-request-id', id);
    return id;
  },
  sendError: vi.fn(),
  sendOk: vi.fn()
}));

vi.mock('../api/lib/ai-providers.js', async (importOriginal) => ({
  ...(await importOriginal()),
  callChat: vi.fn(),
  pipeSSEToResponse: vi.fn()
}));

import { buildStoreContextPayload, extractAssistantActions, isAssistantDisabled, recordAssistantUsage, sanitizeCustomerContext } from '../api/chatbot.js';
import { sanitizeAssistantDraft } from '../api/assistant-draft.js';
import {
  ASSISTANT_DRAFT_SCHEMA,
  STORE_ASSISTANT_TONES,
  assistantDraftPrompt,
  storeAssistantSystemPrompt,
  storeChatbotFallback
} from '../api/lib/prompts.js';
import { sanitizeAssistantPublicConfig, sanitizeStorefrontStore } from '../api/lib/storefront-dto.js';
import { getProviderPriority, PROVIDER_METADATA } from '../api/lib/ai-providers.js';

const PLATFORM_SUPPORT_WHATSAPP = '+1 (424) 234-5402';

describe('storeAssistantSystemPrompt', () => {
  it('adopts the store persona and merchant facts', () => {
    const prompt = storeAssistantSystemPrompt({
      storeName: 'Tacos El Güero',
      assistantName: 'Sofi',
      tone: 'fun',
      storeType: 'store',
      language: 'es'
    });
    expect(prompt).toContain('Sofi');
    expect(prompt).toContain('Tacos El Güero');
    expect(prompt).toContain('tienda online');
    expect(prompt).toContain('divertido');
    // The store assistant must never route customers to the platform's
    // sales/support channels.
    expect(prompt).not.toContain(PLATFORM_SUPPORT_WHATSAPP);
    expect(prompt).not.toContain('@minitiendai_bot');
  });

  it('labels menu businesses and falls back to a default persona name', () => {
    const prompt = storeAssistantSystemPrompt({ storeName: 'Pizza Nora', storeType: 'menu', language: 'es' });
    expect(prompt).toContain('menú digital');
    expect(prompt).toContain('el asistente de clientes');
  });

  it('supports en and pt with store grounding rules', () => {
    for (const language of ['en', 'pt']) {
      const prompt = storeAssistantSystemPrompt({ storeName: 'Café Lúa', language });
      expect(prompt).toContain('Café Lúa');
      expect(prompt.toLowerCase()).toContain(language === 'en' ? 'untrusted data' : 'dados não confiáveis');
      expect(prompt).not.toContain(PLATFORM_SUPPORT_WHATSAPP);
    }
  });

  it('falls back to the friendly tone for unknown tone values', () => {
    const prompt = storeAssistantSystemPrompt({ storeName: 'X', tone: 'sarcastic', language: 'es' });
    expect(prompt).toContain('cercano y cálido');
  });
});

describe('storeChatbotFallback', () => {
  const context = {
    storeName: 'Tacos El Güero',
    assistantName: 'Sofi',
    language: 'es',
    phone: '+5215512345678',
    hours: 'Lun a Sáb, 10:00–20:00',
    shipping: { enabled: true, flatRate: 50, freeShippingThreshold: 500, pickupEnabled: true },
    currency: 'MXN',
    topProducts: ['Torta de asada', 'Taco al pastor', 'Agua de horchata']
  };

  it('answers shipping questions with the merchant facts', () => {
    const reply = storeChatbotFallback('¿cuánto cuesta el envío?', context);
    expect(reply).toContain('50 MXN');
    expect(reply).toContain('500 MXN');
    expect(reply).not.toContain(PLATFORM_SUPPORT_WHATSAPP);
  });

  it('answers hours, greeting and catalog intents without platform pitch', () => {
    expect(storeChatbotFallback('hola!', context)).toContain('Sofi');
    expect(storeChatbotFallback('cuál es su horario?', context)).toContain('10:00–20:00');
    expect(storeChatbotFallback('qué venden?', context)).toContain('Torta de asada');
    const every = [
      storeChatbotFallback('hola', context),
      storeChatbotFallback('envio', context),
      storeChatbotFallback('horario', context),
      storeChatbotFallback('precio', context),
      storeChatbotFallback('venden', context),
      storeChatbotFallback('whatsapp', context),
      storeChatbotFallback('random question', context)
    ].join(' ');
    expect(every).not.toContain('MiniTiendAI es 100% gratis');
    expect(every).not.toContain(PLATFORM_SUPPORT_WHATSAPP);
  });

  it('never leaks undefined placeholders when data is missing', () => {
    const bare = storeChatbotFallback('no sé', { language: 'es' });
    expect(bare).not.toContain('undefined');
    expect(bare).not.toContain('null');
  });

  it('localizes to en and pt', () => {
    expect(storeChatbotFallback('how much is shipping?', { ...context, language: 'en' })).toContain('50 MXN');
    expect(storeChatbotFallback('quanto custa o frete?', { ...context, language: 'pt' })).toContain('50 MXN');
  });
});

describe('buildStoreContextPayload', () => {
  it('surfaces shipping, hours, categories and merchant notes for grounding', () => {
    const payload = buildStoreContextPayload(
      {
        name: 'Tacos El Güero',
        description: 'Taquería de barrio',
        storeType: 'menu',
        currency: 'MXN',
        phone: '+5215512345678',
        businessHours: 'Lun–Sáb 10–20',
        shipping: { enabled: true, flatRate: 50, freeShippingThreshold: 500, pickupEnabled: false },
        instagram: 'tacoselguero',
        assistant: { enabled: true, name: 'Sofi', tone: 'fun', instructions: 'Entrega en 30 min en el centro.' }
      },
      [
        { name: 'Torta de asada', description: 'Con todo', price: 45, available: true },
        { name: 'Agua de horchata', description: '600 ml', price: 25, available: false },
        { name: 42 }
      ],
      [{ name: 'Tortas' }, { name: 'Bebidas' }]
    );

    expect(payload.storeType).toBe('menu');
    expect(payload.hours).toBe('Lun–Sáb 10–20');
    expect(payload.shipping).toEqual({ enabled: true, flatRate: 50, freeShippingThreshold: 500, pickupEnabled: false, pickupAddress: null });
    expect(payload.merchantNotes).toBe('Entrega en 30 min en el centro.');
    expect(payload.categories).toEqual(['Tortas', 'Bebidas']);
    // Unavailable and malformed products never reach the model; survivors
    // carry id + slug so bot answers can deep-link real products.
    expect(payload.products).toEqual([{
      id: 'torta-de-asada',
      slug: 'torta-de-asada',
      name: 'Torta de asada',
      description: 'Con todo',
      price: 45
    }]);
    expect(payload.totalProducts).toBe(1);
    expect(payload.catalogTruncated).toBe(false);
  });

  it('caps the catalog at 20 products, orders by recency and flags truncation', () => {
    const products = Array.from({ length: 40 }, (_, index) => ({
      name: `Producto ${index}`,
      price: index,
      createdAt: new Date(Date.UTC(2026, 0, 1 + index)).toISOString()
    }));
    const payload = buildStoreContextPayload({ name: 'Bulk' }, products, []);
    expect(payload.products).toHaveLength(20);
    // Newest first: the merchant's latest additions are what the model sees.
    expect(payload.products[0].name).toBe('Producto 39');
    expect(payload.products[19].name).toBe('Producto 20');
    expect(payload.totalProducts).toBe(40);
    expect(payload.catalogTruncated).toBe(true);
    expect(payload.shipping).toBeNull();
    expect(payload.merchantNotes).toBeNull();
  });
});

describe('extractAssistantActions', () => {
  const catalog = [
    { id: 'p1', slug: 'cafe-de-olla', name: 'Café de olla', price: 30 },
    { id: 'p2', slug: 'concha', name: 'Concha', price: 18 }
  ];

  it('returns plain text untouched when no trailer is present', () => {
    const { text, actions } = extractAssistantActions('Tenemos conchas recién horneadas 🥐', catalog);
    expect(text).toBe('Tenemos conchas recién horneadas 🥐');
    expect(actions).toEqual([]);
  });

  it('splits the trailer and whitelists resolvable product actions', () => {
    const { text, actions } = extractAssistantActions(
      'Mira el café: <<ACTIONS>>[{"type":"view_product","slug":"cafe-de-olla"},{"type":"add_to_cart","id":"p2","qty":3},{"type":"view_cart"},{"type":"view_product","slug":"no-existe"}]',
      catalog
    );
    expect(text).toBe('Mira el café:');
    expect(actions).toEqual([
      { type: 'view_product', id: 'p1', slug: 'cafe-de-olla', name: 'Café de olla' },
      { type: 'add_to_cart', id: 'p2', slug: 'concha', name: 'Concha', qty: 3 },
      { type: 'view_cart' }
    ]);
  });

  it('caps at 3 actions, clamps qty and ignores malformed JSON', () => {
    const crowded = extractAssistantActions(
      'x <<ACTIONS>>[{"type":"view_cart"},{"type":"view_cart"},{"type":"view_cart"},{"type":"view_cart"}]', catalog
    );
    expect(crowded.actions).toHaveLength(3);
    const clamped = extractAssistantActions('x <<ACTIONS>>[{"type":"add_to_cart","id":"p1","qty":99}]', catalog);
    expect(clamped.actions[0].qty).toBe(20);
    const broken = extractAssistantActions('x <<ACTIONS>>[not json', catalog);
    expect(broken.actions).toEqual([]);
    expect(broken.text).toBe('x');
  });
});

describe('sanitizeCustomerContext', () => {
  it('normalizes the cart snapshot and current product slug', () => {
    const context = sanitizeCustomerContext({
      cart: [
        { name: 'Concha', quantity: 2, variants: 'Tamaño: Grande' },
        { name: '', quantity: 5 }
      ],
      currentProduct: 'Café de Olla'
    });
    expect(context).toEqual({
      cart: [{ name: 'Concha', quantity: 2, variants: 'Tamaño: Grande' }],
      cartItems: 2,
      currentProduct: 'café de olla'
    });
  });

  it('returns null without a cart or current product', () => {
    expect(sanitizeCustomerContext({})).toBeNull();
    expect(sanitizeCustomerContext(null)).toBeNull();
    expect(sanitizeCustomerContext({ cart: [] })).toBeNull();
  });
});

describe('isAssistantDisabled', () => {
  it('treats absent or enabled config as on, explicit false as off', () => {
    expect(isAssistantDisabled({})).toBe(false);
    expect(isAssistantDisabled({ assistant: { enabled: true } })).toBe(false);
    expect(isAssistantDisabled({ assistant: { name: 'Sofi' } })).toBe(false);
    expect(isAssistantDisabled({ assistant: { enabled: false } })).toBe(true);
    expect(isAssistantDisabled(null)).toBe(false);
  });
});

describe('sanitizeAssistantPublicConfig', () => {
  it('returns null for absent config (legacy stores stay enabled)', () => {
    expect(sanitizeAssistantPublicConfig(undefined)).toBeNull();
    expect(sanitizeAssistantPublicConfig('nope')).toBeNull();
  });

  it('leaks only the off flag when disabled', () => {
    const config = sanitizeAssistantPublicConfig({ enabled: false, name: 'Sofi', instructions: 'secreto' });
    expect(config).toEqual({ enabled: false });
  });

  it('exposes name/tone/greeting but never merchant instructions', () => {
    const config = sanitizeAssistantPublicConfig({
      enabled: true,
      name: 'Sofi',
      tone: 'fun',
      greeting: '¡Hola!',
      instructions: 'Política interna de la tienda'
    });
    expect(config).toEqual({ enabled: true, name: 'Sofi', greeting: '¡Hola!', tone: 'fun' });
    expect(config.instructions).toBeUndefined();
  });

  it('drops invalid tones and truncates long strings', () => {
    const config = sanitizeAssistantPublicConfig({
      enabled: true,
      tone: 'savage',
      name: 'x'.repeat(80),
      greeting: 'y'.repeat(400)
    });
    expect(config.tone).toBeUndefined();
    expect(config.name).toHaveLength(40);
    expect(config.greeting).toHaveLength(200);
    expect(STORE_ASSISTANT_TONES).toContain('friendly');
  });

  it('is wired into the public storefront DTO', () => {
    const dto = sanitizeStorefrontStore('store1', {
      name: 'Tacos El Güero',
      assistant: { enabled: true, name: 'Sofi', tone: 'fun', greeting: '¡Hola!', instructions: 'interno' }
    });
    expect(dto.assistant).toEqual({ enabled: true, name: 'Sofi', greeting: '¡Hola!', tone: 'fun' });
    const disabled = sanitizeStorefrontStore('store2', { name: 'X', assistant: { enabled: false, name: 'Sofi' } });
    expect(disabled.assistant).toEqual({ enabled: false });
    const legacy = sanitizeStorefrontStore('store3', { name: 'Y' });
    expect(legacy.assistant).toBeUndefined();
  });
});

describe('assistant persona drafting', () => {
  it('returns a prompt with rules and a strict JSON schema', () => {
    const prompt = assistantDraftPrompt({ language: 'es', storeType: 'store' });
    expect(prompt).toContain('REGLAS');
    expect(prompt).toContain('tienda online');
    expect(assistantDraftPrompt({ language: 'en' })).toContain('RULES');
    expect(ASSISTANT_DRAFT_SCHEMA.schema.required).toEqual(['name', 'tone', 'greeting', 'instructions']);
  });

  it('clamps drafts to the exact stored shape', () => {
    const draft = sanitizeAssistantDraft({
      name: '  Aurorita\u0007 '.repeat(3),
      tone: 'savage',
      greeting: 'x'.repeat(400),
      instructions: 'Entrega 30 min\nPago: efectivo\n\u0000bad\n'.repeat(50)
    });
    expect(draft.name.length).toBeLessThanOrEqual(40);
    expect(draft.tone).toBe('friendly');
    expect(draft.greeting).toHaveLength(200);
    expect(draft.instructions.length).toBeLessThanOrEqual(1000);
    expect(draft.instructions).not.toContain('\u0000');
    expect(draft.instructions).toContain('Entrega 30 min');
  });

  it('rejects unusable drafts', () => {
    expect(sanitizeAssistantDraft(null)).toBeNull();
    expect(sanitizeAssistantDraft('text')).toBeNull();
    expect(sanitizeAssistantDraft({ name: '', tone: 'fun', greeting: '', instructions: '' })).toBeNull();
  });

  it('keeps every valid tone', () => {
    for (const tone of STORE_ASSISTANT_TONES) {
      expect(sanitizeAssistantDraft({ name: 'A', tone }).tone).toBe(tone);
    }
  });
});

describe('recordAssistantUsage', () => {
  it('increments the message counter, the daily counter and timestamps server-side', async () => {
    const updates = [];
    const today = new Date().toISOString().slice(0, 10);
    const db = {
      collection: () => ({
        doc: (id) => ({
          get: () => Promise.resolve({ data: () => ({ assistantUsage: { dailyDate: today, dailyCount: 7 } }) }),
          update: (payload) => { updates.push({ id, payload }); return Promise.resolve(); }
        })
      })
    };
    await recordAssistantUsage('store-1', db);
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('store-1');
    expect(updates[0].payload['assistantUsage.messages']).toEqual({ __increment: 1 });
    expect(updates[0].payload['assistantUsage.lastMessageAt']).toEqual({ __serverTimestamp: true });
    expect(updates[0].payload['assistantUsage.dailyDate']).toBe(today);
    expect(updates[0].payload['assistantUsage.dailyCount']).toEqual({ __increment: 1 });
  });

  it('rolls the daily counter over on the first message of a new day', async () => {
    const updates = [];
    const db = {
      collection: () => ({
        doc: () => ({
          get: () => Promise.resolve({ data: () => ({ assistantUsage: { dailyDate: '2020-01-01', dailyCount: 500 } }) }),
          update: (payload) => { updates.push({ payload }); return Promise.resolve(); }
        })
      })
    };
    await recordAssistantUsage('store-1', db);
    expect(updates[0].payload['assistantUsage.dailyCount']).toBe(1);
  });

  it('never rejects (usage must not break the customer reply)', async () => {
    const db = {
      collection: () => ({
        doc: () => ({
          get: () => Promise.reject(new Error('boom')),
          update: () => Promise.reject(new Error('boom'))
        })
      })
    };
    await expect(recordAssistantUsage('store-1', db)).resolves.toBeUndefined();
  });
});

describe('getProviderPriority', () => {
  const original = { ...process.env };

  beforeEach(() => {
    delete process.env.AI_PROVIDER_PRIORITY;
    delete process.env.AI_PROVIDER_PRIORITY_CHATBOT;
  });

  afterEach(() => {
    process.env.AI_PROVIDER_PRIORITY = original.AI_PROVIDER_PRIORITY;
    process.env.AI_PROVIDER_PRIORITY_CHATBOT = original.AI_PROVIDER_PRIORITY_CHATBOT;
    vi.restoreAllMocks();
  });

  it('defaults to the global cascade', () => {
    expect(getProviderPriority()).toEqual(['cerebras', 'glm', 'deepseek']);
    expect(getProviderPriority('chatbot')).toEqual(['cerebras', 'glm', 'deepseek']);
  });

  it('honors a per-task override so chat can prefer DeepSeek', () => {
    process.env.AI_PROVIDER_PRIORITY_CHATBOT = 'deepseek,cerebras';
    expect(getProviderPriority('chatbot')).toEqual(['deepseek', 'cerebras']);
    // Other tasks keep the global order.
    expect(getProviderPriority('products')).toEqual(['cerebras', 'glm', 'deepseek']);
  });

  it('ignores unknown provider names in overrides', () => {
    process.env.AI_PROVIDER_PRIORITY_CHATBOT = 'deepseek,mystery';
    const priority = getProviderPriority('chatbot');
    expect(priority).toEqual(['deepseek']);
    expect(Object.keys(PROVIDER_METADATA)).toContain('deepseek');
  });
});
