import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const dashboard = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

describe('push notification wiring', () => {
  it('lazy-loads the Firebase messaging compat SDK from the push client', () => {
    expect(dashboard).toContain('js/push-notifications.js');
    // The compat SDK tag is intentionally absent from the page: the client
    // injects it at push opt-in (or when permission is already granted).
    expect(dashboard).not.toContain('firebase-messaging-compat.js');
    const client = readFileSync(new URL('../js/push-notifications.js', import.meta.url), 'utf8');
    expect(client).toContain('firebase-messaging-compat.js');
  });

  it('handles push display and click-through in the service worker', () => {
    expect(sw).toContain("addEventListener('push'");
    expect(sw).toContain("addEventListener('notificationclick'");
    expect(sw).toContain('showNotification');
  });

  it('registers push endpoints in the Vercel function manifest', () => {
    const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    expect(Object.keys(vercel.functions)).toEqual(expect.arrayContaining([
      'api/push/subscribe.js',
      'api/push/unsubscribe.js'
    ]));
  });
});

describe('push-notifications client harness', () => {
  async function loadClient({ vapidKey = '', notificationPermission } = {}) {
    const store = {};
    const documentStub = {
      readyState: 'complete',
      documentElement: { lang: 'es' },
      getElementById: () => null,
      addEventListener: () => {}
    };
    const windowStub = {
      addEventListener: () => {},
      StoreApi: { authenticatedRequest: async () => ({ ok: true }) },
      showNotification: () => {},
      __MINITIEND_FIREBASE_CLIENT__: vapidKey ? { pushVapidKey: vapidKey } : {}
    };
    vi.stubGlobal('document', documentStub);
    vi.stubGlobal('window', windowStub);
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('localStorage', {
      getItem: (key) => (key in store ? store[key] : null),
      setItem: (key, value) => { store[key] = value; },
      removeItem: (key) => { delete store[key]; }
    });
    vi.stubGlobal('Notification', notificationPermission
      ? { permission: notificationPermission, requestPermission: async () => 'granted' }
      : undefined);
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('setTimeout', (fn) => fn());

    const module = await import('../js/push-notifications.js');
    return { module, windowStub, store };
  }

  it('exposes the API and reports unavailable without browser push support', async () => {
    const { windowStub } = await loadClient({ vapidKey: `${'A'.repeat(86)}g` });
    expect(windowStub.PushNotifications).toBeTruthy();
    expect(typeof windowStub.PushNotifications.enable).toBe('function');
    expect(windowStub.PushNotifications.state()).toBe('unavailable');
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it('reports unavailable when the VAPID key is not configured', async () => {
    const { windowStub } = await loadClient({});
    expect(windowStub.PushNotifications.state()).toBe('unavailable');
    vi.resetModules();
    vi.unstubAllGlobals();
  });
});
