import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

const state = vi.hoisted(() => ({
  db: null,
  user: { uid: 'owner-1', admin: false },
  updates: [],
  readsByReview: {},
  interleave: null
}));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: vi.fn(async () => true),
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'reviews-mod-test');
    return 'reviews-mod-test';
  },
  handleCors: () => false,
  sanitizePrompt: (value, { maxLength = 1000 } = {}) => String(value ?? '').trim().slice(0, maxLength),
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload }),
  verifyAuth: async () => state.user
}));

const { default: moderateHandler } = await import('../api/reviews-moderate.js');
const { default: appealHandler } = await import('../api/reviews-appeal.js');

const MANAGE_TOKEN = 'author-secret-token';
const TOKEN_HASH = createHash('sha256').update(MANAGE_TOKEN).digest('hex');

function snapshot(id, data, exists = data != null) {
  return { id, exists, data: () => data, ref: dataRef(id) };
}
function dataRef(id) {
  return {
    collection: (name) => {
      if (name !== 'reviews') throw new Error(`unexpected subcollection ${name}`);
      return {
        doc: (reviewId) => ({
          get: async () => {
            state.readsByReview[reviewId] = (state.readsByReview[reviewId] || 0) + 1;
            // Simulate a concurrent write landing between the request's
            // pre-check read and its transaction read (read #2), so the
            // transactional re-read observes the interleaved state.
            if (state.interleave && state.readsByReview[reviewId] === 2) {
              state.reviews[reviewId] = { ...state.reviews[reviewId], ...state.interleave };
            }
            const data = state.reviews[reviewId];
            return { id: reviewId, exists: data != null, data: () => data };
          },
          update: async (patch) => {
            state.updates.push({ id: reviewId, patch });
          }
        })
      };
    }
  };
}

function fakeDb({ store = { userId: 'owner-1' } } = {}) {
  return {
    collection(name) {
      if (name !== 'stores') throw new Error(`unexpected collection ${name}`);
      return {
        doc: (id) => ({ get: async () => snapshot(id, store) })
      };
    },
    // The moderation/appeal transitions run inside a transaction that
    // re-reads the review: a status that moved since the request's first
    // read must fail with 409 review_state_changed instead of overwriting.
    async runTransaction(callback) {
      return callback({
        get: (ref) => ref.get(),
        update: (ref, patch) => ref.update(patch)
      });
    }
  };
}

function res() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader() {},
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

function moderateReq(body) {
  return { method: 'POST', url: '/api/reviews-moderate', headers: {}, body };
}

