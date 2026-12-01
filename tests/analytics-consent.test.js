import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');

function createAnalyticsRuntime({ accepted = false, storedConsent = null, pathname = '/', language = 'es-MX', hostname = 'minitiendai.com' } = {}) {
  const listeners = new Map();
  const appendedScripts = [];
  const storage = new Map();
  if (accepted) storage.set('minitiendai_cookies_accepted', 'true');
  if (storedConsent) storage.set('minitiendai_cookies_accepted', storedConsent);
  const sandbox = {
    console,
    dataLayer: [],
    location: { hostname, pathname },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value))
    },
    document: {
      readyState: 'loading',
      documentElement: { lang: language },
      head: { appendChild: element => appendedScripts.push(element) },
      createElement: () => ({}),
      addEventListener(type, listener) {
        const handlers = listeners.get(type) || [];
        handlers.push(listener);
        listeners.set(type, handlers);
      }
    }
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(read('js/gtag-init.js'), context, { filename: 'js/gtag-init.js' });
  return { context, listeners, appendedScripts, storage };
}

function unpackDataLayerEntry(entry) {
  return Array.from(entry);
}

describe('analytics consent', () => {
  it('does not load Google Analytics directly from the landing HTML', () => {
    const html = read('index.html');
    expect(html).not.toContain('src="https://www.googletagmanager.com/gtag/js');
    expect(html).toContain('/js/gtag-init.js');
  });

  it('defaults analytics storage to denied and loads the tag for cookieless measurement', () => {
    const analytics = read('js/gtag-init.js');
    const auth = read('js/auth.js');
    expect(analytics).toContain("analytics_storage: 'denied'");
    expect(analytics).toContain('if (analyticsConsentGranted) loadAnalytics()');
    expect(auth).toContain('window.setAnalyticsConsent(true)');
  });

  it('scopes consent defaults: granted by default, denied for EEA/UK/CH regions', () => {
    const analytics = read('js/gtag-init.js');
    expect(analytics).toContain("analytics_storage: 'granted'");
    // The granted default must be unscoped and the denied one region-scoped,
    // so gtag.js keeps GDPR regions cookieless without a banner round-trip.
    const grantedIndex = analytics.indexOf("analytics_storage: 'granted'");
    const deniedIndex = analytics.indexOf("analytics_storage: 'denied'");
    expect(grantedIndex).toBeGreaterThan(-1);
    expect(deniedIndex).toBeGreaterThan(grantedIndex);
    expect(analytics.slice(grantedIndex, deniedIndex)).not.toContain('region:');
    expect(analytics.slice(deniedIndex, deniedIndex + 400)).toContain('region: [');
    expect(analytics).toContain("'ES'");
    expect(analytics).toContain("'GB'");
    // A stored rejection overrides the granted default outside the EEA.
    expect(analytics).toContain('setAnalyticsConsent(false)');

    const { context } = createAnalyticsRuntime({ accepted: false });
    const defaults = context.dataLayer
      .map(unpackDataLayerEntry)
      .filter(entry => entry[0] === 'consent' && entry[1] === 'default');
    expect(defaults).toHaveLength(2);
    expect(defaults[0][2].analytics_storage).toBe('granted');
    expect(defaults[0][2].region).toBeUndefined();
    expect(defaults[1][2].analytics_storage).toBe('denied');
    expect(defaults[1][2].region).toContain('ES');
  });

  it('loads the tag immediately in cookieless mode for every visitor', () => {
    const accepted = createAnalyticsRuntime({ accepted: true });
    // The tag loads once, consented or not; only storage waits for consent.
    expect(accepted.appendedScripts).toHaveLength(1);
    expect(accepted.context.dataLayer.some(entry => unpackDataLayerEntry(entry)[0] === 'config')).toBe(true);

    const rejected = createAnalyticsRuntime({ accepted: false });
    expect(rejected.appendedScripts).toHaveLength(1);
    expect(rejected.context.dataLayer.some(entry => unpackDataLayerEntry(entry)[0] === 'config')).toBe(true);
  });

  it('drops pre-consent events instead of replaying them after consent', () => {
    const { context, appendedScripts } = createAnalyticsRuntime({ pathname: '/pt/', language: 'pt-BR' });
    const initialEntries = context.dataLayer.length;

    expect(context.trackLandingEvent('landing_cta_click', {
      cta_name: 'create_with_ai',
      placement: 'hero',
      outcome: 'unified',
      email: 'must-not-be-recorded@example.com'
    })).toBe(false);
    expect(context.gtag('event', 'whatsapp_widget_click', {
      kind: 'whatsapp',
      channel: 'floating'
    })).toBe(false);
    expect(context.dataLayer).toHaveLength(initialEntries);

    context.setAnalyticsConsent(true);
    expect(appendedScripts).toHaveLength(1);
    expect(context.dataLayer.some(entry => unpackDataLayerEntry(entry)[0] === 'event')).toBe(false);

    expect(context.trackLandingEvent('landing_cta_click', {
      cta_name: 'create_with_ai',
      placement: 'hero',
      outcome: 'unified',
      email: 'must-not-be-recorded@example.com'
    })).toBe(true);
    const [command, eventName, parameters] = unpackDataLayerEntry(context.dataLayer.at(-1));
    expect(command).toBe('event');
    expect(eventName).toBe('landing_cta_click');
    expect(parameters).toEqual({
      cta_name: 'create_with_ai',
      placement: 'hero',
      locale: 'pt',
      outcome: 'unified'
    });
    expect(parameters).not.toHaveProperty('email');
  });

  it('gives first-time visitors an explicit persisted accept or reject choice', () => {
    const accepted = createAnalyticsRuntime({ pathname: '/en/', language: 'en' });
    accepted.context.initializeLandingAnalytics();
    const acceptControl = { dataset: { analyticsConsent: 'accept' } };
    accepted.listeners.get('click')[0]({
      target: { closest: selector => selector === '[data-analytics-consent]' ? acceptControl : null }
    });
    expect(accepted.storage.get('minitiendai_cookies_accepted')).toBe('true');

    const rejected = createAnalyticsRuntime({ pathname: '/pt/', language: 'pt-BR' });
    rejected.context.initializeLandingAnalytics();
    const rejectControl = { dataset: { analyticsConsent: 'reject' } };
    rejected.listeners.get('click')[0]({
      target: { closest: selector => selector === '[data-analytics-consent]' ? rejectControl : null }
    });
    expect(rejected.storage.get('minitiendai_cookies_accepted')).toBe('false');
    // Rejecting removes storage-based tracking; the cookieless tag stays loaded
    // and no consent update to granted is ever pushed. The denied state arrives
    // via consent updates — the region-scoped defaults may still grant.
    const consentUpdates = rejected.context.dataLayer
      .filter(entry => unpackDataLayerEntry(entry)[0] === 'consent' && unpackDataLayerEntry(entry)[1] === 'update')
      .map(entry => unpackDataLayerEntry(entry)[2]);
    expect(consentUpdates.length).toBeGreaterThan(0);
    expect(consentUpdates.every(update => update.analytics_storage === 'denied')).toBe(true);
  });

  it('pushes a denied update for a stored rejection even in granted regions', () => {
    const rejected = createAnalyticsRuntime({ storedConsent: 'false' });
    const updates = rejected.context.dataLayer
      .map(unpackDataLayerEntry)
      .filter(entry => entry[0] === 'consent' && entry[1] === 'update');
    expect(updates).toHaveLength(1);
    expect(updates[0][2].analytics_storage).toBe('denied');
  });

  it('preserves widget event names and parameters after consent', () => {
    const { context } = createAnalyticsRuntime({ accepted: true });
    expect(context.gtag('event', 'telegram_widget_click', {
      kind: 'telegram',
      channel: 'floating'
    })).toBe(true);

    const [command, eventName, parameters] = unpackDataLayerEntry(context.dataLayer.at(-1));
    expect(command).toBe('event');
    expect(eventName).toBe('telegram_widget_click');
    expect(parameters).toEqual({ kind: 'telegram', channel: 'floating' });
  });

  it('drops affiliate clicks before consent and emits only allowlisted dimensions after consent', () => {
    const { context } = createAnalyticsRuntime({ pathname: '/en/', language: 'en' });
    const initialEntries = context.dataLayer.length;
    expect(context.trackLandingEvent('affiliate_click', {
      partner: 'hostinger',
      placement: 'landing',
      locale: 'en',
      destination: 'must-not-be-recorded.example'
    })).toBe(false);
    expect(context.dataLayer).toHaveLength(initialEntries);

    context.setAnalyticsConsent(true);
    expect(context.trackLandingEvent('affiliate_click', {
      partner: 'hostinger',
      placement: 'landing',
      locale: 'en',
      destination: 'must-not-be-recorded.example'
    })).toBe(true);
    const [command, eventName, parameters] = unpackDataLayerEntry(context.dataLayer.at(-1));
    expect([command, eventName]).toEqual(['event', 'affiliate_click']);
    expect(parameters).toEqual({ partner: 'hostinger', placement: 'landing', locale: 'en' });
    expect(parameters).not.toHaveProperty('destination');
  });

  it('registers one delegated click handler and emits one event per CTA click', () => {
    const { context, listeners } = createAnalyticsRuntime({ accepted: true, pathname: '/en/', language: 'en' });
    context.initializeLandingAnalytics();
    context.initializeLandingAnalytics();
    expect(listeners.get('click')).toHaveLength(1);

    const cta = {
      id: 'ai-create-store-btn',
      dataset: {
        ctaName: 'create_with_ai',
        placement: 'hero',
        outcome: 'unified'
      },
      closest: () => null
    };
    const target = {
      closest(selector) {
        return selector.includes('#ai-create-store-btn') ? cta : null;
      }
    };
    const eventsBefore = context.dataLayer.filter(entry => unpackDataLayerEntry(entry)[0] === 'event').length;
    listeners.get('click')[0]({ target });
    const eventsAfter = context.dataLayer.filter(entry => unpackDataLayerEntry(entry)[0] === 'event');

    expect(eventsAfter).toHaveLength(eventsBefore + 1);
    expect(unpackDataLayerEntry(eventsAfter.at(-1)).slice(0, 2)).toEqual(['event', 'landing_cta_click']);
  });

  it('tracks the single landing help action without recording its phone or URL', () => {
    const { context, listeners } = createAnalyticsRuntime({ accepted: true, pathname: '/pt/', language: 'pt-BR' });
    context.initializeLandingAnalytics();
    const widget = {
      dataset: { widgetKind: 'whatsapp', widgetChannel: 'landing_help' },
      closest: () => null
    };
    const target = {
      closest(selector) {
        return selector.includes('[data-widget-kind]') ? widget : null;
      }
    };

    listeners.get('click')[0]({ target });
    const [command, eventName, parameters] = unpackDataLayerEntry(context.dataLayer.at(-1));
    expect([command, eventName]).toEqual(['event', 'whatsapp_widget_click']);
    expect(parameters).toEqual({ kind: 'whatsapp', channel: 'landing_help' });
    expect(JSON.stringify(parameters)).not.toMatch(/14242345402|wa\.me/);
  });

  it('keeps the approved event and parameter allowlists explicit', () => {
    const analytics = read('js/gtag-init.js');
    const auth = read('js/auth.js');
    const widgets = read('js/whatsapp-widget.js');
    const landing = read('index.html');
    expect(analytics).toContain("trackLandingEvent(`${kind}_widget_click`, { kind, channel })");
    expect(analytics).toContain("landing_demo_open: ['demo_id', 'placement', 'locale']");
    expect(analytics).toContain("landing_language_change: ['from_locale', 'to_locale']");
    expect(analytics).toContain("affiliate_click: ['partner', 'placement', 'locale']");
    expect(analytics).toContain("sign_up_start: ['method', 'locale', 'source']");
    expect(analytics).toContain("sign_up: ['method', 'locale', 'source']");
    expect(analytics).toContain("login: ['method', 'locale', 'source']");
    expect(analytics).toContain("if (command === 'event' && !analyticsConsentGranted && arguments[1] !== undefined && !PRE_CONSENT_EVENTS.has(arguments[1])) {");
    expect(auth.indexOf("trackLandingAuthEvent('sign_up', { method: 'email'")).toBeGreaterThan(
      auth.indexOf('await createUserDocument(user);', auth.indexOf('async function handleRegister'))
    );
    expect(auth.indexOf("trackLandingAuthEvent('login', { method: 'email'")).toBeGreaterThan(
      auth.indexOf('await firebase.auth().signInWithEmailAndPassword', auth.indexOf('async function handleLogin'))
    );
    expect(widgets).toContain("kind === 'telegram' ? 'telegram_widget_click' : 'whatsapp_widget_click'");
    expect(widgets).toContain("{ kind: kind, channel: channel }");
    expect(landing).toContain('data-widget-channel="landing_help" data-widget-kind="whatsapp"');
    expect(landing).toContain('id="landing-consent"');
    expect(landing).toContain('data-analytics-consent="accept"');
    expect(landing).toContain('data-analytics-consent="reject"');
    expect(landing).toContain('data-analytics-consent-open');
  });

  describe('production-hostname measurement gate (dev traffic exclusion)', () => {
    it('keeps the allowlist to exactly the production hostnames', () => {
      const analytics = read('js/gtag-init.js');
      expect(analytics).toContain("new Set(['minitiendai.com', 'www.minitiendai.com', 'app.minitiendai.com'])");
    });

    it('loads no tag, pushes nothing and resists consent on localhost', () => {
      const local = createAnalyticsRuntime({ hostname: 'localhost' });
      // No gtag.js script injection → no google-analytics.com/g/collect can fire.
      expect(local.appendedScripts).toHaveLength(0);
      // The dataLayer stays empty: no consent defaults, no config, no events.
      expect(local.context.dataLayer).toHaveLength(0);

      // Even an explicit analytics accept cannot open a measurement path.
      local.context.setAnalyticsConsent(true);
      expect(local.appendedScripts).toHaveLength(0);
      expect(local.context.dataLayer).toHaveLength(0);
      expect(local.context.trackLandingEvent('acquisition_entry', { source: 'direct', medium: 'none' })).toBe(false);
      expect(local.context.gtag('event', 'sign_up', { method: 'email' })).toBe(false);
      expect(local.context.dataLayer).toHaveLength(0);
    });

    it('blocks measurement exactly the same way on 127.0.0.1', () => {
      // This is the host that polluted 78% of the last 28 days of sessions.
      const loopback = createAnalyticsRuntime({ hostname: '127.0.0.1', accepted: true });
      expect(loopback.appendedScripts).toHaveLength(0);
      expect(loopback.context.dataLayer).toHaveLength(0);
      expect(loopback.context.hasAnalyticsConsent()).toBe(true);
    });

    it('measures normally on every allowlisted production hostname', () => {
      for (const hostname of ['minitiendai.com', 'www.minitiendai.com', 'app.minitiendai.com']) {
        const production = createAnalyticsRuntime({ hostname });
        expect(production.appendedScripts).toHaveLength(1);
        expect(production.appendedScripts[0].src).toContain('https://www.googletagmanager.com/gtag/js?id=G-EHLZFT8NY9');
        expect(production.context.dataLayer.some(entry => unpackDataLayerEntry(entry)[0] === 'config')).toBe(true);
      }
    });

    it('does not extend the gate to vercel preview hostnames by accident', () => {
      // Previews are not in the allowlist: the audit only whitelists the three
      // production hostnames, so preview deployments stay measurement-free.
      const preview = createAnalyticsRuntime({ hostname: 'ministoreai.vercel.app' });
      expect(preview.appendedScripts).toHaveLength(0);
    });
  });

  describe('decorative framed previews (storefront thumbnails)', () => {
    function createFramedStorefrontRuntime({ search = '?demo=restaurant&preview=1&thumbnail=1' } = {}) {
      const appended = [];
      const listeners = new Map();
      const sandbox = {
        console,
        dataLayer: [],
        URL,
        URLSearchParams,
        location: { hostname: 'minitiendai.com', pathname: '/store.html', search, origin: 'https://minitiendai.com', href: `https://minitiendai.com/store.html${search}` },
        localStorage: { getItem: () => null, setItem: () => {} },
        addEventListener(type, listener) { listeners.set(type, listener); },
        document: {
          readyState: 'loading',
          documentElement: { lang: 'es-MX' },
          head: { appendChild: element => appended.push(element) },
          body: { appendChild: element => appended.push(element) },
          createElement: tag => ({ tagName: tag.toUpperCase(), dataset: {} }),
          querySelector: () => null,
          getElementById: () => null,
          addEventListener(type, listener) { listeners.set(type, listener); }
        }
      };
      // Same-origin parent page (the landing gallery) — verifiable from the child.
      sandbox.parent = { location: { href: 'https://minitiendai.com/', origin: 'https://minitiendai.com' } };
      sandbox.window = sandbox;
      const context = vm.createContext(sandbox);
      vm.runInContext(read('js/gtag-init.js'), context, { filename: 'js/gtag-init.js' });
      return { context, appended, sandbox };
    }

    it('loads no tag and renders no consent banner inside a verified same-origin thumbnail frame', () => {
      const framed = createFramedStorefrontRuntime();
      expect(framed.context.isDecorativeFramedPreview()).toBe(true);
      framed.context.initializeLandingAnalytics();
      // No gtag.js script, no config hit, no consent banner elements appended.
      expect(framed.appended).toHaveLength(0);
      expect(framed.context.dataLayer.some(entry => Array.from(entry)[0] === 'config')).toBe(false);
    });

    it('keeps normal consent behavior for top-level pages and studio previews', () => {
      // A studio preview frame (preview=1 without thumbnail=1) is interactive,
      // not decorative: measurement and consent keep their normal behavior.
      const studio = createFramedStorefrontRuntime({ search: '?demo=ai-generated&preview=1' });
      expect(studio.context.isDecorativeFramedPreview()).toBe(false);

      const topLevel = createAnalyticsRuntime({ pathname: '/store.html' });
      expect(topLevel.context.isDecorativeFramedPreview()).toBe(false);
      expect(topLevel.appendedScripts).toHaveLength(1);
    });

    it('fails closed to normal behavior when the parent is cross-origin', () => {
      const cross = createFramedStorefrontRuntime();
      cross.sandbox.parent = { location: {} };
      Object.defineProperty(cross.sandbox.parent.location, 'href', {
        get() { throw new Error('cross-origin'); }
      });
      expect(cross.context.isDecorativeFramedPreview()).toBe(false);
    });
  });
});
