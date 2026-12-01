// MiniTiendAI — Dashboard Marketing AI Module
// Handles generating marketing content via /api/ai-marketing

(function () {
  'use strict';

  // Track last generation so "Regenerar" works
  let lastContentType = null;
  let activeRequest = null;
  let resultsStoreId = null;

  function marketingText(key) {
    // Marketing copy speaks the STORE's content language (e2e-pinned
    // contract: an en-default store shows English copy regardless of the
    // dashboard UI language); stores without a locale fall back to the
    // unified dashboard resolver (window.resolveLocale).
    const storeLocale = String(window.currentStore?.defaultLocale || window.currentStore?.language || '')
      .trim().toLowerCase().split('-')[0];
    const locale = ['es', 'en', 'pt'].includes(storeLocale)
      ? storeLocale
      : (typeof window.resolveLocale === 'function'
        ? window.resolveLocale()
        : String(document.documentElement.lang || 'es').split('-')[0]);
    const messages = {
      es: { select: 'Por favor selecciona un negocio primero.', loading: 'Generando contenido de marketing...', failure: 'No se pudo generar contenido. Tus resultados anteriores se conservan.', changed: 'Los detalles cambiaron durante la generación. Vuelve a generar con la información actual.', expired: 'Inicia sesión de nuevo para generar contenido.' },
      en: { select: 'Please select a business first.', loading: 'Generating marketing content...', failure: 'Content could not be generated. Your previous results are retained.', changed: 'Details changed during generation. Generate again using the current information.', expired: 'Sign in again to generate content.' },
      pt: { select: 'Selecione um negócio primeiro.', loading: 'Gerando conteúdo de marketing...', failure: 'Não foi possível gerar conteúdo. Seus resultados anteriores foram mantidos.', changed: 'Os detalhes mudaram durante a geração. Gere novamente com as informações atuais.', expired: 'Entre novamente para gerar conteúdo.' }
    };
    return (messages[locale] || messages.es)[key];
  }

  function setMarketingBusy(busy) {
    const grid = document.getElementById('marketing-type-grid');
    grid?.querySelectorAll('.marketing-type-card').forEach(card => { card.disabled = busy; });
    const regenerate = document.getElementById('marketing-regenerate-btn');
    if (regenerate) regenerate.disabled = busy;
    const loading = document.getElementById('marketing-loading');
    if (loading) loading.style.display = busy ? 'block' : 'none';
    grid?.setAttribute('aria-busy', String(busy));
  }

  // ─── Load Marketing Section ──────────────────────────────────────────────────

  function loadMarketing() {
    // Reset UI to initial state when navigating to the section
    const results = document.getElementById('marketing-results');
    const loading = document.getElementById('marketing-loading');
    const empty = document.getElementById('marketing-empty');

    if (results) results.style.display = 'none';
    if (loading) loading.style.display = activeRequest ? 'block' : 'none';
    if (empty) empty.style.display = lastContentType ? 'none' : 'block';

    // If we already generated content, keep showing results
    const resultsList = document.getElementById('marketing-results-list');
    if (resultsStoreId && resultsStoreId !== window.currentStore?.id) {
      if (resultsList) resultsList.innerHTML = '';
      resultsStoreId = null;
      lastContentType = null;
      if (empty) empty.style.display = 'block';
    }
    if (resultsList && resultsList.children.length > 0 && results) {
      results.style.display = 'block';
      if (empty) empty.style.display = 'none';
    }
    void initCampaignCard();
  }

  // ─── W10 (premium): opt-in email campaign card ───────────────────────────────
  // The gate is server-side: a free store's preview answers 403 and the card
  // swaps to the paywall. The client never decides premium itself.

  let campaignCardStoreId = null;
  // Bumped on every load so a response for a store the merchant already left
  // can never paint that store's numbers on the new one.
  let campaignLoadToken = 0;
  const CAMPAIGN_MAX_CONTEXT_CHARS = 500;

  // Dashboard UI language (the card is dashboard chrome, not store content).
  function campaignLocale() {
    const resolved = typeof window.resolveLocale === 'function' ? window.resolveLocale() : '';
    const locale = String(resolved || document.documentElement.lang || 'es').trim().toLowerCase().split('-')[0];
    return ['es', 'en', 'pt'].includes(locale) ? locale : 'es';
  }

  // Instants are formatted at runtime with Intl — never pinned digits or
  // CLDR output.
  function campaignDate(instant) {
    const millis = Number(instant);
    if (!Number.isFinite(millis) || millis <= 0) return '';
    return new Intl.DateTimeFormat(campaignLocale(), {
      weekday: 'short', day: 'numeric', month: 'short',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
    }).format(new Date(millis));
  }

  function campaignDay(instant) {
    const millis = Number(instant);
    if (!Number.isFinite(millis) || millis <= 0) return '';
    return new Intl.DateTimeFormat(campaignLocale(), { day: 'numeric', month: 'short' }).format(new Date(millis));
  }

  const CAMPAIGN_MESSAGES = {
    es: {
        audience: n => `Audiencia: ${n} comprador(es) suscritos que aceptaron recibir noticias.`,
        audienceCapped: a => `${a.total} comprador(es) suscritos; una campaña llega a los ${a.count} más recientes.`,
        noAudience: 'Todavía no hay compradores suscritos. El opt-in aparece en el checkout de tu tienda.',
        capped: a => `Ya enviaste una campaña esta semana. Podrás enviar de nuevo a partir del ${a.date}.`,
        nowOption: 'Ahora',
        nowOptionCapped: 'Ahora (no disponible esta semana)',
        scheduleOption: 'Programar para otro día',
        sending: 'Enviando campaña…',
        scheduling: 'Programando campaña…',
        sent: r => `Enviada: ${r.sent} entregado(s)` +
          (r.failed ? `, ${r.failed} fallido(s)` : '') +
          (r.skipped ? `, ${r.skipped} sin alcanzar por tiempo` : '') + '.',
        nobody: r => `No se entregó a nadie (${r.failed} fallido(s)). Puedes reintentarlo.`,
        rateLimited: 'No se envió: ya hubo una campaña esta semana.',
        notSent: 'No se pudo enviar la campaña.',
        scheduled: a => `Programada: se envía el ${a.date} (hora local).`,
        cancelled: 'Campaña cancelada.',
        cancelFailure: 'No se pudo cancelar la campaña.',
        loadFailure: 'No se pudo cargar la información de campañas.',
        drafting: 'Redactando borrador con IA…',
        draftReady: 'Borrador listo. Revísalo y edítalo antes de enviarlo.',
        draftEmpty: 'La IA no devolvió texto. Escribe el mensaje manualmente.',
        draftFailure: 'No se pudo generar el borrador. Escribe el mensaje manualmente.',
        listTitle: 'Campañas programadas y recientes',
        listEmpty: 'Sin campañas todavía.',
        cancel: 'Cancelar',
        reason: { premium_required: 'requiere Premium', expired: 'pasó su fecha', campaign_content_required: 'contenido incompleto' },
        outcome: {
          sent: 'Enviada', failed: 'Falló (no se entregó a nadie)', skipped: 'No se envió',
          rate_limited: 'No se envió: ya hubo una campaña esa semana', no_audience: 'No se envió: no había compradores suscritos',
          sending: 'Enviando…'
        }
      },
    en: {
        audience: n => `Audience: ${n} subscribed buyer(s) who opted in to news.`,
        audienceCapped: a => `${a.total} subscribed buyer(s); one campaign reaches the ${a.count} most recent.`,
        noAudience: 'No subscribed buyers yet. The opt-in appears at your store\u2019s checkout.',
        capped: a => `You already sent a campaign this week. You can send again from ${a.date}.`,
        nowOption: 'Now',
        nowOptionCapped: 'Now (not available this week)',
        scheduleOption: 'Schedule for another day',
        sending: 'Sending campaign…',
        scheduling: 'Scheduling campaign…',
        sent: r => `Sent: ${r.sent} delivered` +
          (r.failed ? `, ${r.failed} failed` : '') +
          (r.skipped ? `, ${r.skipped} not reached in time` : '') + '.',
        nobody: r => `Nobody was reached (${r.failed} failed). You can try again.`,
        rateLimited: 'Not sent: a campaign already went out this week.',
        notSent: 'The campaign could not be sent.',
        scheduled: a => `Scheduled: it goes out on ${a.date} (local time).`,
        cancelled: 'Campaign cancelled.',
        cancelFailure: 'The campaign could not be cancelled.',
        loadFailure: 'Campaign information could not be loaded.',
        drafting: 'Drafting with AI…',
        draftReady: 'Draft ready. Review and edit it before sending.',
        draftEmpty: 'The AI returned no text. Write the message yourself.',
        draftFailure: 'The draft could not be generated. Write the message yourself.',
        listTitle: 'Scheduled and recent campaigns',
        listEmpty: 'No campaigns yet.',
        cancel: 'Cancel',
        reason: { premium_required: 'requires Premium', expired: 'past its date', campaign_content_required: 'incomplete content' },
        outcome: {
          sent: 'Sent', failed: 'Failed (nobody was reached)', skipped: 'Not sent',
          rate_limited: 'Not sent: a campaign already went out that week', no_audience: 'Not sent: no subscribed buyers',
          sending: 'Sending…'
        }
      },
    pt: {
        audience: n => `Audiência: ${n} comprador(es) inscritos que aceitaram receber novidades.`,
        audienceCapped: a => `${a.total} comprador(es) inscritos; uma campanha alcança os ${a.count} mais recentes.`,
        noAudience: 'Ainda não há compradores inscritos. O opt-in aparece no checkout da sua loja.',
        capped: a => `Você já enviou uma campanha esta semana. Poderá enviar novamente a partir de ${a.date}.`,
        nowOption: 'Agora',
        nowOptionCapped: 'Agora (indisponível nesta semana)',
        scheduleOption: 'Agendar para outro dia',
        sending: 'Enviando campanha…',
        scheduling: 'Agendando campanha…',
        sent: r => `Enviada: ${r.sent} entregue(is)` +
          (r.failed ? `, ${r.failed} com falha` : '') +
          (r.skipped ? `, ${r.skipped} sem alcançar por tempo` : '') + '.',
        nobody: r => `Não foi entregue a ninguém (${r.failed} com falha). Você pode tentar de novo.`,
        rateLimited: 'Não enviada: já houve uma campanha esta semana.',
        notSent: 'Não foi possível enviar a campanha.',
        scheduled: a => `Agendada: será enviada em ${a.date} (horário local).`,
        cancelled: 'Campanha cancelada.',
        cancelFailure: 'Não foi possível cancelar a campanha.',
        loadFailure: 'Não foi possível carregar as informações das campanhas.',
        drafting: 'Redigindo rascunho com IA…',
        draftReady: 'Rascunho pronto. Revise e edite antes de enviar.',
        draftEmpty: 'A IA não devolveu texto. Escreva a mensagem manualmente.',
        draftFailure: 'Não foi possível gerar o rascunho. Escreva a mensagem manualmente.',
        listTitle: 'Campanhas agendadas e recentes',
        listEmpty: 'Ainda não há campanhas.',
        cancel: 'Cancelar',
        reason: { premium_required: 'requer Premium', expired: 'passou da data', campaign_content_required: 'conteúdo incompleto' },
        outcome: {
          sent: 'Enviada', failed: 'Falhou (não foi entregue a ninguém)', skipped: 'Não enviada',
          rate_limited: 'Não enviada: já houve uma campanha naquela semana', no_audience: 'Não enviada: não havia compradores inscritos',
          sending: 'Enviando…'
        }
    }
  };

  function campaignText(key, arg) {
    const value = (CAMPAIGN_MESSAGES[campaignLocale()] || CAMPAIGN_MESSAGES.es)[key];
    return typeof value === 'function' ? value(arg) : value;
  }

  function campaignGroup(group, key) {
    return (CAMPAIGN_MESSAGES[campaignLocale()] || CAMPAIGN_MESSAGES.es)[group][key] || '';
  }

  function campaignRequest(body) {
    return window.StoreApi.authenticatedRequest('/api/marketing-campaign', { body });
  }

  function setCampaignStatus(text) {
    const status = document.getElementById('campaign-status');
    if (status) status.textContent = text || '';
  }

  function currentCampaignStoreId() {
    return window.currentStore?.id || null;
  }

  // The picker offers DAYS: scheduled campaigns ride the one daily run, so a
  // time-of-day picker would promise something the system cannot keep. Bounds
  // are the local calendar dates of the first run still ahead and of the last
  // one inside the horizon; the server validates again.
  function campaignDateBounds(runHourUtc) {
    const DAY = 86_400_000;
    const now = Date.now();
    const hour = Number.isFinite(Number(runHourUtc)) ? Number(runHourUtc) : 14;
    const dayStart = (instant) => Math.floor(instant / DAY) * DAY;
    let next = dayStart(now) + hour * 3_600_000;
    if (next <= now) next += DAY;
    let last = dayStart(now + 60 * DAY) + hour * 3_600_000;
    if (last > now + 60 * DAY) last -= DAY;
    const pad = (value) => String(value).padStart(2, '0');
    const localDate = (instant) => {
      const date = new Date(instant);
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    return { min: localDate(next), max: localDate(last) };
  }

  function syncCampaignWhen() {
    const when = document.getElementById('campaign-when');
    const scheduled = when?.value === 'schedule';
    const row = document.getElementById('campaign-schedule-row');
    if (row) row.hidden = !scheduled;
    const date = document.getElementById('campaign-date');
    if (date) date.disabled = !scheduled;
    const label = document.getElementById('campaign-submit-label');
    const source = scheduled ? document.getElementById('campaign-schedule-label') : document.getElementById('campaign-now-label');
    if (label && source) {
      // Keep the i18n key in step so a language switch re-translates the
      // label the mode actually shows.
      label.setAttribute('data-i18n', scheduled ? 'campaign-schedule' : 'campaign-send');
      label.textContent = source.textContent;
    }
  }

  function renderCampaignPreview(preview) {
    const line = document.getElementById('campaign-audience-line');
    if (line) {
      if (!preview.audienceCount) line.textContent = campaignText('noAudience');
      else if (preview.totalOptIns > preview.audienceCount) {
        line.textContent = campaignText('audienceCapped', { total: preview.totalOptIns, count: preview.audienceCount });
      } else line.textContent = campaignText('audience', preview.audienceCount);
    }
    // The weekly cap comes from the server and only ever narrows the options.
    const allowed = preview.cap?.allowed !== false;
    const when = document.getElementById('campaign-when');
    const nowOption = when?.querySelector('option[value="now"]');
    const scheduleOption = when?.querySelector('option[value="schedule"]');
    if (nowOption) {
      nowOption.disabled = !allowed;
      nowOption.textContent = allowed ? campaignText('nowOption') : campaignText('nowOptionCapped');
    }
    if (scheduleOption) scheduleOption.textContent = campaignText('scheduleOption');
    if (when && !allowed && when.value === 'now') when.value = 'schedule';
    syncCampaignWhen();
    const date = document.getElementById('campaign-date');
    if (date) {
      const bounds = campaignDateBounds(preview.dailyRunHourUtc);
      date.min = bounds.min;
      date.max = bounds.max;
      if (date.value && (date.value < bounds.min || date.value > bounds.max)) date.value = '';
    }
    const capNote = document.getElementById('campaign-cap-note');
    if (capNote) {
      const retryAt = allowed ? 0 : Date.now() + Number(preview.cap?.retryAfterMs || 0);
      capNote.hidden = allowed;
      capNote.textContent = retryAt ? campaignText('capped', { date: campaignDay(retryAt) }) : '';
    }
  }

  // One line per campaign: state, reason (if the server recorded one) and the
  // local time. Counts come straight from the server's recorded result.
  function campaignStatusText(campaign) {
    const result = campaign.result || {};
    const when = campaignDate(campaign.status === 'scheduled' ? campaign.scheduledFor : campaign.createdAt);
    if (campaign.status === 'scheduled') return campaignText('scheduled', { date: when });
    const state = campaignGroup('outcome', campaign.status) || campaign.status;
    if (campaign.status === 'sent') return `${state}${when ? ` · ${when}` : ''} · ${campaignText('sent', result)}`;
    const reason = result.reason ? ` (${campaignGroup('reason', result.reason) || result.reason})` : '';
    return `${state}${reason}${when ? ` · ${when}` : ''}`;
  }

  function renderCampaignList(campaigns) {
    const list = document.getElementById('campaign-list');
    const wrap = document.getElementById('campaign-list-wrap');
    if (!list || !wrap) return;
    list.replaceChildren();
    const queued = campaigns.filter((campaign) => campaign.status === 'scheduled');
    const recent = campaigns.filter((campaign) => !['scheduled', 'cancelled', 'sending'].includes(campaign.status)).slice(0, 3);
    const rows = [...queued, ...recent];
    wrap.hidden = false;
    if (!rows.length) {
      const empty = document.createElement('li');
      empty.className = 'campaign-item';
      empty.textContent = campaignText('listEmpty');
      list.appendChild(empty);
      return;
    }
    rows.forEach((campaign) => {
      const item = document.createElement('li');
      item.className = 'campaign-item';
      const label = document.createElement('span');
      // Merchant-typed text only ever lands as text, never as markup.
      label.textContent = `${String(campaign.subject || '')} — ${campaignStatusText(campaign)}`;
      item.appendChild(label);
      if (campaign.status === 'scheduled') {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-outline btn-small campaign-cancel';
        cancel.dataset.action = 'cancelCampaign';
        cancel.dataset.arg1 = String(campaign.id);
        cancel.textContent = campaignText('cancel');
        item.appendChild(cancel);
      }
      list.appendChild(item);
    });
  }

  async function refreshCampaignList(storeId, token) {
    try {
      const result = await campaignRequest({ storeId, action: 'list' });
      if (token !== campaignLoadToken || currentCampaignStoreId() !== storeId) return;
      renderCampaignList(Array.isArray(result.campaigns) ? result.campaigns : []);
    } catch (error) {
      if (token !== campaignLoadToken) return;
      setCampaignStatus(error?.message || campaignText('loadFailure'));
    }
  }

  async function initCampaignCard() {
    const card = document.getElementById('marketing-campaign-card');
    const paywall = document.getElementById('marketing-campaign-paywall');
    if (!card || !paywall) return;
    const store = window.currentStore;
    if (!store?.id) {
      // Any answer still in flight belongs to a store the merchant left.
      campaignLoadToken++;
      card.hidden = true;
      paywall.hidden = true;
      campaignCardStoreId = null;
      return;
    }
    const storeId = store.id;
    const token = ++campaignLoadToken;
    const stale = () => token !== campaignLoadToken || currentCampaignStoreId() !== storeId;
    try {
      const preview = await campaignRequest({ storeId, action: 'preview' });
      if (stale()) return;
      card.hidden = false;
      paywall.hidden = true;
      if (campaignCardStoreId !== storeId) {
        campaignCardStoreId = storeId;
        setCampaignStatus('');
      }
      renderCampaignPreview(preview);
      await refreshCampaignList(storeId, token);
    } catch (error) {
      if (stale()) return;
      const premiumRequired = error?.code === 'premium_required';
      card.hidden = premiumRequired;
      paywall.hidden = !premiumRequired;
      if (!premiumRequired) setCampaignStatus(error?.message || campaignText('loadFailure'));
    }
  }

  function campaignFormValues() {
    return {
      subject: String(document.getElementById('campaign-subject')?.value || '').trim(),
      body: String(document.getElementById('campaign-body')?.value || '').trim()
    };
  }

  // After a send the status line repeats the server's counts, including the
  // ones that did not make it.
  function campaignResultText(result) {
    if (result.status === 'sent') return campaignText('sent', result);
    if (result.status === 'failed') return campaignText('nobody', result);
    if (result.status === 'rate_limited') return campaignText('rateLimited');
    return campaignText('notSent');
  }

  // data-action="changeCampaignWhen" on the mode select (delegated change).
  function changeCampaignWhen() {
    syncCampaignWhen();
  }

  // data-action="submitCampaignForm" on the form (delegated submit).
  async function submitCampaignForm() {
    const storeId = currentCampaignStoreId();
    if (!storeId) return false;
    const scheduled = document.getElementById('campaign-when')?.value === 'schedule';
    const { subject, body } = campaignFormValues();
    const button = document.getElementById('campaign-send-btn');
    if (button) button.disabled = true;
    setCampaignStatus(campaignText(scheduled ? 'scheduling' : 'sending'));
    try {
      const payload = scheduled
        ? { action: 'schedule', subject, body, scheduledDate: String(document.getElementById('campaign-date')?.value || '') }
        : { action: 'send', subject, body };
      const result = await campaignRequest({ storeId, ...payload });
      if (currentCampaignStoreId() !== storeId) return false;
      if (scheduled && result.scheduled) {
        setCampaignStatus(campaignText('scheduled', { date: campaignDate(result.scheduledFor) }));
        const date = document.getElementById('campaign-date');
        if (date) date.value = '';
      } else {
        setCampaignStatus(campaignResultText(result));
      }
      // Audience, cap and the list are whatever the server says now.
      await initCampaignCard();
    } catch (error) {
      if (currentCampaignStoreId() === storeId) setCampaignStatus(error?.message || campaignText('notSent'));
    } finally {
      if (button) button.disabled = false;
    }
    return false;
  }

  // data-action="draftCampaignWithAi": the existing /api/ai-marketing
  // 'promotion' type, with whatever the merchant already typed as hints. The
  // draft lands in the form for review — nothing is sent from here.
  async function draftCampaignWithAi() {
    const store = window.currentStore;
    const button = document.getElementById('campaign-ai-btn');
    if (!store?.id || button?.disabled) return false;
    if (button) button.disabled = true;
    setCampaignStatus(campaignText('drafting'));
    try {
      const values = campaignFormValues();
      const result = await window.StoreApi.authenticatedRequest('/api/ai-marketing', {
        body: {
          storeId: store.id,
          contentType: 'promotion',
          context: [values.subject, values.body].filter(Boolean).join('. ').slice(0, CAMPAIGN_MAX_CONTEXT_CHARS),
          language: store.defaultLocale || store.language || campaignLocale()
        }
      });
      if (currentCampaignStoreId() !== store.id) return false;
      const raw = result.raw || {};
      const headline = String(raw.headline || '').trim().slice(0, 120);
      const longVersion = String(raw.longVersion || '').trim().slice(0, 2000);
      const subject = document.getElementById('campaign-subject');
      const body = document.getElementById('campaign-body');
      if (headline && subject) subject.value = headline;
      if (longVersion && body) body.value = longVersion;
      setCampaignStatus(campaignText(headline || longVersion ? 'draftReady' : 'draftEmpty'));
    } catch (error) {
      if (currentCampaignStoreId() === store.id) setCampaignStatus(error?.message || campaignText('draftFailure'));
    } finally {
      if (button) button.disabled = false;
    }
    return false;
  }

  // data-action="cancelCampaign" data-arg1="<campaign id>".
  async function cancelCampaign(campaignId) {
    const storeId = currentCampaignStoreId();
    if (!storeId || !campaignId) return false;
    try {
      await campaignRequest({ storeId, action: 'cancel', campaignId });
      if (currentCampaignStoreId() !== storeId) return false;
      setCampaignStatus(campaignText('cancelled'));
      await initCampaignCard();
    } catch (error) {
      if (currentCampaignStoreId() === storeId) setCampaignStatus(error?.message || campaignText('cancelFailure'));
    }
    return false;
  }
  // ─── Generate Marketing Content ──────────────────────────────────────────────

  async function generateMarketingContent(contentType) {
    if (activeRequest) return;
    if (!window.currentStore) {
      if (typeof showNotification === 'function') {
        showNotification(marketingText('select'), 'error');
      }
      return;
    }

    const storeId = window.currentStore.id;
    const currentUser = firebase.auth().currentUser;
    if (!currentUser) {
      if (typeof showNotification === 'function') showNotification(marketingText('expired'), 'error');
      return;
    }
    const contextInput = document.getElementById('marketing-context-input');
    const context = contextInput ? contextInput.value.trim() : '';
    const language = window.currentStore.defaultLocale || window.currentStore.language || document.documentElement.lang || 'es';
    const controller = new AbortController();
    const request = { storeId, uid: currentUser.uid, controller };
    activeRequest = request;
    const isCurrent = () => activeRequest === request && window.currentStore?.id === storeId && firebase.auth().currentUser?.uid === request.uid;
    const hasCurrentContext = () => (contextInput ? contextInput.value.trim() : '') === context;
    const timeout = setTimeout(() => controller.abort(), 35_000);

    const results = document.getElementById('marketing-results');
    const loading = document.getElementById('marketing-loading');
    const empty = document.getElementById('marketing-empty');
    const resultsList = document.getElementById('marketing-results-list');
    const loadingText = document.getElementById('marketing-loading-text');
    const typeGrid = document.getElementById('marketing-type-grid');

    // Keep the last useful output available until new content is successful.
    if (resultsStoreId && resultsStoreId !== storeId) {
      if (resultsList) resultsList.innerHTML = '';
      resultsStoreId = null;
      lastContentType = null;
    }
    if (results) results.style.display = resultsList?.children.length ? 'block' : 'none';
    if (empty) empty.style.display = 'none';
    if (loading) loading.style.display = 'block';
    setMarketingBusy(true);

    // Update loading text based on content type
    if (loadingText) loadingText.textContent = marketingText('loading');

    // Highlight the selected card
    if (typeGrid) {
      typeGrid.querySelectorAll('.marketing-type-card').forEach(function (card) {
        card.style.borderColor = 'var(--border-color, #e2e8f0)';
      });
      // Find the clicked card by content type mapping
      var typeIndex = { social_post: 0, product_highlight: 1, promotion: 2, story: 3 };
      var selectedCard = typeGrid.children[typeIndex[contentType]];
      if (selectedCard) {
        selectedCard.style.borderColor = 'var(--primary-color, #6366f1)';
      }
    }

    try {
      const authToken = await currentUser.getIdToken();
      if (!isCurrent() || !hasCurrentContext() || controller.signal.aborted) return;

      var response = await fetch('/api/ai-marketing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(authToken ? { 'Authorization': 'Bearer ' + authToken } : {})
        },
        body: JSON.stringify({
          storeId,
          contentType: contentType,
          context: context,
          language
        }),
        signal: controller.signal
      });

      var data = await response.json();
      if (!isCurrent()) return;
      if (!hasCurrentContext()) {
        if (typeof showNotification === 'function') showNotification(marketingText('changed'), 'info');
        return;
      }

      if (!response.ok || !data.ok) {
        var errMsg = (data.error && data.error.message) || 'Error al generar contenido';
        var errCode = (data.error && data.error.code) || '';
        throw new Error(errCode ? errMsg + ' (' + errCode + ')' : errMsg);
      }

      const items = Array.isArray(data.content) ? data.content.filter(item => item && typeof item.text === 'string' && item.text.trim()) : [];
      if (!items.length) throw new Error('empty_marketing_content');
      resultsStoreId = storeId;
      lastContentType = contentType;
      renderMarketingResults(items, contentType);

    } catch (err) {
      console.error('Marketing generation error:', err);
      if (isCurrent() && typeof showNotification === 'function') {
        showNotification(marketingText('failure'), 'error');
      }
    } finally {
      clearTimeout(timeout);
      if (activeRequest === request) {
        activeRequest = null;
        setMarketingBusy(false);
        loadMarketing();
      }
    }
  }

  // ─── Render Results ──────────────────────────────────────────────────────────

  function renderMarketingResults(items, contentType) {
    var results = document.getElementById('marketing-results');
    var loading = document.getElementById('marketing-loading');
    var empty = document.getElementById('marketing-empty');
    var resultsList = document.getElementById('marketing-results-list');

    if (loading) loading.style.display = 'none';
    if (empty) empty.style.display = 'none';

    if (!items || items.length === 0) {
      if (empty) empty.style.display = 'block';
      return;
    }

    if (resultsList) {
      resultsList.innerHTML = '';

      items.forEach(function (item, index) {
        var safeLabel = escapeHtml(item.label || 'Contenido');
        var safeText = escapeHtml(item.text || '');
        var iconHtml = item.icon ? '<i class="' + escapeHtml(item.icon) + '" style="margin-right: 8px;"></i>' : '';
        var copyId = 'marketing-copy-btn-' + index;

        var card = document.createElement('div');
        card.style.cssText = 'background: var(--card-bg, #fff); border: 1px solid var(--border-color, #e2e8f0); border-radius: 12px; padding: 20px; box-shadow: 0 1px 4px rgba(0,0,0,0.06);';
        card.innerHTML =
          '<div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">' +
            '<h4 style="margin: 0; font-size: 14px; font-weight: 600; color: var(--text-primary, #1a202c);">' +
              iconHtml + safeLabel +
            '</h4>' +
            '<button id="' + copyId + '" class="btn btn-outline" style="font-size: 12px; padding: 4px 10px; border-radius: 6px;" title="Copiar al portapapeles">' +
              '<i class="fas fa-copy"></i> Copiar' +
            '</button>' +
          '</div>' +
          '<div style="color: var(--text-primary, #2d3748); font-size: 14px; line-height: 1.7; white-space: pre-wrap; word-break: break-word;">' +
            safeText +
          '</div>';

        resultsList.appendChild(card);

        // Wire up copy button
        var copyBtn = document.getElementById(copyId);
        if (copyBtn) {
          copyBtn.addEventListener('click', function () {
            copyMarketingText(item.text || '', copyBtn);
          });
        }
      });
    }

    if (results) results.style.display = 'block';
  }

  // ─── Copy to Clipboard ───────────────────────────────────────────────────────

  function copyMarketingText(text, button) {
    if (!text) return;

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showCopySuccess(button);
      }).catch(function () {
        fallbackCopy(text, button);
      });
    } else {
      fallbackCopy(text, button);
    }
  }

  function fallbackCopy(text, button) {
    var textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
      showCopySuccess(button);
    } catch (e) {
      if (typeof showNotification === 'function') {
        showNotification('No se pudo copiar. Selecciona el texto manualmente.', 'error');
      }
    }
    document.body.removeChild(textarea);
  }

  function showCopySuccess(button) {
    if (!button) return;
    var originalHTML = button.innerHTML;
    button.innerHTML = '<i class="fas fa-check"></i> Copiado';
    button.style.color = '#059669';
    button.style.borderColor = '#059669';
    setTimeout(function () {
      button.innerHTML = originalHTML;
      button.style.color = '';
      button.style.borderColor = '';
    }, 2000);
    if (typeof showNotification === 'function') {
      showNotification('Copiado al portapapeles', 'success');
    }
  }

  // ─── Regenerate ──────────────────────────────────────────────────────────────

  function regenerateMarketing() {
    if (lastContentType) {
      generateMarketingContent(lastContentType);
    } else {
      if (typeof showNotification === 'function') {
        showNotification('Selecciona un tipo de contenido primero.', 'info');
      }
    }
  }

  // ─── Expose to global scope ──────────────────────────────────────────────────

  window.loadMarketing = loadMarketing;
  window.generateMarketingContent = generateMarketingContent;
  window.regenerateMarketing = regenerateMarketing;
  // W10 campaign card — reached through data-action delegation.
  window.submitCampaignForm = submitCampaignForm;
  window.draftCampaignWithAi = draftCampaignWithAi;
  window.cancelCampaign = cancelCampaign;
  window.changeCampaignWhen = changeCampaignWhen;

})();
