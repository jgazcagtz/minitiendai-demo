import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = vi.hoisted(() => ({
  db: null,
  chatCheck: { ok: true },
  botToken: 'test-bot-token',
  storeUpdates: []
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: vi.fn(async () => true),
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'telegram-bind-test');
    return 'telegram-bind-test';
  },
  handleCors: () => false,
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => ({ uid: 'u1', admin: false })
}));

vi.mock('../api/lib/telegram.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getTelegramChat: async ({ chatId }) => {
    state.chatCheck.requestedChatId = chatId;
    return state.chatCheck;
  }
}));

const { default: telegramBindHandler } = await import('../api/telegram-bind.js');
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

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

function fakeReq(body) {
  return { method: 'POST', url: '/api/telegram-bind', headers: {}, body };
}

function fakeDb({ store = { userId: 'u1' } } = {}) {
  return {
    collection(name) {
      if (name !== 'stores') throw new Error(`unexpected collection ${name}`);
      return {
        doc(id) {
          return {
            get: async () => ({ id, exists: store != null, data: () => store }),
            update: async (patch) => {
              state.storeUpdates.push({ id, patch });
            }
          };
        }
      };
    }
  };
}

function withBotToken(value, fn) {
  const original = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = value;
  return fn().finally(() => {
    process.env.TELEGRAM_BOT_TOKEN = original;
  });
}

describe('POST /api/telegram-bind (audit A3)', () => {
  beforeEach(() => {
    state.db = fakeDb();
    state.chatCheck = { ok: true };
    state.storeUpdates = [];
  });

  it('rejects non-numeric chat IDs without touching the bot or Firestore', async () => {
    const res = await withBotToken(state.botToken, async () =>
      telegramBindHandler(fakeReq({ storeId: 'store1', chatId: '<script>alarm(1)</script>' }), fakeRes()));
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('telegram_chat_invalid_format');
    expect(state.chatCheck.requestedChatId).toBeUndefined();
    expect(state.storeUpdates).toHaveLength(0);
  });

  it('fails closed when the server has no bot token', async () => {
    const res = await withBotToken('', async () =>
      telegramBindHandler(fakeReq({ storeId: 'store1', chatId: '123456789' }), fakeRes()));
    expect(res.statusCode).toBe(503);
    expect(res.body.error.code).toBe('telegram_not_configured');
    expect(state.storeUpdates).toHaveLength(0);
  });

  it('refuses to bind a chat the bot cannot reach', async () => {
    state.chatCheck = { ok: false, description: 'Bad Request: chat not found' };
    const res = await withBotToken(state.botToken, async () =>
      telegramBindHandler(fakeReq({ storeId: 'store1', chatId: '123456789' }), fakeRes()));
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('telegram_chat_not_reachable');
    expect(state.storeUpdates).toHaveLength(0);
  });

  it('rejects stores owned by someone else', async () => {
    state.db = fakeDb({ store: { userId: 'someone-else' } });
    const res = await withBotToken(state.botToken, async () =>
      telegramBindHandler(fakeReq({ storeId: 'store1', chatId: '123456789' }), fakeRes()));
    expect(res.statusCode).toBe(403);
    expect(state.storeUpdates).toHaveLength(0);
  });

  it('validates the chat against the bot before persisting it', async () => {
    const res = await withBotToken(state.botToken, async () =>
      telegramBindHandler(fakeReq({ storeId: 'store1', chatId: '-1001234567890' }), fakeRes()));
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('bound');
    expect(state.chatCheck.requestedChatId).toBe('-1001234567890');
    expect(state.storeUpdates).toHaveLength(1);
    expect(state.storeUpdates[0].patch.telegramChatId).toBe('-1001234567890');
  });

  it('clears the binding on an empty chatId without a bot round-trip', async () => {
    const res = await withBotToken('', async () =>
      telegramBindHandler(fakeReq({ storeId: 'store1', chatId: '   ' }), fakeRes()));
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('cleared');
    expect(state.chatCheck.requestedChatId).toBeUndefined();
    expect(state.storeUpdates).toHaveLength(1);
    expect(state.storeUpdates[0].patch.telegramChatId).toBe('');
  });
});

describe('dashboard no longer writes telegramChatId from the browser (audit A3)', () => {
  const source = readFileSync(join(repoRoot, 'js', 'dashboard.js'), 'utf8');

  it('contains no direct Firestore update of telegramChatId', () => {
    expect(source).not.toMatch(/collection\('stores'\)[\s\S]{0,300}?telegramChatId/);
  });

  it('binds through the server-side endpoint instead', () => {
    expect(source).toContain("'/api/telegram-bind'");
  });

  it('keeps telegramChatId out of the settings-form payload', () => {
    expect(source).not.toContain('telegramChatId: form.querySelector');
  });
});
