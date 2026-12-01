// W15 — WhatsApp agent via merchant Twilio BYO (Zentix pattern hardened):
// signature fail-closed, To→store routing, premium gate, once-only MessageSid
// claim, credential sealing, outbound split/sanitizing, onboarding validation.
// Twilio itself is a fetch stub — zero real calls.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFirestore } from './helpers/mock-firestore.js';

const mocks = vi.hoisted(() => ({
  db: null,
  verifyAuth: vi.fn(),
  runAgentTurn: vi.fn(async () => ({ handled: true })),
  startAgentSession: vi.fn(async () => ({})),
  getActiveAgentSession: vi.fn(async () => null)
}));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const { buildAuthMiddlewareMock } = await import('./helpers/auth-middleware-mock.js');
  return buildAuthMiddlewareMock(await importOriginal(), {
    verifyAuth: mocks.verifyAuth,
    checkRateLimit: vi.fn(async () => true),
    getFirestoreDb: () => mocks.db
  });
});
vi.mock('../api/lib/firebase-admin.js', () => ({
  FieldValue: { serverTimestamp: () => 'server-ts' },
  getFirestoreDb: () => mocks.db
}));
vi.mock('../api/lib/agent-runtime.js', () => ({
  startAgentSession: mocks.startAgentSession,
  getActiveAgentSession: mocks.getActiveAgentSession,
  runAgentTurn: mocks.runAgentTurn
}));

// The credential envelope reuses the payment AES-256-GCM key.
process.env.PAYMENT_CREDENTIAL_KEY = Buffer.alloc(32, 7).toString('base64');
vi.stubEnv('PUBLIC_SITE_ORIGIN', 'https://minitiendai.com');

const { default: webhookHandler } = await import('../api/twilio-webhook.js');
const { default: verifyHandler } = await import('../api/twilio-verify.js');
const {
  normalizeTwilioPhone, sendTwilioWhatsApp, sealTwilioCredentials, toWhatsAppText,
  twilioSignature, twilioSignatureMatches, twilioWebhookUrl, twilioWebhookUrlCandidates,
  verifyTwilioChannel
} = await import('../api/lib/twilio.js');
const { decryptCredentials } = await import('../api/lib/payment-config.js');

const ACCOUNT_SID = 'AC11111111111111111111111111111111';
const AUTH_TOKEN = 'twilio-auth-token-placeholder-1234';
const CHANNEL_PHONE = '+5215512345678';
const BUYER_PHONE = '+525599887766';
const MESSAGE_SID = 'SM1234567890abcdef1234567890abcdef';
const DAY = 24 * 60 * 60 * 1000;
const STORE = {
  userId: 'owner-1', name: 'Tienda WA', defaultLocale: 'es', plan: 'premium',
  premiumUntil: new Date(Date.now() + 30 * DAY).toISOString()
};

function channelDb({ store = STORE, channelPhone = CHANNEL_PHONE, authToken = AUTH_TOKEN, breakCredentials = false,
  withChannel = true, active = true } = {}) {
  const initial = { 'stores/st_1': store };
  if (withChannel) {
    initial['twilio_channels/store-st_1'] = {
      phone: channelPhone, storeId: 'st_1', ownerUid: 'owner-1', accountSid: ACCOUNT_SID, active,
      credentials: breakCredentials ? { version: 9 } : sealTwilioCredentials({ accountSid: ACCOUNT_SID, authToken, phone: channelPhone, storeId: 'st_1' })
    };
  }
  return mockFirestore(initial);
}

function twilioBody(overrides = {}) {
  return {
    MessageSid: MESSAGE_SID, AccountSid: ACCOUNT_SID,
    From: `whatsapp:${BUYER_PHONE}`, To: `whatsapp:${CHANNEL_PHONE}`,
    Body: '¿Tienen tacos?', NumMedia: '0', ...overrides
  };
}

function signatureFor(token, url, params) {
  let data = url;
  for (const key of Object.keys(params).sort()) data += key + params[key];
  return createHmac('sha1', token).update(Buffer.from(data, 'utf-8')).digest('base64');
}

function signedRequest(params, { token = AUTH_TOKEN, url = twilioWebhookUrl() } = {}) {
  return { method: 'POST', headers: { 'x-twilio-signature': signatureFor(token, url, params) }, body: params };
}

function responseMock() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    getHeader(name) { return this.headers[name] ?? null; },
    status(value) { this.statusCode = value; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; }
  };
}

