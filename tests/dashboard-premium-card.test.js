// Premium section, driven for real.
//
// The section shipped with its checkout button wired only inside an init
// function nothing ever called: "Activar Premium" did nothing, the Stripe
// return parameter was never handled, and WhatsApp's "Desconectar" sat inside
// the form that gets hidden once connected. These tests load the real
// modules (always-loaded plan helper + lazy section) against a minimal DOM
// and click the same entry points the page uses (data-action handlers), so
// an unwired control fails here instead of in the merchant's browser.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  store: null,
  language: 'es',
  api: vi.fn(),
  get: vi.fn(),
  loadFeature: vi.fn(async () => {}),
  notifications: [],
  events: [],
  nodes: new Map(),
  replaceState: vi.fn()
}));

const COPY = {
  es: {
    'premium-status-free-title': 'Plan gratuito',
    'premium-status-free-copy': '{name} usa el plan gratuito. Premium añade capacidades — nada de lo que ya usas cambia.',
    'premium-status-active-title': 'Premium activo',
    'premium-status-active-copy': '{name} — renueva el {date}.'
  },
  en: {
    'premium-status-free-title': 'Free plan',
    'premium-status-active-title': 'Premium active',
    'premium-status-active-copy': '{name} — renews on {date}.'
  },
  pt: {
    'premium-status-free-title': 'Plano gratuito',
    'premium-status-active-title': 'Premium ativo',
    'premium-status-active-copy': '{name} — renova em {date}.'
  }
};

