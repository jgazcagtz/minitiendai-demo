// W10 — the dashboard campaign card, driven for real.
//
// The module is loaded as-is against a minimal window/document, so a call to
// a helper that does not exist (how `locale()` shipped in campaignText) fails
// here instead of in the merchant's browser. Covers the paywall swap, the
// day-picker bounds, the weekly cap narrowing the options, both submit modes,
// honest result lines, the AI draft, the list with cancel, and the stale
// response guard. Zero network: StoreApi is stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  store: null,
  locale: 'es',
  api: vi.fn(),
  nodes: new Map()
}));

function element(id, tag = 'div') {
  return {
    id, tag, hidden: false, disabled: false, value: '', className: '',
    dataset: {}, attrs: {}, children: [], style: {}, ownText: '',
    // Like the DOM: textContent of a parent is its descendants' text, and
    // assigning it replaces the children.
    get textContent() { return this.children.length ? this.children.map((child) => child.textContent).join('') : this.ownText; },
    set textContent(value) { this.ownText = String(value); this.children = []; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    removeAttribute(name) { delete this.attrs[name]; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren() { this.children = []; },
    querySelector(selector) {
      if (selector === 'span') return this.children.find((child) => child.tag === 'span') || null;
      const value = /value="([^"]+)"/.exec(selector)?.[1];
      return value ? this.children.find((child) => child.value === value) || null : null;
    }
  };
}

function buildDom() {
  const ids = [
    'marketing-results', 'marketing-loading', 'marketing-empty', 'marketing-results-list',
    'marketing-campaign-card', 'marketing-campaign-paywall', 'campaign-status', 'campaign-audience-line',
    'campaign-cap-note', 'campaign-when', 'campaign-schedule-row', 'campaign-date', 'campaign-submit-label',
    'campaign-now-label', 'campaign-schedule-label', 'campaign-send-btn', 'campaign-subject', 'campaign-body',
    'campaign-ai-btn', 'campaign-list', 'campaign-list-wrap'
  ];
  mocks.nodes = new Map(ids.map((id) => [id, element(id)]));
  const when = mocks.nodes.get('campaign-when');
  const now = element('', 'option'); now.value = 'now';
  const schedule = element('', 'option'); schedule.value = 'schedule';
  when.children = [now, schedule];
  when.value = 'now';
  mocks.nodes.get('campaign-now-label').textContent = 'Enviar campaña';
  mocks.nodes.get('campaign-schedule-label').textContent = 'Programar campaña';
  mocks.nodes.get('campaign-submit-label').textContent = 'Enviar campaña';
}

const node = (id) => mocks.nodes.get(id);

// The module is a classic script: it reads `window` the moment it loads, so
// the globals exist before the import. They are read again at call time, so
// each test may swap the store or the language.
vi.stubGlobal('window', {
  currentStore: null,
  resolveLocale: () => mocks.locale,
  StoreApi: { authenticatedRequest: (...args) => mocks.api(...args) },
  console
});
vi.stubGlobal('document', {
  documentElement: { lang: 'es' },
  getElementById: (id) => mocks.nodes.get(id) || null,
  createElement: (tag) => element('', tag)
});

await import('../js/dashboard-marketing.js');

