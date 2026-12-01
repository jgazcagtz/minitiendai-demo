(function initializeDashboardStoreLifecycle(root) {
  'use strict';

  const ACTION_COPY = Object.freeze({
    archive: {
      title: 'Archivar negocio',
      description: 'La tienda dejará de estar publicada. Conservaremos productos, categorías, reseñas, cupones, pedidos y pagos para que puedas restaurarla.',
      confirmLabel: 'Sí, archivar',
      progress: 'Archivando el negocio…'
    },
    restore: {
      title: 'Restaurar negocio',
      description: 'El negocio volverá a ocupar un espacio activo, pero seguirá como borrador hasta que decidas publicarlo de nuevo.',
      confirmLabel: 'Restaurar negocio',
      progress: 'Restaurando el negocio…'
    },
    delete: {
      title: 'Eliminar permanentemente',
      description: 'Esta acción no se puede deshacer. Eliminaremos la tienda, sus productos, categorías, reseñas, cupones e imágenes. Los pedidos y pagos históricos se conservarán.',
      confirmLabel: 'Eliminar permanentemente',
      progress: 'Eliminando datos del negocio…'
    }
  });

  let pending = false;
  let selectedAction = '';
  let selectedStore = null;

  function element(id) {
    return document.getElementById(id);
  }

  function lifecycleRegistry() {
    return root.MiniTiendAIStoreLifecycle;
  }

  function lifecycleStatus(store) {
    return lifecycleRegistry()?.getStoreLifecycleStatus(store) || 'active';
  }

  function setVisible(target, visible) {
    if (!target) return;
    target.hidden = !visible;
  }

  function refreshStoreLifecycleUi(store = root.currentStore || null) {
    const card = element('store-lifecycle-card');
    if (!card) return;
    setVisible(card, Boolean(store));
    if (!store) return;

    const status = lifecycleStatus(store);
    const archived = status === 'archived';
    const deleting = status === 'deleting';
    const active = status === 'active';
    const badge = element('store-lifecycle-status');
    const description = element('store-lifecycle-description');
    const archiveButton = element('archive-store-btn');
    const restoreButton = element('restore-store-btn');
    const deleteButton = element('delete-store-btn');

    if (badge) {
      badge.dataset.status = status;
      badge.textContent = active ? 'Activo' : deleting ? 'Eliminación pendiente' : 'Archivado';
    }
    if (description) {
      description.textContent = active
        ? 'Archivar retira la tienda del público sin perder su contenido ni su historial.'
        : deleting
          ? 'La eliminación quedó pendiente. Reinténtala para completar la limpieza de forma segura.'
          : 'La tienda no es pública y no ocupa un espacio activo. Puedes restaurarla o eliminarla permanentemente.';
    }

    setVisible(archiveButton, active);
    setVisible(restoreButton, archived);
    setVisible(deleteButton, archived || deleting);
    if (deleteButton) {
      deleteButton.textContent = deleting ? 'Reintentar eliminación' : 'Eliminar permanentemente';
    }

    document.querySelectorAll('#deploy-btn, button[data-action="deployStore"]')
      .forEach(button => {
        button.disabled = !active;
        button.setAttribute('aria-disabled', active ? 'false' : 'true');
        if (!active) button.title = 'Restaura el negocio antes de publicarlo';
        else button.removeAttribute('title');
      });
    document.querySelectorAll('#copy-url-btn, #view-store-btn, #share-store-btn, #qr-code-btn')
      .forEach(button => {
        button.disabled = !active;
        button.setAttribute('aria-disabled', active ? 'false' : 'true');
        if (!active) button.title = 'Restaura el negocio para compartir su enlace';
        else button.removeAttribute('title');
      });
  }

  function deleteConfirmationMatches() {
    return element('store-delete-confirmation')?.value.trim() === selectedStore?.name;
  }

  function syncConfirmButton() {
    const button = element('store-lifecycle-confirm-btn');
    if (!button) return;
    button.disabled = pending || (selectedAction === 'delete' && !deleteConfirmationMatches());
  }

  function closeStoreLifecycleModal() {
    if (pending) return;
    root.closeModal?.('store-lifecycle-modal');
    selectedAction = '';
    selectedStore = null;
  }

  function openStoreLifecycleModal(action) {
    const store = root.currentStore || null;
    const copy = ACTION_COPY[action];
    if (!store || !copy || pending) return;

    selectedAction = action;
    selectedStore = {
      id: store.id,
      name: String(store.name || '').trim() || store.id
    };

    element('store-lifecycle-modal-title').textContent = copy.title;
    element('store-lifecycle-modal-description').textContent = copy.description;
    element('store-lifecycle-confirm-btn').textContent = copy.confirmLabel;
    element('store-lifecycle-modal-status').textContent = '';

    const deleteGroup = element('store-delete-confirmation-group');
    const deleteInput = element('store-delete-confirmation');
    const expectedName = element('store-delete-confirmation-name');
    const isDelete = action === 'delete';
    setVisible(deleteGroup, isDelete);
    if (deleteInput) {
      deleteInput.value = '';
      deleteInput.required = isDelete;
    }
    if (expectedName) expectedName.textContent = selectedStore.name;

    const confirmButton = element('store-lifecycle-confirm-btn');
    confirmButton.classList.toggle('lifecycle-delete-confirm', isDelete);
    syncConfirmButton();
    root.openModal?.('store-lifecycle-modal', {
      initialFocus: isDelete ? '#store-delete-confirmation' : '#store-lifecycle-confirm-btn',
      onEscape: closeStoreLifecycleModal
    });
  }

  async function refreshBusinessesAfterAction(preferredBusinessId = '') {
    if (typeof root.loadAllBusinesses !== 'function') return;
    await root.loadAllBusinesses({
      preferredBusinessId,
      refreshSelection: Boolean(preferredBusinessId),
      showCreationPrompt: false,
      notifySelection: false
    });
  }

  async function submitLifecycleAction(event) {
    event.preventDefault();
    if (pending || !selectedStore || !ACTION_COPY[selectedAction]) return;
    if (selectedAction === 'delete' && !deleteConfirmationMatches()) {
      element('store-lifecycle-modal-status').textContent = 'Escribe exactamente el nombre del negocio para continuar.';
      syncConfirmButton();
      return;
    }
    if (!root.StoreApi?.authenticatedRequest) {
      element('store-lifecycle-modal-status').textContent = 'Actualiza la página e intenta de nuevo.';
      return;
    }

    const action = selectedAction;
    const target = { ...selectedStore };
    const copy = ACTION_COPY[action];
    const confirmButton = element('store-lifecycle-confirm-btn');
    const cancelButton = element('store-lifecycle-cancel-btn');
    const closeButton = element('store-lifecycle-close-btn');
    const status = element('store-lifecycle-modal-status');
    pending = true;
    status.textContent = copy.progress;
    confirmButton.textContent = copy.progress;
    cancelButton.disabled = true;
    closeButton.disabled = true;
    syncConfirmButton();

    try {
      await root.StoreApi.authenticatedRequest('/api/stores/lifecycle', {
        body: {
          action,
          storeId: target.id,
          confirmed: true,
          confirmation: action === 'delete' ? element('store-delete-confirmation').value.trim() : ''
        }
      });

      pending = false;
      root.closeModal?.('store-lifecycle-modal');
      selectedAction = '';
      selectedStore = null;
      await refreshBusinessesAfterAction(action === 'delete' ? '' : target.id);
      const message = action === 'archive'
        ? 'Negocio archivado. Su contenido e historial se conservaron.'
        : action === 'restore'
          ? 'Negocio restaurado como borrador. Publícalo cuando esté listo.'
          : 'Negocio eliminado. Los pedidos y pagos históricos se conservaron.';
      root.showNotification?.(message, 'success');
    } catch (error) {
      pending = false;
      status.textContent = error?.message || 'No se pudo completar la acción. Intenta de nuevo.';
      confirmButton.textContent = copy.confirmLabel;
      cancelButton.disabled = false;
      closeButton.disabled = false;
      syncConfirmButton();
      await refreshBusinessesAfterAction(target.id).catch(() => {});
    }
  }

  function bindLifecycleControls() {
    element('archive-store-btn')?.addEventListener('click', () => openStoreLifecycleModal('archive'));
    element('restore-store-btn')?.addEventListener('click', () => openStoreLifecycleModal('restore'));
    element('delete-store-btn')?.addEventListener('click', () => openStoreLifecycleModal('delete'));
    element('store-lifecycle-close-btn')?.addEventListener('click', closeStoreLifecycleModal);
    element('store-lifecycle-cancel-btn')?.addEventListener('click', closeStoreLifecycleModal);
    element('store-lifecycle-form')?.addEventListener('submit', submitLifecycleAction);
    element('store-delete-confirmation')?.addEventListener('input', syncConfirmButton);
    refreshStoreLifecycleUi(root.currentStore || null);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindLifecycleControls, { once: true });
  } else {
    bindLifecycleControls();
  }

  root.refreshStoreLifecycleUi = refreshStoreLifecycleUi;
  root.openStoreLifecycleModal = openStoreLifecycleModal;
  root.closeStoreLifecycleModal = closeStoreLifecycleModal;
})(window);
