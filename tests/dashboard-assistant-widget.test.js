import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const root = new URL('..', import.meta.url);
const source = readFileSync(new URL('js/dashboard-assistant-widget.js', root), 'utf8');
const affiliateSource = readFileSync(new URL('js/dashboard-affiliate.js', root), 'utf8');
const loaderSource = readFileSync(new URL('js/dashboard-feature-loader.js', root), 'utf8');
const dashboard = readFileSync(new URL('dashboard.html', root), 'utf8');
const css = readFileSync(new URL('css/dashboard/assistant-widget.css', root), 'utf8');

function createWidgetRuntime({ initialized = false } = {}) {
  const listeners = new Map();
  const elements = new Map([
    ['dashboard-assistant-dialog', {}],
    ['dashboard-assistant-messages', { textContent: 'Previous conversation' }],
    ['dashboard-assistant-input', { disabled: true }],
    ['dashboard-assistant-send', { disabled: true, setAttribute: vi.fn() }],
    ['dashboard-assistant-status', { textContent: 'Consultando las guías…' }],
    ['dashboard-assistant-launcher', { setAttribute: vi.fn() }]
  ]);
  const onAuthStateChanged = vi.fn(() => () => {});
  const firebase = {
    apps: initialized ? [{}] : [],
    auth: vi.fn(() => {
      if (!firebase.apps.length) throw new Error("No Firebase App '[DEFAULT]' has been created");
      return { onAuthStateChanged };
    })
  };
  const window = {
    firebase,
    document: {
      readyState: 'loading',
      addEventListener: vi.fn(),
      getElementById: id => elements.get(id) || null
    },
    closeModal: vi.fn(),
    addEventListener: (name, callback) => {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(callback);
    }
  };
  const context = vm.createContext({ window });
  return {
    window, firebase, elements, onAuthStateChanged,
    evaluate: () => vm.runInContext(`${source}\nconst followingDashboardModule = true; window.followingDashboardModule = followingDashboardModule;`, context),
    dispatch: name => listeners.get(name)?.forEach(callback => callback())
  };
}

describe('dashboard help assistant Firebase startup', () => {
  it('does not access Auth before initialization or abort the following dashboard module', () => {
    const runtime = createWidgetRuntime();
    expect(() => runtime.evaluate()).not.toThrow();
    expect(runtime.firebase.auth).not.toHaveBeenCalled();
    expect(runtime.window.MiniTiendaDashboardAssistant.open).toBeTypeOf('function');
    expect(runtime.window.followingDashboardModule).toBe(true);
  });

  it('subscribes once when Firebase becomes ready, including repeated readiness events', () => {
    const runtime = createWidgetRuntime();
    runtime.evaluate();
    runtime.dispatch('firebase-ready');
    expect(runtime.firebase.auth).not.toHaveBeenCalled();
    runtime.firebase.apps.push({});
    runtime.dispatch('firebase-ready');
    runtime.dispatch('firebase-ready');
    expect(runtime.firebase.auth).toHaveBeenCalledTimes(1);
    expect(runtime.onAuthStateChanged).toHaveBeenCalledTimes(1);
  });

  it('subscribes immediately when the Firebase app already exists', () => {
    const runtime = createWidgetRuntime({ initialized: true });
    runtime.evaluate();
    expect(runtime.onAuthStateChanged).toHaveBeenCalledTimes(1);
    runtime.dispatch('firebase-ready');
    expect(runtime.onAuthStateChanged).toHaveBeenCalledTimes(1);
  });

  it('clears the conversation and busy controls and closes the assistant on sign-out', () => {
    const runtime = createWidgetRuntime();
    runtime.evaluate();
    runtime.firebase.apps.push({});
    runtime.dispatch('firebase-ready');
    const onAuth = runtime.onAuthStateChanged.mock.calls[0][0];
    onAuth({ uid: 'merchant' });
    expect(runtime.elements.get('dashboard-assistant-messages').textContent).toBe('Previous conversation');
    expect(runtime.window.closeModal).not.toHaveBeenCalled();
    onAuth(null);
    expect(runtime.elements.get('dashboard-assistant-messages').textContent).toBe('');
    expect(runtime.elements.get('dashboard-assistant-input').disabled).toBe(false);
    expect(runtime.elements.get('dashboard-assistant-send').disabled).toBe(false);
    expect(runtime.elements.get('dashboard-assistant-status').textContent).toBe('');
    expect(runtime.window.closeModal).toHaveBeenCalledWith(runtime.elements.get('dashboard-assistant-dialog'));
    expect(runtime.elements.get('dashboard-assistant-launcher').setAttribute).toHaveBeenCalledWith('aria-expanded', 'false');
  });
});

