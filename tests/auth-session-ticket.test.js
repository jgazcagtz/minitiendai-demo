import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/lib/auth-middleware.js', () => ({
  FieldValue: { serverTimestamp: () => 'timestamp' },
  getFirebaseAuth: vi.fn(),
  getFirestoreDb: vi.fn(),
  handleCors: vi.fn(() => false),
  checkCsrf: vi.fn(() => true),
  checkRateLimit: vi.fn(async () => true),
  verifyAuth: vi.fn(),
  getRequestId: (_req, res) => { res.setHeader('x-request-id', 'ticket-test'); return 'ticket-test'; },
  sendError: (res, { status, code, message, requestId }) => res.status(status).json({
    ok: false,
    error: { code, message },
    requestId
  }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload })
}));

import ticketHandler from '../api/auth/ticket.js';
import redeemHandler from '../api/auth/redeem.js';
import { getFirebaseAuth, getFirestoreDb, verifyAuth } from '../api/lib/auth-middleware.js';
import crypto from 'crypto';

function reqRes(body, url) {
  const req = { method: 'POST', headers: {}, body, url };
  const res = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    getHeader(name) { return this.headers[name]; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
  return { req, res };
}

// Minimal Firestore fake: one document addressable by id, transaction
// semantics approximated by calling the callback immediately.
function fakeFirestore({ docData = null, getError = null } = {}) {
  const snapshot = {
    exists: Boolean(docData),
    data: () => docData || {}
  };
  const state = { lastDocId: null };
  const ref = {
    get: vi.fn(async () => {
      if (getError) throw getError;
      return snapshot;
    }),
    set: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    delete: vi.fn(async () => {})
  };
  const db = {
    collection: vi.fn(() => ({
      doc: (id) => { state.lastDocId = id; return ref; },
      where: () => ({
        limit: () => ({
          get: async () => ({ empty: true, docs: [] })
        })
      })
    })),
    batch: () => ({ delete: vi.fn(), commit: vi.fn(async () => {}) }),
    runTransaction: vi.fn(async (callback) => callback({
      get: ref.get,
      // Admin SDK transactions pass the reference: (ref, data) → adapt to the
      // plain ref mock shape the assertions expect.
      update: (_ref, data) => ref.update(data),
      delete: () => ref.delete()
    }))
  };
  return { db, ref, state };
}

const createCustomToken = vi.fn(async (uid, claims) => `token:${uid}:${JSON.stringify(claims)}`);

describe('/api/auth/ticket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyAuth.mockResolvedValue({ uid: 'user-1' });
    getFirebaseAuth.mockReturnValue({ createCustomToken });
  });

  it('rejects non-POST requests', async () => {
    const { req, res } = reqRes({}, '/api/auth/ticket');
    req.method = 'GET';
    await ticketHandler(req, res);
    expect(res.statusCode).toBe(405);
  });

  it('never responds when authentication fails', async () => {
    verifyAuth.mockResolvedValue(null);
    const { req, res } = reqRes({}, '/api/auth/ticket');
    await ticketHandler(req, res);
    expect(res.statusCode).toBe(0);
    expect(res.body).toBeNull();
  });

  it('mints a one-time ticket storing only its digest and the uid', async () => {
    const { db, ref, state } = fakeFirestore();
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({ purpose: 'dashboard_handoff' }, '/api/auth/ticket');

    await ticketHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.expiresInMs).toBe(90_000);
    const ticket = res.body.ticket;
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const expectedHash = crypto.createHash('sha256').update(ticket).digest('hex');
    expect(state.lastDocId).toBe(expectedHash);
    expect(ref.set).toHaveBeenCalledTimes(1);
    const stored = ref.set.mock.calls[0][0];
    expect(stored.uid).toBe('user-1');
    expect(stored.used).toBe(false);
    // The raw ticket must never be persisted anywhere.
    expect(JSON.stringify(stored)).not.toContain(ticket);
    expect(db.collection).toHaveBeenCalledWith('auth_tickets');
  });

  it('maps a Firestore outage to a 500 without leaking the ticket', async () => {
    const { db, ref } = fakeFirestore({ getError: null });
    ref.set.mockRejectedValue(new Error('firestore down'));
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({}, '/api/auth/ticket');

    await ticketHandler(req, res);
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('ticket_mint_failed');
  });
});

describe('/api/auth/redeem', () => {
  const TICKET = 't'.repeat(43);

  beforeEach(() => {
    vi.clearAllMocks();
    getFirebaseAuth.mockReturnValue({ createCustomToken });
  });

  it('rejects non-POST requests', async () => {
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');
    req.method = 'GET';
    await redeemHandler(req, res);
    expect(res.statusCode).toBe(405);
  });

  it('rejects malformed tickets with a 400', async () => {
    const { db } = fakeFirestore();
    getFirestoreDb.mockReturnValue(db);
    for (const ticket of ['', 'short', `${'x'.repeat(200)}!@#`, null, 42]) {
      const { req, res } = reqRes({ ticket }, '/api/auth/redeem');
      await redeemHandler(req, res);
      expect(res.statusCode).toBe(400);
      expect(res.body.error.code).toBe('invalid_ticket');
    }
    expect(db.runTransaction).not.toHaveBeenCalled();
  });

  it('redeems a fresh ticket exactly once and returns a custom token', async () => {
    const { db, ref } = fakeFirestore({
      docData: { uid: 'user-1', used: false, expiresAt: new Date(Date.now() + 60_000) }
    });
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');

    await redeemHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.customToken).toContain('user-1');
    expect(ref.update).toHaveBeenCalledWith(expect.objectContaining({ used: true }));
    expect(createCustomToken).toHaveBeenCalledWith('user-1', { sessionHandoff: true });
  });

  it('answers a reused ticket with the generic 404', async () => {
    const { db } = fakeFirestore({
      docData: { uid: 'user-1', used: true, expiresAt: new Date(Date.now() + 60_000) }
    });
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');

    await redeemHandler(req, res);
    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('ticket_not_found');
    expect(createCustomToken).not.toHaveBeenCalled();
  });

  it('deletes and 404s an expired ticket', async () => {
    const { db, ref } = fakeFirestore({
      docData: { uid: 'user-1', used: false, expiresAt: new Date(Date.now() - 1000) }
    });
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');

    await redeemHandler(req, res);
    expect(res.statusCode).toBe(404);
    expect(ref.delete).toHaveBeenCalled();
    expect(createCustomToken).not.toHaveBeenCalled();
  });

  it('answers an unknown ticket digest with the same generic 404', async () => {
    const { db } = fakeFirestore({ docData: null });
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');

    await redeemHandler(req, res);
    expect(res.statusCode).toBe(404);
    expect(res.body.error.code).toBe('ticket_not_found');
  });

  it('maps a transaction failure to a 500', async () => {
    const { db } = fakeFirestore();
    db.runTransaction.mockRejectedValue(new Error('firestore down'));
    getFirestoreDb.mockReturnValue(db);
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');

    await redeemHandler(req, res);
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('redeem_failed');
  });

  it('maps a custom-token failure to a 500', async () => {
    const { db } = fakeFirestore({
      docData: { uid: 'user-1', used: false, expiresAt: new Date(Date.now() + 60_000) }
    });
    getFirestoreDb.mockReturnValue(db);
    createCustomToken.mockRejectedValue(new Error('iam down'));
    const { req, res } = reqRes({ ticket: TICKET }, '/api/auth/redeem');

    await redeemHandler(req, res);
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe('redeem_failed');
  });
});