function element(id, tag = 'div') {
  const node = {
    id, tag, hidden: false, disabled: false, value: '', className: '', attrs: {}, children: [], ownText: '', style: {},
    dataset: {},
    get textContent() { return this.children.length ? this.children.map((child) => child.textContent).join('') : this.ownText; },
    set textContent(value) { this.ownText = String(value); this.children = []; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    removeAttribute(name) { delete this.attrs[name]; },
    appendChild(child) { this.children.push(child); return child; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.ownText = ''; this.children = nodes; }
  };
  return node;
}

const IDS = ['premium-status-card', 'premium-checkout-btn', 'premium-agent-card', 'premium-agent-link',
  'premium-agent-copy', 'premium-agent-qr', 'premium-whatsapp-card', 'premium-wa-form', 'premium-wa-sid',
  'premium-wa-token', 'premium-wa-phone', 'premium-wa-connect', 'premium-wa-disconnect', 'premium-wa-status',
  'premium-wa-webhook-note', 'premium-wa-webhook-url', 'seo-post-card', 'seo-post-status', 'seo-post-list',
  'seo-post-generate'];

function buildDom() {
  mocks.nodes = new Map(IDS.map((id) => [id, element(id)]));
}

const node = (id) => mocks.nodes.get(id);
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-24T12:00:00.000Z');
const RENEW = Date.UTC(2027, 10, 24, 12);
const AGENT_URL = 'https://t.me/MiniTiendAIBot?start=st-cafe-luna';

function store(overrides = {}) {
  return { id: 'st_1', name: 'Café Luna', defaultLocale: 'es', ...overrides };
}
const premiumStore = (overrides = {}) => store({ plan: 'premium', premiumUntil: { toMillis: () => RENEW }, ...overrides });

// Answers like the API would. Values are returned as-is; functions are
// called; Errors are thrown.
function answer(overrides = {}) {
  mocks.api.mockImplementation(async (path, options) => {
    const key = `${path}:${options?.body?.action || ''}`;
    if (path === '/api/agent-link') return { ok: true, url: AGENT_URL, active: true };
    const handler = overrides[key];
    if (typeof handler === 'function') return handler(options.body);
    if (handler instanceof Error) throw handler;
    if (handler) return handler;
    throw new Error(`unexpected request ${key}`);
  });
  mocks.get.mockImplementation(async (path) => {
    const handler = overrides['/api/agent-link'];
    if (typeof handler === 'function') return handler();
    if (handler instanceof Error) throw handler;
    return handler || { ok: true, url: AGENT_URL, active: true };
  });
}

const settle = async (condition) => {
  await vi.waitFor(condition);
  await new Promise((resolve) => setTimeout(resolve, 0));
};

// Classic scripts read `window` the moment they load, so the environment
// exists before the imports; each case mutates it in beforeEach.
const listeners = {};
const documentStub = {
  get documentElement() { return { lang: mocks.language }; },
  getElementById: (id) => mocks.nodes.get(id) || null,
  createElement: (tag) => element('', tag)
};
vi.stubGlobal('window', {
  document: documentStub,
  navigator: {},
  console,
  addEventListener: (type, handler) => { listeners[type] = handler; },
  location: { href: 'https://app.minitiendai.com/dashboard#premium' }
});
vi.stubGlobal('document', documentStub);

// The page loads the plan helper first, then the lazy section module.
await import('../js/premium-plan.js');
await import('../js/dashboard-premium.js');

beforeEach(() => {
  buildDom();
  mocks.store = store();
  mocks.language = 'es';
  mocks.notifications = [];
  mocks.events = [];
  mocks.replaceState.mockReset();
  mocks.replaceState.mockImplementation((_state, _title, url) => { window.location.href = new URL(url, window.location.href).href; });
  mocks.api.mockReset();
  mocks.get.mockReset();
  mocks.loadFeature.mockReset();
  mocks.loadFeature.mockResolvedValue(undefined);
  const seenInSession = new Set();
  Object.assign(window, {
    currentStore: mocks.store,
    // A fresh location per case: a previous test's redirect must not leak.
    location: { href: 'https://app.minitiendai.com/dashboard#premium' },
    history: { replaceState: mocks.replaceState },
    sessionStorage: {
      getItem: (key) => (seenInSession.has(key) ? '1' : null),
      setItem: (key) => { seenInSession.add(key); }
    },
    MiniTiendGrowth: { record: (...args) => mocks.events.push(args) },
    showNotification: (...args) => mocks.notifications.push(args),
    resolveLocale: () => mocks.language,
    I18N: { t: (key) => COPY[mocks.language]?.[key] },
    StoreApi: { authenticatedRequest: (...args) => mocks.api(...args), get: (...args) => mocks.get(...args) },
    DashboardFeatures: { load: (...args) => mocks.loadFeature(...args) }
  });
  delete window.QRCode;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  // The card cache must not leak into the next case's fresh DOM nodes.
  window.MiniTiendAIPremiumUi.__resetForTests();
  window.currentStore = null;
  try { window.renderPremiumSection(); } catch (_) { /* optional */ }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const statusCard = () => node('premium-status-card');
const statusTitle = () => statusCard().children[0]?.children[1]?.children[0]?.textContent;
const statusCopy = () => statusCard().children[0]?.children[1]?.textContent;
const button = () => node('premium-checkout-btn');
const requests = (path, action) => mocks.api.mock.calls.filter(([p, options]) => p === path && (!action || options?.body?.action === action));

describe('W12 Auto-SEO card', () => {
  const seoList = (posts, monthKey = '2026-11') => ({ '/api/stores/seo-post:list': { ok: true, posts, monthKey } });

  it('stays hidden for free stores and lists the store\u2019s posts for premium ones', async () => {
    window.currentStore = store();
    answer();
    window.renderPremiumSection();
    await settle(() => expect(statusTitle()).toBe('Plan gratuito'));
    expect(node('seo-post-card').hidden).toBe(true);
    expect(mocks.api).not.toHaveBeenCalled();

    window.currentStore = premiumStore();
    answer(seoList([
      { id: 'p1', status: 'published', title: 'Guía de noviembre', slug: 'guia-de-noviembre', monthKey: '2026-11', createdAt: Date.parse('2026-11-03T10:00:00.000Z') },
      { id: 'p0', status: 'draft', title: 'Guía de octubre', slug: 'guia-de-octubre', monthKey: '2026-10', createdAt: Date.parse('2026-10-03T10:00:00.000Z') }
    ], '2026-11'));
    window.renderPremiumSection();
    await settle(() => expect(node('seo-post-card').hidden).toBe(false));
    const items = node('seo-post-list').children;
    expect(items).toHaveLength(2);
    // This month's post first; the draft offers publish, the published one a link.
    expect(items[0].textContent).toContain('Guía de noviembre — Publicado');
    expect(items[0].children[1].textContent).toBe('Ver');
    expect(items[0].children[1].href).toBe('/api/stores/seo-post-view?storeId=st_1&slug=guia-de-noviembre');
    expect(items[1].textContent).toContain('Guía de octubre — Borrador');
    expect(items[1].children[1]).toMatchObject({ dataset: { action: 'publishSeoPost', arg1: 'p0', arg2: 'guia-de-octubre' } });
    // This month already has its article: no second draft.
    expect(node('seo-post-generate').disabled).toBe(true);
    expect(node('seo-post-status').textContent).toBe('Ya generaste el artículo de este mes.');
  });

  it('shows an honest empty state, then the drafted article with a publish action', async () => {
    answer(seoList([], '2026-11'));
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    await settle(() => expect(node('seo-post-card').hidden).toBe(false));
    expect(node('seo-post-list').children[0].textContent).toBe('Aún no hay artículos.');
    expect(node('seo-post-generate').disabled).toBe(false);

    answer({ '/api/stores/seo-post:draft': { ok: true, draft: { id: 'p2', title: 'Guía de <navidad>', slug: 'guia-de-navidad', status: 'draft', monthKey: '2026-11' } } });
    expect(await window.generateSeoPost()).toBe(false);
    expect(mocks.api.mock.calls.some(([, options]) => options?.body?.action === 'draft')).toBe(true);
    const items = node('seo-post-list').children;
    expect(items[0].textContent).toContain('Guía de <navidad> — Borrador');
    expect(items[0].children[1]).toMatchObject({ dataset: { action: 'publishSeoPost', arg1: 'p2', arg2: 'guia-de-navidad' } });
    expect(node('seo-post-status').textContent).toBe('Borrador listo. Revísalo y publícalo cuando quieras.');
    expect(node('seo-post-generate').disabled).toBe(true);
  });

  it('publishes a draft and flips its row', async () => {
    answer(seoList([{ id: 'p2', status: 'draft', title: 'Guía', slug: 'guia', monthKey: '2026-11', createdAt: 1 }], '2026-11'));
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    await settle(() => expect(node('seo-post-list').children).toHaveLength(1));
    answer({ '/api/stores/seo-post:publish': { ok: true, published: true, postId: 'p2' } });
    expect(await window.publishSeoPost('p2', 'guia')).toBe(false);
    const body = mocks.api.mock.calls.map(([, options]) => options.body).find((candidate) => candidate.action === 'publish');
    expect(body).toEqual({ storeId: 'st_1', action: 'publish', postId: 'p2', slug: 'guia' });
    expect(node('seo-post-list').children[0].textContent).toContain('Guía — Publicado');
    expect(node('seo-post-status').textContent).toBe('Artículo publicado. Ya está visible en tu tienda.');
  });

  it('a refused generation is reported verbatim and locks the month', async () => {
    const refused = Object.assign(new Error('Ya generaste el artículo de este mes.'), { code: 'seo_post_month_limit', status: 429 });
    answer({ '/api/stores/seo-post:draft': refused, '/api/stores/seo-post:list': { ok: true, posts: [], monthKey: '2026-11' } });
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    await settle(() => expect(node('seo-post-card').hidden).toBe(false));
    expect(node('seo-post-generate').disabled).toBe(false);
    await window.generateSeoPost();
    expect(node('seo-post-status').textContent).toBe('Ya generaste el artículo de este mes.');
    expect(node('seo-post-generate').disabled).toBe(true);
  });
});

describe('plan status card', () => {
  it('no store selected: says so and keeps checkout disabled', () => {
    window.currentStore = null;
    window.renderPremiumSection();
    expect(statusTitle()).toBe('Selecciona un negocio');
    expect(button()).toMatchObject({ disabled: true });
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(node('premium-agent-card').hidden).toBe(true);
    expect(node('premium-whatsapp-card').hidden).toBe(true);
  });

  it('free store: plan gratuito, checkout enabled, no agent cards, one paywall view per session', () => {
    window.renderPremiumSection();
    window.renderPremiumSection();
    expect(statusTitle()).toBe('Plan gratuito');
    expect(statusCopy()).toContain('Café Luna usa el plan gratuito');
    expect(button()).toMatchObject({ disabled: false });
    expect(button().getAttribute('aria-disabled')).toBeNull();
    expect(node('premium-agent-card').hidden).toBe(true);
    expect(node('premium-whatsapp-card').hidden).toBe(true);
    expect(mocks.events.filter(([name]) => name === 'premium_paywall_view')).toHaveLength(1);
    expect(mocks.events[0][1]).toEqual({ store_id: 'st_1' });
  });

  it('premium store: activo with the renewal date in the dashboard language; the cards load once', async () => {
    answer();
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    expect(statusTitle()).toBe('Premium activo');
    const expectedDate = new Intl.DateTimeFormat('es', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(RENEW));
    expect(statusCopy()).toContain(`Café Luna — renueva el ${expectedDate}.`);
    expect(button()).toMatchObject({ disabled: true });
    await settle(() => expect(node('premium-agent-card').hidden).toBe(false));
    expect(node('premium-agent-link').textContent).toBe(AGENT_URL);
    expect(node('premium-whatsapp-card').hidden).toBe(false);
    // A store document changes often (views, counters); re-renders must not
    // turn into API calls.
    const calls = mocks.api.mock.calls.length + mocks.get.mock.calls.length;
    window.renderPremiumSection();
    window.renderPremiumSection();
    expect(mocks.api.mock.calls.length + mocks.get.mock.calls.length).toBe(calls);
  });

  it('a plan with no expiry date says so instead of "renueva el "', () => {
    window.currentStore = premiumStore({ premiumUntil: null });
    answer();
    window.renderPremiumSection();
    expect(statusCopy()).toContain('Café Luna — Premium activo, sin fecha de vencimiento.');
  });

  it('a lapsed plan is the free plan again — cards hidden, checkout enabled', async () => {
    answer();
    window.currentStore = premiumStore({ premiumUntil: { toMillis: () => NOW - DAY } });
    window.renderPremiumSection();
    expect(statusTitle()).toBe('Plan gratuito');
    expect(button().disabled).toBe(false);
    expect(node('premium-agent-card').hidden).toBe(true);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.api).not.toHaveBeenCalled();
  });

  it('flips the moment the store document does — the Stripe-return case', async () => {
    answer();
    window.renderPremiumSection();
    expect(statusTitle()).toBe('Plan gratuito');
    // dashboard-realtime.js re-renders on every store snapshot; the webhook
    // writes the plan a few seconds after the merchant comes back.
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    expect(statusTitle()).toBe('Premium activo');
    expect(button().disabled).toBe(true);
    await settle(() => expect(node('premium-agent-card').hidden).toBe(false));
  });

  it('a store name is text, never markup', () => {
    window.currentStore = store({ name: '<img src=x onerror=alert(1)><b>Luna</b>' });
    window.renderPremiumSection();
    expect(statusCopy()).toContain('<img src=x onerror=alert(1)><b>Luna</b>');
    const tags = [];
    (function walk(nodeToWalk) { tags.push(nodeToWalk.tag); nodeToWalk.children.forEach(walk); })(statusCard());
    // The card div, its status wrap, the icon, the text body, title, lines.
    expect(tags).toEqual(['div', 'div', 'i', 'div', 'h3', 'p']);
  });

  it('follows a dashboard language switch without re-fetching the cards', async () => {
    answer();
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    await settle(() => expect(node('premium-agent-card').hidden).toBe(false));
    const calls = mocks.get.mock.calls.length;
    mocks.language = 'en';
    listeners.languageChanged();
    expect(statusTitle()).toBe('Premium active');
    expect(statusCopy()).toContain('renews on');
    mocks.language = 'pt';
    listeners.languageChanged();
    expect(statusTitle()).toBe('Premium ativo');
    expect(mocks.get.mock.calls.length).toBe(calls);
  });
});

describe('checkout (the button merchants pay with)', () => {
  it('the button is wired through delegation: the handler exists and the markup points at it', () => {
    expect(typeof window.startPremiumCheckout).toBe('function');
    const html = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
    expect(html).toMatch(/id="premium-checkout-btn"[^>]*data-action="startPremiumCheckout"/);
    expect(html).toMatch(/id="premium-agent-copy"[^>]*data-action="copyAgentLink"/);
    expect(html).toMatch(/id="premium-wa-form"[^>]*data-action="connectWhatsAppChannel"[^>]*data-prevent="1"/);
    expect(html).toMatch(/id="premium-wa-disconnect"[^>]*data-action="disconnectWhatsAppChannel"/);
    // The disconnect button must live OUTSIDE the form: the form is hidden
    // once connected, and the button is what a connected merchant needs.
    const form = /<form id="premium-wa-form"[\s\S]*?<\/form>/.exec(html)?.[0] || '';
    expect(form).not.toContain('premium-wa-disconnect');
  });

  it('sends the merchant to the Stripe URL the server built and records the start', async () => {
    mocks.api.mockResolvedValue({ ok: true, url: 'https://checkout.stripe.com/c/pay_cs_test_123' });
    window.renderPremiumSection();
    expect(await window.startPremiumCheckout()).toBe(false);
    expect(mocks.api.mock.calls[0]).toEqual(['/api/premium/checkout', { body: { storeId: 'st_1' } }]);
    expect(window.location.href).toBe('https://checkout.stripe.com/c/pay_cs_test_123');
    expect(mocks.events.map(([name]) => name)).toContain('premium_checkout_started');
  });

  it('a URL that is not Stripe Checkout never redirects, and the button comes back', async () => {
    mocks.api.mockResolvedValue({ ok: true, url: 'https://evil.example/phish' });
    window.renderPremiumSection();
    await window.startPremiumCheckout();
    expect(window.location.href).toBe('https://app.minitiendai.com/dashboard#premium');
    expect(mocks.notifications.at(-1)[0]).toBe('No pudimos iniciar el pago. Inténtalo de nuevo.');
    expect(button().disabled).toBe(false);
  });

  it('says when checkout is unconfigured instead of a generic failure', async () => {
    mocks.api.mockRejectedValue(Object.assign(new Error('x'), { code: 'premium_unconfigured' }));
    window.renderPremiumSection();
    await window.startPremiumCheckout();
    expect(mocks.notifications.at(-1)[0]).toBe('El cobro de Premium no está disponible en este momento. Inténtalo más tarde.');
    expect(button().disabled).toBe(false);
  });

  it('ignores a second click while the first is in flight, and never charges an active premium store', async () => {
    let release;
    mocks.api.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    window.renderPremiumSection();
    const first = window.startPremiumCheckout();
    await window.startPremiumCheckout(); // button disabled → no second request
    expect(mocks.api).toHaveBeenCalledTimes(1);
    release({ ok: true, url: 'https://checkout.stripe.com/c/pay_cs_test_abc' });
    await first;
    window.currentStore = premiumStore();
    mocks.api.mockClear();
    await window.startPremiumCheckout();
    // The already-active branch re-renders the section (which fetches the
    // cards' status) but must never open a second checkout.
    expect(mocks.api.mock.calls.some(([path]) => path === '/api/premium/checkout')).toBe(false);
    expect(mocks.notifications.at(-1)[0]).toBe('Premium ya está activo para este negocio.');
  });

  it('needs a selected store', async () => {
    window.currentStore = null;
    await window.startPremiumCheckout();
    expect(mocks.notifications.at(-1)[0]).toBe('Selecciona un negocio para activar Premium.');
    expect(mocks.api).not.toHaveBeenCalled();
  });
});

describe('return from Stripe', () => {
  it('removes the parameter and says the payment is being confirmed — once', () => {
    window.location.href = 'https://app.minitiendai.com/dashboard?premium=success#premium';
    window.renderPremiumSection();
    window.renderPremiumSection();
    expect(mocks.replaceState).toHaveBeenCalledTimes(1);
    expect(mocks.replaceState.mock.calls[0][2]).toBe('/dashboard#premium');
    expect(window.location.href).toBe('https://app.minitiendai.com/dashboard#premium');
    expect(mocks.notifications).toEqual([['¡Pago recibido! Premium se activa al confirmar el pago (unos segundos).', 'success']]);
  });

  it('a cancelled payment is informational, not an error', () => {
    window.location.href = 'https://app.minitiendai.com/dashboard?premium=cancelled#premium';
    window.renderPremiumSection();
    expect(mocks.notifications).toEqual([['Pago cancelado. Puedes activar Premium cuando quieras.', 'info']]);
  });

  it('an ordinary visit leaves the URL alone', () => {
    window.renderPremiumSection();
    expect(mocks.replaceState).not.toHaveBeenCalled();
    expect(mocks.notifications).toEqual([]);
  });
});

describe('Telegram agent card', () => {
  it('draws the QR by loading the lazy library, and reveals it only once drawn', async () => {
    mocks.loadFeature.mockImplementation(async () => {
      window.QRCode = { toCanvas: vi.fn((canvas, text, options, callback) => { callback(null); }) };
    });
    window.currentStore = premiumStore();
    answer();
    window.renderPremiumSection();
    await settle(() => expect(node('premium-agent-qr').hidden).toBe(false));
    expect(mocks.loadFeature).toHaveBeenCalledWith('qr');
    expect(window.QRCode.toCanvas.mock.calls[0].slice(0, 2)).toEqual([node('premium-agent-qr'), AGENT_URL]);
  });

  it('keeps the link when the QR library cannot be loaded — no blank square', async () => {
    mocks.loadFeature.mockRejectedValue(new Error('cdn down'));
    window.currentStore = premiumStore();
    answer();
    window.renderPremiumSection();
    await settle(() => expect(node('premium-agent-card').hidden).toBe(false));
    expect(node('premium-agent-qr').hidden).toBe(true);
    expect(node('premium-agent-link').textContent).toBe(AGENT_URL);
  });

  it('stays hidden when the agent is not configured for the store', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('x'), { code: 'agent_link_unconfigured', status: 503 }));
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    await settle(() => expect(mocks.get).toHaveBeenCalled());
    expect(node('premium-agent-card').hidden).toBe(true);
  });

  it('copies the link, and reports honestly when the clipboard is blocked', async () => {
    window.currentStore = premiumStore();
    answer();
    window.renderPremiumSection();
    await settle(() => expect(node('premium-agent-card').hidden).toBe(false));
    const writeText = vi.fn(async () => {});
    Object.assign(window, { navigator: { clipboard: { writeText } } });
    await window.copyAgentLink();
    expect(writeText).toHaveBeenCalledWith(AGENT_URL);
    expect(mocks.notifications.at(-1)[0]).toBe('Enlace del agente copiado.');
    writeText.mockRejectedValue(new Error('blocked'));
    await window.copyAgentLink();
    expect(mocks.notifications.at(-1)[0]).toBe('No se pudo copiar — selecciónalo manualmente.');
  });

  it('an answer for a store the merchant already left is ignored', async () => {
    let release;
    mocks.get.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    window.currentStore = store(); // switched to a free store meanwhile
    window.renderPremiumSection();
    release({ ok: true, url: AGENT_URL });
    await settle(() => expect(mocks.get).toHaveBeenCalled());
    expect(node('premium-agent-card').hidden).toBe(true);
  });
});

