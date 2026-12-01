/**
 * Store AI Assistant Widget
 * Floating chat for customers on store pages. Personalized with the
 * merchant's assistant config (name, greeting) when present; streams
 * replies over SSE with a classic JSON retry when streaming is unavailable.
 * All answers come from /api/chatbot, grounded on that store's data.
 *
 * Commerce-aware (2026-10-31): the payload carries a cart snapshot and the
 * product the customer is looking at, and replies may end with a machine
 * <<ACTIONS>> trailer that becomes validated deep-link buttons (view
 * product / add to cart / view cart) — rendered exclusively through the
 * frozen trusted-action handlers below, never from reply HTML.
 */

(function () {
  'use strict';

  // The design editor preview is presentation-only and must never invoke a
  // cost-bearing AI endpoint.
  if (new URLSearchParams(window.location.search).get('preview') === '1') return;

  const API_URL = '/api/chatbot';
  const MAX_HISTORY = 8;
  const EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours
  const MAX_INPUT_LENGTH = 2000; // mirrors the server limit (api/chatbot.js)
  const COUNTER_THRESHOLD = 400; // show "401/2000" only when it matters
  const ACTION_MARKER = '<<ACTIONS>>';
  const QUICK_KEYS = ['chatQuickProducts', 'chatQuickShipping', 'chatQuickHours', 'chatQuickRecommend'];

  let chatOpen = false;
  let history = [];
  let sessionId = null;
  let sending = false;
  let widgetElements = null;
  let openRequested = false;
  let rateLimitTimer = null;

  // The assistant is on unless the merchant explicitly turned it off.
  function assistantDisabled() {
    return window.storeData?.assistant?.enabled === false;
  }

  function hideChatNav() {
    const nav = document.getElementById('mobile-chat-nav');
    if (nav) nav.setAttribute('hidden', '');
  }

  function getLocale() {
    const configured = window.StoreLocale?.getLocale?.();
    if (configured === 'en' || configured === 'pt' || configured === 'es') return configured;
    const htmlLocale = String(document.documentElement.lang || '').toLowerCase().split('-')[0];
    return htmlLocale === 'en' || htmlLocale === 'pt' ? htmlLocale : 'es';
  }

  function chatText(key, replacements) {
    return window.StoreLocale?.t(key, replacements) || key;
  }

  function assistantConfig() {
    const assistant = window.storeData?.assistant;
    return (assistant && assistant.enabled !== false) ? assistant : {};
  }

  function assistantTitle() {
    return assistantConfig().name || chatText('chatTitle');
  }

  function assistantGreeting() {
    return assistantConfig().greeting || chatText('chatGreeting');
  }

  // Merchant-curated emoji avatar. The public DTO ships at most one emoji
  // cluster; it is injected with textContent, never as markup.
  function assistantAvatar() {
    const avatar = assistantConfig().avatar;
    return typeof avatar === 'string' && avatar && avatar.length <= 8 ? avatar : '';
  }

  function customQuickQuestions() {
    const questions = assistantConfig().quickQuestions;
    if (!Array.isArray(questions)) return [];
    return questions
      .map(question => (typeof question === 'string' ? question.replace(/\s+/g, ' ').trim().slice(0, 60) : ''))
      .filter(Boolean)
      .slice(0, 4);
  }

  // ── Persistence helpers ──

  function getStorageKey() {
    const id = window.storeData?.storeId || window.storeData?.id || 'default';
    return `chatbot-${id}-${getLocale()}`;
  }

  function loadPersistedChat() {
    try {
      const raw = localStorage.getItem(getStorageKey());
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || !data.ts) return;
      // Discard if older than 24 h
      if (Date.now() - data.ts > EXPIRY_MS) {
        localStorage.removeItem(getStorageKey());
        return;
      }
      if (Array.isArray(data.history)) history = data.history;
      if (data.sessionId) sessionId = data.sessionId;
    } catch (_) { /* corrupt data — ignore */ }
  }

  function persistChat() {
    try {
      localStorage.setItem(getStorageKey(), JSON.stringify({
        history: history,
        sessionId: sessionId,
        ts: Date.now()
      }));
    } catch (_) { /* storage full — ignore */ }
  }

  function buildWidget() {
    if (widgetElements || document.getElementById('store-chatbot')) return;
    if (assistantDisabled()) {
      hideChatNav();
      return;
    }
    // Restore persisted conversation before building the UI
    loadPersistedChat();

    const root = document.createElement('div');
    root.id = 'store-chatbot';
    // Merchant-supplied assistant name/greeting is set via textContent below,
    // never interpolated into markup.
    root.innerHTML = `
      <button class="chatbot-fab" aria-label="${chatText('chatOpen')}">
        <span class="chatbot-fab-icon" aria-hidden="true"><i class="fas fa-comment-dots"></i></span>
      </button>
      <div class="chatbot-panel" aria-hidden="true">
        <div class="chatbot-header">
          <span class="chatbot-title"><span class="chatbot-title-icon" aria-hidden="true"><i class="fas fa-robot"></i></span> <span class="chatbot-title-text"></span></span>
          <button class="chatbot-close" aria-label="${chatText('chatClose')}">&times;</button>
        </div>
        <div class="chatbot-messages" role="log" aria-live="polite"></div>
        <div class="chatbot-quick" hidden></div>
        <form class="chatbot-input" autocomplete="off">
          <input type="text" name="msg" placeholder="${chatText('chatPlaceholder')}" maxlength="${MAX_INPUT_LENGTH}" required>
          <span class="chatbot-counter" aria-live="polite" hidden></span>
          <button type="submit" aria-label="${chatText('chatSend')}"><i class="fas fa-paper-plane"></i></button>
        </form>
      </div>`;
    root.querySelector('.chatbot-title-text').textContent = assistantTitle();
    const avatar = assistantAvatar();
    if (avatar) {
      // Emoji avatar replaces the fixed icons — textContent only.
      root.querySelector('.chatbot-fab-icon').textContent = avatar;
      root.querySelector('.chatbot-title-icon').textContent = avatar;
    }
    document.body.appendChild(root);

    const fab = root.querySelector('.chatbot-fab');
    const panel = root.querySelector('.chatbot-panel');
    const closeBtn = root.querySelector('.chatbot-close');
    const form = root.querySelector('.chatbot-input');
    const input = form.querySelector('input');
    const counter = form.querySelector('.chatbot-counter');
    const sendBtn = form.querySelector('button[type="submit"]');
    const messagesEl = root.querySelector('.chatbot-messages');
    const quickRow = root.querySelector('.chatbot-quick');
    widgetElements = { panel, fab, input, quickRow, messagesEl, form, sendBtn, counter };

    fab.addEventListener('click', () => toggle(panel, fab, input));
    closeBtn.addEventListener('click', () => toggle(panel, fab, input));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text || sending) return;
      input.value = '';
      updateCounter();
      send(text);
    });
    input.addEventListener('input', () => updateCounter());
    quickRow.addEventListener('click', (e) => {
      const chip = e.target.closest('button[data-quick]');
      if (!chip || sending) return;
      send(chip.textContent);
    });

    // B1: the on-screen keyboard shrinks visualViewport, not window.innerHeight
    // on iOS — track it so the panel (and its input) always sit above the keys.
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncPanelToViewport);
    }

    // Render previous messages from persisted history, or show greeting
    if (history.length > 0) {
      history.forEach(function (msg) { addMessage(messagesEl, msg.role, msg.content); });
    } else {
      addMessage(messagesEl, 'assistant', assistantGreeting());
      renderQuickReplies(quickRow);
    }

    if (openRequested && !chatOpen) toggle(panel, fab, input);
  }

  function updateCounter() {
    const { input, counter } = widgetElements || {};
    if (!input || !counter) return;
    const length = input.value.length;
    if (length > COUNTER_THRESHOLD) {
      counter.textContent = chatText('chatCharCount', { count: length, max: MAX_INPUT_LENGTH });
      counter.hidden = false;
    } else {
      counter.hidden = true;
    }
  }

  function syncPanelToViewport() {
    const { panel, messagesEl } = widgetElements || {};
    if (!panel || !chatOpen || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const keyboard = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    panel.style.setProperty('--chatbot-kb', `${Math.round(keyboard)}px`);
    if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function renderQuickReplies(quickRow) {
    if (!quickRow) return;
    // Merchant-configured chips first; the i18n defaults stay the fallback so
    // an empty config renders byte-identical to the previous behavior.
    const chips = customQuickQuestions().length
      ? customQuickQuestions()
      : QUICK_KEYS
        .map((key) => ({ key, label: chatText(key) }))
        .filter((chip) => chip.label && chip.label !== chip.key)
        .map((chip) => chip.label);
    if (!chips.length) return;
    quickRow.innerHTML = chips.map((label) =>
      `<button type="button" data-quick="${escapeChatText(label)}">${escapeChatText(label)}</button>`).join('');
    quickRow.hidden = false;
  }

  function escapeChatText(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function toggle(panel, fab, input) {
    chatOpen = !chatOpen;
    panel.classList.toggle('open', chatOpen);
    panel.setAttribute('aria-hidden', String(!chatOpen));
    fab.classList.toggle('hidden', chatOpen);
    if (chatOpen) {
      syncPanelToViewport();
      input.focus();
    } else {
      panel.style.removeProperty('--chatbot-kb');
    }
  }

  function openChatbot() {
    openRequested = true;
    if (assistantDisabled()) {
      hideChatNav();
      return false;
    }
    if (!widgetElements) {
      if (window.storeData) buildWidget();
      return Boolean(widgetElements);
    }
    if (!chatOpen) toggle(widgetElements.panel, widgetElements.fab, widgetElements.input);
    return true;
  }

  function closePanel() {
    if (chatOpen) toggle(widgetElements.panel, widgetElements.fab, widgetElements.input);
  }

  function addMessage(container, role, text) {
    const div = document.createElement('div');
    div.className = `chatbot-msg chatbot-msg-${role}`;
    div.textContent = text;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return div;
  }

  function addTypingIndicator(container) {
    const div = document.createElement('div');
    div.className = 'chatbot-msg chatbot-msg-assistant chatbot-typing';
    div.setAttribute('aria-label', chatText('chatThinking'));
    // Static markup only — no dynamic strings here.
    div.innerHTML = '<span class="chatbot-typing-dot"></span><span class="chatbot-typing-dot"></span><span class="chatbot-typing-dot"></span>';
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return div;
  }

  // ── Commerce context + trusted action channel ──

  function findCatalogProduct(idOrSlug) {
    const key = String(idOrSlug || '');
    if (!key) return null;
    return (window.products || []).find(function (product) {
      return String(product.id) === key ||
        (window.storeProductSlug && window.storeProductSlug(product) === key);
    }) || null;
  }

  function buildCommerceContext() {
    const context = {};
    const items = window.getCartItems ? window.getCartItems() : [];
    if (items.length) {
      context.cart = items.slice(0, 20).map(function (item) {
        return {
          name: item.name,
          quantity: item.quantity,
          variants: item.selectedVariants
            ? Object.keys(item.selectedVariants).map(function (key) { return `${key}: ${item.selectedVariants[key]}`; }).join(', ')
            : null
        };
      });
    }
    const currentProduct = new URLSearchParams(window.location.search).get('product');
    if (currentProduct) context.currentProduct = currentProduct;
    return context;
  }

  function buildPayload(text) {
    // History intentionally EXCLUDES the current user message: the server
    // appends it itself, and including it here duplicated the turn (A3).
    const priorHistory = history.slice(-MAX_HISTORY).filter(function (message, index, list) {
      if (index === list.length - 1 && message.role === 'user' && message.content === text) return false;
      return true;
    });
    return {
      message: text,
      storeId: window.storeData?.id || null,
      language: getLocale(),
      history: priorHistory,
      sessionId,
      context: buildCommerceContext()
    };
  }

  /**
   * Split a streamed/JSON reply into display text + validated actions.
   * Mirrors api/chatbot.js extractAssistantActions, but validates against the
   * LOCAL catalog so a bad model payload can never reference a product this
   * page did not render.
   */
  function splitReply(raw) {
    const text = String(raw || '');
    const markerAt = text.indexOf(ACTION_MARKER);
    if (markerAt === -1) return { text: text.trim(), actions: [] };
    const display = text.slice(0, markerAt).trim();
    let parsed;
    try {
      parsed = JSON.parse(text.slice(markerAt + ACTION_MARKER.length).trim().replace(/```(?:json)?|```/g, ''));
    } catch (_) { parsed = null; }
    const actions = [];
    if (Array.isArray(parsed)) {
      for (const action of parsed) {
        if (!action || typeof action !== 'object' || actions.length >= 3) break;
        if (action.type === 'view_cart') {
          actions.push({ type: 'view_cart' });
          continue;
        }
        if (action.type === 'view_product' || action.type === 'add_to_cart') {
          const product = findCatalogProduct(action.id || action.slug);
          if (!product) continue;
          const entry = {
            type: action.type,
            id: String(product.id),
            slug: window.storeProductSlug ? window.storeProductSlug(product) : String(product.id),
            name: String(product.name || '')
          };
          if (action.type === 'add_to_cart') {
            const qty = Number.parseInt(action.qty, 10);
            entry.qty = Number.isFinite(qty) ? Math.min(20, Math.max(1, qty)) : 1;
          }
          actions.push(entry);
        }
      }
    }
    return { text: display, actions };
  }

  // While streaming, the marker can arrive split across deltas — hide any
  // partial tail of it so the customer never sees "<" flicker.
  function displayDuringStream(full) {
    const markerAt = full.indexOf(ACTION_MARKER);
    if (markerAt !== -1) return full.slice(0, markerAt);
    for (let keep = Math.min(ACTION_MARKER.length - 1, full.length); keep > 0; keep--) {
      if (ACTION_MARKER.startsWith(full.slice(-keep))) return full.slice(0, -keep);
    }
    return full;
  }

  // Frozen registry: these are the ONLY actions a bot reply can trigger, and
  // each re-validates its product against the local catalog before running.
  const TRUSTED_BOT_ACTIONS = Object.freeze({
    view_product: Object.freeze({
      label: (action) => chatText('chatActionViewProduct', { name: action.name }),
      run: async (action) => {
        const product = findCatalogProduct(action.id);
        if (!product) return;
        closePanel();
        if (typeof window.openProductSheet !== 'function') {
          try { await window.ensureStoreProductSheet?.(); } catch (_) { /* surfaced below */ }
        }
        window.openProductSheet?.(product);
      }
    }),
    add_to_cart: Object.freeze({
      label: (action) => chatText('chatActionAddToCart', { name: action.name }),
      run: async (action) => {
        const product = findCatalogProduct(action.id);
        if (!product) return;
        try { await window.ensureStoreCart?.(); } catch (error) {
          window.showNotification?.(error.message, 'error');
          return;
        }
        if (!window.addToCart) return;
        let added = 0;
        for (let i = 0; i < (action.qty || 1); i++) {
          const result = window.addToCart(product, { notify: false });
          if (!result?.ok) break;
          added += result.quantityAdded || 1;
        }
        if (added > 0) {
          window.showNotification?.(chatText('quantityAdded', { name: product.name, count: added }), 'success');
        }
      }
    }),
    view_cart: Object.freeze({
      label: () => chatText('chatActionViewCart'),
      run: async () => {
        try { await window.ensureStoreCart?.(); } catch (_) { /* cart unavailable */ }
        closePanel();
        window.openCart?.();
      }
    })
  });

  function renderTrustedActions(messageEl, actions) {
    if (!Array.isArray(actions) || !actions.length) return;
    const row = document.createElement('div');
    row.className = 'chatbot-actions';
    row.setAttribute('aria-label', chatText('chatActionsLabel'));
    actions.forEach((action) => {
      const trusted = TRUSTED_BOT_ACTIONS[action.type];
      if (!trusted) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chatbot-action-btn';
      button.textContent = trusted.label(action);
      // data-action delegation (CSP-safe); handlers live on window below.
      button.dataset.action = `storeChatbot${action.type === 'view_cart' ? 'ViewCart' : (action.type === 'view_product' ? 'ViewProduct' : 'AddToCart')}`;
      if (action.type === 'view_cart') {
        button.dataset.arg1 = '1';
      } else {
        button.dataset.arg1 = action.slug || action.id;
        if (action.type === 'add_to_cart') button.dataset.arg2 = String(action.qty || 1);
      }
      row.appendChild(button);
    });
    if (row.children.length) messageEl.appendChild(row);
  }

  // Late-bound data-action targets (js/data-actions.js dispatcher contract).
  window.storeChatbotViewProduct = function (slugOrId) {
    void TRUSTED_BOT_ACTIONS.view_product.run({ id: slugOrId, name: '' });
  };
  window.storeChatbotAddToCart = function (slugOrId, qty) {
    const product = findCatalogProduct(slugOrId);
    void TRUSTED_BOT_ACTIONS.add_to_cart.run({
      id: slugOrId,
      name: product?.name || '',
      qty: Number.parseInt(qty, 10) || 1
    });
  };
  window.storeChatbotViewCart = function () {
    void TRUSTED_BOT_ACTIONS.view_cart.run({ type: 'view_cart' });
  };

  // ── Transport ──

  function typedErrorFromResponse(resp, body) {
    const error = new Error('chat_http_' + resp.status);
    error.status = resp.status;
    error.code = String(body?.error?.code || '');
    const headerRetry = Number.parseInt(resp.headers?.get?.('retry-after') || '', 10);
    const bodyRetry = Number.parseInt(body?.error?.retryAfter ?? body?.retryAfter, 10);
    error.retryAfter = Number.isFinite(headerRetry) ? headerRetry : (Number.isFinite(bodyRetry) ? bodyRetry : null);
    return error;
  }

  function userFacingError(error) {
    if (error?.status === 429 && error.code === 'assistant_daily_limit') {
      return chatText('chatDailyLimit');
    }
    if (error?.status === 429) {
      const seconds = Number.isFinite(error.retryAfter) ? error.retryAfter : null;
      return seconds
        ? chatText('chatRateLimited', { seconds })
        : chatText('chatRateLimitedShort');
    }
    return chatText('connectionError');
  }

  function setRateLimitLock(seconds) {
    const { input, sendBtn } = widgetElements || {};
    if (!input || !sendBtn) return;
    clearTimeout(rateLimitTimer);
    input.disabled = true;
    sendBtn.disabled = true;
    rateLimitTimer = setTimeout(() => {
      rateLimitTimer = null;
      input.disabled = false;
      sendBtn.disabled = false;
    }, Math.min(Math.max(seconds, 1), 300) * 1000);
  }

  // Classic JSON request — used as the retry when streaming is unavailable.
  async function requestJsonReply(payload) {
    const resp = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ ...payload, stream: false })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw typedErrorFromResponse(resp, data);
    if (data.sessionId) sessionId = data.sessionId;
    return {
      text: data.response || chatText('chatFallback'),
      actions: Array.isArray(data.actions) ? data.actions : [],
      // The server answers 200 with a canned reply when every provider fails
      // (api/chatbot.js fallback:true) — the bubble must say so instead of
      // masquerading as a real AI answer (2026-11 state audit).
      fallback: data.fallback === true
    };
  }

  // SSE stream: server frames are {"t": delta} / {"done": true} / {"error": code}.
  async function requestStreamReply(payload, onDelta) {
    let resp;
    try {
      resp = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'Accept': 'text/event-stream'
        },
        body: JSON.stringify({ ...payload, stream: true })
      });
      if (!resp.ok || !resp.body || typeof resp.body.getReader !== 'function') {
        if (resp.status === 429) {
          // A quota answer is final — retrying through the JSON path would
          // burn another rate-limit check and show the wrong copy.
          const data = await resp.json().catch(() => ({}));
          throw typedErrorFromResponse(resp, data);
        }
        throw new Error('stream_unavailable');
      }
    } catch (error) {
      if (error?.status === 429) throw error;
      return requestJsonReply(payload);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    let sawToken = false;
    let sawError = false;

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      let frame;
      try {
        frame = JSON.parse(trimmed.slice(5));
      } catch {
        return;
      }
      if (typeof frame.t === 'string' && frame.t) {
        sawToken = true;
        full += frame.t;
        onDelta(displayDuringStream(full));
      } else if (frame.error) {
        sawError = true;
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        lines.forEach(handleLine);
      }
      handleLine(buffer + decoder.decode());
    } catch {
      // Mid-stream transport failure: keep whatever streamed so far.
      if (sawToken) return { text: full, actions: splitReply(full).actions };
      return requestJsonReply(payload);
    } finally {
      try { reader.releaseLock?.(); } catch { /* noop */ }
    }

    if (sawToken) return { text: full, actions: splitReply(full).actions };
    // The server said the provider failed ({"error": ...}) before any token:
    // show the honest failure instead of retrying through the JSON path,
    // which burns another rate-limit check and can serve a canned fallback
    // disguised as an answer (dead sawError flag, 2026-11 state audit).
    if (sawError) {
      const error = new Error('assistant_stream_error');
      error.status = 503;
      throw error;
    }
    // Transport never yielded a frame at all: one classic retry.
    return requestJsonReply(payload);
  }

  async function send(text) {
    const { messagesEl, quickRow, form, sendBtn } = widgetElements || {};
    if (!messagesEl) return;
    sending = true;
    if (quickRow && !quickRow.hidden) quickRow.hidden = true;
    if (form) form.setAttribute('aria-busy', 'true');
    if (sendBtn) sendBtn.disabled = true;
    addMessage(messagesEl, 'user', text);
    history.push({ role: 'user', content: text });
    persistChat();

    const typingEl = addTypingIndicator(messagesEl);
    const payload = buildPayload(text);

    try {
      const { text: reply, actions, fallback } = await requestStreamReply(payload, (partial) => {
        typingEl.classList.remove('chatbot-typing');
        typingEl.removeAttribute('aria-label');
        typingEl.textContent = partial;
        messagesEl.scrollTop = messagesEl.scrollHeight;
      });
      const { text: display, actions: localActions } = splitReply(reply);
      typingEl.classList.remove('chatbot-typing');
      typingEl.removeAttribute('aria-label');
      typingEl.textContent = display;
      if (fallback) {
        const note = document.createElement('div');
        note.className = 'chatbot-fallback-note';
        note.textContent = chatText('chatFallbackNote');
        typingEl.appendChild(note);
      }
      renderTrustedActions(typingEl, Array.isArray(actions) && actions.length ? actions : localActions);
      history.push({ role: 'assistant', content: display });
      persistChat();
    } catch (error) {
      typingEl.classList.remove('chatbot-typing');
      typingEl.textContent = userFacingError(error);
      if (error?.status === 429 && Number.isFinite(error.retryAfter)) {
        setRateLimitLock(error.retryAfter);
      }
    } finally {
      sending = false;
      if (form) form.setAttribute('aria-busy', 'false');
      if (sendBtn && !rateLimitTimer) sendBtn.disabled = false;
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  function init() {
    if (!window.storeData) {
      const check = setInterval(() => {
        if (window.storeData) {
          clearInterval(check);
          if (assistantDisabled()) {
            hideChatNav();
            return;
          }
          buildWidget();
        }
      }, 500);
      setTimeout(() => clearInterval(check), 10000);
    } else if (assistantDisabled()) {
      hideChatNav();
    } else {
      buildWidget();
    }
  }

  window.openStoreChatbot = openChatbot;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
