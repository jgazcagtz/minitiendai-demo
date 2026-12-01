(function initializeDashboardAssistantWidget(root) {
  'use strict';

  const API_URL = '/api/dashboard-assistant';
  const MAX_MESSAGE_LENGTH = 1200;
  const MAX_HISTORY_MESSAGES = 8;
  const MAX_HISTORY_ITEM_LENGTH = 1000;
  const MAX_HISTORY_TOTAL_LENGTH = 6000;
  const ALLOWED_SECTIONS = new Set([
    'overview', 'ai-assistant', 'orders', 'customers', 'products', 'categories',
    'import', 'reviews', 'store', 'deploy', 'analytics', 'marketing', 'support'
  ]);

  const COPY = Object.freeze({
    es: Object.freeze({
      eyebrow: 'Guía de MiniTiendAI',
      scope: 'Te orienta con guías verificadas. No modifica tu tienda ni ejecuta acciones por ti.',
      greeting: '¡Hola! Puedo ayudarte a entender MiniTiendAI y llevarte a la guía o sección correcta. No haré cambios en tu tienda.',
      placeholder: 'Pregunta cómo usar MiniTiendAI…', inputLabel: 'Escribe tu pregunta', send: 'Enviar',
      thinking: 'Consultando las guías…', retry: 'Reintentar', genericError: 'No pude responder ahora. Inténtalo de nuevo.',
      authError: 'Tu sesión expiró. Vuelve a iniciar sesión para usar el asistente.',
      rateError: 'Alcanzaste el límite temporal del asistente. Inténtalo más tarde.',
      partialError: 'La respuesta se interrumpió. Puedes reintentarlo.',
      quickPublish: '¿Cómo publico mi tienda?', quickDomain: '¿Cómo conecto mi dominio?', quickProducts: '¿Cómo agrego productos?',
      helpCenter: 'Centro de ayuda', contactSupport: 'Contactar soporte', assistantLabel: 'Asistente',
      sources: 'Fuentes', supportPrefill: 'Necesito ayuda con MiniTiendAI. Revisé el asistente y quiero que una persona me oriente.',
      navigate: 'Ir a {section}', domainCenter: 'Abrir Centro de Dominios'
    }),
    en: Object.freeze({
      eyebrow: 'MiniTiendAI guide',
      scope: 'It guides you with verified documentation. It cannot change your store or take actions for you.',
      greeting: 'Hi! I can explain MiniTiendAI and take you to the right guide or dashboard section. I will not change your store.',
      placeholder: 'Ask how to use MiniTiendAI…', inputLabel: 'Type your question', send: 'Send',
      thinking: 'Checking the guides…', retry: 'Try again', genericError: 'I could not answer right now. Please try again.',
      authError: 'Your session expired. Sign in again to use the assistant.',
      rateError: 'You reached the assistant limit for now. Please try again later.',
      partialError: 'The response was interrupted. You can try again.',
      quickPublish: 'How do I publish my store?', quickDomain: 'How do I connect my domain?', quickProducts: 'How do I add products?',
      helpCenter: 'Help center', contactSupport: 'Contact support', assistantLabel: 'Assistant',
      sources: 'Sources', supportPrefill: 'I need help with MiniTiendAI. I checked the assistant and would like guidance from a person.',
      navigate: 'Go to {section}', domainCenter: 'Open Domain Center'
    }),
    pt: Object.freeze({
      eyebrow: 'Guia da MiniTiendAI',
      scope: 'Orienta você com guias verificados. Não altera sua loja nem executa ações por você.',
      greeting: 'Olá! Posso explicar a MiniTiendAI e levar você ao guia ou à seção correta. Não farei alterações na sua loja.',
      placeholder: 'Pergunte como usar a MiniTiendAI…', inputLabel: 'Digite sua pergunta', send: 'Enviar',
      thinking: 'Consultando os guias…', retry: 'Tentar novamente', genericError: 'Não consegui responder agora. Tente novamente.',
      authError: 'Sua sessão expirou. Entre novamente para usar o assistente.',
      rateError: 'Você atingiu o limite temporário do assistente. Tente mais tarde.',
      partialError: 'A resposta foi interrompida. Você pode tentar novamente.',
      quickPublish: 'Como publico minha loja?', quickDomain: 'Como conecto meu domínio?', quickProducts: 'Como adiciono produtos?',
      helpCenter: 'Central de ajuda', contactSupport: 'Falar com o suporte', assistantLabel: 'Assistente',
      sources: 'Fontes', supportPrefill: 'Preciso de ajuda com a MiniTiendAI. Consultei o assistente e quero orientação de uma pessoa.',
      navigate: 'Ir para {section}', domainCenter: 'Abrir Central de Domínios'
    })
  });

  const SECTION_LABELS = Object.freeze({
    es: Object.freeze({ overview: 'Inicio', 'ai-assistant': 'StoreCraft AI', orders: 'Pedidos', customers: 'Clientes', products: 'Productos', categories: 'Categorías', import: 'Importar', reviews: 'Reseñas', store: 'Configuración', deploy: 'Publicar', analytics: 'Analíticas', marketing: 'Marketing', support: 'Soporte' }),
    en: Object.freeze({ overview: 'Overview', 'ai-assistant': 'StoreCraft AI', orders: 'Orders', customers: 'Customers', products: 'Products', categories: 'Categories', import: 'Import', reviews: 'Reviews', store: 'Settings', deploy: 'Publish', analytics: 'Analytics', marketing: 'Marketing', support: 'Support' }),
    pt: Object.freeze({ overview: 'Início', 'ai-assistant': 'StoreCraft AI', orders: 'Pedidos', customers: 'Clientes', products: 'Produtos', categories: 'Categorias', import: 'Importar', reviews: 'Avaliações', store: 'Configuração', deploy: 'Publicar', analytics: 'Análises', marketing: 'Marketing', support: 'Suporte' })
  });

  const state = {
    history: [],
    busy: false,
    controller: null,
    lastQuestion: '',
    greetingRendered: false
  };

  function language() {
    const value = String(root.I18N?.currentLanguage || root.document?.documentElement?.lang || 'es').toLowerCase();
    if (value.startsWith('en')) return 'en';
    if (value.startsWith('pt')) return 'pt';
    return 'es';
  }

  function copy(key) {
    return COPY[language()]?.[key] || COPY.es[key] || key;
  }

  function replaceToken(value, name, replacement) {
    return String(value || '').replace(`{${name}}`, String(replacement || ''));
  }

  function dialog() {
    return root.document?.getElementById('dashboard-assistant-dialog') || null;
  }

  function messageList() {
    return root.document?.getElementById('dashboard-assistant-messages') || null;
  }

  function setStatus(value) {
    const status = root.document?.getElementById('dashboard-assistant-status');
    if (status) status.textContent = value || '';
  }

  function updateCopy() {
    root.document?.querySelectorAll?.('[data-assistant-copy]').forEach(element => {
      const value = copy(element.dataset.assistantCopy);
      if (value) element.textContent = value;
    });
    root.document?.querySelectorAll?.('[data-assistant-copy-placeholder]').forEach(element => {
      const value = copy(element.dataset.assistantCopyPlaceholder);
      if (value) element.setAttribute('placeholder', value);
    });
    root.document?.querySelectorAll?.('[data-dashboard-assistant-open]').forEach(element => {
      if (element.id === 'dashboard-assistant-launcher') return;
      const label = element.querySelector('span');
      if (label) label.textContent = copy('assistantLabel');
    });
    const close = root.document?.querySelector?.('[data-dashboard-assistant-close]');
    if (close) close.setAttribute('aria-label', language() === 'en' ? 'Close assistant' : (language() === 'pt' ? 'Fechar assistente' : 'Cerrar asistente'));
  }

  function scrollMessages() {
    const list = messageList();
    if (list) list.scrollTop = list.scrollHeight;
  }

  function createMessage(role, text, options = {}) {
    const list = messageList();
    if (!list) return null;
    const article = root.document.createElement('article');
    article.className = `dashboard-assistant-message dashboard-assistant-message--${role}`;
    if (options.pending) article.classList.add('dashboard-assistant-message--pending');
    article.dataset.role = role;

    const bubble = root.document.createElement('div');
    bubble.className = 'dashboard-assistant-message__bubble';
    bubble.textContent = text || '';
    article.appendChild(bubble);
    list.appendChild(article);
    scrollMessages();
    return { article, bubble };
  }

  function renderGreeting() {
    if (state.greetingRendered) return;
    createMessage('assistant', copy('greeting'));
    state.greetingRendered = true;
  }

  function activeSection() {
    const section = root.document?.querySelector?.('.content-section.active')?.id?.replace(/-section$/, '') || 'overview';
    return ALLOWED_SECTIONS.has(section) ? section : 'overview';
  }

  function compactHistory() {
    const compact = [];
    let total = 0;
    for (const item of state.history.slice(-MAX_HISTORY_MESSAGES).reverse()) {
      if (item?.role !== 'user' && item?.role !== 'assistant') continue;
      const content = String(item.content || '').slice(0, MAX_HISTORY_ITEM_LENGTH);
      if (!content || total + content.length > MAX_HISTORY_TOTAL_LENGTH) continue;
      compact.unshift({ role: item.role, content });
      total += content.length;
    }
    return compact;
  }

  function clearHistory() {
    state.controller?.abort?.();
    state.controller = null;
    state.history = [];
    state.busy = false;
    state.lastQuestion = '';
    state.greetingRendered = false;
    const list = messageList();
    if (list) list.textContent = '';
    setBusy(false);
  }

  function setBusy(busy) {
    state.busy = Boolean(busy);
    const input = root.document?.getElementById('dashboard-assistant-input');
    const send = root.document?.getElementById('dashboard-assistant-send');
    if (input) input.disabled = state.busy;
    if (send) {
      send.disabled = state.busy;
      send.setAttribute('aria-busy', state.busy ? 'true' : 'false');
    }
    if (!state.busy) setStatus('');
  }

  function trustedSourceUrl(source) {
    const url = String(source?.url || '');
    if (!/^\/kb\.html#[a-z0-9-]+$/i.test(url)) return '';
    return url;
  }

  function renderSources(container, sources) {
    const safeSources = Array.isArray(sources) ? sources.slice(0, 3) : [];
    const valid = safeSources.filter(source => trustedSourceUrl(source));
    if (valid.length === 0) return;
    const wrapper = root.document.createElement('nav');
    wrapper.className = 'dashboard-assistant-sources';
    wrapper.setAttribute('aria-label', copy('sources'));
    valid.forEach(source => {
      const link = root.document.createElement('a');
      link.href = trustedSourceUrl(source);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = String(source.title || source.id || copy('helpCenter')).slice(0, 160);
      wrapper.appendChild(link);
    });
    container.appendChild(wrapper);
  }

  async function navigateAction(target) {
    if (!ALLOWED_SECTIONS.has(target)) return;
    closeAssistant();
    if (typeof root.showSection === 'function') root.showSection(target, { focusHeading: true });
  }

  async function supportAction() {
    closeAssistant();
    try {
      await root.DashboardFeatures?.load?.('support');
      root.showSupportModal?.('other', copy('supportPrefill'));
    } catch {
      root.showNotification?.(copy('genericError'), 'error');
    }
  }

  function domainAction() {
    closeAssistant();
    root.MiniTiendaDomains?.showDomainCenter?.();
  }

  const TRUSTED_ACTION_REGISTRY = Object.freeze({
    navigate: Object.freeze({ type: 'navigate', run: navigateAction }),
    support: Object.freeze({ type: 'support', run: supportAction }),
    affiliate: Object.freeze({ type: 'affiliate', target: 'hostinger-domains', run: domainAction })
  });

  function trustedAction(action) {
    if (!action || typeof action !== 'object') return null;
    if (action.type === 'navigate' && ALLOWED_SECTIONS.has(action.target)) {
      const section = SECTION_LABELS[language()]?.[action.target] || action.target;
      return {
        label: replaceToken(copy('navigate'), 'section', section),
        run: () => TRUSTED_ACTION_REGISTRY.navigate.run(action.target)
      };
    }
    if (action.id === 'contact-support' && action.type === 'support' && action.target === 'support') {
      return { label: copy('contactSupport'), run: TRUSTED_ACTION_REGISTRY.support.run };
    }
    if (action.id === 'hostinger-domains' && action.type === 'affiliate' && action.target === 'hostinger-domains') {
      return { label: copy('domainCenter'), run: TRUSTED_ACTION_REGISTRY.affiliate.run };
    }
    return null;
  }

  function renderActions(container, actions) {
    if (!Array.isArray(actions)) return;
    const trusted = actions.slice(0, 3).map(trustedAction).filter(Boolean);
    if (trusted.length === 0) return;
    const wrapper = root.document.createElement('div');
    wrapper.className = 'dashboard-assistant-actions';
    trusted.forEach(action => {
      const button = root.document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', action.run);
      wrapper.appendChild(button);
    });
    container.appendChild(wrapper);
  }

  function mergeMetadata(target, payload) {
    if (!payload || typeof payload !== 'object') return;
    if (Array.isArray(payload.sources)) target.sources = payload.sources;
    if (Array.isArray(payload.actions)) target.actions = payload.actions;
    if (typeof payload.requestId === 'string') target.requestId = payload.requestId;
    if (typeof payload.degraded === 'boolean') target.degraded = payload.degraded;
  }

  async function consumeEventStream(response, bubble) {
    if (!response.body?.getReader) throw Object.assign(new Error('stream_unavailable'), { code: 'stream_unavailable' });
    const result = { answer: '', sources: [], actions: [], degraded: false, requestId: '' };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let streamError = null;

    function dispatchBlock(block) {
      let eventName = 'message';
      const data = [];
      block.split(/\r?\n/).forEach(line => {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      });
      if (data.length === 0) return;
      let payload;
      try { payload = JSON.parse(data.join('\n')); } catch { return; }
      if (eventName === 'meta') mergeMetadata(result, payload);
      if (eventName === 'delta') {
        const text = typeof payload.text === 'string' ? payload.text : '';
        result.answer += text;
        bubble.textContent = result.answer;
        scrollMessages();
      }
      if (eventName === 'fallback') {
        result.answer = typeof payload.answer === 'string' ? payload.answer : result.answer;
        result.degraded = true;
        bubble.textContent = result.answer;
      }
      if (eventName === 'error') {
        streamError = Object.assign(new Error(payload.code || 'assistant_stream_interrupted'), {
          code: payload.code || 'assistant_stream_interrupted',
          retryable: payload.retryable === true,
          partial: result.answer.length > 0
        });
      }
      if (eventName === 'done') mergeMetadata(result, payload);
    }

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      blocks.forEach(dispatchBlock);
      if (done) break;
    }
    if (buffer.trim()) dispatchBlock(buffer);
    if (streamError) throw streamError;
    return result;
  }

  async function parseJsonResponse(response) {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok !== true) {
      const error = new Error('assistant_request_failed');
      error.code = payload?.error?.code || `http_${response.status}`;
      error.status = response.status;
      throw error;
    }
    return {
      answer: String(payload.answer || ''),
      sources: Array.isArray(payload.sources) ? payload.sources : [],
      actions: Array.isArray(payload.actions) ? payload.actions : [],
      degraded: payload.degraded === true,
      requestId: String(payload.requestId || '')
    };
  }

  function userFacingError(error) {
    if (error?.partial || error?.code === 'assistant_stream_interrupted') return copy('partialError');
    if (error?.status === 401 || error?.status === 403 || error?.code === 'auth_required') return copy('authError');
    if (error?.status === 429 || error?.code === 'rate_limit_exceeded') return copy('rateError');
    return copy('genericError');
  }

  function addRetry(container) {
    if (!state.lastQuestion) return;
    const wrapper = root.document.createElement('div');
    wrapper.className = 'dashboard-assistant-actions';
    const button = root.document.createElement('button');
    button.type = 'button';
    button.textContent = copy('retry');
    button.addEventListener('click', () => sendMessage(state.lastQuestion));
    wrapper.appendChild(button);
    container.appendChild(wrapper);
  }

  async function performRequest(user, message, priorHistory, wantsStream, bubble) {
    const token = await user.getIdToken();
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${token}`,
        Accept: wantsStream ? 'text/event-stream' : 'application/json'
      },
      body: JSON.stringify({
        message,
        language: language(),
        ...(root.currentStore?.id ? { storeId: root.currentStore.id } : {}),
        activeSection: activeSection(),
        history: priorHistory
      }),
      cache: 'no-store',
      credentials: 'same-origin',
      signal: state.controller.signal
    });

    if (!response.ok) await parseJsonResponse(response);
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (wantsStream && contentType.includes('text/event-stream')) {
      return consumeEventStream(response, bubble);
    }
    return parseJsonResponse(response);
  }

  async function sendMessage(rawMessage) {
    const message = String(rawMessage || '').trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!message || state.busy) return false;
    const user = root.firebase?.auth?.().currentUser || root.currentUser;
    if (!user?.getIdToken) {
      createMessage('assistant', copy('authError'));
      return false;
    }

    state.lastQuestion = message;
    const priorHistory = compactHistory();
    createMessage('user', message);
    const pending = createMessage('assistant', '');
    if (!pending) return false;
    pending.article.classList.add('dashboard-assistant-message--pending');
    setBusy(true);
    setStatus(copy('thinking'));
    state.controller = new AbortController();

    try {
      let result;
      try {
        result = await performRequest(user, message, priorHistory, true, pending.bubble);
      } catch (error) {
        // The SSE channel died before any content (stream_unavailable): one
        // automatic retry through the classic JSON path — same payload, no
        // stream Accept — instead of making the merchant press Retry. A 429
        // is a real answer and must NOT be retried.
        const partial = pending.bubble.textContent.trim();
        if (error?.code !== 'stream_unavailable' || partial || error?.name === 'AbortError') throw error;
        result = await performRequest(user, message, priorHistory, false, pending.bubble);
      }
      const answer = String(result.answer || '').trim();
      pending.bubble.textContent = answer || copy('genericError');
      pending.article.classList.remove('dashboard-assistant-message--pending');
      renderSources(pending.article, result.sources);
      renderActions(pending.article, result.actions);
      state.history.push({ role: 'user', content: message });
      if (answer) state.history.push({ role: 'assistant', content: answer });
      state.history = compactHistory();
      scrollMessages();
      return true;
    } catch (error) {
      if (error?.name === 'AbortError') return false;
      pending.article.classList.remove('dashboard-assistant-message--pending');
      const partial = pending.bubble.textContent.trim();
      pending.bubble.textContent = partial ? `${partial}\n\n${userFacingError(error)}` : userFacingError(error);
      addRetry(pending.article);
      scrollMessages();
      return false;
    } finally {
      state.controller = null;
      setBusy(false);
    }
  }

  function openAssistant(trigger) {
    const target = dialog();
    if (!target) return;
    const restoreTarget = trigger?.closest?.('#mobile-section-switcher')
      ? root.document?.getElementById('mobile-more-nav')
      : (trigger || root.document.activeElement);
    root.closeMobileSectionSwitcher?.();
    updateCopy();
    renderGreeting();
    root.openModal?.(target, {
      initialFocus: '#dashboard-assistant-input',
      restoreFocus: restoreTarget,
      onEscape: closeAssistant
    });
    root.document?.getElementById('dashboard-assistant-launcher')?.setAttribute('aria-expanded', 'true');
  }

  function closeAssistant() {
    const target = dialog();
    if (!target) return;
    root.closeModal?.(target);
    root.document?.getElementById('dashboard-assistant-launcher')?.setAttribute('aria-expanded', 'false');
  }

  function bind() {
    const target = dialog();
    const form = root.document?.getElementById('dashboard-assistant-form');
    const input = root.document?.getElementById('dashboard-assistant-input');
    if (!target || target.dataset.bound === 'true') return;
    target.dataset.bound = 'true';
    updateCopy();

    root.document.querySelectorAll('[data-dashboard-assistant-open]').forEach(button => {
      button.addEventListener('click', event => openAssistant(event.currentTarget));
    });
    target.querySelector('[data-dashboard-assistant-close]')?.addEventListener('click', closeAssistant);
    target.addEventListener('click', event => {
      if (event.target === target) closeAssistant();
    });
    form?.addEventListener('submit', event => {
      event.preventDefault();
      const value = input?.value || '';
      if (input) input.value = '';
      void sendMessage(value);
    });
    input?.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        form?.requestSubmit?.();
      }
    });
    target.querySelectorAll('[data-assistant-prompt]').forEach(button => {
      button.addEventListener('click', () => {
        const promptKey = button.dataset.assistantPrompt;
        const prompt = promptKey === 'domain' ? copy('quickDomain') : (promptKey === 'products' ? copy('quickProducts') : copy('quickPublish'));
        void sendMessage(prompt);
      });
    });
    target.querySelector('[data-assistant-support]')?.addEventListener('click', supportAction);
  }

  let authStateBound = false;
  function bindAuthState() {
    // The SDK is available during parsing, but firebase.js creates the app
    // on DOMContentLoaded. Calling auth() sooner aborts the dashboard bundle.
    if (authStateBound || !root.firebase?.apps?.length || typeof root.firebase.auth !== 'function') return;
    root.firebase.auth().onAuthStateChanged(user => {
      if (!user) {
        clearHistory();
        closeAssistant();
      }
    });
    authStateBound = true;
  }

  root.addEventListener?.('languageChanged', updateCopy);
  root.addEventListener?.('beforeunload', clearHistory);
  if (root.document?.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();

  root.MiniTiendaDashboardAssistant = Object.freeze({
    ALLOWED_SECTIONS,
    TRUSTED_ACTION_REGISTRY,
    clearHistory,
    close: closeAssistant,
    open: openAssistant,
    sendMessage
  });
  root.addEventListener?.('firebase-ready', bindAuthState);
  bindAuthState();
})(window);
