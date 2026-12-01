// Owner "Nuevo pedido" alert (api/lib/owner-order-email.js): trilingual
// template contract, per-owner limiter wiring, opt-out and honesty paths.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ limiterCalls: [], deny: [], failures: [] }));

vi.mock('../api/lib/auth-middleware.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    checkRateLimit: vi.fn(async (_req, _res, opts = {}) => {
      state.limiterCalls.push({ identity: opts.identity, scope: opts.scope, maxRequests: opts.maxRequests, windowMs: opts.windowMs });
      return !state.deny.includes(opts.identity);
    })
  };
});

const { buildOwnerOrderAlertEmail, ownerOrdersUrl, resolveOwnerEmail, sendOwnerOrderAlert } = await import('../api/lib/owner-order-email.js');

function fakeFailureDb() {
  return {
    collection(name) {
      if (name === 'notification_failures') {
        return { add: async (doc) => { state.failures.push(doc); } };
      }
      throw new Error(`unexpected collection ${name}`);
    }
  };
}

const baseOrder = {
  store: { userId: 'owner-1', name: 'Tacos & Co', email: 'owner@example.com' },
  orderId: 'o1', storeId: 's1', orderNumber: 'PED-1', items: [{ name: 'Taco', price: 20, quantity: 2 }],
  total: 40, currency: 'MXN', locale: 'es', storeName: 'Tacos & Co',
  customerName: 'Ana <x>', customerPhone: '+52 55 0000 0000', paymentMethod: 'whatsapp'
};

beforeEach(() => {
  state.limiterCalls = [];
  state.deny = [];
  state.failures = [];
  delete process.env.RESEND_API_KEY;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;
  delete process.env.PUBLIC_APP_ORIGIN;
});

describe('buildOwnerOrderAlertEmail', () => {
  it('links straight to #orders with UTM tags and actionable copy', () => {
    const { subject, html } = buildOwnerOrderAlertEmail(baseOrder);
    expect(subject).toContain('PED-1');
    expect(html).toContain('https://app.minitiendai.com/dashboard.html?utm_source=email&utm_medium=transactional&utm_campaign=owner_order_alert&utm_content=es#orders');
    expect(html).toContain('marcar el pedido como atendido');
    expect(html).toContain('Nuevo pedido recibido');
    // Merchant content is escaped (subject carries the store name; customer
    // name never reaches the HTML raw); money renders via the shared formatter.
    expect(subject).toContain('Tacos &amp; Co');
    expect(html).not.toContain('Ana <x>');
    expect(html).toContain('$40');
  });

  it('localizes subject, heading and CTA for en and pt', () => {
    const en = buildOwnerOrderAlertEmail({ ...baseOrder, locale: 'en' });
    expect(en.subject).toContain('New order PED-1');
    expect(en.html).toContain('New order received');
    expect(en.html).toContain('View the order');
    expect(en.html).toContain('utm_content=en#orders');
    const pt = buildOwnerOrderAlertEmail({ ...baseOrder, locale: 'pt' });
    expect(pt.subject).toContain('Novo pedido PED-1');
    expect(pt.html).toContain('Ver o pedido');
  });

  it('honors the PUBLIC_APP_ORIGIN override', () => {
    process.env.PUBLIC_APP_ORIGIN = 'https://app.example.com/';
    expect(ownerOrdersUrl('es')).toBe('https://app.example.com/dashboard.html?utm_source=email&utm_medium=transactional&utm_campaign=owner_order_alert&utm_content=es#orders');
  });
});

describe('resolveOwnerEmail', () => {
  const auth = { getUser: vi.fn(async () => ({ email: 'fallback@example.com' })) };
  it('prefers the store contact email and falls back to the auth account', async () => {
    expect(await resolveOwnerEmail(auth, { email: ' store@example.com ', userId: 'u1' })).toBe('store@example.com');
    expect(await resolveOwnerEmail(auth, { userId: 'u1' })).toBe('fallback@example.com');
    expect(await resolveOwnerEmail({ getUser: async () => { throw new Error('gone'); } }, { userId: 'u1' })).toBe('');
  });
});

describe('sendOwnerOrderAlert', () => {
  it('skips without an owner id or when the owner opted out', async () => {
    const db = fakeFailureDb();
    expect((await sendOwnerOrderAlert(db, { ...baseOrder, store: { name: 'X' } })).status).toBe('skipped');
    expect((await sendOwnerOrderAlert(db, { ...baseOrder, store: { ...baseOrder.store, ownerEmailOptOut: true } })).status).toBe('skipped');
    expect(state.failures).toHaveLength(0);
    expect(state.limiterCalls).toHaveLength(0);
  });

  it('records a failure when no owner address can be resolved', async () => {
    const db = fakeFailureDb();
    const auth = { getUser: async () => { throw new Error('no-user'); } };
    const result = await sendOwnerOrderAlert(db, { ...baseOrder, store: { userId: 'owner-1', name: 'X' } }, { auth });
    expect(result).toEqual({ status: 'skipped', reason: 'owner_email_unresolvable' });
    expect(state.failures).toHaveLength(1);
    expect(state.failures[0]).toMatchObject({ type: 'email', kind: 'owner_order', error: 'owner_email_unresolvable', storeId: 's1' });
  });

  it('rate-limits per owner with a dedicated hourly scope before any send', async () => {
    const db = fakeFailureDb();
    const result = await sendOwnerOrderAlert(db, { ...baseOrder }, { auth: { getUser: async () => ({ email: 'owner@example.com' }) } });
    expect(result.status).toBe('unavailable'); // limiter passed, provider missing
    expect(state.limiterCalls).toEqual([{ identity: 'owner:owner-1', scope: 'owner-order-email-hour', maxRequests: 30, windowMs: 3_600_000 }]);
    expect(state.failures).toHaveLength(1);
    expect(state.failures[0].error).toBe('email_provider_missing');
  });

  it('suppresses the send when the owner limit is exhausted, without recording a failure', async () => {
    const db = fakeFailureDb();
    state.deny = ['owner:owner-1'];
    const result = await sendOwnerOrderAlert(db, { ...baseOrder }, { auth: { getUser: async () => ({ email: 'owner@example.com' }) } });
    expect(result).toEqual({ status: 'suppressed', reason: 'rate_limited' });
    expect(state.failures).toHaveLength(0);
  });

  it('works without a live request (cron-reconciled captures) via the stub identity', async () => {
    const db = fakeFailureDb();
    await sendOwnerOrderAlert(db, { ...baseOrder, emailRequest: null }, { auth: { getUser: async () => ({ email: 'owner@example.com' }) } });
    expect(state.limiterCalls[0].identity).toBe('owner:owner-1');
  });

  it('is wired into the shared sendOrderNotifications path (cash orders + paid captures)', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../api/lib/order-notifications.js', import.meta.url), 'utf8');
    expect(source).toContain("from './owner-order-email.js'");
    expect(source).toMatch(/await sendOwnerOrderAlert\(db,/);
  });
});
