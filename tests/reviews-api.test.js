import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = vi.hoisted(() => ({ db: null }));

vi.mock('../api/lib/auth-middleware.js', () => ({
  checkCsrf: () => true,
  checkRateLimit: vi.fn(async () => true),
  FieldValue: { serverTimestamp: () => 'server-time' },
  getFirestoreDb: () => state.db,
  getRequestId: (_req, res) => {
    res.setHeader('x-request-id', 'reviews-test');
    return 'reviews-test';
  },
  handleCors: () => false,
  sanitizePrompt: (value, { maxLength = 1000 } = {}) => String(value || '').trim().slice(0, maxLength),
  sendError: (res, { status, code, message, requestId }) =>
    res.status(status).json({ ok: false, error: { code, message }, requestId }),
  sendOk: (res, payload) => res.status(200).json({ ok: true, ...payload })
}));

const { default: reviewsHandler } = await import('../api/reviews.js');
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function snapshot(id, data) {
  return { id, exists: data != null, data: () => data };
}

function fakeDb({ store, product, reviews = [] }) {
  let reviewsRead = 0;
  const reviewCollection = {
    where() {
      return this;
    },
    orderBy() {
      return this;
    },
    limit() {
      return this;
    },
    async get() {
      reviewsRead += 1;
      return { docs: reviews.map((review) => snapshot(review.id, review.data)) };
    },
    async add(data) {
      reviews.push({ id: 'created-review', data });
      return { id: 'created-review' };
    }
  };
  return {
    get reviewsRead() {
      return reviewsRead;
    },
    collection(name) {
      if (name === 'stores') {
        return {
          doc(id) {
            return {
              id,
              get: async () => snapshot(id, store),
              collection: () => reviewCollection
            };
          }
        };
      }
      if (name === 'products') {
        return { doc: (id) => ({ get: async () => snapshot(id, product) }) };
      }
      throw new Error(`Unexpected collection: ${name}`);
    }
  };
}

function response() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return this.headers[name.toLowerCase()];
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

describe('reviews API public read boundary', () => {
  beforeEach(() => {
    state.db = null;
  });

  it('returns a cached allowlisted review DTO for a published product', async () => {
    state.db = fakeDb({
      store: { publicationStatus: 'published' },
      product: { storeId: 'store-1', name: 'Coffee', available: true },
      reviews: [{
        id: 'review-1',
        data: {
          reviewerName: ' Ana ',
          comment: ' Excelente ',
          rating: 5,
          createdAt: new Date('2026-08-01T12:00:00Z'),
          userEmail: 'private@example.com',
          moderationNotes: 'private'
        }
      }]
    });
    const res = response();

    await reviewsHandler({
      method: 'GET',
      url: '/api/reviews?storeId=store-1&productId=product-1',
      headers: {}
    }, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('s-maxage=30');
    expect(res.body.reviews).toEqual([{
      id: 'review-1',
      reviewerName: 'Ana',
      comment: 'Excelente',
      rating: 5,
      createdAt: '2026-08-01T12:00:00.000Z'
    }]);
    expect(res.body.reviews[0]).not.toHaveProperty('userEmail');
  });

  it('does not enumerate reviews for a draft store', async () => {
    state.db = fakeDb({
      store: { publicationStatus: 'draft', deployed: true },
      product: { storeId: 'store-1', name: 'Coffee', available: true },
      reviews: [{ id: 'private-review', data: { reviewerName: 'A', comment: 'B', rating: 5 } }]
    });
    const res = response();

    await reviewsHandler({
      method: 'GET',
      url: '/api/reviews?storeId=store-1&productId=product-1',
      headers: {}
    }, res);

    expect(res.statusCode).toBe(404);
    expect(state.db.reviewsRead).toBe(0);
  });

  it('keeps the public widget off direct Firestore reads', () => {
    const source = readFileSync(join(repoRoot, 'js/store-reviews.js'), 'utf8');
    const publicLoader = source.slice(
      source.indexOf('async function loadProductReviews'),
      source.indexOf('async function submitReview')
    );
    expect(publicLoader).toContain("fetch('/api/reviews?storeId='");
    expect(publicLoader).not.toContain(".collection('reviews')");
  });
});