describe('reviews moderation + appeal (audit B1)', () => {
  beforeEach(() => {
    state.user = { uid: 'owner-1', admin: false };
    state.db = fakeDb();
    state.updates = [];
    state.readsByReview = {};
    state.interleave = null;
    state.reviews = {
      pending_1: { status: 'pending', rating: 5, reviewTokenHash: TOKEN_HASH },
      rejected_1: { status: 'rejected', moderationReason: 'spam', reviewTokenHash: TOKEN_HASH },
      approved_1: { status: 'approved', reviewTokenHash: TOKEN_HASH },
      appeal_1: { status: 'appeal', appealMessage: 'es real' },
      legacy_1: { rating: 4 }
    };
  });

  it('lets the owner approve a pending review', async () => {
    const r = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'pending_1', action: 'approve' }), r);
    expect(r.statusCode).toBe(200);
    expect(r.body.status).toBe('approved');
    expect(state.updates[0].patch.status).toBe('approved');
    expect(state.updates[0].patch.moderatedBy).toBe('owner');
  });

  it('requires a reason to reject, and stores it', async () => {
    const noReason = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'pending_1', action: 'reject' }), noReason);
    expect(noReason.statusCode).toBe(400);
    expect(noReason.body.error.code).toBe('rejection_reason_required');

    const r = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'pending_1', action: 'reject', reason: 'lenguaje ofensivo' }), r);
    expect(r.statusCode).toBe(200);
    expect(state.updates[0].patch).toMatchObject({ status: 'rejected', moderationReason: 'lenguaje ofensivo' });
  });

  it('rejects moderation by non-owners', async () => {
    state.user = { uid: 'stranger', admin: false };
    const r = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'pending_1', action: 'approve' }), r);
    expect(r.statusCode).toBe(403);
    expect(state.updates).toHaveLength(0);
  });

  it('blocks the owner from deciding an appeal or un-publishing an approved review', async () => {
    const appeal = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'appeal_1', action: 'approve' }), appeal);
    expect(appeal.statusCode).toBe(409);
    expect(appeal.body.error.code).toBe('review_appeal_pending');

    const approved = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'approved_1', action: 'reject', reason: 'cambio de opinion' }), approved);
    expect(approved.statusCode).toBe(409);
    expect(approved.body.error.code).toBe('review_already_approved');
    expect(state.updates).toHaveLength(0);
  });

  it('lets a super admin resolve appeals and retire approved reviews', async () => {
    state.user = { uid: 'admin-1', admin: true };
    const r = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'appeal_1', action: 'approve' }), r);
    expect(r.statusCode).toBe(200);
    expect(state.updates[0].patch).toMatchObject({ status: 'approved', moderatedBy: 'admin', appealResolvedBy: 'admin' });
  });

  it('appeals a rejection only with the author manage token', async () => {
    const wrong = res();
    await appealHandler(moderateReq({ storeId: 'store-1', reviewId: 'rejected_1', manageToken: 'wrong', message: 'es real' }), wrong);
    expect(wrong.statusCode).toBe(403);
    expect(wrong.body.error.code).toBe('appeal_token_invalid');
    expect(state.updates).toHaveLength(0);

    const r = res();
    await appealHandler(moderateReq({ storeId: 'store-1', reviewId: 'rejected_1', manageToken: MANAGE_TOKEN, message: 'es real' }), r);
    expect(r.statusCode).toBe(200);
    expect(state.updates[0].patch).toMatchObject({ status: 'appeal', appealMessage: 'es real' });
  });

  it('only rejected reviews are appealable; legacy reviews without tokens are not', async () => {
    const approved = res();
    await appealHandler(moderateReq({ storeId: 'store-1', reviewId: 'approved_1', manageToken: MANAGE_TOKEN }), approved);
    expect(approved.statusCode).toBe(409);
    expect(approved.body.error.code).toBe('appeal_invalid_state');

    const legacy = res();
    await appealHandler(moderateReq({ storeId: 'store-1', reviewId: 'legacy_1', manageToken: MANAGE_TOKEN }), legacy);
    expect(legacy.statusCode).toBe(409);
    expect(legacy.body.error.code).toBe('appeal_unavailable');
  });

  // Interleaving (W2-7): the read-then-update pattern let an owner decision
  // and an author appeal race and overwrite each other. The transactional
  // re-read must fail with 409 review_state_changed instead of writing.
  it('an owner approve cannot overwrite an appeal that lands mid-request', async () => {
    // The owner's request pre-read 'rejected'; the author's appeal commits
    // before the owner's transaction runs, so the tx re-reads 'appeal'.
    state.interleave = { status: 'appeal' };
    const r = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'rejected_1', action: 'approve' }), r);
    expect(r.statusCode).toBe(409);
    expect(r.body.error.code).toBe('review_state_changed');
    expect(state.updates).toHaveLength(0);
    // The appeal survives: still pending, still super-admin-only.
    expect(state.reviews.rejected_1.status).toBe('appeal');
  });

  it('an author appeal cannot overwrite an owner decision that lands mid-request', async () => {
    // The appeal pre-read 'rejected'; the owner approves in between, so the
    // tx re-reads 'approved' — the appeal must not reset it to 'appeal'.
    state.interleave = { status: 'approved' };
    const r = res();
    await appealHandler(moderateReq({ storeId: 'store-1', reviewId: 'rejected_1', manageToken: MANAGE_TOKEN, message: 'es real' }), r);
    expect(r.statusCode).toBe(409);
    expect(r.body.error.code).toBe('review_state_changed');
    expect(state.updates).toHaveLength(0);
    expect(state.reviews.rejected_1.status).toBe('approved');
  });

  it('a super admin resolving an unchanged appeal still writes the resolution', async () => {
    state.user = { uid: 'admin-1', admin: true };
    const r = res();
    await moderateHandler(moderateReq({ storeId: 'store-1', reviewId: 'appeal_1', action: 'approve' }), r);
    expect(r.statusCode).toBe(200);
    expect(r.body.status).toBe('approved');
    expect(state.updates[0].patch).toMatchObject({ status: 'approved', moderatedBy: 'admin', appealResolvedBy: 'admin' });
  });
});
