// Dashboard Categories Module — extracted from dashboard.js
// Manages category CRUD, rendering, form handling, and category select population.
// Depends on globals: categories, products, currentStore, currentUser, currentEditingCategoryId (from dashboard.js)
// Depends on functions: showNotification (toast.js), escapeHtml (utils.js), showLoadingButton, showSuccessButton (utils.js), closeAllModals (dashboard.js), uploadImage (dashboard.js), renderProducts (dashboard-products.js)

const DASHBOARD_CATEGORY_FALLBACK_COPY = Object.freeze({
  emptyTitle: 'No hay categorías',
  emptyDescription: 'Comienza creando tu primera categoría',
  create: 'Crear categoría',
  edit: 'Editar',
  remove: 'Eliminar',
  noDescription: 'Sin descripción',
  editTitle: 'Editar categoría',
  createTitle: 'Crear categoría'
});

function getDashboardCategoryCopy(key) {
  const translationKey = `categories-${key.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`)}`;
  const translated = window.I18N?.t?.(translationKey);
  return translated && translated !== translationKey
    ? translated
    : (DASHBOARD_CATEGORY_FALLBACK_COPY[key] || key);
}

// Render categories
function renderCategories() {
  const grid = document.getElementById('categories-grid');
  if (!grid) {
    console.error('Categories grid element not found!');
    return;
  }

  grid.setAttribute('aria-busy', 'false');
  if (categories.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" role="status">
        <i class="fas fa-tags" aria-hidden="true"></i>
        <h3>${getDashboardCategoryCopy('emptyTitle')}</h3>
        <p>${getDashboardCategoryCopy('emptyDescription')}</p>
        <button type="button" class="btn btn-primary" data-action="showCategoryModal">
          <i class="fas fa-plus" aria-hidden="true"></i> ${getDashboardCategoryCopy('create')}
        </button>
      </div>
    `;
    return;
  }
  grid.innerHTML = categories.map(category => `
    <article class="category-card" data-category-id="${category.id}">
      <h3 class="category-name">${escapeHtml(category.name)}</h3>
      <p class="category-description">${escapeHtml(category.description || getDashboardCategoryCopy('noDescription'))}</p>
      <div class="category-actions">
        <button type="button" class="btn btn-outline" data-action="editCategory" data-arg1="${category.id}"
          aria-label="${getDashboardCategoryCopy('edit')} ${escapeHtml(category.name)}">
          <i class="fas fa-edit" aria-hidden="true"></i> ${getDashboardCategoryCopy('edit')}
        </button>
        <button type="button" class="btn btn-outline" data-action="deleteCategory" data-arg1="${category.id}"
          aria-label="${getDashboardCategoryCopy('remove')} ${escapeHtml(category.name)}">
          <i class="fas fa-trash" aria-hidden="true"></i> ${getDashboardCategoryCopy('remove')}
        </button>
      </div>
    </article>
  `).join('');
}

// Show category modal - fixed to properly display
function showCategoryModal(categoryId = null) {
  const modal = document.getElementById('category-modal');
  const title = document.getElementById('category-modal-title');
  const form = document.getElementById('category-form');

  if (!modal || !title || !form) {
    console.error('Required modal elements not found');
    showNotification('Error: No se pudo abrir el modal de categoría.', 'error');
    return;
  }

  // Reset form
  form.reset();
  form.querySelectorAll('input, textarea').forEach(field => {
    field.style.borderColor = '';
    field.classList.remove('error');
  });

  currentEditingCategoryId = categoryId;

  if (categoryId) {
    const category = categories.find(c => c.id === categoryId);
    if (category) {
      title.textContent = getDashboardCategoryCopy('editTitle');
      populateCategoryForm(category);
    } else {
      console.warn('Category not found for editing:', categoryId);
      showNotification('Categoría no encontrada.', 'error');
      return;
    }
  } else {
    title.textContent = getDashboardCategoryCopy('createTitle');
  }

  window.clearDashboardFieldErrors?.(form);
  window.prepareDashboardModalOperation?.(modal, 'category');
  window.setDashboardModalOperationState?.(modal, 'idle');
  window.markDashboardModalClean?.(modal);
  window.openModal(modal, {
    initialFocus: '#category-name',
    onEscape: () => window.requestCloseDashboardModal?.(modal, { reason: 'escape' })
  });
}

// Populate category form
function populateCategoryForm(category) {
  const form = document.getElementById('category-form');
  if (!form) return;

  form.querySelector('#category-name').value = category.name || '';
  form.querySelector('#category-description').value = category.description || '';
}

