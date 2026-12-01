// Server-mediated GA4 purchase emission (2026-11 growth sprint). Contract:
// webhook-verified capture only (the call site in payment-state.js guards the
// transition), production-only, disabled without an API secret, and failures
// never throw.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitGa4Purchase, ga4PurchaseEmissionEnabled } from '../api/lib/ga4-measurement.js';

const ORIGINAL_FETCH = globalThis.fetch;

function withEnv(env) {
    const previous = { GA4_MP_API_SECRET: process.env.GA4_MP_API_SECRET, VERCEL_ENV: process.env.VERCEL_ENV };
    for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    return () => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    };
}

afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    vi.unstubAllEnvs();
});

describe('ga4 purchase emission gating', () => {
  it('is disabled without an API secret or outside production', async () => {
    const restore = withEnv({ GA4_MP_API_SECRET: undefined, VERCEL_ENV: 'production' });
    expect(ga4PurchaseEmissionEnabled()).toBe(false);
    expect((await emitGa4Purchase({ orderId: 'o1', amountMinor: 1000 })).status).toBe('disabled');
    restore();

    const restore2 = withEnv({ GA4_MP_API_SECRET: 'secret', VERCEL_ENV: 'preview' });
    expect(ga4PurchaseEmissionEnabled()).toBe(false); // sandbox payments never pollute prod GA4
    restore2();
  });

  it('rejects invalid amounts without a network call', async () => {
    const restore = withEnv({ GA4_MP_API_SECRET: 'secret', VERCEL_ENV: 'production' });
    let called = 0;
    globalThis.fetch = async () => { called++; return { ok: true }; };
    expect((await emitGa4Purchase({ orderId: 'o1', amountMinor: 'nope' })).status).toBe('invalid');
    expect((await emitGa4Purchase({ orderId: '', amountMinor: 100 })).status).toBe('invalid');
    expect(called).toBe(0);
    restore();
  });

  it('posts one purchase event with minor units converted to value', async () => {
    const restore = withEnv({ GA4_MP_API_SECRET: 'topsecret', VERCEL_ENV: 'production' });
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    };
    const result = await emitGa4Purchase({ orderId: 'order-1', orderNumber: 'ORD-42', amountMinor: 12345, currency: 'mxn' });
    expect(result.status).toBe('sent');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('https://www.google-analytics.com/mp/collect?measurement_id=G-EHLZFT8NY9');
    expect(calls[0].url).toContain('api_secret=topsecret');
    const event = calls[0].body.events[0];
    expect(event.name).toBe('purchase');
    expect(event.params.transaction_id).toBe('ORD-42');
    expect(event.params.value).toBe(123.45);
    expect(event.params.currency).toBe('MXN');
    restore();
  });

  it('never throws on transport failure', async () => {
    const restore = withEnv({ GA4_MP_API_SECRET: 'secret', VERCEL_ENV: 'production' });
    globalThis.fetch = async () => ({ ok: false, status: 500 });
    expect((await emitGa4Purchase({ orderId: 'o1', amountMinor: 100 })).status).toBe('failed');
    globalThis.fetch = async () => { throw new Error('network down'); };
    expect((await emitGa4Purchase({ orderId: 'o1', amountMinor: 100 })).status).toBe('error');
    restore();
  });
});

describe('payment-state purchase wiring (source contract)', () => {
  it('emits exactly on the first captured-money transition inside reconcilePayment', async () => {
    const source = (await import('node:fs')).readFileSync(new URL('../api/lib/payment-state.js', import.meta.url), 'utf8');
    expect(source).toContain("import { emitGa4Purchase } from './ga4-measurement.js'");
    // Pre-apply ledger status vs committed result status: a ledger already
    // captured (refund/dispute reads) can never re-emit.
    expect(source).toContain('!capturedStates.has(ledger.status) && capturedStates.has(result.status)');
    // Analytics must never fail payment reconciliation.
    expect(source).toMatch(/catch \(analyticsError\)/);
  });

  it('is configured via GA4_MP_API_SECRET in .env.example with no secret value', async () => {
    const env = (await import('node:fs')).readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    expect(env).toContain('GA4_MP_API_SECRET=');
    // No usable credential literal ships in the example file.
    expect(env).not.toMatch(/GA4_MP_API_SECRET=\S+/);
  });
});
