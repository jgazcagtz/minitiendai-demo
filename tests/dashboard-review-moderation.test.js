import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../js/dashboard-reviews.js', import.meta.url), 'utf8');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.style = {};
    this.dataset = {};
    this.disabled = false;
    this.value = '';
    this.childNodes = [];
    this.innerHTML = '';
    this.parentNode = { insertBefore: vi.fn() };
  }
  setAttribute() {}
  addEventListener() {}
  append(...nodes) {
    this.childNodes.push(...nodes);
  }
  focus() {}
  remove() {}
  closest(selector) {
    if (selector === '.dashboard-review-approve' && this.classList_ === 'dashboard-review-approve') return this;
    if (selector === '.dashboard-review-reject' && this.classList_ === 'dashboard-review-reject') return this;
    if (selector === 'div[style]') return this.parentCard || null;
    return null;
  }
}

function boot(reviews) {
  const container = new FakeElement();
  const notifications = [];
  const apiCalls = [];
  const listeners = [];
  const document = {
    readyState: 'complete',
    getElementById: (id) => (id === 'dashboard-reviews-list' ? container : null),
    querySelector: () => null,
    createElement: (tag) => new FakeElement(tag),
    addEventListener: (type, handler) => {
      listeners.push({ type, handler });
    }
  };
  const window = {
    currentStore: { id: 'store_1' },
    loadAllStoreReviews: vi.fn(async () => reviews),
    reviewHelpers: { renderStars: (rating) => `stars:${rating}` },
    StoreApi: {
      authenticatedRequest: vi.fn(async (url, { body }) => {
        apiCalls.push({ url, body });
        return { status: body.action === 'approve' ? 'approved' : 'rejected' };
      })
    },
    showDashboardLoadError: vi.fn()
  };
  const context = vm.createContext({
    window,
    document,
    escapeHtml,
    showNotification: (message, type) => notifications.push({ message, type }),
    console,
    setTimeout,
    Date,
    JSON
  });
  vm.runInContext(source, context, { filename: 'js/dashboard-reviews.js' });
  return { window, container, listeners, notifications, apiCalls };
}

const review = (id, status, extra = {}) => ({
  id,
  reviewerName: 'Ana',
  productName: 'Café',
  rating: 5,
  comment: 'Excelente',
  createdAt: '2026-09-01',
  ...(status !== undefined ? { status } : {}),
  ...extra
});

describe('dashboard review moderation (audit B1)', () => {
  it('renders status badges and moderation context, with action buttons only for pending reviews', async () => {
    const env = boot([
      review('rev_pending', 'pending'),
      review('rev_approved', 'approved'),
      review('rev_rejected', 'rejected', { moderationReason: 'spam' }),
      review('rev_appeal', 'appeal', { appealMessage: 'es real' }),
      review('rev_legacy')
    ]);
    await env.window.loadDashboardReviews();

    const html = env.container.innerHTML;
    expect(html).toContain('Pendiente');
    expect(html).toContain('Rechazada');
    expect(html).toContain('En apelación');
    expect(html).toContain('Motivo del rechazo: spam');
    expect(html).toContain('El autor aclara: es real');
    // Exactly one pending review → exactly one data-review-id button pair.
    expect(html.match(/data-review-id="rev_pending"/g)).toHaveLength(2);
    expect(html).not.toContain('data-review-id="rev_approved"');
  });

  it('approves a pending review through the moderation API, never a direct Firestore write', async () => {
    const env = boot([review('rev_pending', 'pending')]);
    await env.window.loadDashboardReviews();

    const click = env.listeners.find((l) => l.type === 'click').handler;
    const button = new FakeElement('button');
    button.classList_ = 'dashboard-review-approve';
    button.dataset.reviewId = 'rev_pending';
    // ui-audit 2026-10-17 P3: approve arms on the first tap (mirroring
    // reject) — the second tap confirms and fires the moderation API.
    await click({ target: button });
    await click({ target: button });
    // handleModerateClick fires moderateReview without awaiting it.
    await new Promise((resolve) => setImmediate(resolve));

    expect(env.apiCalls).toHaveLength(1);
    expect(env.apiCalls[0]).toMatchObject({
      url: '/api/reviews-moderate',
      body: { storeId: 'store_1', reviewId: 'rev_pending', action: 'approve' }
    });
    expect(env.notifications.at(-1).type).toBe('success');
  });

  it('never hard-deletes reviews: no Firestore delete path in the module', () => {
    expect(source).not.toMatch(/reviews['"]?\s*\)\s*\.doc[\s\S]{0,80}\.delete/);
    expect(source).not.toContain('dashboard-review-delete');
    expect(source).toContain("'/api/reviews-moderate'");
  });
});