beforeEach(() => {
  buildDom();
  mocks.store = { id: 'st_1', name: 'Café Luna', defaultLocale: 'es' };
  mocks.locale = 'es';
  window.currentStore = mocks.store;
  mocks.api.mockReset();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-11-24T10:00:00.000Z')); // Tuesday, before the 14:00 UTC run
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const card = () => node('marketing-campaign-card');
const paywall = () => node('marketing-campaign-paywall');
const status = () => node('campaign-status').textContent;
const localDate = (instant) => {
  const date = new Date(instant);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const PREVIEW_OK = { ok: true, audienceCount: 5, totalOptIns: 5, cap: { allowed: true, retryAfterMs: 0 }, dailyRunHourUtc: 14 };
const LIST_EMPTY = { ok: true, campaigns: [], cap: { allowed: true, retryAfterMs: 0 } };

// Answers like the API would for each action; tests override single actions.
function answer(overrides = {}) {
  mocks.api.mockImplementation(async (path, options) => {
    const action = options?.body?.action;
    if (path === '/api/ai-marketing') return overrides.ai?.() ?? { ok: true, raw: {} };
    const handler = overrides[action];
    if (handler) {
      const result = typeof handler === 'function' ? await handler(options.body) : handler;
      if (result instanceof Error) throw result;
      return result;
    }
    if (action === 'preview') return PREVIEW_OK;
    if (action === 'list') return LIST_EMPTY;
    throw new Error(`unexpected action ${action}`);
  });
}

const previewCalled = () => mocks.api.mock.calls.some(([, options]) => options?.body?.action === 'preview');
const openCard = async (ready = () => mocks.api.mock.calls.some(([, options]) => options?.body?.action === 'list')) => {
  window.loadMarketing();
  await vi.waitFor(ready);
  // Let the rest of the load (or its refusal) settle.
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const bodyOf = (action) => mocks.api.mock.calls.map(([path, options]) => options?.body).find((body) => body?.action === action);
const fill = (subject, body) => {
  node('campaign-subject').value = subject;
  node('campaign-body').value = body;
};

describe('campaign card visibility', () => {
  it('a free store sees the paywall and never the form', async () => {
    const refused = Object.assign(new Error('Esta función requiere MiniTiendAI Premium'), { code: 'premium_required', status: 403 });
    answer({ preview: refused });
    await openCard(previewCalled);
    expect(card().hidden).toBe(true);
    expect(paywall().hidden).toBe(false);
  });

  it('a premium store sees the form; the audience line comes from the server', async () => {
    answer();
    await openCard();
    expect(card().hidden).toBe(false);
    expect(paywall().hidden).toBe(true);
    expect(node('campaign-audience-line').textContent).toBe('Audiencia: 5 comprador(es) suscritos que aceptaron recibir noticias.');
    expect(node('campaign-when').children[0]).toMatchObject({ disabled: false, textContent: 'Ahora' });
    expect(node('campaign-when').children[1].textContent).toBe('Programar para otro día');
    // Scheduling is by DAY: the picker spans the first run still ahead to the
    // last one inside the 60-day horizon, in the merchant's local calendar.
    expect(node('campaign-date')).toMatchObject({ disabled: true, min: localDate(Date.UTC(2026, 10, 24, 14)), max: localDate(Date.UTC(2027, 0, 22, 14)) });
    expect(node('campaign-schedule-row').hidden).toBe(true);
    expect(node('campaign-cap-note').hidden).toBe(true);
  });

  it('says so when the audience is capped or empty', async () => {
    answer({ preview: { ...PREVIEW_OK, audienceCount: 150, totalOptIns: 175 } });
    await openCard();
    expect(node('campaign-audience-line').textContent).toBe('175 comprador(es) suscritos; una campaña llega a los 150 más recientes.');
    answer({ preview: { ...PREVIEW_OK, audienceCount: 0, totalOptIns: 0 } });
    await openCard();
    expect(node('campaign-audience-line').textContent).toContain('Todavía no hay compradores suscritos');
  });

  it('the first selectable day moves to tomorrow once today\'s run has passed', async () => {
    vi.setSystemTime(Date.parse('2026-11-24T14:00:01.000Z'));
    answer();
    await openCard();
    expect(node('campaign-date').min).toBe(localDate(Date.UTC(2026, 10, 25, 14)));
  });

  it('follows the dashboard language', async () => {
    mocks.locale = 'pt';
    answer();
    await openCard();
    expect(node('campaign-when').children[0].textContent).toBe('Agora');
    expect(node('campaign-audience-line').textContent).toContain('Audiência');
  });
});

describe('weekly cap narrows the options', () => {
  it('"now" is disabled and explained, and the card switches to scheduling', async () => {
    answer({ preview: { ...PREVIEW_OK, cap: { allowed: false, retryAfterMs: 2 * 86_400_000 } } });
    await openCard();
    const [now] = node('campaign-when').children;
    expect(now).toMatchObject({ disabled: true, textContent: 'Ahora (no disponible esta semana)' });
    expect(node('campaign-when').value).toBe('schedule');
    expect(node('campaign-schedule-row').hidden).toBe(false);
    expect(node('campaign-date').disabled).toBe(false);
    expect(node('campaign-submit-label')).toMatchObject({ textContent: 'Programar campaña' });
    expect(node('campaign-submit-label').getAttribute('data-i18n')).toBe('campaign-schedule');
    expect(node('campaign-cap-note')).toMatchObject({ hidden: false });
    expect(node('campaign-cap-note').textContent).toMatch(/^Ya enviaste una campaña esta semana\. Podrás enviar de nuevo a partir del /);
  });

  it('switching the mode back restores the send label and hides the date', async () => {
    answer();
    await openCard();
    node('campaign-when').value = 'schedule';
    window.changeCampaignWhen();
    expect(node('campaign-schedule-row').hidden).toBe(false);
    expect(node('campaign-submit-label').textContent).toBe('Programar campaña');
    node('campaign-when').value = 'now';
    window.changeCampaignWhen();
    expect(node('campaign-schedule-row').hidden).toBe(true);
    expect(node('campaign-date').disabled).toBe(true);
    expect(node('campaign-submit-label')).toMatchObject({ textContent: 'Enviar campaña' });
    expect(node('campaign-submit-label').getAttribute('data-i18n')).toBe('campaign-send');
  });
});

describe('submit', () => {
  it('schedule mode sends a DATE and reports the local time the server returns', async () => {
    const scheduledFor = Date.UTC(2026, 10, 27, 14);
    answer({ schedule: { ok: true, scheduled: true, campaignId: 'c1', scheduledFor, audienceCount: 5 } });
    await openCard();
    fill('Promo', 'Hola, esta semana hay descuento en todo el menú.');
    node('campaign-when').value = 'schedule';
    node('campaign-date').value = '2026-11-27';
    expect(await window.submitCampaignForm()).toBe(false);
    expect(bodyOf('schedule')).toEqual({ storeId: 'st_1', action: 'schedule', subject: 'Promo',
      body: 'Hola, esta semana hay descuento en todo el menú.', scheduledDate: '2026-11-27' });
    const expectedDay = new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(scheduledFor));
    expect(status()).toMatch(/^Programada: se envía el /);
    expect(status()).toContain(expectedDay);
    expect(status()).toContain('hora local');
    expect(bodyOf('send')).toBeUndefined();
  });

  it('now mode sends immediately and repeats the server\'s counts, including the misses', async () => {
    answer({ send: { ok: true, status: 'sent', sent: 4, failed: 1, skipped: 2, recipients: 7 } });
    await openCard();
    fill('Promo', 'Hola, esta semana hay descuento en todo el menú.');
    expect(await window.submitCampaignForm()).toBe(false);
    expect(bodyOf('send')).toEqual({ storeId: 'st_1', action: 'send', subject: 'Promo', body: 'Hola, esta semana hay descuento en todo el menú.' });
    expect(status()).toBe('Enviada: 4 entregado(s), 1 fallido(s), 2 sin alcanzar por tiempo.');
    expect(node('campaign-send-btn').disabled).toBe(false);
  });

  it('a send that reached nobody says so and invites a retry', async () => {
    answer({ send: { ok: true, status: 'failed', sent: 0, failed: 5, skipped: 0, recipients: 5 } });
    await openCard();
    fill('Promo', 'Hola, esta semana hay descuento en todo el menú.');
    await window.submitCampaignForm();
    expect(status()).toBe('No se entregó a nadie (5 fallido(s)). Puedes reintentarlo.');
  });

  it('shows the server\'s refusal verbatim and never claims a delivery', async () => {
    const refused = Object.assign(new Error('Todavía no hay compradores suscritos.'), { code: 'campaign_audience_empty', status: 409 });
    answer({ send: refused });
    await openCard();
    fill('Promo', 'Hola, esta semana hay descuento en todo el menú.');
    await window.submitCampaignForm();
    expect(status()).toBe('Todavía no hay compradores suscritos.');
    expect(bodyOf('schedule')).toBeUndefined();
  });

  it('does nothing without a selected store', async () => {
    answer();
    await openCard();
    mocks.store = null;
    window.currentStore = null;
    mocks.api.mockClear();
    expect(await window.submitCampaignForm()).toBe(false);
    expect(await window.cancelCampaign('c1')).toBe(false);
    expect(mocks.api).not.toHaveBeenCalled();
  });
});

describe('AI draft', () => {
  it('fills the form from the promotion type for review and sends nothing', async () => {
    answer({ ai: () => ({ ok: true, raw: { headline: 'Semana de tamales', shortVersion: 'x', longVersion: '2x1 en tamales\nSolo esta semana.', callToAction: 'y' } }) });
    await openCard();
    fill('', 'promoción de tamales');
    expect(await window.draftCampaignWithAi()).toBe(false);
    const [path, options] = mocks.api.mock.calls.find(([path]) => path === '/api/ai-marketing');
    expect(options.body).toEqual({ storeId: 'st_1', contentType: 'promotion', context: 'promoción de tamales', language: 'es' });
    expect(node('campaign-subject').value).toBe('Semana de tamales');
    expect(node('campaign-body').value).toBe('2x1 en tamales\nSolo esta semana.');
    expect(status()).toBe('Borrador listo. Revísalo y edítalo antes de enviarlo.');
    expect(bodyOf('send')).toBeUndefined();
    expect(node('campaign-ai-btn').disabled).toBe(false);
  });

  it('keeps what the merchant typed when the draft fails, and says why', async () => {
    const failed = Object.assign(new Error('Límite diario alcanzado'), { code: 'ai_daily_limit', status: 429 });
    answer({ ai: () => { throw failed; } });
    await openCard();
    fill('Mi asunto', 'Mi mensaje manual');
    await window.draftCampaignWithAi();
    expect(node('campaign-subject').value).toBe('Mi asunto');
    expect(node('campaign-body').value).toBe('Mi mensaje manual');
    expect(status()).toBe('Límite diario alcanzado');
  });

  it('an empty draft leaves the form alone', async () => {
    answer({ ai: () => ({ ok: true, raw: {} }) });
    await openCard();
    fill('Mi asunto', 'Mi mensaje manual');
    await window.draftCampaignWithAi();
    expect(node('campaign-subject').value).toBe('Mi asunto');
    expect(status()).toBe('La IA no devolvió texto. Escribe el mensaje manualmente.');
  });
});

describe('campaign list', () => {
  it('lists queued campaigns with a cancel action and the latest outcomes, as text only', async () => {
    answer({ list: { ok: true, campaigns: [
      { id: 'c_sent', status: 'sent', subject: 'Semana de tamales', createdAt: Date.parse('2026-11-20T14:00:00.000Z'), result: { sent: 4, failed: 1, skipped: 0 } },
      { id: 'c_skipped', status: 'skipped', subject: 'Vieja', createdAt: Date.parse('2026-11-10T14:00:00.000Z'), result: { reason: 'premium_required' } },
      { id: 'c_next', status: 'scheduled', subject: '<b>Viernes</b> 2x1', scheduledFor: Date.UTC(2026, 10, 27, 14) },
      { id: 'c_cancelled', status: 'cancelled', subject: 'Cancelada', createdAt: Date.parse('2026-11-01T14:00:00.000Z') }
    ] } });
    await openCard();
    expect(node('campaign-list-wrap').hidden).toBe(false);
    const items = node('campaign-list').children;
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toMatch(/^<b>Viernes<\/b> 2x1 — Programada: se envía el /);
    expect(items[0].children[1]).toMatchObject({ dataset: { action: 'cancelCampaign', arg1: 'c_next' }, textContent: 'Cancelar' });
    expect(items[1].textContent).toContain('Semana de tamales — Enviada');
    expect(items[1].textContent).toContain('4 entregado(s), 1 fallido(s)');
    expect(items[2].textContent).toContain('Vieja — No se envió (requiere Premium)');
    for (const item of items) expect(item.innerHTML).toBeUndefined();

    answer({ cancel: { ok: true, cancelled: true } });
    expect(await window.cancelCampaign('c_next')).toBe(false);
    expect(bodyOf('cancel')).toEqual({ storeId: 'st_1', action: 'cancel', campaignId: 'c_next' });
    expect(status()).toBe('Campaña cancelada.');
  });

  it('a cancel the server refuses is reported, not celebrated', async () => {
    answer({ list: { ok: true, campaigns: [{ id: 'c_next', status: 'scheduled', subject: 'Viernes', scheduledFor: Date.UTC(2026, 10, 27, 14) }] },
      cancel: Object.assign(new Error('Esa campaña ya no está programada.'), { code: 'campaign_not_cancellable', status: 409 }) });
    await openCard();
    await window.cancelCampaign('c_next');
    expect(status()).toBe('Esa campaña ya no está programada.');
  });

  it('shows an honest empty state', async () => {
    answer();
    await openCard();
    expect(node('campaign-list-wrap').hidden).toBe(false);
    expect(node('campaign-list').children[0].textContent).toBe('Sin campañas todavía.');
  });
});

describe('stale responses', () => {
  it('an answer for a store the merchant already left never paints the new store', async () => {
    let release;
    answer({ preview: () => new Promise((resolve) => { release = () => resolve({ ...PREVIEW_OK, audienceCount: 99 }); }) });
    window.loadMarketing();                       // st_1: preview hangs
    mocks.store = { id: 'st_2', name: 'Otra', defaultLocale: 'es' };
    window.currentStore = mocks.store;
    answer();                                     // st_2 answers normally
    await openCard();
    expect(node('campaign-audience-line').textContent).toContain('Audiencia: 5');
    release();                                    // st_1's late answer
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(node('campaign-audience-line').textContent).toContain('Audiencia: 5');
  });

  it('clears the card when no store is selected', async () => {
    answer();
    await openCard();
    mocks.store = null;
    window.currentStore = null;
    window.loadMarketing();
    expect(card().hidden).toBe(true);
    expect(paywall().hidden).toBe(true);
  });
});
