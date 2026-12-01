// Telegram deep-link bind (2026-11 growth sprint): /api/telegram-bind-start
// issues a one-time short-TTL token bound to store+owner; the bot webhook
// (/api/telegram-webhook) redeems it and is the only writer of
// stores.telegramChatId on that path. Plain ESM mocks, no vm.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({
  db: null,
  sent: [],
  botToken: 'test-bot-token',
  botUsername: 'minitiendai_bot',
  webhookSecret: 'whsec-test',
  storeUpdates: [],
  tokenWrites: [],
  tokenUpdates: [],
  tokenDeletes: [],
  purged: []
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: vi.fn(async () => true),
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'telegram-bind-start-test');
    return 'telegram-bind-start-test';
  },
  handleCors: () => false,
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => ({ uid: 'u1', admin: false })
}));

vi.mock('../api/lib/telegram.js', async (importOriginal) => ({
  ...(await importOriginal()),
  sendTelegramMessage: async ({ chatId, text }) => {
    state.sent.push({ chatId, text });
    return { ok: true };
  }
}));

const { default: bindStartHandler, BIND_TOKEN_TTL_MS } = await import('../api/telegram-bind-start.js');
const { default: webhookHandler, secretMatches } = await import('../api/telegram-webhook.js');

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    ended: false,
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
    },
    end() {
      this.ended = true;
      return this;
    }
  };
}

function fakeReq(body, headers = {}) {
  return { method: 'POST', url: '/api/x', headers, body };
}

// Minimal Firestore surface: token docs live in memory so TTL and one-time
// semantics are exercised against real document state.
function fakeDb({ store = { userId: 'u1', name: 'Abarrotes QA' } } = {}) {
  const tokenDocs = new Map();
  return {
    __tokenDocs: tokenDocs,
    collection(name) {
      if (name === 'stores') {
        return {
          doc(id) {
            const ref = {
              id,
              get: async () => ({ id, exists: store != null, data: () => store, ref: null }),
              update: async (patch) => {
                state.storeUpdates.push({ id, patch });
              }
            };
            ref.get = async () => ({ id, exists: store != null, data: () => store, ref });
            return ref;
          }
        };
      }
      if (name === 'telegram_bind_tokens') {
        return {
          doc(id) {
            const ref = {
              id,
              get: async () => ({
                id,
                exists: tokenDocs.has(id),
                data: () => tokenDocs.get(id),
                ref: null
              }),
              set: async (data) => {
                tokenDocs.set(id, data);
                state.tokenWrites.push({ id, data });
              },
              update: async (patch) => {
                tokenDocs.set(id, { ...tokenDocs.get(id), ...patch });
                state.tokenUpdates.push({ id, patch });
              },
              delete: async () => {
                tokenDocs.delete(id);
                state.tokenDeletes.push(id);
              }
            };
            ref.get = async () => ({
              id,
              exists: tokenDocs.has(id),
              data: () => tokenDocs.get(id),
              ref
            });
            return ref;
          },
          where: () => ({
            get: async () => ({
              forEach(callback) {
                [...tokenDocs.keys()].forEach((id) => {
                  state.purged.push(id);
                  callback({ id, ref: { delete: async () => tokenDocs.delete(id) } });
                });
              }
            })
          })
        };
      }
      throw new Error(`unexpected collection ${name}`);
    }
  };
}

