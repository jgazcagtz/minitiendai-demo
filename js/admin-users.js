// Admin Users Module — extracted from admin-dashboard.js
// Manages user table rendering, payment/AI access toggles, and user export.
// Depends on globals: allUsers (from admin-dashboard.js)
// Depends on functions: showNotification (toast.js), escapeHtml (utils.js), formatTimeAgo (utils.js)

// Render users
function renderUsers(searchTerm = '', filter = 'all') {
  const tbody = document.getElementById('users-table-body');
  if (!tbody) return;

  let filteredUsers = allUsers;

  // Apply search
  if (searchTerm) {
    filteredUsers = filteredUsers.filter(user =>
      user.email && user.email.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }

  // Apply filter
  if (filter === 'ai') {
    filteredUsers = filteredUsers.filter(user => user.aiFeatureUsed === true);
  }

  if (filteredUsers.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 40px;">No se encontraron usuarios</td></tr>';
    return;
  }

  tbody.innerHTML = filteredUsers.map(user => {
    const createdAt = user.createdAt ? (user.createdAt.toDate ? user.createdAt.toDate() : new Date(user.createdAt)) : new Date();
    const aiFeatureUsed = user.aiFeatureUsed === true;
    const aiGenCount = user.aiGenerationCount || 0;

    // Count stores for this user
    const userStores = allStores.filter(s => s.userId === user.id);
    const storeCount = userStores.length;
    const storeTypes = userStores.map(s => s.storeType || 'store');

    const initials = escapeHtml(user.email ? user.email.charAt(0).toUpperCase() : '?');
    const safeUserId = escapeHtml(String(user.id || ''));
    const safeEmail = escapeHtml(user.email || 'N/A');

    return `
      <tr>
        <td>
          <div class="user-cell">
            <div class="user-avatar">${initials}</div>
            <div class="user-info-cell">
              <span class="user-email">${safeEmail}</span>
              <span class="user-id">${escapeHtml(String(user.id || '').substring(0, 8))}...</span>
            </div>
          </div>
        </td>
        <td>${createdAt.toLocaleDateString('es-ES')}</td>
        <td>
          <span class="payment-status status-paid">Gratis</span>
        </td>
        <td>
          ${aiFeatureUsed ? `<span class="payment-status status-paid">${aiGenCount} gen.</span>` : '<span class="payment-status status-unpaid">No</span>'}
        </td>
        <td>
          ${storeTypes.includes('store') ? '<span class="store-badge store"><i class="fas fa-store"></i></span>' : ''}
          ${storeTypes.includes('menu') ? '<span class="store-badge menu"><i class="fas fa-utensils"></i></span>' : ''}
          ${storeCount === 0 ? '<span style="color: #a0aec0;">Sin tiendas</span>' : ''}
        </td>
        <td>
          <button type="button" class="action-btn btn-view" data-view-user="${safeUserId}" aria-label="Ver detalles de ${safeEmail}">
            <i class="fas fa-eye"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('[data-view-user]').forEach(button => {
    button.addEventListener('click', () => viewUserDetails(button.dataset.viewUser));
  });
}

function appendUserDetail(list, label, value) {
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  description.textContent = value || 'No disponible';
  list.append(term, description);
}

function ensureUserDetailsModal() {
  let modal = document.getElementById('admin-user-details-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'admin-user-details-modal';
  modal.className = 'modal hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('aria-labelledby', 'admin-user-details-title');
  modal.setAttribute('inert', '');

  const content = document.createElement('div');
  content.className = 'modal-content';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('h2');
  title.id = 'admin-user-details-title';
  title.textContent = 'Detalles del usuario';
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'close-modal';
  closeButton.setAttribute('aria-label', 'Cerrar detalles del usuario');
  closeButton.textContent = '×';
  closeButton.addEventListener('click', () => window.closeModal?.(modal));
  header.append(title, closeButton);

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.setAttribute('data-user-details-body', '');

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  const footerClose = document.createElement('button');
  footerClose.type = 'button';
  footerClose.className = 'btn btn-secondary';
  footerClose.textContent = 'Cerrar';
  footerClose.addEventListener('click', () => window.closeModal?.(modal));
  footer.append(footerClose);

  content.append(header, body, footer);
  modal.append(content);
  modal.addEventListener('click', event => {
    if (event.target === modal) window.closeModal?.(modal);
  });
  document.body.append(modal);
  return modal;
}

function viewUserDetails(userId) {
  const user = allUsers.find(item => item.id === userId);
  if (!user) {
    showNotification('No se encontró el usuario solicitado.', 'error');
    return;
  }

  const modal = ensureUserDetailsModal();
  const body = modal.querySelector('[data-user-details-body]');
  body.replaceChildren();

  const details = document.createElement('dl');
  details.className = 'admin-user-details';
  const createdAt = user.createdAt?.toDate
    ? user.createdAt.toDate()
    : (user.createdAt ? new Date(user.createdAt) : null);
  const userStores = allStores.filter(store => store.userId === user.id);

  appendUserDetail(details, 'Correo', user.email);
  appendUserDetail(details, 'ID', user.id);
  appendUserDetail(details, 'Registro', createdAt && !Number.isNaN(createdAt.valueOf())
    ? createdAt.toLocaleString('es-MX')
    : 'No disponible');
  appendUserDetail(details, 'Generaciones IA', String(user.aiGenerationCount || 0));
  appendUserDetail(details, 'Negocios', String(userStores.length));
  body.append(details);

  if (userStores.length > 0) {
    const heading = document.createElement('h3');
    heading.textContent = 'Negocios asociados';
    const list = document.createElement('ul');
    list.className = 'admin-user-stores';
    userStores.forEach(store => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = store.name || store.id;
      const type = document.createElement('span');
      type.className = `store-badge ${store.storeType === 'menu' ? 'menu' : 'store'}`;
      type.textContent = store.storeType === 'menu' ? 'Menú' : 'Tienda';
      item.append(name, type);
      list.append(item);
    });
    body.append(heading, list);
  }

  if (typeof window.openModal === 'function') {
    window.openModal(modal, { initialFocus: '.close-modal' });
  } else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.removeAttribute('inert');
    modal.setAttribute('aria-hidden', 'false');
  }
}

// Toggle payment access for a user
async function togglePaymentAccess(userId, enable) {
  try {
    await firebase.firestore()
      .collection('users')
      .doc(userId)
      .update({
        hasPaymentAccess: enable,
        updatedAt: new Date()
      });

    // Update local data
    const user = allUsers.find(u => u.id === userId);
    if (user) {
      user.hasPaymentAccess = enable;
    }

    // Audit log
    await logAdminAction('update_user', {
      userId: userId,
      field: 'hasPaymentAccess',
      newValue: enable
    });

    renderUsers();
    showNotification(`Acceso a pagos ${enable ? 'activado' : 'desactivado'} correctamente.`, 'success');
  } catch (error) {
    console.error('Error toggling payment access:', error);
    showNotification('Error al actualizar el acceso a pagos.', 'error');
  }
}

// Toggle AI feature access for a user (now just resets AI counter for analytics)
async function toggleAIAccess(userId, enable) {
  try {
    await firebase.firestore()
      .collection('users')
      .doc(userId)
      .update({
        aiGenerationCount: 0,
        aiFeatureUsed: false,
        updatedAt: new Date()
      });

    // Update local data
    const user = allUsers.find(u => u.id === userId);
    if (user) {
      user.aiGenerationCount = 0;
      user.aiFeatureUsed = false;
    }

    // Audit log
    await logAdminAction('reset_ai_counter', {
      userId: userId
    });

    renderUsers();
    showNotification('Contador de IA reseteado correctamente.', 'success');
  } catch (error) {
    console.error('Error resetting AI counter:', error);
    showNotification('Error al resetear el contador de IA.', 'error');
  }
}

// Export functions
function exportUsers() {
  const csv = generateCSV(allUsers.map(u => ({
    Email: u.email,
    'Fecha Registro': u.createdAt?.toDate ? u.createdAt.toDate().toISOString() : '',
    'IA Usada': u.aiFeatureUsed ? 'Sí' : 'No',
    'Generaciones AI': u.aiGenerationCount || 0
  })));
  downloadCSV(csv, 'usuarios_minitiendai.csv');
  showNotification('Usuarios exportados correctamente.', 'success');
}

// Make functions available globally
window.togglePaymentAccess = togglePaymentAccess;
window.toggleAIAccess = toggleAIAccess;
window.exportUsers = exportUsers;
window.viewUserDetails = viewUserDetails;