// Every Twilio REST call goes through fetch; the stub records the Messages bodies.
function stubTwilioFetch(responder) {
  const calls = [];
  const fetchStub = vi.fn(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return responder ? responder(String(url), init) : { ok: true, status: 201, json: async () => ({ sid: 'SM1' }) };
  });
  vi.stubGlobal('fetch', fetchStub);
  return calls;
}

beforeEach(() => {
  mocks.runAgentTurn.mockReset();
  mocks.runAgentTurn.mockResolvedValue({ handled: true });
  mocks.startAgentSession.mockClear();
  mocks.getActiveAgentSession.mockReset();
  mocks.getActiveAgentSession.mockResolvedValue(null);
  mocks.verifyAuth.mockResolvedValue({ uid: 'owner-1' });
  mocks.db = channelDb();
  // Zero real network in CI: reaching Twilio without stubTwilioFetch() fails
  // loudly here instead of calling the provider.
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unexpected real fetch in test'); }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('twilio signature + phone helpers', () => {
  const params = twilioBody();

  it('validates the exact HMAC-SHA1 over URL + sorted params', () => {
    expect(twilioSignature(AUTH_TOKEN, twilioWebhookUrl(), params, signatureFor(AUTH_TOKEN, twilioWebhookUrl(), params))).toBe(true);
  });

  it('rejects a wrong token, a foreign URL, a missing signature and tampered params', () => {
    const signature = signatureFor(AUTH_TOKEN, twilioWebhookUrl(), params);
    expect(twilioSignature('other-token', twilioWebhookUrl(), params, signature)).toBe(false);
    expect(twilioSignature(AUTH_TOKEN, 'https://evil.example/api/twilio-webhook', params, signature)).toBe(false);
    expect(twilioSignature(AUTH_TOKEN, `${twilioWebhookUrl()}/extra`, params, signature)).toBe(false);
    expect(twilioSignature(AUTH_TOKEN, twilioWebhookUrl(), params, '')).toBe(false);
    expect(twilioSignature(AUTH_TOKEN, twilioWebhookUrl(), { ...params, Body: 'spoofed' }, signature)).toBe(false);
    expect(twilioSignature(AUTH_TOKEN, twilioWebhookUrl(), { ...params, From: 'whatsapp:+525500000000' }, signature)).toBe(false);
  });

  it('accepts only the two constant platform URLs (apex and its www sibling) — never a request-derived host', () => {
    const candidates = twilioWebhookUrlCandidates();
    expect(candidates).toEqual(['https://minitiendai.com/api/twilio-webhook', 'https://www.minitiendai.com/api/twilio-webhook']);
    const wwwSignature = signatureFor(AUTH_TOKEN, 'https://www.minitiendai.com/api/twilio-webhook', params);
    expect(twilioSignatureMatches(AUTH_TOKEN, params, wwwSignature)).toBe(true);
    const foreign = signatureFor(AUTH_TOKEN, 'https://tienda-propia.mx/api/twilio-webhook', params);
    expect(twilioSignatureMatches(AUTH_TOKEN, params, foreign)).toBe(false);
  });

  it('normalizes whatsapp: prefixes and separators', () => {
    expect(normalizeTwilioPhone('whatsapp:+52155 1234 5678')).toBe(CHANNEL_PHONE);
    expect(normalizeTwilioPhone('+52-155-12345678')).toBe(CHANNEL_PHONE);
  });

  it('strips HTML-looking tags from outbound text and keeps WhatsApp asterisks', () => {
    expect(toWhatsAppText('  <b>Hola</b>, tenemos *tacos*  ')).toBe('Hola, tenemos *tacos*');
    expect(toWhatsAppText('Cuesta < $100 y > $50')).toBe('Cuesta < $100 y > $50');
  });
});

