import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/dashboard-payments.js', import.meta.url), 'utf8');

function payments(locale = 'en') {
  const window = { document: { documentElement: { lang: locale }, querySelectorAll: () => [] } };
  vm.runInNewContext(source, { window, URL });
  return window.MiniTiendaPayments;
}

describe('merchant payment connection readiness', () => {
  it.each([
    ['es', 'Esto no activa cobros', 'Cobros pausados', 'no necesitas volver a autorizarla', 'Nuevas conexiones pausadas'],
    ['en', 'This does not enable payments', 'Payments paused', 'do not need to authorize it again', 'New connections paused'],
    ['pt', 'Isso não ativa pagamentos', 'Pagamentos pausados', 'não é preciso autorizá-la novamente', 'Novas conexões pausadas']
  ])('distinguishes seller authorization from accepting payments in %s', (locale, onboardingHelp, paused, connectedHelp, closed) => {
    const api = payments(locale);
    const authorizationOnly = { status: 'not_connected', onboardingAvailable: true, checkoutAvailable: false, enabled: false };
    expect(api.canOnboard(authorizationOnly)).toBe(true);
    expect(api.connectionDescription(authorizationOnly)).toContain(onboardingHelp);
    const connected = { ...authorizationOnly, status: 'ready', accountReady: true };
    expect(api.connectionLabel(connected)).toBe(paused);
    expect(api.connectionDescription(connected)).toContain(connectedHelp);
    expect(api.connectionLabel({ ...authorizationOnly, onboardingAvailable: false, reason: 'provider_onboarding_disabled' })).toBe(closed);
  });

  it('honors explicit onboarding controls while existing checkout can remain available', () => {
    const api = payments();
    const connection = { status: 'ready', enabled: true, available: true, onboardingAvailable: false, checkoutAvailable: true, accountReady: true, mode: 'live' };
    expect(api.canOnboard(connection)).toBe(false);
    expect(api.connectionLabel(connection)).toBe('Ready to accept payments');
    expect(api.connectionDescription(connection)).toContain('published store');
    expect(api.canOnboard({ available: false, onboardingAvailable: true, checkoutAvailable: false })).toBe(true);
    expect(api.canOnboard(undefined)).toBe(false);
  });

  it('does not describe a disconnected or rollout-disabled account as ready to charge', () => {
    const api = payments();
    expect(api.connectionLabel({ status: 'ready', enabled: true, available: true })).toBe('Ready to accept payments');
    expect(api.connectionLabel({ status: 'ready', enabled: false, available: true })).toBe('Payments paused');
    expect(api.connectionLabel({ status: 'ready', enabled: true, available: false })).toBe('Payments paused');
    expect(api.connectionLabel({ status: 'not_connected', enabled: false, available: true })).toBe('Not connected');
    expect(api.connectionLabel({ status: 'requirements_due', enabled: false, available: true })).toBe('Needs attention');
  });

  it.each([['es', 'Cobros pausados'], ['pt', 'Pagamentos pausados']])('localizes paused collections in %s', (locale, label) => {
    expect(payments(locale).connectionLabel({ status: 'ready', enabled: false, available: true })).toBe(label);
  });

  it('does not turn an unavailable provider fee into a zero fee', () => {
    expect(payments().money(null, 'MXN')).toBe('Not reported');
    expect(payments().money(0, 'MXN')).toContain('0.00');
  });

  it('keeps sandbox readiness distinct from accepting real payments', () => {
    const api = payments();
    const connection = { status: 'ready', enabled: true, available: true, mode: 'test' };
    expect(api.connectionLabel(connection)).toBe('Ready for test payments');
    expect(api.connectionDescription(connection)).toContain('test data');
    expect(api.connectionLabel({ ...connection, mode: 'live' })).toBe('Ready to accept payments');
    expect(api.connectionDescription({ ...connection, mode: 'live' })).toContain('published store');
  });

  it('explains platform setup, approval, and pilot gates without asking a seller to fix credentials', () => {
    const api = payments();
    const connection = { status: 'not_connected', enabled: false, available: false };
    expect(api.connectionLabel({ ...connection, reason: 'provider_approval_required' })).toBe('Provider approval pending');
    expect(api.connectionDescription({ ...connection, reason: 'provider_approval_required' })).toContain('integration needs provider approval');
    expect(api.connectionLabel({ ...connection, reason: 'payment_pilot_required' })).toBe('Store outside the pilot');
    expect(api.connectionDescription({ ...connection, reason: 'provider_credentials_unconfigured' })).toContain('do not need to enter keys');
    expect(api.connectionDescription({ ...connection, reason: 'provider_disabled' })).toContain('keep using WhatsApp');
  });

  it('does not describe revoked consent or unfinished seller verification as a usable connection', () => {
    const api = payments();
    expect(api.connectionLabel({ status: 'disconnected', available: true, reason: 'payment_consent_revoked' })).toBe('Authorization revoked');
    expect(api.connectionDescription({ status: 'disconnected', available: true, reason: 'payment_consent_revoked' })).toContain('Authorize it again');
    expect(api.connectionDescription({ status: 'requirements_due', available: true, enabled: false })).toContain('Complete your account requirements');
  });

  it.each([['es', 'Listo para pagos de prueba'], ['pt', 'Pronto para pagamentos de teste']])('localizes sandbox readiness in %s', (locale, label) => {
    expect(payments(locale).connectionLabel({ status: 'ready', enabled: true, available: true, mode: 'test' })).toBe(label);
  });

  it('uses an OAuth return only to recover provider/store navigation, never financial state', () => {
    const api = payments();
    expect(api.connectionReturn('https://minitiendai.com/dashboard.html?paymentConnection=ready&provider=stripe&storeId=store-1'))
      .toEqual({ provider: 'stripe', storeId: 'store-1' });
    expect(api.connectionReturn('https://minitiendai.com/dashboard.html?paymentConnection=paid&provider=stripe&storeId=store-1')).toBeNull();
    expect(api.connectionReturn('https://minitiendai.com/dashboard.html?paymentConnection=ready&provider=unknown&storeId=store-1')).toBeNull();
    expect(api.connectionReturn('https://minitiendai.com/dashboard.html?paymentConnection=ready&provider=stripe&storeId=../other')).toBeNull();
  });

  it('serves cached connection verdicts passively and verifies with providers only on the explicit refresh button (audit A4)', async () => {
    const connectionUrls = [];
    function stubNode() {
      return {
        textContent: '', hidden: false, disabled: false, dataset: {}, innerHTML: '', className: '',
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        replaceChildren() {}, append() {}, appendChild() {}, prepend() {}, remove() {},
        setAttribute() {}, removeAttribute() {}, addEventListener() {}, getAttribute() { return null; },
        querySelector: () => stubNode(),
        querySelectorAll: () => []
      };
    }
    const fakeDocument = {
      documentElement: { lang: 'en' },
      querySelectorAll: () => [],
      getElementById: () => stubNode(),
      createElement: () => stubNode(),
      body: { appendChild() {} }
    };
    const window = {
      document: fakeDocument,
      currentStore: { id: 'store-1' },
      StoreApi: {
        get: async (url) => {
          if (url.includes('/api/payments/connections')) {
            connectionUrls.push(url);
            return { feeBps: 100, agreementVersion: '2026-09-12-v1', providers: [] };
          }
          return { payments: [] };
        }
      }
    };
    vm.runInNewContext(source, { window, URL });
    const api = window.MiniTiendaPayments;

    // Opening the payments center and later passive loads: cached verdicts,
    // no provider round-trip. The "Actualizar" button verifies with providers.
    await api.showDashboardPayments();
    await api.refresh();
    await api.refresh({ verify: true });

    expect(connectionUrls).toEqual([
      '/api/payments/connections?storeId=store-1',
      '/api/payments/connections?storeId=store-1',
      '/api/payments/connections?storeId=store-1&refresh=1'
    ]);
  });
});
