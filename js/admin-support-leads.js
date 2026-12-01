// Admin Support & Leads Module — extracted from admin-dashboard.js
// Manages support messages and lead tracking for the admin panel.
// Depends on globals: allSupportMessages, allLeads (from admin-dashboard.js)
// Depends on functions: showNotification (toast.js), escapeHtml (utils.js), formatTimeAgo (utils.js)

// ============================================
// SUPPORT MESSAGES FUNCTIONS
// ============================================

const SUPPORT_SUBJECT_LABELS = {
  'setup': 'Configuración de mi tienda',
  'upgrade': 'Upgrade / Premium',
  'domain': 'Dominio',
  'technical': 'Problema Técnico',
  'payments': 'Pagos',
  'features': 'Funcionalidades',
  'other': 'Otro'
};

const SUPPORT_STATUS_PRESENTATION = {
  'new': {
    label: 'Nuevo',
    className: 'payment-status status-pending',
    style: { background: '#ff3131', color: 'white' }
  },
  'read': { label: 'Leído', className: 'payment-status status-pending' },
  'replied': { label: 'Respondido', className: 'payment-status status-completed' },
  'closed': {
    label: 'Cerrado',
    className: 'payment-status',
    style: { background: 'var(--bg-muted)', color: 'var(--text-secondary)' }
  },
  'unknown': { label: 'Desconocido', className: 'payment-status' }
};

const LEAD_STATUS_PRESENTATION = {
  'new': {
    label: 'Nuevo',
    className: 'payment-status',
    style: { background: '#10b981', color: 'white' }
  },
  'contacted': { label: 'Contactado', className: 'payment-status status-pending' },
  'qualified': {
    label: 'Calificado',
    className: 'payment-status',
    style: { background: '#3b82f6', color: 'white' }
  },
  'converted': { label: 'Convertido', className: 'payment-status status-completed' },
  'lost': {
    label: 'Perdido',
    className: 'payment-status',
    style: { background: '#6b7280', color: 'white' }
  },
  'unknown': { label: 'Desconocido', className: 'payment-status' }
};

function createStatusBadge(status, presentations) {
  const presentation = presentations[status] || presentations.unknown;
  const badge = document.createElement('span');
  badge.className = presentation.className;
  badge.textContent = presentation.label;
  if (presentation.style) Object.assign(badge.style, presentation.style);
  return badge;
}

function createIcon(className) {
  const icon = document.createElement('i');
  icon.className = className;
  return icon;
}

function createActionButton({ className, iconClass, title, onClick, style }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = title;
  if (style) Object.assign(button.style, style);
  button.appendChild(createIcon(iconClass));
  button.addEventListener('click', onClick);
  return button;
}

function appendEmptyTableRow(tbody, columnCount, message) {
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.colSpan = columnCount;
  cell.style.textAlign = 'center';
  cell.style.padding = '40px';
  cell.textContent = message;
  row.appendChild(cell);
  tbody.replaceChildren(row);
}

// Cursor pagination state (mirrors the admin users/orders pattern).
let supportPagination = { lastDoc: null, loading: false, hasMore: true, pageSize: 50 };
let leadsPagination = { lastDoc: null, loading: false, hasMore: true, pageSize: 50 };

// Badges now come from a cheap status == 'new' count query instead of the
// paginated list, so the badge stays truthful no matter how many pages are
// loaded. Returns -1 when the aggregate query is unavailable.
async function countStatusNew(collectionName) {
  try {
    const snapshot = await firebase.firestore()
      .collection(collectionName)
      .where('status', '==', 'new')
      .count()
      .get();
    return snapshot.data().count;
  } catch (error) {
    console.error(`Error counting new ${collectionName}:`, error);
    return -1;
  }
}

// Load support messages
async function loadSupportMessages(reset = true) {
  if (supportPagination.loading) return;
  supportPagination.loading = true;

  try {
    if (reset) {
      allSupportMessages = [];
      supportPagination.lastDoc = null;
      supportPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('support_messages')
      .orderBy('createdAt', 'desc')
      .limit(supportPagination.pageSize);

    if (supportPagination.lastDoc) {
      query = query.startAfter(supportPagination.lastDoc);
    }

    const messagesSnapshot = await query.get();

    allSupportMessages = allSupportMessages.concat(messagesSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    })));

    if (messagesSnapshot.docs.length > 0) {
      supportPagination.lastDoc = messagesSnapshot.docs[messagesSnapshot.docs.length - 1];
    }
    supportPagination.hasMore = messagesSnapshot.docs.length === supportPagination.pageSize;

    renderSupportMessages();
    renderSupportLoadMoreButton();
    updateSupportBadge();
  } catch (error) {
    console.error('Error loading support messages:', error);
  } finally {
    supportPagination.loading = false;
  }
}

