// Telegram one-click bind (2026-11 growth sprint).
// The manual numeric Chat ID flow binds 2/238 stores; this module renders a
// t.me/<bot>?start=<token> deep link issued by /api/telegram-bind-start next
// to the existing Telegram settings. The merchant opens the link, presses
// Start, and the bot webhook (api/telegram-webhook.js) writes
// stores.telegramChatId server-side. The browser keeps NO write path to
// telegramChatId; the manual Chat ID field below stays as fallback.
(function initializeTelegramDeepLink(root) {
  'use strict';

  var COPY = Object.freeze({
    es: Object.freeze({
      button: 'Vincular con un clic (abre Telegram)',
      busy: 'Creando enlace…',
      linkCta: 'Abrir Telegram y vincular',
      note: 'Abre el enlace y pulsa Iniciar. El Chat ID se guarda automáticamente al recibirlo el bot; este enlace expira en 15 minutos.',
      error: 'No se pudo crear el enlace de Telegram. Usa el Chat ID manual abajo.'
    }),
    en: Object.freeze({
      button: 'One-tap bind (opens Telegram)',
      busy: 'Creating link…',
      linkCta: 'Open Telegram and bind',
      note: 'Open the link and press Start. The Chat ID is saved automatically once the bot receives it; this link expires in 15 minutes.',
      error: 'Could not create the Telegram link. Use the manual Chat ID below.'
    }),
    pt: Object.freeze({
      button: 'Vincular com um toque (abre o Telegram)',
      busy: 'Criando link…',
      linkCta: 'Abrir o Telegram e vincular',
      note: 'Abra o link e toque em Iniciar. O Chat ID é salvo automaticamente quando o bot o recebe; este link expira em 15 minutos.',
      error: 'Não foi possível criar o link do Telegram. Use o Chat ID manual abaixo.'
    })
  });

  function pack() {
    var locale = String(root.I18N?.getLocale?.() || document.documentElement?.lang || 'es').toLowerCase();
    if (locale.startsWith('pt')) return COPY.pt;
    if (locale.startsWith('en')) return COPY.en;
    return COPY.es;
  }

  function currentStore() {
    return root.currentStore || null;
  }

  function renderBusy(mount, text) {
    mount.innerHTML = '<p style="margin:0; font-size:0.9rem; color:var(--text-secondary, #64748b);">' + text + '</p>';
  }

  function renderLink(mount, link, copy) {
    mount.innerHTML = '';
    var anchor = document.createElement('a');
    anchor.className = 'btn btn-primary';
    anchor.href = link;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.marginRight = '10px';
    anchor.innerHTML = '<i class="fab fa-telegram" aria-hidden="true"></i> ' + copy.linkCta;
    var note = document.createElement('small');
    note.style.display = 'block';
    note.style.marginTop = '8px';
    note.textContent = copy.note;
    mount.appendChild(anchor);
    mount.appendChild(note);
  }

  function renderError(mount, copy) {
    mount.innerHTML = '<p style="margin:0; font-size:0.9rem; color:#b91c1c;">' + copy.error + '</p>';
  }

  async function issueLink(mount, copy) {
    var store = currentStore();
    if (!store || !store.id) {
      renderError(mount, copy);
      return;
    }
    renderBusy(mount, copy.busy);
    try {
      var result = await root.StoreApi?.authenticatedRequest?.('/api/telegram-bind-start', {
        body: { storeId: store.id }
      });
      if (!result || result.status !== 'issued' || typeof result.link !== 'string') {
        throw new Error('invalid bind-start response');
      }
      renderLink(mount, result.link, copy);
    } catch (error) {
      console.warn('[telegram-deeplink]', error?.message || error);
      renderError(mount, copy);
    }
  }

  function mount() {
    var input = document.getElementById('store-telegram-chat-id');
    if (!input || document.getElementById('telegram-deeplink-mount')) return;
    var host = input.closest('.form-group') || input.parentElement;
    if (!host || !host.parentElement) return;

    var group = document.createElement('div');
    group.className = 'form-group';
    var mountPoint = document.createElement('div');
    mountPoint.id = 'telegram-deeplink-mount';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline';
    button.style.margin = '10px 10px 10px 0';
    button.innerHTML = '<i class="fab fa-telegram" aria-hidden="true"></i> ' + pack().button;
    button.addEventListener('click', function () {
      button.disabled = true;
      void issueLink(mountPoint, pack()).finally(function () {
        button.disabled = false;
      });
    });
    group.appendChild(button);
    group.appendChild(mountPoint);
    host.parentElement.insertBefore(group, host.nextSibling);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})(typeof window !== 'undefined' ? window : globalThis);