describe('dashboard help assistant client contract', () => {
  it('renders provider output as plain text and constructs only validated citations', () => {
    expect(source).toContain("bubble.textContent = result.answer");
    expect(source).toContain("pending.bubble.textContent = answer");
    expect(source).toContain("/^\\/kb\\.html#[a-z0-9-]+$/i");
    expect(source).not.toContain('.innerHTML');
    expect(source).not.toContain('insertAdjacentHTML');
    expect(source).not.toContain('DOMPurify');
  });

  it('accepts only trusted navigation, support, and domain action contracts', () => {
    expect(source).toContain('const TRUSTED_ACTION_REGISTRY = Object.freeze');
    expect(source).toContain("action.id === 'contact-support'");
    expect(source).toContain("action.id === 'hostinger-domains'");
    expect(source).toContain('ALLOWED_SECTIONS.has(action.target)');
    expect(source).not.toContain('action.url');
    expect(source).not.toContain('action.label ||');
  });

  it('does not expose mutation APIs and requires a user click before support escalation', () => {
    expect(source).toContain("fetch(API_URL");
    expect(source).toContain("target.querySelector('[data-assistant-support]')?.addEventListener('click', supportAction)");
    expect(source).toContain("showSupportModal?.('other', copy('supportPrefill'))");
    expect(source).not.toContain('.collection(');
    expect(source).not.toContain('.doc(');
    expect(source).not.toContain('.set(');
    expect(source).not.toContain('.update(');
    expect(source).not.toContain("fetch('/api/support'");
  });

  it('keeps bounded history only in memory and sends the authenticated CSRF-safe request', () => {
    expect(source).toContain('MAX_HISTORY_MESSAGES = 8');
    expect(source).toContain('MAX_HISTORY_TOTAL_LENGTH = 6000');
    expect(source).toContain('MAX_MESSAGE_LENGTH = 1200');
    expect(source).toContain("'X-Requested-With': 'XMLHttpRequest'");
    expect(source).toContain('Authorization: `Bearer ${token}`');
    // Stream-first transport with one automatic classic-JSON retry when the
    // SSE channel dies before content (2026-10-31 sprint, A5).
    expect(source).toContain("wantsStream ? 'text/event-stream' : 'application/json'");
    expect(source).toContain("error?.code !== 'stream_unavailable'");
    expect(source).toContain("root.addEventListener?.('beforeunload', clearHistory)");
    expect(source).not.toContain('localStorage');
    expect(source).not.toContain('sessionStorage');
  });

  it('owns exactly one dashboard help widget and retires the legacy chatbot and commercial FAB', () => {
    expect(dashboard.match(/id="dashboard-assistant-launcher"/g)).toHaveLength(1);
    expect(dashboard.match(/id="dashboard-assistant-dialog"/g)).toHaveLength(1);
    expect(dashboard).toContain('data-dashboard-assistant-open');
    expect(dashboard).not.toContain('src="js/whatsapp-widget.js"');
    expect(loaderSource).not.toContain('dashboard-chatbot.js');
    expect(loaderSource).not.toContain('commercial-widget');
  });

  it('uses the shared modal lifecycle and accessible responsive controls', () => {
    expect(source).toContain("root.document?.getElementById('mobile-more-nav')");
    expect(source).toContain('restoreFocus: restoreTarget');
    expect(source).toContain('onEscape: closeAssistant');
    expect(dashboard).toContain('role="log"');
    expect(dashboard).toContain('aria-live="polite"');
    expect(dashboard).toContain('maxlength="1200"');
    expect(css).toContain('min-height: 44px');
    expect(css).toContain('env(safe-area-inset-bottom)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('@media (forced-colors: active)');
    expect(css).toContain('@media (max-width: 360px)');
  });
});

describe('dashboard affiliate client contract', () => {
  it('loads the centralized configuration, keeps the rollback switch, and tracks only consented allowlisted clicks', () => {
    expect(dashboard).toContain('type="module" src="js/affiliate-config.js"');
    expect(dashboard).toContain('data-hostinger-affiliate-approved="false"');
    expect(affiliateSource).toContain('__MINITIENDA_HOSTINGER_AFFILIATE_APPROVED__ === false');
    expect(affiliateSource).toContain('isApprovedAffiliatePlacement');
    expect(affiliateSource).toContain("MiniTiendaProductEvents?.record?.({");
    expect(dashboard).not.toContain('https://www.hostinger.com/mx?REFERRALCODE=minitiendai');
  });
});