function loadMoreSupportMessages() {
  if (supportPagination.hasMore && !supportPagination.loading) {
    loadSupportMessages(false);
  }
}
window.loadMoreSupportMessages = loadMoreSupportMessages;

function renderSupportLoadMoreButton() {
  const tbody = document.getElementById('support-table-body');
  if (!tbody) return;
  let existing = document.getElementById('support-load-more-container');
  if (existing) existing.remove();
  if (!supportPagination.hasMore && allSupportMessages.length === 0) return;
  const container = document.createElement('div');
  container.id = 'support-load-more-container';
  if (supportPagination.hasMore) {
    container.style.cssText = 'text-align: center; padding: 20px;';
    container.innerHTML = `
      <button class="refresh-btn" data-action="loadMoreSupportMessages" ${supportPagination.loading ? 'disabled' : ''}>
        <i class="fas fa-plus-circle"></i>
        Cargar Más Mensajes
      </button>
      <p style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 8px;">
        Mostrando ${allSupportMessages.length} mensajes
      </p>
    `;
  } else {
    container.style.cssText = 'text-align: center; padding: 12px; color: var(--text-secondary); font-size: 0.85rem;';
    container.textContent = `Mostrando todos los ${allSupportMessages.length} mensajes`;
  }
  tbody.parentNode.insertBefore(container, tbody.nextSibling);
}

// Update support badge with the server-counted new messages
async function updateSupportBadge() {
  const newCount = await countStatusNew('support_messages');
  const badge = document.getElementById('support-badge');
  if (badge) {
    if (newCount > 0) {
      badge.style.display = 'inline-block';
      badge.textContent = newCount;
    } else {
      badge.style.display = 'none';
    }
  }
}

// Get subject label
function getSubjectLabel(subject) {
  return SUPPORT_SUBJECT_LABELS[subject] || SUPPORT_SUBJECT_LABELS.other;
}

// Get status badge HTML
function getStatusBadge(status) {
  const badges = {
    'new': '<span class="payment-status status-pending" style="background: #ff3131; color: white;">Nuevo</span>',
    'read': '<span class="payment-status status-pending">Leído</span>',
    'replied': '<span class="payment-status status-completed">Respondido</span>',
    'closed': '<span class="payment-status" style="background: var(--bg-muted); color: var(--text-secondary);">Cerrado</span>',
    'unknown': '<span class="payment-status">Desconocido</span>'
  };
  return badges[status] || badges.unknown;
}