function withEnv(overrides, fn) {
  const originals = {};
  for (const [key, value] of Object.entries(overrides)) {
    originals[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return fn().finally(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function env() {
  return {
    TELEGRAM_BOT_TOKEN: state.botToken,
    TELEGRAM_BOT_USERNAME: state.botUsername,
    TELEGRAM_WEBHOOK_SECRET: state.webhookSecret
  };
}

function startUpdate(token, chatId = '123456789') {
  return { message: { text: token ? `/start ${token}` : '/start', chat: { id: Number(chatId) } } };
}

describe('POST /api/telegram-bind-start', () => {
  beforeEach(() => {
    state.db = fakeDb();
    state.sent = [];
    state.storeUpdates = [];
    state.tokenWrites = [];
    state.tokenUpdates = [];
    state.tokenDeletes = [];
    state.purged = [];
  });

  it('issues a one-time token with a short TTL bound to store+owner', async () => {
    const res = await withEnv(env(), () =>
      bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes()));
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('issued');
    expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{20,128}$/);
    expect(res.body.link).toBe(`https://t.me/${state.botUsername}?start=${res.body.token}`);
    expect(res.body.expiresInMs).toBe(BIND_TOKEN_TTL_MS);
    expect(BIND_TOKEN_TTL_MS).toBeLessThanOrEqual(15 * 60 * 1000);
    expect(state.tokenWrites).toHaveLength(1);
    const write = state.tokenWrites[0].data;
    expect(write.storeId).toBe('store1');
    expect(write.ownerId).toBe('u1');
    expect(write.redeemedAt).toBeNull();
    expect(write.expiresAt.getTime() - write.createdAt.getTime()).toBe(BIND_TOKEN_TTL_MS);
  });

  it('purges previous live tokens for the store before issuing', async () => {
    await withEnv(env(), async () => {
      await bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes());
      const second = await bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes());
      expect(state.purged).toEqual([state.tokenWrites[0].id]);
      expect(state.tokenWrites).toHaveLength(2);
      expect(second.body.token).not.toBe(state.tokenWrites[0].id);
    });
  });

  it('fails closed without bot token or bot username', async () => {
    const noToken = await withEnv({ ...env(), TELEGRAM_BOT_TOKEN: '' }, () =>
      bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes()));
    expect(noToken.statusCode).toBe(503);
    expect(noToken.body.error.code).toBe('telegram_not_configured');

    const noUsername = await withEnv({ ...env(), TELEGRAM_BOT_USERNAME: '' }, () =>
      bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes()));
    expect(noUsername.statusCode).toBe(503);
    expect(state.tokenWrites).toHaveLength(0);
  });

  it('rejects unknown stores and stores owned by someone else', async () => {
    state.db = fakeDb({ store: null });
    const missing = await withEnv(env(), () => bindStartHandler(fakeReq({ storeId: 'nope' }), fakeRes()));
    expect(missing.statusCode).toBe(404);

    state.db = fakeDb({ store: { userId: 'someone-else' } });
    const foreign = await withEnv(env(), () => bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes()));
    expect(foreign.statusCode).toBe(403);
    expect(state.tokenWrites).toHaveLength(0);
  });
});