describe('outbound WhatsApp send', () => {
  it('sends through the REST API with the merchant creds and whatsapp: prefixes', async () => {
    const calls = stubTwilioFetch();
    const result = await sendTwilioWhatsApp({
      accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, from: CHANNEL_PHONE, to: `whatsapp:${BUYER_PHONE}`, text: '<i>Hola</i>'
    });
    expect(result).toMatchObject({ ok: true, sent: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`);
    expect(calls[0].init.headers.Authorization).toBe(`Basic ${Buffer.from(`${ACCOUNT_SID}:${AUTH_TOKEN}`).toString('base64')}`);
    const body = new URLSearchParams(calls[0].init.body);
    expect(body.get('From')).toBe(`whatsapp:${CHANNEL_PHONE}`);
    expect(body.get('To')).toBe(`whatsapp:${BUYER_PHONE}`);
    expect(body.get('Body')).toBe('Hola');
  });

  it('splits long texts on whitespace and caps the number of messages per turn', async () => {
    const calls = stubTwilioFetch();
    const WORD = 'palabra ';
    const WORDS_PER_CHUNK = Math.floor(1500 / WORD.length);
    const long = WORD.repeat(WORDS_PER_CHUNK * 5); // five chunks' worth
    const result = await sendTwilioWhatsApp({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, from: CHANNEL_PHONE, to: BUYER_PHONE, text: long });
    expect(result).toMatchObject({ ok: true, sent: 3, partial: true });
    const bodies = calls.map((call) => new URLSearchParams(call.init.body).get('Body'));
    expect(bodies).toHaveLength(3);
    // Whole words only, never a cut in the middle, never over the limit.
    for (const chunk of bodies) {
      expect(chunk).toBe(Array(WORDS_PER_CHUNK).fill('palabra').join(' '));
      expect(chunk.length).toBeLessThanOrEqual(1500);
    }
  });

  it('never reports a send that Twilio rejected, and never leaks the provider body', async () => {
    stubTwilioFetch(() => ({ ok: false, status: 401, json: async () => ({ message: 'secret leak attempt' }) }));
    const result = await sendTwilioWhatsApp({ accountSid: ACCOUNT_SID, authToken: 'wrong', from: CHANNEL_PHONE, to: BUYER_PHONE, text: 'Hola' });
    expect(result).toEqual({ ok: false, sent: 0, error: 'twilio_http_401' });
  });

  it('refuses incomplete parameters before any network call', async () => {
    const calls = stubTwilioFetch();
    const result = await sendTwilioWhatsApp({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, from: CHANNEL_PHONE, to: BUYER_PHONE, text: '   ' });
    expect(result).toMatchObject({ ok: false, error: 'twilio_send_params_invalid' });
    expect(calls).toHaveLength(0);
  });
});

describe('twilio webhook (To→store routing + fail-closed signature + once-only claim)', () => {
  it('routes a signed message to the premium store agent without re-creating its session', async () => {
    const session = { storeId: 'st_1', state: { flow: 'idle', cart: [] } };
    mocks.getActiveAgentSession.mockResolvedValue(session);
    const res = responseMock();
    await webhookHandler(signedRequest(twilioBody()), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('<Response></Response>');
    expect(mocks.runAgentTurn).toHaveBeenCalledTimes(1);
    const args = mocks.runAgentTurn.mock.calls[0][1];
    expect(args).toMatchObject({ storeId: 'st_1', channel: 'whatsapp', chatKey: BUYER_PHONE, text: '¿Tienen tacos?', session });
    expect(args.store.plan).toBe('premium');
    // The runtime owns session resume/start: a start here would defeat the 2h TTL.
    expect(mocks.startAgentSession).not.toHaveBeenCalled();
  });

  it('delivers agent text through the Twilio REST API as plain WhatsApp text', async () => {
    const calls = stubTwilioFetch();
    mocks.runAgentTurn.mockImplementationOnce(async (_db, { sendMessage }) => {
      await sendMessage('<b>¡Claro!</b> Tenemos *tacos*');
      return { handled: true };
    });
    await webhookHandler(signedRequest(twilioBody()), responseMock());
    expect(calls).toHaveLength(1);
    const body = new URLSearchParams(calls[0].init.body);
    expect(body.get('To')).toBe(`whatsapp:${BUYER_PHONE}`);
    expect(body.get('Body')).toBe('¡Claro! Tenemos *tacos*');
  });

  it('answers 403 fail-closed on a bad signature — the agent never runs, nothing is claimed', async () => {
    const res = responseMock();
    await webhookHandler(signedRequest(twilioBody(), { token: 'wrong-token' }), res);
    expect(res.statusCode).toBe(403);
    expect(mocks.runAgentTurn).not.toHaveBeenCalled();
    expect(mocks.db.docs.has(`_idempotency/twilio-${MESSAGE_SID}`)).toBe(false);
  });

  it('accepts a signature computed over the www form of the constant webhook URL', async () => {
    const res = responseMock();
    await webhookHandler(signedRequest(twilioBody(), { url: 'https://www.minitiendai.com/api/twilio-webhook' }), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.runAgentTurn).toHaveBeenCalledTimes(1);
  });

  it('routes by To with or without the + prefix, and ignores an inactive channel', async () => {
    await webhookHandler(signedRequest(twilioBody({ To: 'whatsapp:5215512345678' })), responseMock());
    expect(mocks.runAgentTurn).toHaveBeenCalledTimes(1);
    mocks.runAgentTurn.mockClear();
    mocks.db = channelDb({ active: false });
    const res = responseMock();
    await webhookHandler(signedRequest(twilioBody()), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.runAgentTurn).not.toHaveBeenCalled();
  });

  it('unknown To numbers get a silent TwiML ack without agent runs', async () => {
    const res = responseMock();
    await webhookHandler(signedRequest(twilioBody({ To: 'whatsapp:+529990000000' })), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.runAgentTurn).not.toHaveBeenCalled();
  });

  it('claims each MessageSid once: a redelivery never reaches the agent twice', async () => {
    await webhookHandler(signedRequest(twilioBody()), responseMock());
    const second = responseMock();
    await webhookHandler(signedRequest(twilioBody()), second);
    expect(second.statusCode).toBe(200);
    expect(mocks.runAgentTurn).toHaveBeenCalledTimes(1);
  });

  it('keeps the anti-retry contract when the claim cannot be written: still 200, turn still runs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mocks.db.runTransaction = async () => { throw new Error('firestore unavailable'); };
      const res = responseMock();
      await webhookHandler(signedRequest(twilioBody()), res);
      expect(res.statusCode).toBe(200);
      expect(mocks.runAgentTurn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('unreadable credentials fail safe: failure recorded, no agent run, still 200', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mocks.db = channelDb({ breakCredentials: true });
      const res = responseMock();
      await webhookHandler(signedRequest(twilioBody()), res);
      expect(res.statusCode).toBe(200);
      expect(mocks.runAgentTurn).not.toHaveBeenCalled();
      expect([...mocks.db.docs.values()].some((doc) => doc?.kind === 'twilio_agent' && doc.error === 'twilio_credentials_unreadable')).toBe(true);
    } finally {
      error.mockRestore();
    }
  });

  it('a free (or lapsed) store cannot ride the configured channel', async () => {
    const calls = stubTwilioFetch();
    mocks.db = channelDb({ store: { userId: 'owner-1', name: 'Free' } });
    const res = responseMock();
    await webhookHandler(signedRequest(twilioBody()), res);
    expect(res.statusCode).toBe(200);
    expect(mocks.runAgentTurn).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(new URLSearchParams(calls[0].init.body).get('Body')).toContain('no tiene su agente activo');
  });

  it('media-only messages get an honest text-only reply', async () => {
    const calls = stubTwilioFetch();
    await webhookHandler(signedRequest(twilioBody({ Body: '', NumMedia: '1' })), responseMock());
    expect(mocks.runAgentTurn).not.toHaveBeenCalled();
    expect(new URLSearchParams(calls[0].init.body).get('Body')).toContain('solo puedo procesar mensajes de texto');
  });

  it('processing errors still answer 200 TwiML (anti-retry) and record the failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mocks.runAgentTurn.mockRejectedValueOnce(new Error('ai down'));
      const res = responseMock();
      await webhookHandler(signedRequest(twilioBody()), res);
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('<Response></Response>');
      expect([...mocks.db.docs.values()].some((doc) => doc?.kind === 'twilio_agent' && doc.storeId === 'st_1')).toBe(true);
    } finally {
      error.mockRestore();
    }
  });

  it('status callbacks and empty bodies are acknowledged without any lookup', async () => {
    mocks.db = null;
    const res = responseMock();
    await webhookHandler(signedRequest({ MessageSid: MESSAGE_SID, SmsStatus: 'delivered' }), res);
    expect(res.statusCode).toBe(200);
  });
});

describe('twilio onboarding (verify + seal + status)', () => {
  const okFetch = (url) => {
    const data = String(url).includes('IncomingPhoneNumbers')
      ? { incoming_phone_numbers: [{ phone_number: CHANNEL_PHONE }] }
      : { status: 'active', friendly_name: 'Merchant' };
    return { ok: true, status: 200, json: async () => data };
  };

  function onboardRequest(body) {
    return {
      method: 'POST', url: '/api/twilio-verify',
      headers: { 'x-requested-with': 'XMLHttpRequest', host: 'minitiendai.com', origin: 'https://minitiendai.com', 'x-forwarded-proto': 'https' },
      body: { storeId: 'st_1', ...body }
    };
  }

  it('status reports connected:false when no channel exists', async () => {
    mocks.db = channelDb({ withChannel: false });
    const res = responseMock();
    await verifyHandler(onboardRequest({ action: 'status' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.connected).toBe(false);
    expect(res.body.webhookUrl).toBe('https://minitiendai.com/api/twilio-webhook');
  });

  it('connect validates with the merchant creds and seals the token', async () => {
    const calls = stubTwilioFetch(okFetch);
    const res = responseMock();
    await verifyHandler(onboardRequest({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, phone: CHANNEL_PHONE }), res);
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ connected: true, phone: CHANNEL_PHONE, webhookUrl: 'https://minitiendai.com/api/twilio-webhook' });
    // Authenticated against the merchant's OWN account, number included.
    expect(calls.map((call) => call.url)).toEqual([
      `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}.json`,
      `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(CHANNEL_PHONE)}`
    ]);
    const channel = mocks.db.docs.get('twilio_channels/store-st_1');
    expect(channel).toMatchObject({ ownerUid: 'owner-1', storeId: 'st_1', active: true });
    // The raw token never sits on the doc: only the sealed envelope does.
    expect(JSON.stringify(channel)).not.toContain(AUTH_TOKEN);
    const unsealed = decryptCredentials(channel.credentials, `twilio_channel:st_1:${CHANNEL_PHONE}`);
    expect(unsealed.authToken).toBe(AUTH_TOKEN);
  });

  it('rejects a number the account does not own (honest 400, nothing stored)', async () => {
    stubTwilioFetch((url) => {
      const data = String(url).includes('IncomingPhoneNumbers')
        ? { incoming_phone_numbers: [{ phone_number: '+5215500000000' }] }
        : { status: 'active' };
      return { ok: true, status: 200, json: async () => data };
    });
    const res = responseMock();
    await verifyHandler(onboardRequest({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, phone: '+5215599900000' }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('twilio_phone_not_owned');
    expect(mocks.db.docs.get('twilio_channels/store-st_1').phone).toBe(CHANNEL_PHONE);
  });

  it('rejects credentials Twilio does not accept (honest 400)', async () => {
    stubTwilioFetch(() => ({ ok: false, status: 401, json: async () => ({}) }));
    const res = responseMock();
    await verifyHandler(onboardRequest({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, phone: CHANNEL_PHONE }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('twilio_credentials_rejected');
  });

  it('answers 403 premium_required for a free store without calling Twilio', async () => {
    mocks.db = channelDb({ store: { userId: 'owner-1', name: 'Free' } });
    const calls = stubTwilioFetch();
    const res = responseMock();
    await verifyHandler(onboardRequest({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, phone: CHANNEL_PHONE }), res);
    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('premium_required');
    expect(calls).toHaveLength(0);
  });

  it('disconnect deactivates the channel; the webhook stops routing to it', async () => {
    const res = responseMock();
    await verifyHandler(onboardRequest({ action: 'disconnect' }), res);
    expect(res.body.connected).toBe(false);
    expect(mocks.db.docs.get('twilio_channels/store-st_1').active).toBe(false);
    const webhook = responseMock();
    await webhookHandler(signedRequest(twilioBody()), webhook);
    expect(mocks.runAgentTurn).not.toHaveBeenCalled();
  });

  it('rejects an account SID with the wrong shape before any network call', async () => {
    const calls = stubTwilioFetch();
    const result = await verifyTwilioChannel({ accountSid: 'not-an-sid', authToken: AUTH_TOKEN, phone: CHANNEL_PHONE });
    expect(result).toEqual({ ok: false, code: 'twilio_account_sid_invalid' });
    expect(calls).toHaveLength(0);
  });

  it('seals channel credentials in an envelope bound to one store + phone', () => {
    const sealed = sealTwilioCredentials({ accountSid: ACCOUNT_SID, authToken: AUTH_TOKEN, phone: CHANNEL_PHONE, storeId: 'st_1' });
    expect(decryptCredentials(sealed, `twilio_channel:st_1:${CHANNEL_PHONE}`).authToken).toBe(AUTH_TOKEN);
    expect(() => decryptCredentials(sealed, `twilio_channel:st_2:${CHANNEL_PHONE}`)).toThrow();
    expect(() => decryptCredentials(sealed, `twilio_channel:st_1:+5215599000000`)).toThrow();
  });
});