// Render support messages
function renderSupportMessages(searchTerm = '', filter = 'all') {
  const tbody = document.getElementById('support-table-body');
  if (!tbody) return;

  let filteredMessages = allSupportMessages;

  // Apply search
  if (searchTerm) {
    filteredMessages = filteredMessages.filter(msg =>
      (msg.userEmail && msg.userEmail.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (msg.subject && msg.subject.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (msg.message && msg.message.toLowerCase().includes(searchTerm.toLowerCase()))
    );
  }

  // Apply filter
  if (filter !== 'all') {
    filteredMessages = filteredMessages.filter(msg => msg.status === filter);
  }

  if (filteredMessages.length === 0) {
    appendEmptyTableRow(tbody, 6, 'No hay mensajes de soporte');
    return;
  }

  const rows = filteredMessages.map(msg => {
    const createdAt = msg.createdAt ? (msg.createdAt.toDate ? msg.createdAt.toDate() : new Date(msg.createdAt)) : new Date();
    const truncatedMessage = msg.message && msg.message.length > 50 ? msg.message.substring(0, 50) + '...' : (msg.message || 'N/A');
    const row = document.createElement('tr');
    if (msg.status === 'new') row.style.background = '#fff5f5';

    const statusCell = document.createElement('td');
    statusCell.appendChild(createStatusBadge(msg.status, SUPPORT_STATUS_PRESENTATION));
    row.appendChild(statusCell);

    const emailCell = document.createElement('td');
    const email = document.createElement('strong');
    email.textContent = msg.userEmail || 'N/A';
    emailCell.appendChild(email);
    row.appendChild(emailCell);

    const subjectCell = document.createElement('td');
    subjectCell.textContent = getSubjectLabel(msg.subject);
    row.appendChild(subjectCell);

    const messageCell = document.createElement('td');
    messageCell.style.maxWidth = '200px';
    messageCell.style.overflow = 'hidden';
    messageCell.style.textOverflow = 'ellipsis';
    messageCell.textContent = truncatedMessage;
    row.appendChild(messageCell);

    const dateCell = document.createElement('td');
    dateCell.textContent = `${createdAt.toLocaleDateString('es-ES')} ${createdAt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
    row.appendChild(dateCell);

    const actionsCell = document.createElement('td');
    actionsCell.appendChild(createActionButton({
      className: 'action-btn btn-view',
      iconClass: 'fas fa-eye',
      title: 'Ver mensaje',
      onClick: () => viewSupportMessage(msg.id)
    }));
    if (msg.status === 'new') {
      actionsCell.appendChild(createActionButton({
        className: 'action-btn btn-edit',
        iconClass: 'fas fa-check',
        title: 'Marcar como leído',
        style: { marginLeft: '5px' },
        onClick: () => updateSupportMessageStatus(msg.id, 'read')
      }));
    }
    if (msg.status !== 'closed') {
      actionsCell.appendChild(createActionButton({
        className: 'action-btn btn-toggle',
        iconClass: 'fas fa-times',
        title: 'Cerrar',
        style: { marginLeft: '5px' },
        onClick: () => updateSupportMessageStatus(msg.id, 'closed')
      }));
    }
    row.appendChild(actionsCell);
    return row;
  });
  tbody.replaceChildren(...rows);
}

// View support message details
function viewSupportMessage(messageId) {
  const msg = allSupportMessages.find(m => m.id === messageId);
  if (!msg) return;

  const createdAt = msg.createdAt ? (msg.createdAt.toDate ? msg.createdAt.toDate() : new Date(msg.createdAt)) : new Date();

  // Mark as read if new
  if (msg.status === 'new') {
    updateSupportMessageStatus(messageId, 'read');
  }

  // Build replies HTML
  let repliesHtml = '';
  if (msg.replies && msg.replies.length > 0) {
    repliesHtml = msg.replies.map(reply => {
      const replyDate = reply.sentAt ? (reply.sentAt.toDate ? reply.sentAt.toDate() : new Date(reply.sentAt)) : new Date();
      return `
        <div style="background: var(--state-success-surface); border-left: 4px solid var(--success-color); padding: 12px; border-radius: 0 8px 8px 0; margin-bottom: 8px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 6px;">
            <span style="font-weight: 600; color: #10b981; font-size: 0.85rem;"><i class="fas fa-headset"></i> ${escapeHtml(reply.sentBy || 'Admin')}</span>
            <span style="font-size: 0.75rem; color: var(--text-secondary);">${replyDate.toLocaleDateString('es-ES')} ${replyDate.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <p style="margin: 0; white-space: pre-wrap; font-size: 0.9rem;">${escapeHtml(reply.message)}</p>
        </div>
      `;
    }).join('');
  }

  // Create modal
  const modal = document.createElement('div');
  modal.className = 'modal show';
  modal.id = 'support-detail-modal';
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 650px; max-height: 90vh; overflow-y: auto;">
      <span class="close-modal" data-support-action="close">&times;</span>
      <div style="margin-bottom: 20px;">
        <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 16px;">
          <div style="width: 50px; height: 50px; background: linear-gradient(135deg, #ff3131, #ff6b6b); border-radius: 50%; display: flex; align-items: center; justify-content: center;">
            <i class="fas fa-envelope" style="color: white; font-size: 1.2rem;"></i>
          </div>
          <div style="flex: 1;">
            <h2 style="margin: 0;">Mensaje de Soporte</h2>
            <p style="margin: 0; color: var(--text-secondary); font-size: 0.9rem;">${createdAt.toLocaleDateString('es-ES')} ${createdAt.toLocaleTimeString('es-ES')}</p>
          </div>
          ${getStatusBadge(msg.status)}
        </div>
      </div>

      <div style="background: var(--surface-muted); padding: 16px; border-radius: 8px; margin-bottom: 16px;">
        <p style="margin: 0 0 8px 0;"><strong>De:</strong> ${escapeHtml(msg.userEmail || 'N/A')}</p>
        <p style="margin: 0;"><strong>Asunto:</strong> ${escapeHtml(getSubjectLabel(msg.subject))}</p>
      </div>

      <!-- User's original message -->
      <div style="background: var(--state-danger-surface); border-left: 4px solid var(--primary-color); padding: 16px; border-radius: 0 8px 8px 0; margin-bottom: 16px;">
        <h4 style="margin: 0 0 8px 0; color: var(--primary-color);"><i class="fas fa-user"></i> Mensaje del Usuario:</h4>
        <p style="margin: 0; white-space: pre-wrap;">${escapeHtml(msg.message || 'Sin mensaje')}</p>
      </div>

      <!-- Replies thread -->
      ${repliesHtml ? `
        <div style="margin-bottom: 16px;">
          <h4 style="margin: 0 0 12px 0;"><i class="fas fa-comments"></i> Respuestas (${msg.replies.length}):</h4>
          ${repliesHtml}
        </div>
      ` : ''}

      <!-- Reply composer -->
      <div style="background: #f0f9ff; border: 1px solid #3b82f6; padding: 16px; border-radius: 8px; margin-bottom: 16px;">
        <h4 style="margin: 0 0 12px 0; color: #3b82f6;"><i class="fas fa-reply"></i> Responder al Usuario:</h4>
        <textarea id="support-reply-message" rows="4" style="width: 100%; border: 1px solid var(--border-color); border-radius: 6px; padding: 10px; resize: vertical;" placeholder="Escribe tu respuesta aquí..."></textarea>
        <button class="btn btn-primary" data-support-action="reply" style="margin-top: 10px; background: #3b82f6;">
          <i class="fas fa-paper-plane"></i> Enviar Respuesta
        </button>
      </div>

      <div style="background: var(--state-warning-surface); border: 1px solid var(--accent-amber); padding: 16px; border-radius: 8px; margin-bottom: 16px;">
        <h4 style="margin: 0 0 12px 0;"><i class="fas fa-sticky-note"></i> Notas del Admin (internas):</h4>
        <textarea id="support-admin-notes" rows="2" style="width: 100%; border: 1px solid var(--border-color); border-radius: 6px; padding: 10px; resize: vertical;" placeholder="Agregar notas internas...">${escapeHtml(msg.adminNotes || '')}</textarea>
      </div>

      <div style="display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; border-top: 1px solid var(--border-color); padding-top: 16px;">
        <button class="btn" data-support-action="read" style="background: var(--bg-muted); color: var(--text-primary);">
          <i class="fas fa-check"></i> Marcar Leído
        </button>
        <button class="btn" data-support-action="closed" style="background: #6b7280; color: white;">
          <i class="fas fa-times"></i> Cerrar Ticket
        </button>
        <a href="mailto:${encodeURIComponent(msg.userEmail || '')}?subject=${encodeURIComponent('Re: ' + getSubjectLabel(msg.subject) + ' - MiniTiendAI Soporte')}" class="btn btn-primary" target="_blank">
          <i class="fas fa-envelope"></i> Email Externo
        </a>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  modal.querySelector('[data-support-action="close"]')?.addEventListener('click', () => modal.remove());
  modal.querySelector('[data-support-action="reply"]')?.addEventListener('click', () => sendSupportReply(messageId));
  modal.querySelector('[data-support-action="read"]')?.addEventListener('click', () => {
    updateSupportMessageStatus(messageId, 'read');
    modal.remove();
  });
  modal.querySelector('[data-support-action="closed"]')?.addEventListener('click', () => {
    updateSupportMessageStatus(messageId, 'closed');
    modal.remove();
  });

  // Close on backdrop click
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.remove();
    }
  });
}

// Send support reply (in-app)
async function sendSupportReply(messageId) {
  const replyField = document.getElementById('support-reply-message');
  const replyMessage = replyField ? replyField.value.trim() : '';

  if (!replyMessage) {
    showNotification('Por favor escribe un mensaje de respuesta.', 'error');
    return;
  }

  try {
    const msg = allSupportMessages.find(m => m.id === messageId);
    const currentReplies = msg && msg.replies ? msg.replies : [];

    const newReply = {
      message: replyMessage,
      sentAt: new Date(),
      sentBy: currentUser ? currentUser.email : 'Admin'
    };

    await firebase.firestore()
      .collection('support_messages')
      .doc(messageId)
      .update({
        replies: [...currentReplies, newReply],
        status: 'replied',
        userRead: false,  // Mark as unread for user so they see the new reply
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });

    // Update local data
    if (msg) {
      msg.replies = [...currentReplies, newReply];
      msg.status = 'replied';
    }

    // Audit log
    if (typeof logAdminAction === 'function') {
      await logAdminAction('reply_support_message', {
        messageId: messageId,
        userEmail: msg.userEmail || 'unknown'
      });
    }

    showNotification('¡Respuesta enviada! El usuario podrá verla en su dashboard.', 'success');

    // Close and reopen to refresh the modal
    document.getElementById('support-detail-modal').remove();
    viewSupportMessage(messageId);

    renderSupportMessages();
    updateSupportBadge();

  } catch (error) {
    console.error('Error sending reply:', error);
    showNotification('Error al enviar la respuesta.', 'error');
  }
}

// Update support message status
async function updateSupportMessageStatus(messageId, newStatus) {
  try {
    // Get admin notes if modal is open
    const notesField = document.getElementById('support-admin-notes');
    const adminNotes = notesField ? notesField.value : null;

    const updateData = {
      status: newStatus,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    if (adminNotes !== null) {
      updateData.adminNotes = adminNotes;
    }

    await firebase.firestore()
      .collection('support_messages')
      .doc(messageId)
      .update(updateData);

    // Update local data
    const msg = allSupportMessages.find(m => m.id === messageId);
    if (msg) {
      msg.status = newStatus;
      if (adminNotes !== null) msg.adminNotes = adminNotes;
    }

    // Audit log
    if (typeof logAdminAction === 'function') {
      await logAdminAction('update_support_status', {
        messageId: messageId,
        newStatus: newStatus
      });
    }

    renderSupportMessages();
    updateSupportBadge();
    showNotification(`Mensaje actualizado a: ${newStatus}`, 'success');
  } catch (error) {
    console.error('Error updating support message:', error);
    showNotification('Error al actualizar el mensaje.', 'error');
  }
}

// ============================================
// LEADS MANAGEMENT FUNCTIONS
// ============================================

// Load leads
async function loadLeads(reset = true) {
  if (leadsPagination.loading) return;
  leadsPagination.loading = true;

  try {
    if (reset) {
      allLeads = [];
      leadsPagination.lastDoc = null;
      leadsPagination.hasMore = true;
    }

    let query = firebase.firestore()
      .collection('leads')
      .orderBy('createdAt', 'desc')
      .limit(leadsPagination.pageSize);

    if (leadsPagination.lastDoc) {
      query = query.startAfter(leadsPagination.lastDoc);
    }

    const leadsSnapshot = await query.get();

    allLeads = allLeads.concat(leadsSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    })));

    if (leadsSnapshot.docs.length > 0) {
      leadsPagination.lastDoc = leadsSnapshot.docs[leadsSnapshot.docs.length - 1];
    }
    leadsPagination.hasMore = leadsSnapshot.docs.length === leadsPagination.pageSize;

    renderLeads();
    renderLeadsLoadMoreButton();
    updateLeadsBadge();
  } catch (error) {
    console.error('Error loading leads:', error);
  } finally {
    leadsPagination.loading = false;
  }
}

function loadMoreLeads() {
  if (leadsPagination.hasMore && !leadsPagination.loading) {
    loadLeads(false);
  }
}
window.loadMoreLeads = loadMoreLeads;

function renderLeadsLoadMoreButton() {
  const tbody = document.getElementById('leads-table-body');
  if (!tbody) return;
  let existing = document.getElementById('leads-load-more-container');
  if (existing) existing.remove();
  if (!leadsPagination.hasMore && allLeads.length === 0) return;
  const container = document.createElement('div');
  container.id = 'leads-load-more-container';
  if (leadsPagination.hasMore) {
    container.style.cssText = 'text-align: center; padding: 20px;';
    container.innerHTML = `
      <button class="refresh-btn" data-action="loadMoreLeads" ${leadsPagination.loading ? 'disabled' : ''}>
        <i class="fas fa-plus-circle"></i>
        Cargar Más Leads
      </button>
      <p style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 8px;">
        Mostrando ${allLeads.length} leads
      </p>
    `;
  } else {
    container.style.cssText = 'text-align: center; padding: 12px; color: var(--text-secondary); font-size: 0.85rem;';
    container.textContent = `Mostrando todos los ${allLeads.length} leads`;
  }
  tbody.parentNode.insertBefore(container, tbody.nextSibling);
}

// Update leads badge with the server-counted new leads
async function updateLeadsBadge() {
  const newCount = await countStatusNew('leads');
  const badge = document.getElementById('leads-badge');
  if (badge) {
    if (newCount > 0) {
      badge.style.display = 'inline-block';
      badge.textContent = newCount;
    } else {
      badge.style.display = 'none';
    }
  }
}

// Get interest label
function getInterestLabel(interest) {
  const labels = {
    'free-store': 'Tienda Gratis',
    'premium': 'Premium',
    'enterprise': 'Empresarial',
    'info': 'Información'
  };
  return labels[interest] || 'Otro';
}

// Get business type label
function getBusinessLabel(businessType) {
  const labels = {
    'restaurant': 'Restaurante',
    'retail': 'Retail',
    'services': 'Servicios',
    'other': 'Otro'
  };
  return labels[businessType] || labels.other;
}

// Get lead status badge HTML
function getLeadStatusBadge(status) {
  const badges = {
    'new': '<span class="payment-status" style="background: #10b981; color: white;">Nuevo</span>',
    'contacted': '<span class="payment-status status-pending">Contactado</span>',
    'qualified': '<span class="payment-status" style="background: #3b82f6; color: white;">Calificado</span>',
    'converted': '<span class="payment-status status-completed">Convertido</span>',
    'lost': '<span class="payment-status" style="background: #6b7280; color: white;">Perdido</span>',
    'unknown': '<span class="payment-status">Desconocido</span>'
  };
  return badges[status] || badges.unknown;
}

// Render leads
function renderLeads(searchTerm = '', filter = 'all') {
  const tbody = document.getElementById('leads-table-body');
  if (!tbody) return;

  let filteredLeads = allLeads;

  // Apply search
  if (searchTerm) {
    filteredLeads = filteredLeads.filter(lead =>
      (lead.name && lead.name.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (lead.email && lead.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (lead.phone && lead.phone.includes(searchTerm))
    );
  }

  // Apply filter
  if (filter !== 'all') {
    filteredLeads = filteredLeads.filter(lead => lead.status === filter);
  }

  if (filteredLeads.length === 0) {
    appendEmptyTableRow(tbody, 7, 'No hay leads');
    return;
  }

  const rows = filteredLeads.map(lead => {
    const createdAt = lead.createdAt ? (lead.createdAt.toDate ? lead.createdAt.toDate() : new Date(lead.createdAt)) : new Date();
    const row = document.createElement('tr');
    if (lead.status === 'new') row.style.background = '#ecfdf5';

    const statusCell = document.createElement('td');
    statusCell.appendChild(createStatusBadge(lead.status, LEAD_STATUS_PRESENTATION));
    row.appendChild(statusCell);

    const nameCell = document.createElement('td');
    if (lead.priority === 'high') {
      const priorityIcon = createIcon('fas fa-fire');
      priorityIcon.style.color = '#ef4444';
      priorityIcon.title = 'Prioridad alta';
      nameCell.appendChild(priorityIcon);
    }
    const name = document.createElement('strong');
    name.textContent = lead.name || 'N/A';
    nameCell.appendChild(name);
    row.appendChild(nameCell);

    const emailCell = document.createElement('td');
    emailCell.textContent = lead.email || 'N/A';
    row.appendChild(emailCell);

    const interestCell = document.createElement('td');
    interestCell.textContent = getInterestLabel(lead.interest);
    row.appendChild(interestCell);

    const businessCell = document.createElement('td');
    businessCell.textContent = getBusinessLabel(lead.businessType);
    row.appendChild(businessCell);

    const dateCell = document.createElement('td');
    dateCell.textContent = createdAt.toLocaleDateString('es-ES');
    row.appendChild(dateCell);

    const actionsCell = document.createElement('td');
    actionsCell.appendChild(createActionButton({
      className: 'action-btn btn-view',
      iconClass: 'fas fa-eye',
      title: 'Ver detalles',
      onClick: () => viewLeadDetails(lead.id)
    }));
    if (lead.email) {
      const emailLink = document.createElement('a');
      emailLink.setAttribute('href', `mailto:${lead.email}`);
      emailLink.className = 'action-btn btn-edit';
      emailLink.title = 'Enviar email';
      emailLink.style.marginLeft = '5px';
      emailLink.appendChild(createIcon('fas fa-envelope'));
      actionsCell.appendChild(emailLink);
    }
    if (lead.phone) {
      const whatsappLink = document.createElement('a');
      whatsappLink.setAttribute('href', `https://wa.me/${lead.phone.replace(/[^0-9]/g, '')}`);
      whatsappLink.setAttribute('target', '_blank');
      whatsappLink.className = 'action-btn btn-toggle';
      whatsappLink.title = 'WhatsApp';
      Object.assign(whatsappLink.style, {
        marginLeft: '5px',
        background: '#25D366',
        color: 'white'
      });
      whatsappLink.appendChild(createIcon('fab fa-whatsapp'));
      actionsCell.appendChild(whatsappLink);
    }
    row.appendChild(actionsCell);
    return row;
  });
  tbody.replaceChildren(...rows);
}

// View lead details
function viewLeadDetails(leadId) {
  const lead = allLeads.find(l => l.id === leadId);
  if (!lead) return;

  const createdAt = lead.createdAt ? (lead.createdAt.toDate ? lead.createdAt.toDate() : new Date(lead.createdAt)) : new Date();
  const lastContacted = lead.lastContactedAt ? (lead.lastContactedAt.toDate ? lead.lastContactedAt.toDate() : new Date(lead.lastContactedAt)) : null;

  // Check if lead has converted to a user
  let convertedUserInfo = '';
  if (lead.convertedUserId) {
    const user = allUsers.find(u => u.id === lead.convertedUserId);
    if (user) {
      convertedUserInfo = `<p style="color: #10b981; margin: 0;"><i class="fas fa-check-circle"></i> Convertido a usuario: ${escapeHtml(user.email)}</p>`;
    }
  } else {
    // Check if email matches any user
    const matchingUser = allUsers.find(u => u.email && u.email.toLowerCase() === (lead.email || '').toLowerCase());
    if (matchingUser) {
      convertedUserInfo = `<p style="color: #f59e0b; margin: 0;"><i class="fas fa-exclamation-circle"></i> Email coincide con usuario registrado</p>`;
    }
  }

  // Create modal
  const modal = document.createElement('div');
  modal.className = 'modal show';
  modal.id = 'lead-detail-modal';
  modal.innerHTML = `
    <div class="modal-content" style="max-width: 650px;">
      <span class="close-modal" data-lead-action="close">&times;</span>
      <div style="margin-bottom: 20px;">
        <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 16px;">
          <div style="width: 50px; height: 50px; background: linear-gradient(135deg, #10b981, #34d399); border-radius: 50%; display: flex; align-items: center; justify-content: center;">
            <i class="fas fa-user-tie" style="color: white; font-size: 1.2rem;"></i>
          </div>
          <div>
            <h2 style="margin: 0;">${escapeHtml(lead.name || 'Lead Sin Nombre')}</h2>
            <p style="margin: 0; color: var(--text-secondary); font-size: 0.9rem;">${createdAt.toLocaleDateString('es-ES')} ${createdAt.toLocaleTimeString('es-ES')}</p>
          </div>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px;">
      <div style="background: var(--surface-muted); padding: 16px; border-radius: 8px;">
        <p style="margin: 0 0 8px 0;"><strong><i class="fas fa-envelope"></i> Email:</strong></p>
          <p style="margin: 0;">${escapeHtml(lead.email || 'N/A')}</p>
        </div>
        <div style="background: var(--surface-muted); padding: 16px; border-radius: 8px;">
          <p style="margin: 0 0 8px 0;"><strong><i class="fas fa-phone"></i> Teléfono:</strong></p>
          <p style="margin: 0;">${escapeHtml(lead.phone || 'No proporcionado')}</p>
        </div>
        <div style="background: var(--surface-muted); padding: 16px; border-radius: 8px;">
          <p style="margin: 0 0 8px 0;"><strong><i class="fas fa-store"></i> Tipo Negocio:</strong></p>
          <p style="margin: 0;">${escapeHtml(getBusinessLabel(lead.businessType))}</p>
        </div>
        <div style="background: var(--surface-muted); padding: 16px; border-radius: 8px;">
          <p style="margin: 0 0 8px 0;"><strong><i class="fas fa-star"></i> Interés:</strong></p>
          <p style="margin: 0;">${escapeHtml(getInterestLabel(lead.interest))}</p>
        </div>
      </div>

      <div style="background: var(--surface-muted); padding: 16px; border-radius: 8px; margin-bottom: 16px;">
        <p style="margin: 0 0 8px 0;"><strong>Estado:</strong> ${getLeadStatusBadge(lead.status)}</p>
        <p style="margin: 0 0 8px 0;"><strong>Fuente:</strong> ${escapeHtml(lead.source || 'N/A')}</p>
        ${lastContacted ? `<p style="margin: 0;"><strong>Último contacto:</strong> ${lastContacted.toLocaleDateString('es-ES')}</p>` : ''}
        ${convertedUserInfo}
      </div>

      ${lead.message ? `
        <div style="background: var(--bg-surface); border: 1px solid var(--border-color); padding: 16px; border-radius: 8px; margin-bottom: 16px;">
          <h4 style="margin: 0 0 12px 0;">Mensaje del Lead:</h4>
          <p style="margin: 0; white-space: pre-wrap;">${escapeHtml(lead.message)}</p>
        </div>
      ` : ''}

      <div style="background: var(--state-warning-surface); border: 1px solid var(--accent-amber); padding: 16px; border-radius: 8px; margin-bottom: 16px;">
        <h4 style="margin: 0 0 12px 0;"><i class="fas fa-sticky-note"></i> Notas del Admin:</h4>
        <textarea id="lead-admin-notes" rows="3" style="width: 100%; border: 1px solid var(--border-color); border-radius: 6px; padding: 10px; resize: vertical;" placeholder="Agregar notas internas...">${escapeHtml(lead.adminNotes || '')}</textarea>
      </div>

      <div style="margin-bottom: 16px;">
        <label style="display: block; margin-bottom: 8px; font-weight: 600;">Actualizar Estado:</label>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button class="btn" data-lead-status="contacted" style="background: #10b981; color: white; font-size: 0.85rem;">
            <i class="fas fa-phone"></i> Contactado
          </button>
          <button class="btn" data-lead-status="qualified" style="background: #3b82f6; color: white; font-size: 0.85rem;">
            <i class="fas fa-check"></i> Calificado
          </button>
          <button class="btn" data-lead-status="converted" style="background: #8b5cf6; color: white; font-size: 0.85rem;">
            <i class="fas fa-trophy"></i> Convertido
          </button>
          <button class="btn" data-lead-status="lost" style="background: #6b7280; color: white; font-size: 0.85rem;">
            <i class="fas fa-times"></i> Perdido
          </button>
        </div>
      </div>

      <div style="display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; border-top: 1px solid var(--border-color); padding-top: 16px;">
        ${lead.email ? `
          <a href="mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent('MiniTiendAI - Información sobre tu tienda')}" class="btn btn-primary" target="_blank">
            <i class="fas fa-envelope"></i> Enviar Email
          </a>
        ` : ''}
        ${lead.phone ? `
          <a href="https://wa.me/${lead.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent('Hola ' + lead.name + '! Soy del equipo de MiniTiendAI. Recibimos tu solicitud de información.')}" class="btn" style="background: #25D366; color: white;" target="_blank">
            <i class="fab fa-whatsapp"></i> WhatsApp
          </a>
        ` : ''}
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  modal.querySelector('[data-lead-action="close"]')?.addEventListener('click', () => modal.remove());
  modal.querySelectorAll('[data-lead-status]').forEach(button => {
    const status = button.getAttribute('data-lead-status');
    button.addEventListener('click', () => updateLeadStatus(leadId, status));
  });

  // Close on backdrop click
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.remove();
    }
  });
}

// Update lead status
async function updateLeadStatus(leadId, newStatus) {
  try {
    // Get admin notes if modal is open
    const notesField = document.getElementById('lead-admin-notes');
    const adminNotes = notesField ? notesField.value : null;

    const updateData = {
      status: newStatus,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    if (adminNotes !== null) {
      updateData.adminNotes = adminNotes;
    }

    // Mark as contacted if status is contacted
    if (newStatus === 'contacted' || newStatus === 'qualified' || newStatus === 'converted') {
      updateData.lastContactedAt = firebase.firestore.FieldValue.serverTimestamp();
    }

    // If converted, try to find matching user
    if (newStatus === 'converted') {
      const lead = allLeads.find(l => l.id === leadId);
      if (lead && lead.email) {
        const matchingUser = allUsers.find(u => u.email && u.email.toLowerCase() === lead.email.toLowerCase());
        if (matchingUser) {
          updateData.convertedUserId = matchingUser.id;
        }
      }
    }

    await firebase.firestore()
      .collection('leads')
      .doc(leadId)
      .update(updateData);

    // Update local data
    const lead = allLeads.find(l => l.id === leadId);
    if (lead) {
      lead.status = newStatus;
      if (adminNotes !== null) lead.adminNotes = adminNotes;
      if (updateData.convertedUserId) lead.convertedUserId = updateData.convertedUserId;
    }

    // Audit log
    if (typeof logAdminAction === 'function') {
      await logAdminAction('update_lead_status', {
        leadId: leadId,
        newStatus: newStatus
      });
    }

    // Close modal if open
    const modal = document.getElementById('lead-detail-modal');
    if (modal) modal.remove();

    renderLeads();
    updateLeadsBadge();
    showNotification(`Lead actualizado a: ${newStatus}`, 'success');
  } catch (error) {
    console.error('Error updating lead:', error);
    showNotification('Error al actualizar el lead.', 'error');
  }
}

// Make functions available globally
window.loadSupportMessages = loadSupportMessages;
window.updateSupportMessageStatus = updateSupportMessageStatus;
window.viewSupportMessage = viewSupportMessage;
window.sendSupportReply = sendSupportReply;
window.loadLeads = loadLeads;
window.updateLeadStatus = updateLeadStatus;
window.viewLeadDetails = viewLeadDetails;
