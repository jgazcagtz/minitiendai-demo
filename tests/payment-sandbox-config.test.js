import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createPaymentSandboxFirestoreIndexes, createPaymentSandboxRouting, paymentSandboxEnvironmentPlan, PAYMENT_SANDBOX } from '../scripts/lib/payment-sandbox.mjs';

const web = { apiKey: 'SANDBOX_PUBLIC_KEY_PLACEHOLDER', projectId: PAYMENT_SANDBOX.firebaseProjectId,
  authDomain: `${PAYMENT_SANDBOX.firebaseProjectId}.firebaseapp.com`, storageBucket: `${PAYMENT_SANDBOX.firebaseProjectId}.firebasestorage.app`,
  messagingSenderId: '123456789', appId: '1:123456789:web:abcdef123456' };
const environment = { VERCEL_PROJECT_ID: PAYMENT_SANDBOX.vercelProjectId, VERCEL_TEAM_ID: PAYMENT_SANDBOX.vercelTeamId,
  FIREBASE_PROJECT_ID: web.projectId, FIREBASE_STORAGE_BUCKET: web.storageBucket, FIREBASE_WEB_CONFIG: JSON.stringify(web),
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: web.projectId, client_email: 'sandbox@example.test', private_key: 'sandbox-test-secret' }) };

describe('dedicated payment sandbox safeguards', () => {
  it('omits unsupported Spark TTL while retaining real composite indexes and field exemptions without changing production', () => {
    const production = JSON.parse(readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'));
    const original = structuredClone(production);
    const sandbox = createPaymentSandboxFirestoreIndexes(production);
    expect(sandbox.indexes).toEqual(original.indexes);
    expect(sandbox.indexes).not.toBe(production.indexes);
    expect(sandbox.fieldOverrides.every(override => !Object.hasOwn(override, 'ttl'))).toBe(true);
    expect(sandbox.fieldOverrides.find(override => override.collectionGroup === '_rate_limits' && override.fieldPath === 'expiresAt'))
      .toEqual({ collectionGroup: '_rate_limits', fieldPath: 'expiresAt', indexes: [] });
    expect(production).toEqual(original);
    expect(production.fieldOverrides.some(override => override.ttl === true)).toBe(true);
  });
  it('retains production routing unchanged while removing preview cron and replacing the auth proxy', () => {
    const base = { crons: [{ path: '/api/payments/reconcile', schedule: '*/5 * * * *' }],
      rewrites: [{ source: '/__/auth/:path*', destination: 'https://minitiendai.firebaseapp.com/__/auth/:path*' }],
      headers: [{ source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: 'keep-existing-policy' }] }] };
    const sandbox = createPaymentSandboxRouting(base);
    expect(base.crons).toHaveLength(1);
    expect(sandbox.crons).toBeUndefined();
    expect(sandbox.rewrites[0].destination).toContain(web.projectId);
    expect(sandbox.headers[0]).toEqual(base.headers[0]);
    expect(sandbox.headers[1].headers[0]).toEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' });
    expect(() => createPaymentSandboxRouting(base, 'minitiendai')).toThrow('isolated');
  });
  it('targets only the approved sandbox preview and excludes notifications, AI, and provider secrets', () => {
    const plan = paymentSandboxEnvironmentPlan({ ...environment, RESEND_API_KEY: 'production-resend',
      PAYMENT_STRIPE_LIVE_SECRET_KEY: 'production-payment-secret',
      CEREBRAS_API_KEY: 'production-cerebras', DEEPSEEK_API_KEY: 'production-deepseek' });
    expect(plan.every(item => item.target.length === 1 && item.target[0] === 'preview')).toBe(true);
    expect(plan.filter(item => /^PAYMENT_.+_ENABLED$/.test(item.key)).map(item => item.value)).toEqual(Array(6).fill('false'));
    expect(plan.find(item => item.key === 'FIREBASE_SERVICE_ACCOUNT').type).toBe('sensitive');
    expect(JSON.stringify(plan)).not.toContain('production-');
  });
  it.each(['STRIPE', 'MERCADOPAGO', 'PAYPAL'])('allows explicit %s authorization without enabling checkout or other providers', provider => {
    const plan = paymentSandboxEnvironmentPlan({ ...environment,
      [`PAYMENT_${provider}_ONBOARDING_ENABLED`]: 'true', [`PAYMENT_${provider}_ENABLED`]: 'true'
    });
    expect(plan.find(item => item.key === `PAYMENT_${provider}_ONBOARDING_ENABLED`))
      .toMatchObject({ value: 'true', type: 'plain', target: ['preview'] });
    expect(plan.filter(item => /^PAYMENT_.+_ENABLED$/.test(item.key) && item.value === 'true').map(item => item.key))
      .toEqual([`PAYMENT_${provider}_ONBOARDING_ENABLED`]);
  });
  it.each(['TRUE', '1', true])('does not treat an ambiguous onboarding flag as permission: %s', value => {
    const plan = paymentSandboxEnvironmentPlan({ ...environment, PAYMENT_STRIPE_ONBOARDING_ENABLED: value });
    expect(plan.find(item => item.key === 'PAYMENT_STRIPE_ONBOARDING_ENABLED').value).toBe('false');
  });
  it('rejects wrong destination, production credentials, and live payment configuration before any write', () => {
    expect(() => paymentSandboxEnvironmentPlan({ ...environment, VERCEL_PROJECT_ID: 'prj_production' })).toThrow('dedicated sandbox');
    expect(() => paymentSandboxEnvironmentPlan({ ...environment, FIREBASE_PROJECT_ID: 'minitiendai' })).toThrow('approved isolated');
    expect(() => paymentSandboxEnvironmentPlan({ ...environment, FIREBASE_SERVICE_ACCOUNT: '{"project_id":"minitiendai"}' })).toThrow('only to the sandbox');
    expect(() => paymentSandboxEnvironmentPlan({ ...environment, PAYMENT_MODE: 'live' })).toThrow('remain test');
  });
  it.each(['minitiendai-payments-sandbox', 'test-54816', 'n8n-test-5157d'])('rejects a complete configuration for an unselected Firebase project: %s', projectId => {
    const otherWeb = { ...web, projectId, authDomain: `${projectId}.firebaseapp.com`, storageBucket: `${projectId}.firebasestorage.app` };
    expect(() => paymentSandboxEnvironmentPlan({ ...environment,
      FIREBASE_PROJECT_ID: projectId, FIREBASE_STORAGE_BUCKET: otherWeb.storageBucket, FIREBASE_WEB_CONFIG: JSON.stringify(otherWeb),
      FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: projectId, client_email: 'other@example.test', private_key: 'other-test-secret' })
    })).toThrow('approved isolated');
  });
});
