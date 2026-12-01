// MiniTiendAI — Dashboard Support Module
// Depends on globals: currentUser
// Depends on functions: showNotification

let userSupportMessages = [];
let supportMessagesListener = null;

function showSupportModal(subject = '', prefillMessage = '') {
  let modal = document.getElementById('support-modal');
  if (!modal) {
    modal = createSupportModal();
  }

  if (typeof window.openModal === 'function') {
    window.openModal(modal, { initialFocus: '#support-email' });
  } else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.removeAttribute('inert');
    modal.setAttribute('aria-hidden', 'false');
  }

  if (subject) {
    const subjectSelect = document.getElementById('support-subject');
    if (subjectSelect) subjectSelect.value = subject;
  }

  if (prefillMessage) {
    const messageField = document.getElementById('support-message');
    if (messageField) messageField.value = prefillMessage;
  }

  if (currentUser && currentUser.email) {
    const emailField = document.getElementById('support-email');
    if (emailField) emailField.value = currentUser.email;
  }
}

function createSupportModal() {
  const modal = document.createElement('div');
  modal.id = 'support-modal';
  modal.className = 'modal hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('aria-labelledby', 'support-modal-title');
  modal.setAttribute('inert', '');
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 500px;">
      <button type="button" class="close-modal" data-support-close aria-label="Cerrar soporte">&times;</button>
      <div style="text-align: center; margin-bottom: 20px;">
        <div style="width: 60px; height: 60px; background: var(--primary-gradient); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 15px;">
          <i class="fas fa-headset" style="font-size: 1.5rem; color: white;"></i>
        </div>
        <h2 id="support-modal-title" style="margin: 0 0 8px 0;">Contactar Soporte</h2>
        <p style="color: var(--text-secondary); margin: 0;">Estamos aquí para ayudarte</p>
      </div>

      <form id="support-form">
        <div class="form-group">
          <label for="support-email"><i class="fas fa-envelope"></i> Tu Email</label>
          <input type="email" id="support-email" placeholder="tu@email.com" required>
        </div>
        <div class="form-group">
          <label for="support-subject"><i class="fas fa-tag"></i> Asunto</label>
          <select id="support-subject" required>
            <option value="">Selecciona un tema</option>
            <option value="upgrade">Quiero hacer upgrade / Plan Premium</option>
            <option value="domain">Dominio personalizado</option>
            <option value="technical">Problema técnico</option>
            <option value="payments">Pagos y facturación</option>
            <option value="features">Pregunta sobre funcionalidades</option>
            <option value="privacy">Privacidad y derechos sobre mis datos</option>
            <option value="other">Otro</option>
          </select>
        </div>
        <div class="form-group">
          <label for="support-message"><i class="fas fa-comment-alt"></i> Mensaje</label>
          <textarea id="support-message" rows="4" maxlength="3000" placeholder="Describe cómo podemos ayudarte..." required style="resize: vertical;"></textarea>
        </div>
        <button type="submit" class="btn btn-primary" style="width: 100%;">
          <i class="fas fa-paper-plane"></i> Enviar Mensaje
        </button>
      </form>

      <p style="text-align: center; margin-top: 16px; font-size: 0.85rem; color: var(--text-secondary);">
        <i class="fas fa-clock"></i> Responderemos en menos de 24 horas
      </p>
    </div>
  `;

  document.body.appendChild(modal);

  modal.querySelector('[data-support-close]')?.addEventListener('click', closeSupportModal);
  modal.querySelector('#support-form')?.addEventListener('submit', submitSupportMessage);

  modal.addEventListener('click', function (e) {
    if (e.target === modal) {
      closeSupportModal();
    }
  });

  return modal;
}

function closeSupportModal() {
  const modal = document.getElementById('support-modal');
  if (modal) {
    if (typeof window.closeModal === 'function') window.closeModal(modal);
    else {
      modal.classList.remove('show');
      modal.classList.add('hidden');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('inert', '');
    }
  }
}

async function submitSupportMessage(event) {
  event.preventDefault();

  if (!currentUser || !currentUser.uid) {
    showNotification('Debes iniciar sesión para enviar un mensaje de soporte.', 'error');
    return;
  }

  const email = document.getElementById('support-email').value;
  const subject = document.getElementById('support-subject').value;
  const message = document.getElementById('support-message').value;

  if (!email || !subject || !message) {
    showNotification('Por favor completa todos los campos', 'error');
    return;
  }

  try {
    await window.StoreApi.authenticatedRequest('/api/support', {
      body: {
        email,
        subject,
        message,
        // Lets the API answer validation errors in the merchant's language.
        language: String(window.I18N?.currentLanguage || document.documentElement.lang || 'es').slice(0, 2)
      }
    });

    showNotification('¡Mensaje enviado! Te responderemos pronto.', 'success');

    document.getElementById('support-form').reset();
    closeSupportModal();

    loadUserSupportMessages();

  } catch (error) {
    console.error('Error sending support message:', error);
    if (error.code === 'permission-denied') {
      showNotification('Error de permisos. Verifica que estés conectado.', 'error');
    } else {
      showNotification('Error al enviar mensaje. Inténtalo de nuevo.', 'error');
    }
  }
}

async function loadUserSupportMessages() {
  if (!currentUser || !currentUser.uid) {
    renderUserSupportMessages();
    return;
  }

  if (supportMessagesListener) {
    supportMessagesListener();
    supportMessagesListener = null;
  }

  try {
    supportMessagesListener = firebase.firestore()
      .collection('support_messages')
      .where('userId', '==', currentUser.uid)
      .orderBy('createdAt', 'desc')
      .onSnapshot((snapshot) => {
        userSupportMessages = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));

        renderUserSupportMessages();
        updateSupportRepliesBadge();
      }, (error) => {
        console.error('Error in support messages listener:', error);
        if (error.code === 'failed-precondition' ||
          (error.message && error.message.includes('index'))) {
          console.warn('Firestore composite index required for support_messages (userId ASC, createdAt DESC)');
        }
        loadUserSupportMessagesFallback();
      });

  } catch (error) {
    console.error('Error setting up support messages listener:', error);
    loadUserSupportMessagesFallback();
  }
}

async function loadUserSupportMessagesFallback() {
  try {
    const messagesSnapshot = await firebase.firestore()
      .collection('support_messages')
      .where('userId', '==', currentUser.uid)
      .orderBy('createdAt', 'desc')
      .get();

    userSupportMessages = messagesSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    renderUserSupportMessages();
    updateSupportRepliesBadge();
  } catch (error) {
    console.error('Error loading user support messages:', error);
    renderUserSupportMessages();
  }
}

function updateSupportRepliesBadge() {
  const repliedCount = userSupportMessages.filter(m => m.status === 'replied' && !m.userRead).length;
  const badge = document.getElementById('support-replies-badge');
  if (badge) {
    if (repliedCount > 0) {
      badge.style.display = 'inline-block';
      badge.textContent = repliedCount;
    } else {
      badge.style.display = 'none';
    }
  }
}

function getUserSubjectLabel(subject) {
  const labels = {
    'upgrade': 'Upgrade / Premium',
    'domain': 'Dominio',
    'technical': 'Problema Técnico',
    'payments': 'Pagos',
    'features': 'Funcionalidades',
    'privacy': 'Privacidad y datos',
    'other': 'Otro'
  };
  return labels[subject] || 'Otro';
}

function getUserStatusBadge(status) {
  const badges = {
    'new': '<span style="background: var(--accent-amber); color: var(--text-primary); padding: 4px 10px; border-radius: 20px; font-size: 0.75rem; font-weight: 600;">Enviado</span>',
    'read': '<span style="background: var(--info-color); color: white; padding: 4px 10px; border-radius: 20px; font-size: 0.75rem; font-weight: 600;">En revisión</span>',
    'replied': '<span style="background: var(--success-color); color: white; padding: 4px 10px; border-radius: 20px; font-size: 0.75rem; font-weight: 600;">¡Respondido!</span>',
    'closed': '<span style="background: #6b7280; color: white; padding: 4px 10px; border-radius: 20px; font-size: 0.75rem; font-weight: 600;">Cerrado</span>',
    'unknown': '<span style="background: #6b7280; color: white; padding: 4px 10px; border-radius: 20px; font-size: 0.75rem; font-weight: 600;">Estado desconocido</span>'
  };
  return badges[status] || badges.unknown;
}

function renderUserSupportMessages() {
  const container = document.getElementById('user-support-messages-list');
  if (!container) return;

  if (userSupportMessages.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: var(--space-10); color: var(--text-secondary);">
        <i class="fas fa-inbox" style="font-size: 3rem; margin-bottom: var(--space-4); opacity: 0.3;"></i>
        <h3 style="margin: 0 0 var(--space-2) 0; color: var(--text-light);">No tienes mensajes aún</h3>
        <p style="margin: 0 0 var(--space-5) 0;">Envía un mensaje si necesitas ayuda con tu tienda.</p>
        <button class="btn btn-primary" data-action="showSupportModal">
          <i class="fas fa-plus"></i> Nuevo Mensaje
        </button>
      </div>
    `;
    return;
  }

  container.innerHTML = userSupportMessages.map(msg => {
    const createdAt = msg.createdAt ? (msg.createdAt.toDate ? msg.createdAt.toDate() : new Date(msg.createdAt)) : new Date();
    const hasReply = msg.replies && msg.replies.length > 0;
    const isNew = msg.status === 'replied' && !msg.userRead;

    return `
      <div class="support-ticket-card" data-action="viewUserSupportTicket" data-arg1="${escapeHtml(msg.id)}" style="
        padding: var(--space-4);
        border: 1px solid ${isNew ? 'var(--success-color)' : 'var(--border-color)'};
        border-radius: var(--radius);
        margin-bottom: var(--space-3);
        cursor: pointer;
        transition: all 0.2s ease;
        background: ${isNew ? 'var(--state-success-surface)' : 'var(--bg-surface)'};
      ">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: var(--space-3);">
          <div>
            <span style="font-weight: 600; color: var(--text-primary);">${getUserSubjectLabel(msg.subject)}</span>
            ${isNew ? '<span style="margin-left: 8px; background: var(--primary-color); color: white; padding: 2px 8px; border-radius: 10px; font-size: 0.7rem;">NUEVO</span>' : ''}
          </div>
          ${getUserStatusBadge(msg.status)}
        </div>
        <p style="margin: 0 0 var(--space-3) 0; color: var(--text-light); font-size: var(--text-sm); line-height: 1.4;">
          ${escapeHtml(msg.message && msg.message.length > 100 ? msg.message.substring(0, 100) + '...' : (msg.message || 'Sin mensaje'))}
        </p>
        <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.8rem; color: var(--text-secondary);">
          <span><i class="fas fa-clock"></i> ${createdAt.toLocaleDateString('es-ES')} ${createdAt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</span>
          ${hasReply ? `<span style="color: var(--success-color);"><i class="fas fa-reply"></i> ${msg.replies.length} respuesta${msg.replies.length > 1 ? 's' : ''}</span>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function viewUserSupportTicket(ticketId) {
  const ticket = userSupportMessages.find(t => t.id === ticketId);
  if (!ticket) return;

  const createdAt = ticket.createdAt ? (ticket.createdAt.toDate ? ticket.createdAt.toDate() : new Date(ticket.createdAt)) : new Date();

  if (ticket.status === 'replied' && !ticket.userRead) {
    markTicketAsRead(ticketId);
  }

  let repliesHtml = '';
  if (ticket.replies && ticket.replies.length > 0) {
    repliesHtml = ticket.replies.map(reply => {
      const replyDate = reply.sentAt ? (reply.sentAt.toDate ? reply.sentAt.toDate() : new Date(reply.sentAt)) : new Date();
      return `
        <div style="background: var(--state-success-surface); border-left: 4px solid var(--success-color); padding: var(--space-4); border-radius: 0 var(--radius-sm) var(--radius-sm) 0; margin-bottom: var(--space-3);">
          <div style="display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2);">
            <div style="width: 32px; height: 32px; background: var(--success-color); border-radius: 50%; display: flex; align-items: center; justify-content: center;">
              <i class="fas fa-headset" style="color: white; font-size: 0.8rem;"></i>
            </div>
            <div>
              <span style="font-weight: 600; color: var(--text-primary);">Equipo de Soporte</span>
              <span style="font-size: var(--text-xs); color: var(--text-secondary); margin-left: var(--space-2);">${replyDate.toLocaleDateString('es-ES')} ${replyDate.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>
          <p style="margin: 0; white-space: pre-wrap; color: var(--text-primary); line-height: var(--leading-normal);">${escapeHtml(reply.message)}</p>
        </div>
      `;
    }).join('');
  }

  const existingModal = document.getElementById('support-ticket-modal');
  if (existingModal) existingModal.remove();

  const modal = document.createElement('div');
  modal.className = 'modal show';
  modal.id = 'support-ticket-modal';
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 600px; max-height: 85vh; overflow-y: auto;">
      <span class="close-modal" data-action="closeUserSupportTicket">&times;</span>

      <div style="margin-bottom: var(--space-5);">
        <div style="display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4);">
          <div style="width: 50px; height: 50px; background: var(--primary-gradient); border-radius: 50%; display: flex; align-items: center; justify-content: center;">
            <i class="fas fa-ticket-alt" style="color: white; font-size: 1.2rem;"></i>
          </div>
          <div style="flex: 1;">
            <h2 style="margin: 0;">${getUserSubjectLabel(ticket.subject)}</h2>
            <p style="margin: 0; color: var(--text-secondary); font-size: var(--text-sm);">${createdAt.toLocaleDateString('es-ES')} ${createdAt.toLocaleTimeString('es-ES')}</p>
          </div>
          ${getUserStatusBadge(ticket.status)}
        </div>
      </div>

      <div style="background: var(--bg-body); border-left: 4px solid var(--primary-color); padding: var(--space-4); border-radius: 0 var(--radius-sm) var(--radius-sm) 0; margin-bottom: var(--space-5);">
        <div style="display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2);">
          <div style="width: 32px; height: 32px; background: var(--primary-color); border-radius: 50%; display: flex; align-items: center; justify-content: center;">
            <i class="fas fa-user" style="color: white; font-size: 0.8rem;"></i>
          </div>
          <span style="font-weight: 600; color: var(--text-primary);">Tú</span>
        </div>
        <p style="margin: 0; white-space: pre-wrap; color: var(--text-primary); line-height: var(--leading-normal);">${escapeHtml(ticket.message || 'Sin mensaje')}</p>
      </div>

      ${repliesHtml ? `
        <div style="margin-bottom: var(--space-5);">
          <h4 style="margin: 0 0 var(--space-3) 0; color: var(--text-light);"><i class="fas fa-comments"></i> Respuestas</h4>
          ${repliesHtml}
        </div>
      ` : `
        <div style="text-align: center; padding: var(--space-6); background: var(--bg-body); border-radius: var(--radius-sm); margin-bottom: var(--space-5);">
          <i class="fas fa-hourglass-half" style="font-size: 2rem; color: var(--accent-amber); margin-bottom: var(--space-3);"></i>
          <p style="margin: 0; color: var(--text-light);">Nuestro equipo está revisando tu mensaje. Te responderemos pronto.</p>
        </div>
      `}

      <div style="display: flex; gap: var(--space-3); justify-content: flex-end; border-top: 1px solid var(--border-color); padding-top: var(--space-4);">
        <button class="btn btn-outline" data-action="closeUserSupportTicket">
          <i class="fas fa-times"></i> Cerrar
        </button>
        <button class="btn btn-primary" data-action="closeUserSupportTicketAndOpenSupport">
          <i class="fas fa-plus"></i> Nuevo Mensaje
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.remove();
    }
  });
}