describe('WhatsApp channel card', () => {
  const WEBHOOK = 'https://minitiendai.com/api/twilio-webhook';

  function paint(connected) {
    answer({ '/api/twilio-verify:status': { ok: true, connected, webhookUrl: WEBHOOK } });
    window.currentStore = premiumStore();
    window.renderPremiumSection();
    return settle(() => expect(requests('/api/twilio-verify', 'status')).toHaveLength(1));
  }

  it('not connected: the form is shown and nothing else', async () => {
    await paint(false);
    expect(node('premium-wa-form').hidden).toBe(false);
    expect(node('premium-wa-disconnect')).toMatchObject({ hidden: true });
    expect(node('premium-wa-webhook-note').hidden).toBe(true);
    expect(node('premium-wa-status').textContent).toBe('');
  });

  it('connected: the form hides, "Desconectar" is visible and the webhook step is shown', async () => {
    await paint(true);
    expect(node('premium-wa-form').hidden).toBe(true);
    // This button used to live inside the hidden form: it could never be seen.
    expect(node('premium-wa-disconnect').hidden).toBe(false);
    expect(node('premium-wa-webhook-note').hidden).toBe(false);
    expect(node('premium-wa-webhook-url').textContent).toBe(WEBHOOK);
    expect(node('premium-wa-status').textContent).toBe('Canal conectado: el agente responde en tu número de WhatsApp.');
  });

  it('connect posts the three fields once, clears the token from the DOM and shows the last step', async () => {
    await paint(false);
    answer({ '/api/twilio-verify:connect': { ok: true, connected: true, phone: 'whatsapp:+5215512345678', webhookUrl: WEBHOOK } });
    node('premium-wa-sid').value = '  ACunit_test_sid  ';
    node('premium-wa-token').value = 'unit-token-not-a-real-credential';
    node('premium-wa-phone').value = ' +5215512345678 ';
    expect(await window.connectWhatsAppChannel()).toBe(false);
    expect(requests('/api/twilio-verify', 'connect')[0][1].body).toEqual({
      storeId: 'st_1', action: 'connect', accountSid: 'ACunit_test_sid',
      authToken: 'unit-token-not-a-real-credential', phone: '+5215512345678'
    });
    expect(node('premium-wa-token').value).toBe('');
    expect(node('premium-wa-form').hidden).toBe(true);
    expect(node('premium-wa-disconnect').hidden).toBe(false);
    expect(node('premium-wa-webhook-note').hidden).toBe(false);
    expect(node('premium-wa-connect').disabled).toBe(false);
    expect(mocks.notifications.at(-1)[0]).toBe('WhatsApp conectado. Revisa el último paso para activar el webhook.');
  });

  it('a refused connection is reported in the card and keeps the form', async () => {
    await paint(false);
    const refused = Object.assign(new Error('No pudimos verificar esas credenciales con Twilio.'), { code: 'twilio_verify_failed', status: 403 });
    mocks.api.mockRejectedValue(refused);
    await window.connectWhatsAppChannel();
    expect(node('premium-wa-status').textContent).toBe('No pudimos verificar esas credenciales con Twilio.');
    expect(node('premium-wa-form').hidden).toBe(false);
    expect(mocks.notifications.at(-1).slice(1)).toEqual(['error']);
  });

  it('disconnect asks the server and returns the card to the form state', async () => {
    await paint(true);
    mocks.api.mockResolvedValue({ ok: true, connected: false });
    expect(await window.disconnectWhatsAppChannel()).toBe(false);
    expect(requests('/api/twilio-verify', 'disconnect')[0][1].body).toEqual({ storeId: 'st_1', action: 'disconnect' });
    expect(node('premium-wa-form').hidden).toBe(false);
    expect(node('premium-wa-disconnect')).toMatchObject({ hidden: true });
    expect(node('premium-wa-webhook-note').hidden).toBe(true);
    expect(node('premium-wa-status').textContent).toBe('Canal de WhatsApp desconectado.');
  });
});
