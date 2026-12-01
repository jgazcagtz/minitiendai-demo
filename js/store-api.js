(function (root) {
  'use strict';

  async function authenticatedRequest(path, options) {
    const user = root.currentUser || root.firebase?.auth?.().currentUser;
    if (!user || typeof user.getIdToken !== 'function') {
      throw new Error('Debes iniciar sesión para continuar.');
    }
    const token = await user.getIdToken();
    const method = String(options?.method || 'POST').toUpperCase();
    const requestOptions = {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${token}`
      }
    };
    if (method !== 'GET' && method !== 'HEAD') {
      requestOptions.body = JSON.stringify(options?.body || {});
    }
    const response = await fetch(path, requestOptions);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      const error = new Error(
        data?.error?.message || 'No se pudo completar la solicitud. Actualiza la página e intenta de nuevo.'
      );
      error.code = data?.error?.code || 'request_failed';
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function createStore(payload) {
    const intent = root.MiniTiendGrowth?.getContext?.();
    const acquisition = root.hasAnalyticsConsent?.() && intent?.topic
      ? { consented: true, topic: intent.topic, locale: intent.locale, templateId: intent.templateId, method: intent.method }
      : undefined;
    root.MiniTiendGrowth?.record('store_creation_started', { method: payload.source, topic: intent?.topic, locale: payload.store?.defaultLocale });
    let result;
    try {
      result = await authenticatedRequest('/api/stores/create', {
        body: {
          ...payload,
          acquisition,
          idempotencyKey: payload.idempotencyKey || crypto.randomUUID()
        }
      });
    } catch (error) {
      // Funnel honesty: without this counterpart the funnel is invisible
      // between store_creation_started and store_created — limit rejections
      // and server failures silently vanished from analytics.
      root.MiniTiendGrowth?.record('store_creation_failed', {
        method: payload.source,
        code: String(error?.code || 'unknown').slice(0, 60),
        status: Number(error?.status) || 0
      });
      throw error;
    }
    root.MiniTiendGrowth?.record('store_created', {
      store_id: result.storeId, method: payload.source, topic: intent?.topic,
      template_id: intent?.templateId, locale: payload.store?.defaultLocale, store_type: result.storeType
    });
    return result;
  }

  function get(path) {
    return authenticatedRequest(path, { method: 'GET' });
  }

  function remove(path, body = {}) {
    return authenticatedRequest(path, { method: 'DELETE', body });
  }

  // Confirms (or resets) the merchant's review of AI-suggested commercial
  // facts. The server re-verifies that every product has a real price before
  // allowing publication of an AI-generated store.
  function confirmStoreFacts(storeId, action = 'confirm') {
    return authenticatedRequest('/api/stores/review', { body: { storeId, action } });
  }

  root.StoreApi = Object.freeze({ authenticatedRequest, confirmStoreFacts, createStore, get, remove });
})(window);
