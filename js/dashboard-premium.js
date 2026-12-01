// Premium section (W0): plan status + Stripe checkout CTA + agent cards.
//
// The plan comes from the realtime store document. dashboard-realtime.js calls
// renderPremiumSection() on every store snapshot, so the card flips to
// "Premium activo" the moment the Stripe webhook writes the plan — it never
// keeps saying "Plan gratuito" next to a payment that just succeeded.
//
// The premium check itself lives in js/premium-plan.js (always loaded, the
// single client copy). The charge is created server-side by
// /api/premium/checkout — this script never builds payment URLs. Every control
// is wired through data-action delegation (js/data-actions.js); there is no
// separate init step, so nothing here can ship unwired.
(function (root) {
  'use strict';

  const PAYWALL_VIEW_SESSION_KEY = 'minitiendai:premium_paywall_view_session';
  const STRIPE_CHECKOUT_PREFIX = 'https://checkout.stripe.com/';
  const TELEGRAM_LINK_PREFIX = 'https://t.me/';

  // js/premium-plan.js loads before the feature loader (pinned by
  // tests/premium.test.js). No private fallback: a second copy could drift.
  const isPremium = root.MiniTiendAIPremiumUi?.isPremium;

  // Which store + plan state the agent cards were painted for. A store
  // document changes often (views, usage counters); the cards only re-fetch
  // when this key changes, so a snapshot never turns into an API call.
  let cardsKey = null;
  let agentUrl = '';

  const getStore = () => root.currentStore || null;
  const element = (id) => root.document?.getElementById?.(id) || null;
  const t = (key, fallback) => root.I18N?.t?.(key) || fallback;
  const fill = (text, values) => Object.entries(values).reduce((out, [name, value]) => out.split(`{${name}}`).join(value), text);

  function locale() {
    const resolved = typeof root.resolveLocale === 'function' ? root.resolveLocale() : '';
    return String(resolved || root.I18N?.currentLanguage || root.document?.documentElement?.lang || 'es')
      .trim().toLowerCase().split('-')[0] || 'es';
  }

  function formatDate(value) {
    const millis = typeof value?.toMillis === 'function' ? value.toMillis()
      : value instanceof Date ? value.getTime()
        : typeof value === 'number' ? value : Date.parse(value);
    if (!Number.isFinite(millis)) return '';
    try {
      return new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(millis));
    } catch (_) { return ''; }
  }

  // GA4 premium_paywall_view: once per dashboard session, consent-gated by
  // growth.record(). A view event is informational — never a revenue event.
  function recordPaywallViewOnce() {
    try {
      if (root.sessionStorage?.getItem(PAYWALL_VIEW_SESSION_KEY)) return;
      root.sessionStorage?.setItem(PAYWALL_VIEW_SESSION_KEY, '1');
    } catch (_) { /* Session-scoped dedupe is best-effort only. */ }
    root.MiniTiendGrowth?.record('premium_paywall_view', { store_id: getStore()?.id || '' });
  }

  // Return from Stripe: ?premium=success|cancelled#premium. Idempotent: the
  // parameter is removed, so the next render is a no-op. The plan itself is
  // written by the webhook seconds later and arrives through the store
  // snapshot, which re-renders this section.
  function handlePremiumReturn() {
    try {
      const url = new URL(root.location?.href || '');
      const outcome = url.searchParams.get('premium');
      if (!outcome) return;
      url.searchParams.delete('premium');
      root.history?.replaceState?.({}, '', url.pathname + url.search + url.hash);
      if (outcome === 'success') {
        root.showNotification?.(t('premium-return-success',
          '¡Pago recibido! Premium se activa al confirmar el pago (unos segundos).'), 'success');
      } else {
        root.showNotification?.(t('premium-return-cancelled',
          'Pago cancelado. Puedes activar Premium cuando quieras.'), 'info');
      }
    } catch (_) { /* Never block the dashboard on a malformed return URL. */ }
  }

  // Built with DOM nodes: the store name is merchant-typed text and only ever
  // lands as text.
  function statusCard(kind, icon, title, lines) {
    const wrap = root.document.createElement('div');
    wrap.className = `premium-status premium-status--${kind}`;
    const glyph = root.document.createElement('i');
    glyph.className = `fas ${icon}`;
    glyph.setAttribute('aria-hidden', 'true');
    const body = root.document.createElement('div');
    const heading = root.document.createElement('h3');
    heading.textContent = title;
    body.appendChild(heading);
    lines.forEach((line) => {
      const paragraph = root.document.createElement('p');
      paragraph.textContent = line;
      body.appendChild(paragraph);
    });
    wrap.appendChild(glyph);
    wrap.appendChild(body);
    return wrap;
  }

  function setCheckoutEnabled(enabled) {
    const button = element('premium-checkout-btn');
    if (!button) return;
    button.disabled = !enabled;
    if (enabled) button.removeAttribute('aria-disabled');
    else button.setAttribute('aria-disabled', 'true');
  }

  // Hiding is cheap and idempotent, so the non-premium branches always run;
  // only the premium path (which fetches) is guarded by the store+plan key,
  // so a store-document snapshot never turns into a burst of API calls.
  function renderCards(store, planState) {
    if (planState !== 'premium') {
      agentUrl = '';
      seoPosts = [];
      for (const id of ['premium-agent-card', 'premium-whatsapp-card', 'seo-post-card']) {
        const card = element(id);
        if (card) card.hidden = true;
      }
      cardsKey = store?.id ? `${store.id}:free` : 'none';
      return;
    }
    const key = `${store.id}:premium`;
    if (key === cardsKey) return;
    cardsKey = key;
    void renderAgentCard(store, key);
    void renderWhatsAppCard(store, key);
    void renderSeoPostCard(store, key);
  }

  function renderPremiumSection() {
    const card = element('premium-status-card');
    if (!card) return;
    handlePremiumReturn();
    const store = getStore();
    if (!store?.id) {
      card.replaceChildren(statusCard('nostore', 'fa-store',
        t('premium-status-nostore-title', 'Selecciona un negocio'),
        [t('premium-status-nostore-copy',
          'Premium se activa por negocio. Crea o selecciona uno arriba para ver su estado y activarlo.')]));
      setCheckoutEnabled(false);
      renderCards(null, 'none');
      return;
    }
    const name = String(store.name || '').trim() || t('premium-status-unnamed', 'Tu negocio');
    if (isPremium(store)) {
      const renewDate = formatDate(store.premiumUntil);
      card.replaceChildren(statusCard('active', 'fa-circle-check',
        t('premium-status-active-title', 'Premium activo'), [
          renewDate
            ? fill(t('premium-status-active-copy', '{name} — renueva el {date}.'), { name, date: renewDate })
            : fill(t('premium-status-active-lifetime', '{name} — Premium activo, sin fecha de vencimiento.'), { name }),
          t('premium-status-active-note', 'Sin renovación automática: te avisaremos antes de que venza.')
        ]));
      setCheckoutEnabled(false);
      renderCards(store, 'premium');
      return;
    }
    card.replaceChildren(statusCard('free', 'fa-crown',
      t('premium-status-free-title', 'Plan gratuito'), [
        fill(t('premium-status-free-copy',
          '{name} usa el plan gratuito. Premium añade capacidades — nada de lo que ya usas cambia.'), { name })
      ]));
    setCheckoutEnabled(true);
    renderCards(store, 'free');
    recordPaywallViewOnce();
  }

  // data-action="startPremiumCheckout".
  async function startPremiumCheckout() {
    const store = getStore();
    if (!store?.id) {
      root.showNotification?.(t('premium-select-store', 'Selecciona un negocio para activar Premium.'), 'warning');
      return false;
    }
    if (isPremium(store)) {
      root.showNotification?.(t('premium-already-active', 'Premium ya está activo para este negocio.'), 'info');
      renderPremiumSection();
      return false;
    }
    const button = element('premium-checkout-btn');
    if (button?.disabled) return false;
    if (button) button.disabled = true;
    try {
      const result = await root.StoreApi.authenticatedRequest('/api/premium/checkout', {
        body: { storeId: store.id }
      });
      if (result.alreadyPremium) {
        root.showNotification?.(t('premium-already-active', 'Premium ya está activo para este negocio.'), 'info');
        renderPremiumSection();
        return false;
      }
      if (typeof result.url === 'string' && result.url.startsWith(STRIPE_CHECKOUT_PREFIX)) {
        root.MiniTiendGrowth?.record('premium_checkout_started', { store_id: store.id });
        root.location.href = result.url;
        return false;
      }
      throw new Error('invalid_checkout_url');
    } catch (error) {
      // Only server answers carry a code and a human message; internal
      // guard errors (invalid_checkout_url, network) fall back to generic
      // copy instead of surfacing raw identifiers to the merchant.
      const message = error?.code === 'premium_unconfigured'
        ? t('premium-unconfigured', 'El cobro de Premium no está disponible en este momento. Inténtalo más tarde.')
        : (error?.code && error?.message ? error.message : t('premium-checkout-failed', 'No pudimos iniciar el pago. Inténtalo de nuevo.'));
      root.showNotification?.(message, 'error');
    } finally {
      // Only a store that is still on the free plan gets the button back.
      setCheckoutEnabled(Boolean(getStore()?.id) && !isPremium(getStore()));
    }
    return false;
  }

  // W14: Telegram buyer-agent link + QR (premium-only). The URL is built
  // server-side (GET /api/agent-link) from the bot username env; the client
  // only displays, copies and draws it.
  async function renderAgentCard(store, key) {
    const wrap = element('premium-agent-card');
    if (!wrap) return;
    try {
      const result = await root.StoreApi.get(`/api/agent-link?storeId=${encodeURIComponent(store.id)}`);
      if (cardsKey !== key) return; // the merchant moved on
      const url = typeof result?.url === 'string' && result.url.startsWith(TELEGRAM_LINK_PREFIX) ? result.url : '';
      if (!url) { wrap.hidden = true; return; }
      agentUrl = url;
      wrap.hidden = false;
      const link = element('premium-agent-link');
      if (link) link.textContent = url;
      void drawAgentQr(url, key);
    } catch (_) {
      if (cardsKey === key) wrap.hidden = true;
    }
  }

  // The QR library is a lazy feature: load it on demand, and if it cannot be
  // loaded the link itself stays — no blank square.
  async function drawAgentQr(url, key) {
    const canvas = element('premium-agent-qr');
    if (!canvas) return;
    canvas.hidden = true;
    if (typeof root.QRCode?.toCanvas !== 'function' && typeof root.DashboardFeatures?.load === 'function') {
      try { await root.DashboardFeatures.load('qr'); } catch (_) { /* optional */ }
    }
    if (cardsKey !== key || typeof root.QRCode?.toCanvas !== 'function') return;
    try {
      root.QRCode.toCanvas(canvas, url, { width: 160, margin: 2 }, (error) => {
        if (!error && cardsKey === key) canvas.hidden = false;
      });
    } catch (_) { /* optional */ }
  }

  // data-action="copyAgentLink".
  async function copyAgentLink() {
    if (!agentUrl) return false;
    try {
      await root.navigator.clipboard.writeText(agentUrl);
      root.showNotification?.(t('premium-agent-copied', 'Enlace del agente copiado.'), 'success');
    } catch (_) {
      root.showNotification?.(t('premium-agent-copy-failed', 'No se pudo copiar — selecciónalo manualmente.'), 'warning');
    }
    return false;
  }

  // W15: WhatsApp channel onboarding (merchant's own Twilio account). The
  // credentials are validated and stored server-side; the client only posts
  // the form once and displays status + the one-time webhook instruction.
  function paintWhatsAppState(connected, webhookUrl, message) {
    const form = element('premium-wa-form');
    const disconnect = element('premium-wa-disconnect');
    const status = element('premium-wa-status');
    const webhookNote = element('premium-wa-webhook-note');
    const webhookCode = element('premium-wa-webhook-url');
    if (form) form.hidden = connected;
    if (disconnect) disconnect.hidden = !connected;
    if (status) {
      status.textContent = message || (connected
        ? t('premium-wa-connected', 'Canal conectado: el agente responde en tu número de WhatsApp.')
        : '');
    }
    if (webhookCode && webhookUrl) webhookCode.textContent = webhookUrl;
    if (webhookNote) webhookNote.hidden = !(connected && webhookUrl);
  }

  async function renderWhatsAppCard(store, key) {
    const wrap = element('premium-whatsapp-card');
    if (!wrap) return;
    let state = null;
    try {
      const result = await root.StoreApi.authenticatedRequest('/api/twilio-verify', {
        body: { storeId: store.id, action: 'status' }
      });
      if (cardsKey !== key) return; // the merchant moved on
      state = result;
    } catch (_) {
      if (cardsKey !== key) return;
    }
    wrap.hidden = false;
    paintWhatsAppState(state?.connected === true,
      typeof state?.webhookUrl === 'string' ? state.webhookUrl : '', '');
  }

  // data-action="connectWhatsAppChannel" on the form (delegated submit).
  async function connectWhatsAppChannel() {
    const store = getStore();
    if (!store?.id) return false;
    const sid = element('premium-wa-sid');
    const token = element('premium-wa-token');
    const phone = element('premium-wa-phone');
    const button = element('premium-wa-connect');
    const status = element('premium-wa-status');
    const payload = {
      storeId: store.id,
      action: 'connect',
      accountSid: String(sid?.value || '').trim(),
      authToken: String(token?.value || ''),
      phone: String(phone?.value || '').trim()
    };
    // The token is read once and cleared: a credential must not linger in
    // the DOM after it was handed to the server.
    if (token) token.value = '';
    if (button) button.disabled = true;
    if (status) status.textContent = t('premium-wa-connecting', 'Conectando tu número de WhatsApp…');
    try {
      const result = await root.StoreApi.authenticatedRequest('/api/twilio-verify', { body: payload });
      if (getStore()?.id !== store.id) return false;
      paintWhatsAppState(true, String(result?.webhookUrl || ''), t('premium-wa-connected', 'Canal conectado.'));
      root.showNotification?.(t('premium-wa-connected-note',
        'WhatsApp conectado. Revisa el último paso para activar el webhook.'), 'success');
    } catch (error) {
      if (getStore()?.id !== store.id) return false;
      const message = error?.message || t('premium-wa-connect-failed', 'No pudimos conectar el canal. Inténtalo de nuevo.');
      if (status) status.textContent = message;
      root.showNotification?.(message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
    return false;
  }

  // data-action="disconnectWhatsAppChannel".
  async function disconnectWhatsAppChannel() {
    const store = getStore();
    if (!store?.id) return false;
    const button = element('premium-wa-disconnect');
    if (button) button.disabled = true;
    try {
      await root.StoreApi.authenticatedRequest('/api/twilio-verify', {
        body: { storeId: store.id, action: 'disconnect' }
      });
      if (getStore()?.id !== store.id) return false;
      paintWhatsAppState(false, '', t('premium-wa-disconnected', 'Canal de WhatsApp desconectado.'));
    } catch (error) {
      if (getStore()?.id === store.id) {
        root.showNotification?.(error?.message || t('premium-wa-disconnect-failed', 'No se pudo desconectar.'), 'error');
      }
    } finally {
      if (button) button.disabled = false;
    }
    return false;
  }

  // ─── W12 Auto-SEO: the store's monthly article (draft → owner approves) ────

  const seoPostRequest = (body) => root.StoreApi.authenticatedRequest('/api/stores/seo-post', { body });
  let seoPosts = [];

  function setSeoPostStatus(text) {
    const status = element('seo-post-status');
    if (status) status.textContent = text || '';
  }

  function seoPostLine(post) {
    const item = root.document.createElement('li');
    const label = root.document.createElement('span');
    // Merchant- and AI-typed text only ever lands as text.
    label.textContent = `${String(post.title || '')} — ${post.status === 'published'
      ? t('seo-post-published-label', 'Publicado')
      : t('seo-post-draft-label', 'Borrador')}`;
    item.appendChild(label);
    if (post.status === 'published') {
      const link = root.document.createElement('a');
      link.href = `/api/stores/seo-post-view?storeId=${encodeURIComponent(getStore()?.id || '')}&slug=${encodeURIComponent(String(post.slug || ''))}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = t('seo-post-view', 'Ver');
      item.appendChild(link);
    } else {
      const publish = root.document.createElement('button');
      publish.type = 'button';
      publish.className = 'btn btn-outline btn-small';
      publish.dataset.action = 'publishSeoPost';
      publish.dataset.arg1 = String(post.id || '');
      publish.dataset.arg2 = String(post.slug || '');
      publish.textContent = t('seo-post-publish', 'Publicar');
      item.appendChild(publish);
    }
    return item;
  }

  function paintSeoPosts(monthKey) {
    const list = element('seo-post-list');
    if (!list) return;
    list.replaceChildren();
    if (!seoPosts.length) {
      const empty = root.document.createElement('li');
      empty.textContent = t('seo-post-empty', 'Aún no hay artículos.');
      list.appendChild(empty);
    } else {
      // Scheduled-style order: drafts of this month first, then newest.
      const ordered = [...seoPosts].sort((a, b) => {
        if ((a.monthKey === monthKey) !== (b.monthKey === monthKey)) return a.monthKey === monthKey ? -1 : 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      for (const post of ordered) list.appendChild(seoPostLine(post));
    }
  }

  async function renderSeoPostCard(store, key) {
    const wrap = element('seo-post-card');
    if (!wrap) return;
    try {
      const result = await seoPostRequest({ storeId: store.id, action: 'list' });
      console.log('[DBG-MODULE] list resolved: posts =', JSON.stringify((result.posts || []).map((p) => p.monthKey)), 'monthKey =', result.monthKey, 'cardsKey =', cardsKey, 'key =', key);
      if (cardsKey !== key) return; // the merchant moved on
      wrap.hidden = false;
      seoPosts = Array.isArray(result.posts) ? result.posts : [];
      paintSeoPosts(result.monthKey);
      const done = seoPosts.some((post) => post.monthKey === result.monthKey);
      setGenerateDisabled(done);
      if (done) setSeoPostStatus(t('seo-post-month-done', 'Ya generaste el artículo de este mes.'));
    } catch (_) {
      if (cardsKey === key) wrap.hidden = true;
    }
  }

  function setGenerateDisabled(disabled) {
    const button = element('seo-post-generate');
    if (!button) return;
    button.disabled = disabled;
    if (disabled) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
  }

  // data-action="generateSeoPost".
  async function generateSeoPost() {
    const store = getStore();
    if (!store?.id) return false;
    const button = element('seo-post-generate');
    if (button?.disabled) return false;
    if (button) button.disabled = true;
    setSeoPostStatus(t('seo-post-generating', 'Generando borrador…'));
    try {
      const result = await seoPostRequest({ storeId: store.id, action: 'draft' });
      if (getStore()?.id !== store.id) return false;
      seoPosts = [{ id: result.draft.id, title: result.draft.title, status: 'draft',
        slug: result.draft.slug, monthKey: result.draft.monthKey, createdAt: 0 }, ...seoPosts];
      paintSeoPosts(result.draft.monthKey);
      setGenerateDisabled(true);
      setSeoPostStatus(t('seo-post-draft-ready', 'Borrador listo. Revísalo y publícalo cuando quieras.'));
    } catch (error) {
      if (getStore()?.id === store.id) {
        setSeoPostStatus(error?.message || t('seo-post-failed', 'No se pudo generar el artículo. Inténtalo más tarde.'));
        setGenerateDisabled(error?.code === 'seo_post_month_limit');
      }
    }
    return false;
  }

  // data-action="publishSeoPost" data-arg1="<post id>" data-arg2="<slug>".
  async function publishSeoPost(postId, slug) {
    const store = getStore();
    if (!store?.id || !postId) return false;
    try {
      const result = await seoPostRequest({ storeId: store.id, action: 'publish', postId, slug });
      if (getStore()?.id !== store.id) return false;
      const post = seoPosts.find((candidate) => candidate.id === postId);
      if (post) {
        post.status = 'published';
        post.publishedAt = result.publishedAt || Date.now();
      }
      paintSeoPosts();
      setSeoPostStatus(t('seo-post-published-note', 'Artículo publicado. Ya está visible en tu tienda.'));
    } catch (error) {
      if (getStore()?.id === store.id) {
        setSeoPostStatus(error?.message || t('seo-post-failed', 'No se pudo generar el artículo. Inténtalo más tarde.'));
      }
    }
    return false;
  }

  // Dynamic copy follows a dashboard language switch like data-i18n elements do.
  try {
    root.addEventListener?.('languageChanged', () => renderPremiumSection());
  } catch (_) { /* optional */ }

  // Test isolation hook (same pattern as ai-quota's reset): the card cache
  // must not leak across suites that rebuild the DOM.
  function __resetForTests() {
    cardsKey = null;
    agentUrl = '';
    seoPosts = [];
  }

  root.renderPremiumSection = renderPremiumSection;
  root.startPremiumCheckout = startPremiumCheckout;
  root.copyAgentLink = copyAgentLink;
  root.connectWhatsAppChannel = connectWhatsAppChannel;
  root.disconnectWhatsAppChannel = disconnectWhatsAppChannel;
  root.generateSeoPost = generateSeoPost;
  root.publishSeoPost = publishSeoPost;
  // Exposed for tests and the dashboard contract; keeps whatever
  // js/premium-plan.js installed.
  root.MiniTiendAIPremiumUi = Object.freeze({
    ...(root.MiniTiendAIPremiumUi || {}),
    renderPremiumSection,
    startPremiumCheckout,
    __resetForTests
  });
})(typeof window !== 'undefined' ? window : globalThis);
