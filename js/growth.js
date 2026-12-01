(function initializeGrowth(root) {
  'use strict';
  const TOPICS = new Set(['free-store', 'create-store', 'first-sales', 'product-selection', 'grocery', 'hardware', 'catalog', 'digital-menu', 'business-validation']);
  const METHODS = new Set(['ai', 'template', 'manual', 'import']);
  const LOCALES = new Set(['es', 'en', 'pt']);
  const sent = new Set();
  // Exported so dashboard.js consumes one canonical TTL instead of duplicating
  // the literal (post-auth intent freshness window).
  const INTENT_TTL_MS = 10 * 60 * 1000;
  // acquisition_entry carries hostname-level campaign data only (no paths, no
  // identifiers), so it is safe to emit as a cookieless ping before consent.
  const PRE_CONSENT_EVENTS = new Set(['acquisition_entry']);
  let entrySent = false;
  let activeIntent = null;
  function locale() {
    return root.StoreLocale?.getLocale?.() || (/^\/(en|pt)(\/|$)/.exec(root.location.pathname)?.[1])
      || (document.documentElement.lang || 'es').slice(0, 2);
  }
  function cleanIntent(input = {}) {
    const result = { type: 'open-ai-assistant', createdAt: Date.now(), locale: LOCALES.has(input.locale) ? input.locale : locale(), storeType: input.storeType === 'menu' ? 'menu' : 'store' };
    if (TOPICS.has(input.topic)) result.topic = input.topic;
    if (METHODS.has(input.method)) result.method = input.method;
    // Template existence is checked against the loaded registry before use.
    if (typeof input.templateId === 'string' && /^[a-z0-9_-]{1,50}$/.test(input.templateId)) result.templateId = input.templateId;
    // A guide deep-link arrival (?topic=…&template=…) is an active choice the
    // visitor just made on a content page; it must survive the hero AI CTA
    // (unlike a template picked on the landing and left behind by a dismissed
    // signup, which an explicit AI click resets).
    if (input.source === 'guide') result.source = 'guide';
    // Freeform AI prompt typed before signup. Session-local continuation only —
    // record() never sends it to analytics.
    const prompt = cleanPromptDraft(input.prompt);
    if (prompt) result.prompt = prompt;
    return result;
  }
  function cleanPromptDraft(value) {
    if (typeof value !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 1800);
  }
  function readIntent() {
    try {
      const value = JSON.parse(sessionStorage.getItem('postAuthIntent'));
      if (value?.type !== 'open-ai-assistant' || !Number.isFinite(value.createdAt)
        || Date.now() < value.createdAt || Date.now() - value.createdAt >= INTENT_TTL_MS) return null;
      return { ...cleanIntent(value), createdAt: value.createdAt };
    } catch (_) { return null; }
  }
  function saveIntent(input) {
    const intent = cleanIntent(input);
    activeIntent = intent;
    try { sessionStorage.setItem('postAuthIntent', JSON.stringify(intent)); } catch (_) { /* Navigation still works. */ }
    return intent;
  }
  function referrerContext() {
    const url = new URL(root.location.href);
    let referrer = '';
    try { referrer = new URL(document.referrer).hostname.toLowerCase(); } catch (_) { /* Direct. */ }
    const safeLabel = value => /^[a-z0-9_. -]{1,48}$/i.test(value || '') ? value.toLowerCase().replace(/ /g, '_') : '';
    const source = safeLabel(url.searchParams.get('utm_source')) || safeLabel(referrer) || 'direct';
    const medium = safeLabel(url.searchParams.get('utm_medium')) || (referrer ? 'referral' : 'none');
    const aiHost = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|copilot\.microsoft\.com|copilot\.com|gemini\.google\.com|claude\.ai)$/.test(referrer);
    const aiSource = /^(chatgpt|openai|perplexity|copilot|gemini|claude)([_.]|$)/.test(source);
    return { referrer_host: safeLabel(referrer), source, medium, acquisition_channel: aiHost || aiSource ? 'ai_assistant' : (referrer ? 'referral' : 'direct') };
  }
  function surface() { return /dashboard\.html$/.test(root.location.pathname) ? 'workspace' : /\/(store)\.html$/.test(root.location.pathname) || root.currentStoreId ? 'merchant' : 'platform'; }
  function environment() {
    return ['minitiendai.com', 'www.minitiendai.com'].includes(root.location.hostname) ? 'production'
      : root.location.hostname.endsWith('.vercel.app') ? 'preview' : 'other';
  }
  function record(name, parameters = {}, onceKey = '') {
    if (!root.hasAnalyticsConsent?.() && !PRE_CONSENT_EVENTS.has(name)) return false;
    const identity = onceKey || (['store_created', 'store_published', 'order_created'].includes(name)
      ? `${name}:${parameters.store_id || ''}:${parameters.order_id || ''}` : '');
    const key = identity ? `minitiendai:event:${identity}` : '';
    if (key && sent.has(key)) return false;
    try { if (key && localStorage.getItem(key)) return false; } catch (_) { /* Memory dedupe. */ }
    const intent = activeIntent || readIntent();
    const ok = root.trackLandingEvent?.(name, { locale: locale(), topic: intent?.topic, ...parameters, surface: surface(), environment: environment() });
    if (ok && key) {
      sent.add(key);
      try { localStorage.setItem(key, '1'); } catch (_) { /* Memory dedupe. */ }
    }
    return ok === true;
  }
  function trackEntry() {
    if (entrySent) return;
    // Decorative thumbnail frames (see isDecorativeFramedPreview in
    // gtag-init.js) render no UI of their own: they must not count as
    // acquisitions or the landing's 26-template gallery multiplies traffic.
    if (root.isDecorativeFramedPreview?.()) {
      entrySent = true;
      return;
    }
    // Fires once per pageview, consented or not: anonymous cookieless sessions
    // must still report their true first-touch source and medium.
    entrySent = record('acquisition_entry', { ...referrerContext(), entry_topic: readIntent()?.topic });
  }
  function openStarter(input) {
    const intent = saveIntent(input);
    record('content_cta_click', { topic: intent.topic, template_id: intent.templateId, method: intent.method, locale: intent.locale, placement: 'content' });
    if (/dashboard\.html$/.test(root.location.pathname) && root.applyGrowthStarterIntent) return root.applyGrowthStarterIntent(intent);
    const path = intent.locale === 'es' ? '/' : `/${intent.locale}/`;
    const next = new URL(path, root.location.origin);
    if (intent.topic) next.searchParams.set('topic', intent.topic);
    if (intent.templateId) next.searchParams.set('template', intent.templateId);
    if (intent.method) next.searchParams.set('method', intent.method);
    next.searchParams.set('storeType', intent.storeType);
    next.hash = 'main-content';
    root.location.assign(next.href);
    return true;
  }
  function init() {
    const query = new URL(root.location.href).searchParams;
    if (TOPICS.has(query.get('topic')) && !/dashboard\.html$/.test(root.location.pathname)) {
      saveIntent({ topic: query.get('topic'), templateId: query.get('template'), method: query.get('method'), storeType: query.get('storeType'), locale: locale(), source: 'guide' });
    }
    document.addEventListener('click', event => {
      const cta = event.target?.closest?.('[data-growth-cta]');
      if (!cta) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openStarter({ topic: cta.dataset.topic, templateId: cta.dataset.template || cta.dataset.templateId, method: cta.dataset.method, locale: cta.dataset.locale || locale(), storeType: cta.dataset.storeType });
    });
    root.addEventListener('landing-consent-changed', trackEntry);
    trackEntry();
  }
  root.MiniTiendGrowth = Object.freeze({ record, openStarter, cleanIntent, readIntent, referrerContext, INTENT_TTL_MS,
    getContext() { return activeIntent || readIntent(); },
    setContext(input) { activeIntent = cleanIntent(input); return activeIntent; }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window);
