(function () {
  if (!('serviceWorker' in navigator)) return;
  var host = location.hostname;
  var isLocal = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local');
  var isFile = location.protocol === 'file:';
  if (isFile) return;

  var updateCopy = {
    es: {
      available: 'Hay una nueva versión disponible.',
      action: 'Actualizar ahora',
      fallback: 'Hay una nueva versión disponible. Se aplicará al cerrar y volver a abrir la app.'
    },
    en: {
      available: 'A new version is available.',
      action: 'Update now',
      fallback: 'A new version is available. It will be applied after you close and reopen the app.'
    },
    pt: {
      available: 'Uma nova versão está disponível.',
      action: 'Atualizar agora',
      fallback: 'Uma nova versão está disponível. Ela será aplicada depois que você fechar e reabrir o app.'
    }
  };

  function resolveUpdateCopy(language) {
    var normalized = String(language || '').toLowerCase();
    if (normalized.indexOf('en') === 0) return updateCopy.en;
    if (normalized.indexOf('pt') === 0) return updateCopy.pt;
    return updateCopy.es;
  }

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').then(function (reg) {
      if (window.__DEBUG__) console.log('[sw] registered', reg.scope);
      if (reg.waiting) announceWaitingUpdate(reg);
      reg.addEventListener('updatefound', function () {
        var worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', function () {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            announceWaitingUpdate(reg);
          }
        });
      });
      scheduleCacheWarm();
    }).catch(function (err) {
      if (window.__DEBUG__ || isLocal) console.warn('[sw] register failed', err);
    });
  });

  // The install-time precache is the offline shell only (~290 KB). The
  // dashboard/store suites (~2.5 MB) are warmed by the worker on idle after
  // first paint (audit W1-1): never on the landing critical path, and the
  // worker's once-per-era marker keeps repeat visits from refetching it.
  function scheduleCacheWarm() {
    if (window.__mtaCacheWarmScheduled) return;
    window.__mtaCacheWarmScheduled = true;
    var postWarm = function () {
      try {
        var controller = navigator.serviceWorker.controller;
        if (controller) controller.postMessage({ type: 'WARM_CACHE' });
      } catch (_) { /* the shell stays network-first; warming is optional */ }
    };
    if (navigator.serviceWorker.controller) {
      requestIdleOrTimeout(postWarm);
      return;
    }
    // First visit: the worker claims the page during activation, so warm as
    // soon as it takes control.
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      requestIdleOrTimeout(postWarm);
    }, { once: true });
  }

  function requestIdleOrTimeout(callback) {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(callback, { timeout: 4000 });
    } else if (typeof window.setTimeout === 'function') {
      window.setTimeout(callback, 2000);
    } else {
      callback();
    }
  }

  function announceWaitingUpdate(registration) {
    var copy = resolveUpdateCopy(document.documentElement.lang);
    window.applyPendingServiceWorkerUpdate = function () {
      var waiting = registration.waiting;
      if (!waiting) return false;
      window.__swUpdateAccepted = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return true;
    };
    window.dispatchEvent(new CustomEvent('minitiendai:sw-update-ready', {
      detail: { apply: window.applyPendingServiceWorkerUpdate }
    }));
    if (typeof window.toast === 'function') {
      window.toast(copy.available, {
        type: 'info',
        duration: 10 * 60 * 1000,
        action: {
          label: copy.action,
          onClick: window.applyPendingServiceWorkerUpdate
        }
      });
    } else if (typeof window.showNotification === 'function') {
      window.showNotification(copy.fallback, 'info');
    }
  }

  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!window.__swUpdateAccepted || window.__swReloaded) return;
    window.__swReloaded = true;
    window.location.reload();
  });
})();