async function markTicketAsRead(ticketId) {
  try {
    const ticket = userSupportMessages.find(t => t.id === ticketId);
    if (ticket) {
      ticket.userRead = true;
    }
    if (ticketId && firebase.firestore) {
      await firebase.firestore()
        .collection('support_messages')
        .doc(ticketId)
        .update({ userRead: true })
        .catch(err => {
          console.warn('Could not persist ticket read state (may need rules update):', err.message);
        });
    }
    updateSupportRepliesBadge();
  } catch (error) {
    console.error('Error marking ticket as read:', error);
  }
}

const ACCOUNT_DELETION_REQUEST = [
  'Solicito la eliminación de mi cuenta y de los datos asociados.',
  'Entiendo que esta solicitud será revisada y que enviar este mensaje no elimina mi cuenta automáticamente.',
  'Por favor, confirmen el alcance, cualquier dato que deba conservarse y los siguientes pasos.'
].join(' ');

function setAccountDataStatus(message, type = '') {
  const status = document.getElementById('account-data-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', type === 'error');
  status.classList.toggle('is-success', type === 'success');
}

function getAccountDataUser() {
  return window.currentUser || currentUser || window.firebase?.auth?.().currentUser || null;
}

async function downloadMyAccountData() {
  const button = document.getElementById('download-account-data');
  const user = getAccountDataUser();
  if (!user || typeof user.getIdToken !== 'function') {
    setAccountDataStatus('Inicia sesión para descargar tus datos.', 'error');
    showNotification('Debes iniciar sesión para descargar tus datos.', 'error');
    return false;
  }

  const originalLabel = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Preparando descarga...';
  }
  setAccountDataStatus('Preparando una copia segura de tus datos...');

  try {
    const token = await user.getIdToken();
    const response = await fetch('/api/account/export', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`
      },
      cache: 'no-store',
      credentials: 'same-origin'
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok || !payload.export) {
      const error = new Error(payload?.error?.message || 'No se pudo preparar la descarga.');
      error.code = payload?.error?.code || 'account_export_failed';
      throw error;
    }

    const filename = typeof payload.filename === 'string'
      ? payload.filename.replace(/[^a-zA-Z0-9._-]/g, '-')
      : `minitiendai-datos-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(payload.export, null, 2)], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0);

    setAccountDataStatus('Tu archivo JSON se descargó correctamente.', 'success');
    showNotification('Tus datos se descargaron correctamente.', 'success');
    return true;
  } catch (error) {
    console.error('Error downloading account data:', error);
    setAccountDataStatus(error.message || 'No se pudo descargar tu información.', 'error');
    showNotification('No se pudo descargar tu información. Inténtalo de nuevo.', 'error');
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.innerHTML = originalLabel;
    }
  }
}