// Save category - improved validation and error handling
async function saveCategory(e) {
  e.preventDefault();
  e.stopPropagation();

  const form = e.target;
  if (!form || form.id !== 'category-form') {
    console.error('Invalid form element');
    return;
  }

  let submitButton = form.querySelector('button[type="submit"]');
  if (!submitButton && form.id) {
    // Check for button outside the form with form attribute
    submitButton = document.querySelector(`button[type="submit"][form="${form.id}"]`);
  }

  if (!submitButton) {
    console.error('Submit button not found for form:', form.id);
    return;
  }

  const modal = form.closest('.modal');
  window.clearDashboardFieldErrors?.(form);
  window.setDashboardModalOperationState?.(modal, 'saving', {
    message: 'Guardando la categoría...'
  });
  const stopLoading = showLoadingButton(submitButton, 'Guardando categoría...');
  const finishAttempt = (state, message = '') => {
    stopLoading();
    window.setDashboardModalOperationState?.(modal, state, { message });
  };
  const operationKey = window.getDashboardModalOperationKey?.(modal, 'category') ||
    `category-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let persistenceCommitted = false;

  try {
    // Validate form before proceeding
    if (!form.checkValidity()) {
      form.querySelectorAll(':invalid').forEach(field => {
        window.setDashboardFieldError?.(form, field.id, field.validationMessage || 'Revisa este campo.');
      });
      form.reportValidity();
      finishAttempt('failed', 'Revisa los campos marcados antes de guardar.');
      return;
    }

    const categoryId = getCurrentEditingCategoryId();
    const formData = new FormData(form);

    // Get form values
    const categoryName = formData.get('category-name')?.trim();
    const categoryDescription = formData.get('category-description')?.trim() || '';

    // Validate required fields
    if (!categoryName) {
      finishAttempt('failed', 'Ingresa el nombre de la categoría.');
      window.setDashboardFieldError?.(form, 'category-name', 'Ingresa el nombre de la categoría.');
      showNotification('Por favor ingresa el nombre de la categoría.', 'error');
      const nameField = form.querySelector('#category-name');
      if (nameField) {
        nameField.focus();
        nameField.style.borderColor = '#dc3545';
        setTimeout(() => {
          nameField.style.borderColor = '';
        }, 3000);
      }
      return;
    }

    // Ensure we have a store
    if (!currentStore || !currentStore.id) {
      finishAttempt('failed', 'No hay una tienda activa para guardar esta categoría.');
      showNotification('Selecciona una tienda activa e inténtalo de nuevo.', 'error');
      return;
    }

    const categoryData = {
      name: categoryName,
      description: categoryDescription,
      storeId: currentStore.id,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (categoryId) {
      // Update existing category
      // Preserve createdAt for updates
      const existingCategory = categories.find(c => c.id === categoryId);
      if (existingCategory && existingCategory.createdAt) {
        categoryData.createdAt = existingCategory.createdAt;
      }

      await firebase.firestore()
        .collection('categories')
        .doc(categoryId)
        .update(categoryData);
      persistenceCommitted = true;
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'Categoría actualizada correctamente.',
        buttonLabel: '¡Actualizada!'
      });
      window.markDashboardModalClean?.(modal);

      stopLoading();
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'Categoría actualizada correctamente.',
        buttonLabel: '¡Actualizada!'
      });
      showNotification('Categoría actualizada exitosamente.', 'success');

      // Add animation to the updated category card
      setTimeout(() => {
        const categoryCard = document.querySelector(`[data-category-id="${categoryId}"]`);
        if (categoryCard) {
          addUpdatedItemAnimation(categoryCard);
        }
      }, 100);
    } else {
      // Create new category
      categoryData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      categoryData.userId = currentUser.uid;
      categoryData.ownerId = currentUser.uid;

      const docRef = firebase.firestore()
        .collection('categories')
        .doc(operationKey);
      await docRef.set(categoryData);
      persistenceCommitted = true;
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'Categoría creada correctamente.',
        buttonLabel: '¡Creada!'
      });
      window.markDashboardModalClean?.(modal);
      stopLoading();
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'Categoría creada correctamente.',
        buttonLabel: '¡Creada!'
      });
      showNotification('Categoría creada exitosamente.', 'success');

      // Add animation to the new category card (will be handled by real-time listener)
      setTimeout(() => {
        const newCategoryCard = document.querySelector(`[data-category-id="${docRef.id}"]`);
        if (newCategoryCard) {
          addNewItemAnimation(newCategoryCard);
        }
      }, 100);
    }

    window.requestCloseDashboardModal?.(modal, { force: true, reason: 'saved' });

  } catch (error) {
    console.error('Error saving category:', error);
    stopLoading();

    if (persistenceCommitted) {
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'La categoría se guardó, pero no pudimos actualizar esta vista.',
        buttonLabel: '¡Guardada!'
      });
      window.markDashboardModalClean?.(modal);
      window.requestCloseDashboardModal?.(modal, { force: true, reason: 'post-save-ui-failure' });
      showNotification('La categoría se guardó. Actualiza la lista si todavía no aparece.', 'warning');
      return;
    }

    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'No pudimos guardar la categoría. Tus cambios siguen en el formulario.'
    });

    let errorMessage = 'Error al guardar la categoría. Intenta de nuevo.';
    if (error.message) {
      errorMessage = `Error: ${error.message}`;
    }

    showNotification(errorMessage, 'error');
  }
}

// Populate category select - improved
function populateCategorySelect() {
  const categorySelect = document.getElementById('product-category');
  const categoryWarning = document.getElementById('category-warning');

  if (!categorySelect) {
    console.error('Category select element not found!');
    return;
  }

  if (!categoryWarning) {
    console.error('Category warning element not found!');
    return;
  }

  // Clear existing options
  categorySelect.innerHTML = '<option value="">Selecciona una categoría</option>';

  if (categories.length === 0) {
    categoryWarning.style.display = 'block';
    categorySelect.disabled = true;
    categorySelect.removeAttribute('required');
    categorySelect.value = '';
  } else {
    categoryWarning.style.display = 'none';
    categorySelect.disabled = false;
    categorySelect.setAttribute('required', 'required');

    // Add category options
    categories.forEach(category => {
      const option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.name || 'Sin nombre';
      categorySelect.appendChild(option);
    });
    // If editing a product, restore the selected category
    if (currentEditingProductId) {
      const product = products.find(p => p.id === currentEditingProductId);
      if (product && product.categoryId) {
        categorySelect.value = product.categoryId;
      }
    }
  }
}

function editCategory(categoryId) {
  showCategoryModal(categoryId);
}

// Delete category (with product cascade)
async function deleteCategory(categoryId) {
  // Check for products in this category
  let affectedProducts = 0;
  try {
    const productsSnap = await firebase.firestore()
      .collection('products')
      .where('categoryId', '==', categoryId)
      .get();
    affectedProducts = productsSnap.size;
  } catch (err) {
    console.warn('Could not count products in category:', err);
  }

  const confirmMsg = affectedProducts > 0
    ? `Esta categoría tiene ${affectedProducts} producto(s). Al eliminarla, esos productos quedarán sin categoría. ¿Continuar?`
    : '¿Estás seguro de que quieres eliminar esta categoría?';

  if (!confirm(confirmMsg)) {
    return;
  }

  try {
    // Unlink products from this category so they don't become orphaned references
    if (affectedProducts > 0) {
      const productsSnap = await firebase.firestore()
        .collection('products')
        .where('categoryId', '==', categoryId)
        .get();
      const batch = firebase.firestore().batch();
      productsSnap.docs.forEach(doc => {
        batch.update(doc.ref, {
          categoryId: null,
          categoryName: 'Sin categoría',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      await batch.commit();
    }

    await firebase.firestore()
      .collection('categories')
      .doc(categoryId)
      .delete();

    // Real-time listener will automatically update the UI
    showNotification('Categoría eliminada exitosamente.', 'success');
  } catch (error) {
    console.error('Error deleting category:', error);
    showNotification('Error al eliminar la categoría.', 'error');
  }
}

async function loadCategoriesManually() {
  try {
    if (!currentStore || !currentStore.id) {
      console.warn('No store found, cannot load categories');
      categories = [];
      renderCategories();
      return;
    }

    // Load categories by storeId
    const categoriesSnapshot = await firebase.firestore()
      .collection('categories')
      .where('storeId', '==', currentStore.id)
      .get();
    categories = categoriesSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    // Sort categories by createdAt on the client side (newest first)
    categories.sort((a, b) => {
      const dateA = a.createdAt ? (a.createdAt.toDate ? a.createdAt.toDate() : new Date(a.createdAt)) : new Date(0);
      const dateB = b.createdAt ? (b.createdAt.toDate ? b.createdAt.toDate() : new Date(b.createdAt)) : new Date(0);
      return dateB - dateA;
    });
    renderCategories();
    populateCategorySelect();
    updateDashboardStats();
    updateGuidanceSteps();
  } catch (error) {
    console.error('Error loading categories manually:', error);
    window.showDashboardLoadError?.('categories-grid', 'No pudimos cargar las categorías.', loadCategoriesManually);
    showNotification('Error al cargar las categorías.', 'error');
  }
}

window.showCategoryModal = showCategoryModal;
window.editCategory = editCategory;
window.deleteCategory = deleteCategory;
window.renderCategories = renderCategories;
window.populateCategorySelect = populateCategorySelect;

window.addEventListener('languageChanged', function () {
  if (document.getElementById('categories-section')?.classList.contains('active')) {
    renderCategories();
  }
});
