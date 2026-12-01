// W13 — premium support over the Telegram bot: /soporte opens a ticket with a
// 24h SLA badge (owner-bound, premium-only chats) and notifies the admin;
// /responder delivers admin replies to the owner chat and reports honestly.
// Unbound chats keep the notification-bot silence.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

const mocks = vi.hoisted(() => ({
  db: null,
  sendTelegramMessage: vi.fn(async () => ({ ok: true }))
}));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), { getFirestoreDb: () => mocks.db });
});
vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: { serverTimestamp: () => 'server-ts' },
  getFirestoreDb: () => mocks.db
}));
vi.mock('../api/lib/agent-runtime.js', () => ({
  startAgentSession: vi.fn(async () => ({})),
  getActiveAgentSession: vi.fn(async () => null),
  runAgentTurn: vi.fn(async () => ({ handled: true })),
  loadAgentCatalog: vi.fn(async () => ({ products: [], categories: [] })),
  buildAgentGreeting: vi.fn(() => 'greeting')
}));
vi.mock('../api/lib/telegram.js', () => ({
  sendTelegramMessage: mocks.sendTelegramMessage,
  formatNewOrderMessage: vi.fn(() => 'order message'),
  formatOrderStatusMessage: vi.fn(() => 'status message'),
  formatTestMessage: vi.fn(() => 'test message'),
  getTelegramChat: vi.fn(async () => ({ ok: true }))
}));

const { default: webhookHandler } = await import('../api/telegram-webhook.js');

const DAY = 24 * 60 * 60 * 1000;
const OWNER_CHAT = 111;
const ADMIN_CHAT = 777;
const STORE_NAME = 'Tacos <b>El Güero</b>';
const boundStore = (overrides = {}) => ({
  userId: 'owner-1', name: STORE_NAME, telegramChatId: String(OWNER_CHAT),
  plan: 'premium', premiumUntil: new Date(Date.now() + 200 * DAY).toISOString(), ...overrides
});

function supportDb({ store = boundStore(), tickets = {} } = {}) {
  const initial = { 'stores/st_1': store };
  for (const [id, ticket] of Object.entries(tickets)) initial[`support_premium/${id}`] = { ticketId: id, ...ticket };
  return mockFirestore(initial);
}

const FULL_ID = 'AbCd1234EfGh5678IjKl';

function seedTicket(db, overrides = {}) {
  const id = overrides.ticketId || FULL_ID;
  db.docs.set(`support_premium/${id}`, { ticketId: id, storeId: 'st_1', storeName: STORE_NAME, ownerId: 'owner-1', channel: 'telegram',
    chatId: String(OWNER_CHAT), message: 'El dominio no conecta', status: 'open', replies: [], createdAt: new Date(Date.now() - 60_000), ...overrides });
  return id;
}

function telegram(text, { chatId = OWNER_CHAT, updateId } = {}) {
  return { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'whsec' },
    body: { update_id: updateId, message: { chat: { id: chatId }, text } } };
}

function response() {
  return { statusCode: 0, body: null,
    setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, end() {} };
}

const sentTo = (chatId) => mocks.sendTelegramMessage.mock.calls
  .filter((call) => String(call[0].chatId) === String(chatId)).map((call) => call[0].text);
const tickets = (db) => [...db.docs.entries()].filter(([path]) => path.startsWith('support_premium/'));