describe('POST /api/telegram-webhook (token redeem)', () => {
  beforeEach(async () => {
    state.db = fakeDb();
    state.sent = [];
    state.storeUpdates = [];
    state.tokenWrites = [];
    state.tokenUpdates = [];
    state.tokenDeletes = [];
    state.purged = [];
    await withEnv(env(), async () => {
      const res = await bindStartHandler(fakeReq({ storeId: 'store1' }), fakeRes());
      state.token = res.body.token;
    });
  });

  it('rejects updates without the secret token header (fail closed)', async () => {
    const res = await withEnv(env(), () => webhookHandler(fakeReq(startUpdate(state.token)), fakeRes()));
    expect(res.statusCode).toBe(403);
    expect(secretMatches('nope', 'whsec-test')).toBe(false);
    expect(secretMatches('whsec-test', 'whsec-test')).toBe(true);
  });

  it('redeems a valid token once and writes telegramChatId server-side', async () => {
    const headers = { 'x-telegram-bot-api-secret-token': state.webhookSecret };
    const res = await withEnv(env(), () => webhookHandler(fakeReq(startUpdate(state.token, '99887766'), headers), fakeRes()));
    expect(res.statusCode).toBe(200);
    expect(state.storeUpdates).toHaveLength(1);
    expect(state.storeUpdates[0].id).toBe('store1');
    expect(state.storeUpdates[0].patch.telegramChatId).toBe('99887766');
    expect(state.storeUpdates[0].patch.telegramBindMethod).toBe('deep_link');
    expect(state.tokenUpdates).toHaveLength(1);
    expect(state.tokenUpdates[0].patch.redeemedAt).toBeTruthy();
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0].chatId).toBe('99887766');
  });

  it('is one-time: a second /start with the same token changes nothing but guides the user', async () => {
    const headers = { 'x-telegram-bot-api-secret-token': state.webhookSecret };
    await withEnv(env(), async () => {
      await webhookHandler(fakeReq(startUpdate(state.token, '111'), headers), fakeRes());
      await webhookHandler(fakeReq(startUpdate(state.token, '222'), headers), fakeRes());
    });
    expect(state.storeUpdates).toHaveLength(1);
    expect(state.storeUpdates[0].patch.telegramChatId).toBe('111');
    // Second attempt: no store write, but the bot explains the dead link.
    expect(state.sent).toHaveLength(2);
    expect(state.sent[1].chatId).toBe('222');
    expect(state.sent[1].text).toContain('ya no es válido');
  });

  it('deletes expired tokens and tells the user to issue a fresh link', async () => {
    const db = state.db;
    const binding = db.__tokenDocs.get(state.token);
    binding.expiresAt = new Date(Date.now() - 1000);
    db.__tokenDocs.set(state.token, binding);

    const headers = { 'x-telegram-bot-api-secret-token': state.webhookSecret };
    const res = await withEnv(env(), () => webhookHandler(fakeReq(startUpdate(state.token), headers), fakeRes()));
    expect(res.statusCode).toBe(200);
    expect(state.storeUpdates).toHaveLength(0);
    expect(state.tokenDeletes).toContain(state.token);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0].text).toContain('ya no es válido');
  });

  it('answers bare or malformed /start with bind guidance, stays silent on normal chat, touches no stores', async () => {
    const headers = { 'x-telegram-bot-api-secret-token': state.webhookSecret };
    await withEnv(env(), async () => {
      const plain = await webhookHandler(fakeReq(startUpdate(''), headers), fakeRes());
      expect(plain.statusCode).toBe(200);
      const junk = await webhookHandler(fakeReq(startUpdate('../../etc/passwd'), headers), fakeRes());
      expect(junk.statusCode).toBe(200);
      const chat = await webhookHandler(fakeReq({ message: { text: 'hola', chat: { id: 1 } } }, headers), fakeRes());
      expect(chat.statusCode).toBe(200);
    });
    expect(state.storeUpdates).toHaveLength(0);
    expect(state.tokenUpdates).toHaveLength(0);
    // Both bare and malformed /start get the "how to bind" guidance…
    expect(state.sent).toHaveLength(2);
    for (const send of state.sent) expect(send.text).toContain('Vincular con un clic');
    // …while ordinary text (not /start) stays silent — no reply loops.
  });

  it('refuses redemption when the store changed owners after issue, with guidance', async () => {
    const db = state.db;
    const binding = db.__tokenDocs.get(state.token);
    binding.ownerId = 'previous-owner';
    db.__tokenDocs.set(state.token, binding);

    const headers = { 'x-telegram-bot-api-secret-token': state.webhookSecret };
    const res = await withEnv(env(), () => webhookHandler(fakeReq(startUpdate(state.token), headers), fakeRes()));
    expect(res.statusCode).toBe(200);
    expect(state.storeUpdates).toHaveLength(0);
    expect(state.tokenUpdates).toHaveLength(0);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0].text).toContain('ya no es válido');
  });
});

describe('dashboard deep-link module keeps no client write path', () => {
  const source = readFileSync(new URL('../js/dashboard-telegram-deeplink.js', import.meta.url), 'utf8');

  it('requests links from the server endpoint and never writes telegramChatId', () => {
    expect(source).toContain("'/api/telegram-bind-start'");
    expect(source).not.toMatch(/telegramChatId\s*[:=]/);
    expect(source).not.toMatch(/collection\(/);
    expect(source).not.toMatch(/\.update\(/);
  });

  it('opens the issued t.me deep link with noopener', () => {
    expect(source).toContain("anchor.rel = 'noopener noreferrer'");
  });
});