function requestAccountDeletion() {
  setAccountDataStatus('Completa y envía el mensaje para registrar tu solicitud.');
  showSupportModal('privacy', ACCOUNT_DELETION_REQUEST);
}

function initializeAccountDataControls() {
  const downloadButton = document.getElementById('download-account-data');
  const deletionButton = document.getElementById('request-account-deletion');
  if (downloadButton && downloadButton.dataset.accountDataReady !== 'true') {
    downloadButton.dataset.accountDataReady = 'true';
    downloadButton.addEventListener('click', downloadMyAccountData);
  }
  if (deletionButton && deletionButton.dataset.accountDataReady !== 'true') {
    deletionButton.dataset.accountDataReady = 'true';
    deletionButton.addEventListener('click', requestAccountDeletion);
  }
}

document.addEventListener('DOMContentLoaded', initializeAccountDataControls);

window.showSupportModal = showSupportModal;
window.closeSupportModal = closeSupportModal;
window.submitSupportMessage = submitSupportMessage;
window.loadUserSupportMessages = loadUserSupportMessages;
window.viewUserSupportTicket = viewUserSupportTicket;
window.downloadMyAccountData = downloadMyAccountData;
window.requestAccountDeletion = requestAccountDeletion;

// data-action wrappers for the injected ticket modal (ui-audit 2026-10-17 Phase 1)
window.closeUserSupportTicket = function closeUserSupportTicket() {
  document.getElementById('support-ticket-modal')?.remove();
};
window.closeUserSupportTicketAndOpenSupport = function closeUserSupportTicketAndOpenSupport() {
  document.getElementById('support-ticket-modal')?.remove();
  showSupportModal();
};