describe('premium support over Telegram (/soporte + /responder)', () => {
  beforeEach(() => {
    mocks.sendTelegramMessage.mockReset();
    mocks.sendTelegramMessage.mockResolvedValue({ ok: true });
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'whsec');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'bottoken');
    delete process.env.ADMIN_TELEGRAM_CHAT_ID;
    mocks.db = supportDb();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('/soporte from a bound premium chat creates a ticket with the 24h SLA badge', async () => {
    await webhookHandler(telegram('/soporte El dominio no conecta'), response());
    const [path, ticket] = tickets(mocks.db)[0];
    expect(path.split('/').at(-1)).toBe(ticket.ticketId);
    expect(ticket).toMatchObject({ storeId: 'st_1', ownerId: 'owner-1', channel: 'telegram', chatId: String(OWNER_CHAT), status: 'open', message: 'El dominio no conecta' });
    // createdAt comes back as a Timestamp; the SLA is 24h from creation.
    expect(ticket.slaDueAt.toMillis() - ticket.createdAt.toMillis()).toBe(DAY);
    expect(sentTo(OWNER_CHAT)[0]).toContain('24 horas');
    expect(sentTo(OWNER_CHAT)[0]).toContain(`#${ticket.ticketId.slice(0, 8)}`);
  });

  it('notifies the admin chat with the short id the /responder command accepts', async () => {
    vi.stubEnv('ADMIN_TELEGRAM_CHAT_ID', String(ADMIN_CHAT));
    await webhookHandler(telegram('/soporte El dominio no conecta'), response());
    const notice = sentTo(ADMIN_CHAT)[0];
    const [, ticket] = tickets(mocks.db)[0];
    expect(notice).toContain(`Ticket #${ticket.ticketId.slice(0, 8)}`);
    expect(notice).toContain('El dominio no conecta');
    expect(notice).toContain(`/responder ${ticket.ticketId.slice(0, 8)} &lt;tu respuesta&gt;`);
  });

  it('stores the message raw and HTML-escapes it where Telegram renders it', async () => {
    vi.stubEnv('ADMIN_TELEGRAM_CHAT_ID', String(ADMIN_CHAT));
    await webhookHandler(telegram('/soporte Mi <script>alert(1)</script> falla'), response());
    const [, ticket] = tickets(mocks.db)[0];
    expect(ticket.message).toBe('Mi <script>alert(1)</script> falla');
    expect(sentTo(ADMIN_CHAT)[0]).toContain('Mi &lt;script&gt;alert(1)&lt;/script&gt; falla');
    expect(sentTo(ADMIN_CHAT)[0]).not.toContain('<script>');
    // The store name is escaped too.
    expect(sentTo(ADMIN_CHAT)[0]).toContain('Tacos &lt;b&gt;El Güero&lt;/b&gt;');
  });

  it('a free owner gets the honest Premium notice instead of silence — and no ticket', async () => {
    mocks.db = supportDb({ store: boundStore({ plan: undefined, premiumUntil: undefined }) });
    await webhookHandler(telegram('/soporte ayuda'), response());
    expect(tickets(mocks.db)).toHaveLength(0);
    expect(sentTo(OWNER_CHAT)[0]).toContain('parte de MiniTiendAI Premium');
  });

  it('/soporte without a message asks for the text instead of creating an empty ticket', async () => {
    await webhookHandler(telegram('/soporte'), response());
    expect(tickets(mocks.db)).toHaveLength(0);
    expect(sentTo(OWNER_CHAT)[0]).toContain('/soporte');
  });

  it('an unbound chat stays silent: no ticket, no reply loop, no agent run', async () => {
    await webhookHandler(telegram('/soporte ayuda', { chatId: 999 }), response());
    expect(tickets(mocks.db)).toHaveLength(0);
    expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
  });

  it('caps tickets per chat so one owner cannot flood the admin inbox', async () => {
    vi.stubEnv('ADMIN_TELEGRAM_CHAT_ID', String(ADMIN_CHAT));
    const now = Date.now();
    mocks.db = supportDb({ tickets: {
      t1: { chatId: String(OWNER_CHAT), channel: 'telegram', status: 'open', createdAt: new Date(now - 60_000) },
      t2: { chatId: String(OWNER_CHAT), channel: 'telegram', status: 'answered', createdAt: new Date(now - 120_000) },
      t3: { chatId: String(OWNER_CHAT), channel: 'telegram', status: 'open', createdAt: new Date(now - 300_000) }
    } });
    await webhookHandler(telegram('/soporte otro más'), response());
    expect(tickets(mocks.db)).toHaveLength(3);
    expect(sentTo(OWNER_CHAT)[0]).toContain('Ya recibimos tus mensajes recientes');
    expect(sentTo(ADMIN_CHAT)).toHaveLength(0);
  });

  it('a redelivered /soporte update creates exactly one ticket', async () => {
    await webhookHandler(telegram('/soporte El dominio no conecta', { updateId: 5001 }), response());
    const second = response();
    await webhookHandler(telegram('/soporte El dominio no conecta', { updateId: 5001 }), second);
    expect(second.statusCode).toBe(200);
    expect(tickets(mocks.db)).toHaveLength(1);
  });

  describe('/responder (admin chat only)', () => {
    beforeEach(() => {
      vi.stubEnv('ADMIN_TELEGRAM_CHAT_ID', String(ADMIN_CHAT));
    });

    it('stores the reply, marks the ticket answered and delivers it to the owner chat', async () => {
      const id = seedTicket(mocks.db);
      await webhookHandler(telegram(`/responder ${id} Ya revisamos tu dominio; faltaba el CNAME.`, { chatId: ADMIN_CHAT }), response());
      const ticket = mocks.db.docs.get(`support_premium/${id}`);
      expect(ticket.status).toBe('answered');
      expect(ticket.replies).toHaveLength(1);
      expect(ticket.replies[0]).toMatchObject({ text: 'Ya revisamos tu dominio; faltaba el CNAME.', by: 'admin' });
      const ownerMessage = sentTo(OWNER_CHAT)[0];
      expect(ownerMessage).toContain(`Respuesta a tu ticket #${id.slice(0, 8)}`);
      expect(ownerMessage).toContain('Ya revisamos tu dominio; faltaba el CNAME.');
      expect(sentTo(ADMIN_CHAT).at(-1)).toBe('✅ Respuesta entregada al dueño.');
    });

    it('accepts the short id shown in the ticket badge', async () => {
      seedTicket(mocks.db);
      await webhookHandler(telegram(`/responder #${FULL_ID.slice(0, 8)} Listo`, { chatId: ADMIN_CHAT }), response());
      expect(mocks.db.docs.get(`support_premium/${FULL_ID}`).status).toBe('answered');
    });

    it('tells the admin when Telegram did NOT deliver (blocked bot)', async () => {
      const id = seedTicket(mocks.db);
      mocks.sendTelegramMessage.mockImplementation(async ({ chatId }) => (
        String(chatId) === String(OWNER_CHAT) ? { ok: false, description: 'Forbidden: bot was blocked by the user' } : { ok: true }));
      await webhookHandler(telegram(`/responder ${id} Hola`, { chatId: ADMIN_CHAT }), response());
      // The reply is kept on the ticket, and the admin is told the truth.
      expect(mocks.db.docs.get(`support_premium/${id}`).replies).toHaveLength(1);
      expect(sentTo(ADMIN_CHAT).at(-1)).toContain('Telegram no la entregó');
      expect(sentTo(ADMIN_CHAT).at(-1)).not.toContain('✅');
    });

    it('is ignored silently from any chat that is not the admin chat', async () => {
      const id = seedTicket(mocks.db);
      await webhookHandler(telegram(`/responder ${id} suplantacion`, { chatId: 999 }), response());
      const ticket = mocks.db.docs.get(`support_premium/${id}`);
      expect(ticket.replies).toHaveLength(0);
      expect(ticket.status).toBe('open');
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('answers nobody while ADMIN_TELEGRAM_CHAT_ID is not configured', async () => {
      delete process.env.ADMIN_TELEGRAM_CHAT_ID;
      const id = seedTicket(mocks.db);
      await webhookHandler(telegram(`/responder ${id} hola`, { chatId: ADMIN_CHAT }), response());
      expect(mocks.db.docs.get(`support_premium/${id}`).replies).toHaveLength(0);
      expect(mocks.sendTelegramMessage).not.toHaveBeenCalled();
    });

    it('rejects an unknown or ambiguous ticket id and a missing text', async () => {
      seedTicket(mocks.db);
      await webhookHandler(telegram('/responder ZZZZ9999 hola', { chatId: ADMIN_CHAT }), response());
      expect(sentTo(ADMIN_CHAT).at(-1)).toBe('Ticket no encontrado.');
      await webhookHandler(telegram('/responder hola', { chatId: ADMIN_CHAT }), response());
      expect(sentTo(ADMIN_CHAT).at(-1)).toContain('Uso: /responder');
      // Two tickets sharing a prefix: refuse to guess.
      seedTicket(mocks.db, { ticketId: 'Prefix11122233344455' });
      seedTicket(mocks.db, { ticketId: 'Prefix19998887776655' });
      await webhookHandler(telegram('/responder Prefix1 hola', { chatId: ADMIN_CHAT }), response());
      expect(sentTo(ADMIN_CHAT).at(-1)).toBe('Ticket no encontrado.');
      expect(mocks.db.docs.get('support_premium/Prefix11122233344455').status).toBe('open');
      expect(mocks.db.docs.get('support_premium/Prefix19998887776655').status).toBe('open');
      // A prefix that matches exactly one ticket resolves.
      await webhookHandler(telegram('/responder Prefix11 listo', { chatId: ADMIN_CHAT }), response());
      expect(mocks.db.docs.get('support_premium/Prefix11122233344455').status).toBe('answered');
      expect(mocks.db.docs.get('support_premium/Prefix19998887776655').status).toBe('open');
    });

    it('never lets an odd id reach Firestore as a document path', async () => {
      await webhookHandler(telegram('/responder ../../etc hola', { chatId: ADMIN_CHAT }), response());
      expect(sentTo(ADMIN_CHAT).at(-1)).toBe('Ticket no encontrado.');
    });
  });
});
