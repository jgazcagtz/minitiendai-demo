// MiniTiendAI — Web push notifications (store owners).
// Registers an FCM token for this browser, exposes a Settings panel toggle and
// a dismissible prompt in the Orders section, and shows a toast for
// foreground pushes. Everything no-ops cleanly when push is unavailable
// (unsupported browser, missing VAPID config) so the dashboard never breaks.
// Depends on: firebase.js (compat messaging), sw-register.js (/sw.js),
//   store-api.js (authenticatedRequest), toast.js (showNotification).

(function () {
  'use strict';

  const OPT_OUT_KEY = 'minitiendai_push_optout';
  const PROMPT_DISMISS_KEY = 'minitiendai_push_prompt_dismissed';
  // Orders-prompt dismissal is temporary: the prompt re-arms after ~30 days.
  // The Settings opt-out (OPT_OUT_KEY) remains permanent by design.
  const PROMPT_DISMISS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const REGISTERED_KEY = 'minitiendai_push_registered';
  const SETTINGS_PANEL_ID = 'settings-panel-notifications';
  const ORDERS_PROMPT_ID = 'push-orders-prompt';
  const MESSAGING_COMPAT_URL = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js';

  let messagingCompatPromise = null;
  // The messaging compat SDK is only needed to acquire/delete tokens and to
  // arm the foreground listener, so it is injected at push opt-in (or when a
  // returning user already granted permission) instead of costing every
  // dashboard load ~38 KB.
  function ensureMessagingCompat() {
    if (typeof window.firebase?.messaging === 'function') return Promise.resolve(window.firebase);
    if (messagingCompatPromise) return messagingCompatPromise;
    messagingCompatPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = MESSAGING_COMPAT_URL;
      script.crossOrigin = 'anonymous';
      script.onload = () => {
        if (typeof window.firebase?.messaging === 'function') resolve(window.firebase);
        else {
          messagingCompatPromise = null;
          reject(new Error('messaging-compat-loaded-without-api'));
        }
      };
      script.onerror = () => {
        messagingCompatPromise = null;
        reject(new Error('messaging-compat-load-failed'));
      };
      document.head.appendChild(script);
    });
    return messagingCompatPromise;
  }

  const COPY = {
    es: {
      panelTitle: 'Notificaciones push',
      panelDescription: 'Avisos en este dispositivo con cada pedido nuevo.',
      supported: 'Recibe un aviso instantáneo en este navegador cada vez que tu tienda reciba un pedido.',
      enabled: 'Notificaciones activadas en este dispositivo. Recibirás un aviso con cada pedido nuevo.',
      enable: 'Activar notificaciones',
      disable: 'Desactivar en este dispositivo',
      working: 'Configurando…',
      blocked: 'Las notificaciones están bloqueadas para este sitio. Habilítalas en la configuración del navegador e inténtalo de nuevo.',
      unavailable: 'Las notificaciones push aún no están disponibles. Vuelve a intentarlo más tarde.',
      unsupported: 'Este navegador no admite notificaciones push.',
      enabledToast: 'Notificaciones activadas. Te avisaremos con cada pedido.',
      disabledToast: 'Notificaciones desactivadas en este dispositivo.',
      errorToast: 'No se pudieron configurar las notificaciones. Inténtalo de nuevo.',
      deniedToast: 'Bloqueaste las notificaciones para este sitio. Habilítalas en tu navegador para recibir avisos de pedidos.',
      dismissedToast: 'Puedes activar las notificaciones más adelante desde Ajustes.',
      boundElsewhere: 'Este navegador ya sigue otra cuenta. Desactiva las notificaciones en esa cuenta primero.',
      needsRegistration: 'Reactiva las notificaciones para seguir recibiendo avisos de pedidos.',
      promptTitle: '¿Avisarte con cada pedido nuevo?',
      promptBody: 'Activa las notificaciones y entérate al instante cuando recibas un pedido, aunque no tengas el panel abierto.',
      promptEnable: 'Activar notificaciones',
      promptDismiss: 'No, gracias',
      healthIssues: 'Algunos avisos de pedidos fallaron en los últimos 7 días; revisa tus canales.'
    },
    en: {
      panelTitle: 'Push notifications',
      panelDescription: 'Alerts on this device with every new order.',
      supported: 'Get an instant alert in this browser every time your store receives an order.',
      enabled: 'Notifications are enabled on this device. You will be alerted with every new order.',
      enable: 'Enable notifications',
      disable: 'Disable on this device',
      working: 'Setting up…',
      blocked: 'Notifications are blocked for this site. Enable them in your browser settings and try again.',
      unavailable: 'Push notifications are not available yet. Please try again later.',
      unsupported: 'This browser does not support push notifications.',
      enabledToast: 'Notifications enabled. We will alert you with every order.',
      disabledToast: 'Notifications disabled on this device.',
      errorToast: 'Notifications could not be set up. Please try again.',
      deniedToast: 'You blocked notifications for this site. Enable them in your browser to get order alerts.',
      dismissedToast: 'You can enable notifications later from Settings.',
      boundElsewhere: 'This browser already follows another account. Turn notifications off on that account first.',
      needsRegistration: 'Re-enable notifications to keep getting order alerts.',
      promptTitle: 'Get alerted with every new order?',
      promptBody: 'Enable notifications to know instantly when an order arrives, even without the dashboard open.',
      promptEnable: 'Enable notifications',
      promptDismiss: 'No, thanks',
      healthIssues: 'Some order alerts failed to send in the last 7 days; check your channels.'
    },
    pt: {
      panelTitle: 'Notificações push',
      panelDescription: 'Avisos neste dispositivo a cada novo pedido.',
      supported: 'Receba um aviso instantâneo neste navegador sempre que sua loja receber um pedido.',
      enabled: 'Notificações ativadas neste dispositivo. Você receberá um aviso a cada novo pedido.',
      enable: 'Ativar notificações',
      disable: 'Desativar neste dispositivo',
      working: 'Configurando…',
      blocked: 'As notificações estão bloqueadas para este site. Habilite-as nas configurações do navegador e tente novamente.',
      unavailable: 'As notificações push ainda não estão disponíveis. Tente novamente mais tarde.',
      unsupported: 'Este navegador não suporta notificações push.',
      enabledToast: 'Notificações ativadas. Você será avisado a cada pedido.',
      disabledToast: 'Notificações desativadas neste dispositivo.',
      errorToast: 'Não foi possível configurar as notificações. Tente novamente.',
      deniedToast: 'Você bloqueou as notificações deste site. Habilite-as no navegador para receber avisos de pedidos.',
      dismissedToast: 'Você pode ativar as notificações depois em Configurações.',
      boundElsewhere: 'Este navegador já segue outra conta. Desative as notificações nessa conta primeiro.',
      needsRegistration: 'Reative as notificações para continuar recebendo avisos de pedidos.',
      promptTitle: 'Quer ser avisado a cada novo pedido?',
      promptBody: 'Ative as notificações e saiba na hora quando chegar um pedido, mesmo sem o painel aberto.',
      promptEnable: 'Ativar notificações',
      promptDismiss: 'Não, obrigado',
      healthIssues: 'Alguns avisos de pedidos falharam nos últimos 7 dias; verifique seus canais.'
    }
  };

  function language() {
    const lang = String(document.documentElement.lang || '').toLowerCase();
    if (lang.startsWith('en')) return 'en';
    if (lang.startsWith('pt')) return 'pt';
    return 'es';
  }

  function copy(key) {
    return COPY[language()][key] || COPY.es[key] || '';
  }

  function browserSupportsPush() {
    return 'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window &&
      typeof window.firebase === 'object';
  }

  function messagingSdkReady() {
    return typeof window.firebase?.messaging === 'function';
  }

  function pushSupported() {
    return browserSupportsPush() && messagingSdkReady();
  }

  function vapidKey() {
    const descriptor = window.__MINITIEND_FIREBASE_CLIENT__;
    return typeof descriptor?.pushVapidKey === 'string' ? descriptor.pushVapidKey : '';
  }

  function flag(name) {
    try { return localStorage.getItem(name) === '1'; } catch { return false; }
  }

  // True while a recent orders-prompt dismissal is still within its TTL.
  function ordersPromptDismissed() {
    try {
      const raw = localStorage.getItem(PROMPT_DISMISS_KEY);
      if (!raw) return false;
      // Legacy permanent '1' flags migrate to a timestamped dismissal so the
      // prompt can come back under the 30-day policy instead of never.
      if (raw === '1') {
        localStorage.setItem(PROMPT_DISMISS_KEY, String(Date.now()));
        return true;
      }
      const dismissedAt = Number(raw);
      if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
      return (Date.now() - dismissedAt) < PROMPT_DISMISS_TTL_MS;
    } catch {
      return false;
    }
  }

  function setFlag(name, value) {
    try {
      if (value) localStorage.setItem(name, '1');
      else localStorage.removeItem(name);
    } catch { /* Private mode: state simply does not persist. */ }
  }

  function state() {
    // The messaging SDK itself is lazy: until it loads, a capable browser with
    // a VAPID key still shows the toggle; enable() awaits the SDK first.
    if (!browserSupportsPush() || !vapidKeyConfigured()) return 'unavailable';
    if (flag(OPT_OUT_KEY)) return 'optedout';
    const permission = Notification.permission;
    if (permission === 'denied') return 'blocked';
    if (permission === 'granted') return flag(REGISTERED_KEY) ? 'active' : 'needsregistration';
    return 'default';
  }

  function vapidKeyConfigured() {
    return Boolean(vapidKey());
  }

  async function waitForServiceWorker(timeoutMs = 10_000) {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) return existing;
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      await new Promise(resolve => setTimeout(resolve, 400));
      const registration = await navigator.serviceWorker.getRegistration('/');
      if (registration) return registration;
    }
    return null;
  }

  async function acquireToken(registration) {
    const messaging = window.firebase.messaging();
    const token = await messaging.getToken({
      vapidKey: vapidKey(),
      serviceWorkerRegistration: registration
    });
    if (!token) throw new Error('empty-token');
    return { messaging, token };
  }

  // Returns true when the toggle ended in the enabled state.
  async function enable() {
    if (!browserSupportsPush() || !vapidKeyConfigured()) {
      showToast(copy('unavailable'), 'warning');
      refreshPushUi();
      return false;
    }
    try { await ensureMessagingCompat(); }
    catch (error) {
      console.warn('[push] messaging SDK failed to load:', error?.message);
      showToast(copy('errorToast'), 'error');
      refreshPushUi();
      return false;
    }
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') {
      // Denial and dismissal must both be visible at the moment they happen —
      // before, the prompt vanished with no feedback (2026-11 state audit).
      showToast(copy(Notification.permission === 'denied' ? 'deniedToast' : 'dismissedToast'),
        Notification.permission === 'denied' ? 'warning' : 'info');
      refreshPushUi();
      return false;
    }
    const registration = await waitForServiceWorker();
    if (!registration) throw new Error('no-service-worker');
    const { messaging, token } = await acquireToken(registration);
    try {
      await window.StoreApi.authenticatedRequest('/api/push/subscribe', {
        body: { token }
      });
    } catch (subscribeError) {
      if (subscribeError?.code === 'push_token_bound_elsewhere') {
        // The meaningful server explanation used to collapse into the
        // generic error toast (2026-11 state audit).
        showToast(copy('boundElsewhere'), 'error');
        refreshPushUi();
        return false;
      }
      throw subscribeError;
    }
    setFlag(REGISTERED_KEY, true);
    setFlag(OPT_OUT_KEY, false);
    listenForeground(messaging);
    showToast(copy('enabledToast'), 'success');
    refreshPushUi();
    return true;
  }

  async function disable() {
    try {
      // Best effort: fetch the SDK so the old token can be revoked; a failed
      // load degrades to flag-only opt-out.
      if (browserSupportsPush() && Notification.permission === 'granted') {
        await ensureMessagingCompat().catch(() => {});
      }
      const registration = await navigator.serviceWorker.getRegistration('/');
      const messaging = registration && pushSupported() ? window.firebase.messaging() : null;
      let token = null;
      if (messaging && Notification.permission === 'granted') {
        try { ({ token } = await acquireToken(registration)); } catch { token = null; }
      }
      if (token) {
        await window.StoreApi.authenticatedRequest('/api/push/unsubscribe', {
          body: { token }
        });
      }
      if (messaging) await messaging.deleteToken();
    } catch (error) {
      console.warn('[push] disable failed:', error?.message);
    }
    setFlag(REGISTERED_KEY, false);
    setFlag(OPT_OUT_KEY, true);
    showToast(copy('disabledToast'), 'info');
    refreshPushUi();
  }

  // The "active" state is a client-local flag; the server may have pruned the
  // token (stale after browser/FCM rotation) — see api/lib/push.js. On boot,
  // silently re-register the current token so the flag stops lying. If the
  // re-registration is rejected (e.g. bound to another account) the flag is
  // dropped and the settings panel offers to re-enable. (2026-11 state audit.)
  let reconcileInFlight = false;
  async function reconcileRegistration() {
    if (reconcileInFlight) return;
    reconcileInFlight = true;
    try {
      const registration = await waitForServiceWorker(5000);
      if (!registration) return;
      const { token } = await acquireToken(registration);
      await window.StoreApi.authenticatedRequest('/api/push/subscribe', {
        body: { token }
      });
    } catch (error) {
      if (error?.status && error.status >= 400 && error.status < 500) {
        // Definitively rejected (token invalid, bound elsewhere, auth): the
        // registration no longer exists server-side. Transient network errors
        // keep the flag — the next boot retries.
        setFlag(REGISTERED_KEY, false);
        refreshPushUi();
      }
    } finally {
      reconcileInFlight = false;
    }
  }

  let foregroundListening = false;
  function listenForeground(messaging) {
    if (foregroundListening || !messaging) return;
    foregroundListening = true;
    messaging.onMessage((payload) => {
      const notification = payload?.notification;
      if (!notification) return;
      showToast(`${notification.title || ''}${notification.body ? ` — ${notification.body}` : ''}`.trim() || copy('promptTitle'), 'info');
    });
  }

  function showToast(message, type) {
    if (typeof window.showNotification === 'function') window.showNotification(message, type);
  }

  function escapeDashboardText(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function ensureSettingsPanel() {
    const form = document.getElementById('store-form');
    if (!form || document.getElementById(SETTINGS_PANEL_ID)) return;

    // dashboard-business.js groups form fields into panels; wait for that pass
    // so the push panel lands next to Integrations instead of raw in the form.
    if (form.dataset.panelsReady !== 'true') {
      const observer = new MutationObserver(() => {
        if (form.dataset.panelsReady === 'true') {
          observer.disconnect();
          ensureSettingsPanel();
        }
      });
      observer.observe(form, { attributes: true, attributeFilter: ['data-panels-ready'], childList: true, subtree: true });
      return;
    }

    const panel = document.createElement('details');
    panel.className = 'settings-panel';
    panel.id = SETTINGS_PANEL_ID;
    panel.dataset.settingsPanel = 'notifications';
    panel.innerHTML = `
      <summary>
        <span>
          <strong>${escapeDashboardText(copy('panelTitle'))}</strong>
          <small>${escapeDashboardText(copy('panelDescription'))}</small>
        </span>
        <i class="fas fa-chevron-down" aria-hidden="true"></i>
      </summary>
      <div class="settings-panel-body">
        <p class="push-notifications-help">${escapeDashboardText(copy('supported'))}</p>
        <p class="push-notifications-status" id="push-status-text" role="status"></p>
        <button type="button" class="btn btn-primary" id="push-toggle-btn"></button>
        <p class="push-notifications-status" id="notification-health-text" hidden role="status"></p>
      </div>
    `;

    const integrations = document.getElementById('settings-panel-integrations');
    if (integrations?.parentNode === form) integrations.insertAdjacentElement('afterend', panel);
    else {
      const saveBar = document.getElementById('settings-save-bar');
      if (saveBar?.parentNode === form) saveBar.insertAdjacentElement('beforebegin', panel);
      else form.appendChild(panel);
    }

    panel.querySelector('#push-toggle-btn').addEventListener('click', onToggleClick);
    refreshPushUi();
    loadNotificationHealth();
  }

  // Owner-facing channel honesty (2026-11 audit): notification_failures was
  // write-only. When this owner's own sends failed in the last 7 days, say so
  // in the same panel that manages the channels — once per dashboard load.
  let notificationHealthLoaded = false;
  async function loadNotificationHealth() {
    if (notificationHealthLoaded) return;
    notificationHealthLoaded = true;
    try {
      const response = await window.StoreApi.get('/api/notifications/health');
      const health = response?.health;
      const line = document.getElementById('notification-health-text');
      if (!line || !health || !health.total) return;
      const breakdown = Object.entries(health.byType || {})
        .sort(([, a], [, b]) => b - a)
        .map(([type, count]) => `${type}: ${count}`)
        .join(' · ');
      line.textContent = `${copy('healthIssues')}${breakdown ? ` (${breakdown})` : ''}`;
      line.hidden = false;
    } catch {
      // Silent: the indicator is advisory, never blocking.
    }
  }

  let toggleInFlight = false;
  async function onToggleClick() {
    if (toggleInFlight) return;
    toggleInFlight = true;
    const button = document.getElementById('push-toggle-btn');
    if (button) { button.disabled = true; button.textContent = copy('working'); }
    try {
      if (state() === 'active') await disable();
      else await enable();
    } catch (error) {
      console.warn('[push] toggle failed:', error?.message);
      showToast(copy('errorToast'), 'error');
    } finally {
      toggleInFlight = false;
      refreshPushUi();
    }
  }

  function ensureOrdersPrompt() {
    const section = document.getElementById('orders-section');
    if (!section || document.getElementById(ORDERS_PROMPT_ID)) return;

    const prompt = document.createElement('div');
    prompt.id = ORDERS_PROMPT_ID;
    prompt.className = 'push-orders-prompt';
    prompt.hidden = true;
    prompt.setAttribute('role', 'region');
    prompt.setAttribute('aria-label', copy('promptTitle'));
    prompt.innerHTML = `
      <div class="push-orders-prompt-icon" aria-hidden="true"><i class="fas fa-bell"></i></div>
      <div class="push-orders-prompt-copy">
        <strong>${escapeDashboardText(copy('promptTitle'))}</strong>
        <p>${escapeDashboardText(copy('promptBody'))}</p>
      </div>
      <div class="push-orders-prompt-actions">
        <button type="button" class="btn btn-primary btn-sm" id="push-prompt-enable">${escapeDashboardText(copy('promptEnable'))}</button>
        <button type="button" class="btn btn-outline btn-sm" id="push-prompt-dismiss">${escapeDashboardText(copy('promptDismiss'))}</button>
      </div>
    `;

    const header = section.querySelector('.section-header');
    if (header?.parentNode === section) header.insertAdjacentElement('afterend', prompt);
    else section.prepend(prompt);

    prompt.querySelector('#push-prompt-enable').addEventListener('click', async (event) => {
      event.currentTarget.disabled = true;
      // Same contract as the settings toggle: a failed enable shows the push
      // error toast instead of surfacing as a generic unhandled rejection.
      try { await enable(); }
      catch (error) {
        console.warn('[push] prompt enable failed:', error?.message);
        showToast(copy('errorToast'), 'error');
      }
      finally { refreshPushUi(); }
    });
    prompt.querySelector('#push-prompt-dismiss').addEventListener('click', () => {
      // Dismissal is temporary (~30 days); the Settings opt-out stays permanent.
      try { localStorage.setItem(PROMPT_DISMISS_KEY, String(Date.now())); } catch { /* Private mode: state does not persist. */ }
      refreshPushUi();
    });
  }

  function refreshPushUi() {
    const current = state();

    const statusText = document.getElementById('push-status-text');
    const button = document.getElementById('push-toggle-btn');
    if (statusText && button) {
      const copyByState = {
        unavailable: copy('unavailable'),
        unsupported: copy('unsupported'),
        blocked: copy('blocked'),
        active: copy('enabled'),
        needsregistration: copy('needsRegistration')
      };
      statusText.textContent = copyByState[current] || '';
      button.hidden = current === 'unavailable' || current === 'unsupported' || current === 'blocked';
      if (!button.hidden) {
        const disableMode = current === 'active';
        button.textContent = disableMode ? copy('disable') : copy('enable');
        button.className = disableMode ? 'btn btn-outline' : 'btn btn-primary';
      }
    }

    const prompt = document.getElementById(ORDERS_PROMPT_ID);
    if (prompt) {
      const shouldPrompt = (current === 'default' || current === 'needsregistration') &&
        !ordersPromptDismissed() &&
        !flag(OPT_OUT_KEY);
      prompt.hidden = !shouldPrompt;
    }
  }

  function init() {
    try {
      ensureOrdersPrompt();
      ensureSettingsPanel();
    } catch (error) {
      console.warn('[push] init failed:', error?.message);
      return;
    }
    if (browserSupportsPush() && Notification.permission === 'granted') {
      // Returning users with permission already granted still need foreground
      // toasts; this is the one boot path that pulls the messaging SDK.
      ensureMessagingCompat()
        .then((firebase) => {
          try { listenForeground(firebase.messaging()); } catch { /* SW not ready; enable() re-arms. */ }
          if (flag(REGISTERED_KEY)) reconcileRegistration();
        })
        .catch(() => { /* Offline or blocked CDN: enable() retries on demand. */ });
    }
    window.addEventListener('languageChanged', () => {
      try { refreshPushUi(); } catch { /* Copy refresh is cosmetic. */ }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.PushNotifications = { enable, disable, refreshPushUi, state };
})();
