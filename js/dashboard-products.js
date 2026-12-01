// Dashboard Products Module — extracted from dashboard.js
// Manages product CRUD, rendering, form handling, and image preview.
// Depends on globals: products, categories, currentStore, currentUser, currentEditingProductId (from dashboard.js)
// Depends on functions: showNotification (toast.js), escapeHtml (utils.js), showLoadingButton, showSuccessButton (utils.js), populateCategorySelect (dashboard-categories.js), closeAllModals (dashboard.js), uploadImage (dashboard.js)

const DASHBOARD_PRODUCT_PAGE_SIZES = Object.freeze([20, 50]);
const dashboardProductCatalogState = {
  page: 1,
  pageSize: DASHBOARD_PRODUCT_PAGE_SIZES[0],
  query: '',
  stockFilter: 'all',
  view: 'grid'
};

const DASHBOARD_PRODUCT_FALLBACK_COPY = Object.freeze({
  emptyTitle: 'No hay productos',
  emptyDescription: 'Comienza agregando tu primer producto',
  add: 'Agregar producto',
  noResultsTitle: 'No encontramos productos',
  noResultsDescription: 'Prueba otra búsqueda o limpia el filtro.',
  clearSearch: 'Limpiar búsqueda',
  uncategorized: 'Sin categoría',
  noDescription: 'Sin descripción',
  soldOut: 'Agotado',
  inStock: 'en stock',
  unlimitedStock: 'Sin límite de stock',
  variant: 'variante',
  variants: 'variantes',
  duplicate: 'Duplicar',
  edit: 'Editar',
  remove: 'Eliminar',
  previous: 'Anterior',
  next: 'Siguiente',
  showing: 'Mostrando',
  of: 'de',
  products: 'productos',
  page: 'Página'
});

function getDashboardProductCopy(key) {
  const translationKey = `products-${key.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`)}`;
  const translated = window.I18N?.t?.(translationKey);
  return translated && translated !== translationKey
    ? translated
    : (DASHBOARD_PRODUCT_FALLBACK_COPY[key] || key);
}

function normalizeDashboardProductSearch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase(document.documentElement.lang || 'es');
}

function getFilteredDashboardProducts(productList = products, query = dashboardProductCatalogState.query) {
  const normalizedQuery = normalizeDashboardProductSearch(query);
  return (Array.isArray(productList) ? productList : []).filter(product => {
    const stock = product?.stock;
    if (dashboardProductCatalogState.stockFilter === 'low' && !(Number.isInteger(stock) && stock > 0 && stock <= 5)) return false;
    if (dashboardProductCatalogState.stockFilter === 'out' && stock !== 0) return false;
    if (!normalizedQuery) return true;
    const searchableText = [
      product?.name,
      product?.shortDescription,
      product?.description,
      product?.categoryName,
      product?.sku
    ].filter(Boolean).join(' ');
    return normalizeDashboardProductSearch(searchableText).includes(normalizedQuery);
  });
}

function resetProductCatalogState(options = {}) {
  dashboardProductCatalogState.page = 1;
  dashboardProductCatalogState.query = '';
  dashboardProductCatalogState.stockFilter = 'all';
  if (options.preservePageSize !== true) {
    dashboardProductCatalogState.pageSize = DASHBOARD_PRODUCT_PAGE_SIZES[0];
  }

  const search = document.getElementById('products-search');
  const pageSize = document.getElementById('products-page-size');
  if (search) search.value = '';
  const stockFilter = document.getElementById('products-stock-filter');
  if (stockFilter) stockFilter.value = 'all';
  if (pageSize) pageSize.value = String(dashboardProductCatalogState.pageSize);
}

function normalizeProductSuggestedPrice(value) {
  // The store's own currency wins; the server echoes the same code back in
  // suggestedPrice (api/ai-products.js normalizeSuggestedPrice).
  const storeCurrency = window.StoreFormat?.normalizeCurrency?.(window.currentStore?.currency) || 'MXN';
  if (typeof value === 'number' && value > 0) {
    return { min: value, max: value, currency: storeCurrency };
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  const min = Number(value.min);
  const max = Number(value.max);
  const currency = window.StoreFormat?.normalizeCurrency?.(value.currency) || storeCurrency;

  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= 0) {
    return null;
  }

  return {
    min: Math.round(Math.min(min, max) * 100) / 100,
    max: Math.round(Math.max(min, max) * 100) / 100,
    currency
  };
}

function getProductSuggestedMidpoint(price) {
  if (!price) return null;
  return Math.round(((price.min + price.max) / 2) * 100) / 100;
}

function setProductAiStatus(message, type = 'info') {
  const status = document.getElementById('product-ai-status');
  if (!status) return;
  status.textContent = message || '';
  status.className = `ai-form-status ${message ? 'visible' : ''} ${type}`;
}

function setProductAiLoading(isLoading) {
  document.querySelectorAll('#product-ai-generate, #product-ai-enhance').forEach(function (button) {
    button.disabled = isLoading;
    button.classList.toggle('is-loading', isLoading);
  });
}

function getSelectedProductCategoryName(form) {
  const select = form.querySelector('#product-category');
  if (!select || !select.value) return '';
  return select.options[select.selectedIndex]?.textContent?.trim() || '';
}

function renderProductSuggestedPrice(price) {
  const normalized = normalizeProductSuggestedPrice(price);
  const wrapper = document.getElementById('product-ai-price-suggestion');
  const text = document.getElementById('product-ai-price-text');
  const hidden = document.getElementById('product-ai-suggested-price');
  const useButton = document.getElementById('product-ai-use-price');

  if (!wrapper || !text || !hidden || !useButton) return;

  if (!normalized) {
    wrapper.classList.add('hidden');
    text.textContent = '';
    hidden.value = '';
    useButton.dataset.price = '';
    return;
  }

  const midpoint = getProductSuggestedMidpoint(normalized);
  const same = normalized.min === normalized.max;
  const amount = same
    ? `${dashboardMoney(normalized.min)} ${normalized.currency}`
    : `${dashboardMoney(normalized.min)} - ${dashboardMoney(normalized.max)} ${normalized.currency}`;

  wrapper.classList.remove('hidden');
  text.textContent = `Precio sugerido: ${amount}`;
  hidden.value = JSON.stringify(normalized);
  useButton.dataset.price = midpoint ? String(midpoint) : '';
}

function applyProductAiData(data) {
  const form = document.getElementById('product-form');
  if (!form || !data) return;

  const descriptionField = form.querySelector('#product-description');
  const shortField = form.querySelector('#product-short-description');
  const keywordsField = form.querySelector('#product-seo-keywords');

  if (descriptionField && typeof data.description === 'string' && data.description.trim()) {
    descriptionField.value = data.description;
  }
  if (shortField && typeof data.shortDescription === 'string' && data.shortDescription.trim()) {
    shortField.value = data.shortDescription;
  }
  const keywords = Array.isArray(data.seoKeywords)
    ? data.seoKeywords.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim())
    : [];
  if (keywordsField && keywords.length) {
    keywordsField.value = keywords.join(', ');
  }

  renderProductSuggestedPrice(data.suggestedPrice);
  window.markDashboardModalDirty?.('product-modal');
}

async function getDashboardAuthToken() {
  try {
    const current = firebase.auth().currentUser;
    return current ? await current.getIdToken() : '';
  } catch (error) {
    console.warn('Could not get auth token:', error.message);
    return '';
  }
}

function getProductAiFormSnapshot(form) {
  return JSON.stringify(Array.from(form.querySelectorAll('input, select, textarea')).map(field => [
    field.id || field.name,
    field.type === 'checkbox' || field.type === 'radio' ? field.checked : field.value
  ]));
}

async function generateProductWithAI(mode) {
  const form = document.getElementById('product-form');
  if (!form || form.dataset.aiGenerating === 'true') return;

  const productName = form.querySelector('#product-name')?.value?.trim() || '';
  const currentDescription = form.querySelector('#product-description')?.value?.trim() || '';
  if (!productName) {
    showNotification('Agrega el nombre del producto antes de usar IA.', 'warning');
    form.querySelector('#product-name')?.focus();
    return;
  }

  const targetStoreId = window.currentStore?.id || '';
  const operationKey = form.dataset.operationKey;
  const submittedSnapshot = getProductAiFormSnapshot(form);
  const requestData = {
    productName,
    categoryName: getSelectedProductCategoryName(form),
    currentDescription,
    industry: window.currentStore?.industry || window.currentStore?.storeType || '',
    language: window.currentStore?.language || document.documentElement.lang || 'es',
    currency: window.currentStore?.currency || '',
    mode
  };
  const isCurrentEditor = () => (window.currentStore?.id || '') === targetStoreId &&
    form.dataset.operationKey === operationKey;
  form.dataset.aiGenerating = 'true';
  setProductAiLoading(true);
  setProductAiStatus(mode === 'enhance' ? 'Mejorando descripcion con IA...' : 'Generando descripcion con IA...', 'info');

  try {
    const authToken = await getDashboardAuthToken();
    const response = await fetch('/api/ai-products', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(authToken ? { 'Authorization': 'Bearer ' + authToken } : {})
      },
      body: JSON.stringify(requestData)
    });

    const payload = await response.json().catch(function () { return {}; });
    if (!response.ok || !payload.ok || !payload.success) {
      throw new Error(payload.error?.message || 'No se pudo generar el producto con IA.');
    }

    if (!isCurrentEditor()) return;
    if (submittedSnapshot !== getProductAiFormSnapshot(form) ||
        form.dataset.operationState === 'saving' || form.dataset.operationState === 'saved') {
      const language = document.documentElement.lang || 'es';
      setProductAiStatus(language.startsWith('en')
        ? 'Your edits were kept. Generate again to use the updated product.'
        : language.startsWith('pt')
          ? 'Suas alterações foram mantidas. Gere novamente para usar o produto atualizado.'
          : 'Conservamos tus cambios. Genera de nuevo para usar el producto actualizado.', 'info');
      return;
    }
    applyProductAiData(payload.data);
    setProductAiStatus('Sugerencias aplicadas. Revisa y guarda cuando estes listo.', 'success');
    showNotification('Sugerencias de producto generadas con IA.', 'success');
  } catch (error) {
    console.error('Product AI error:', error);
    if (!isCurrentEditor()) return;
    setProductAiStatus(error.message || 'Error al generar con IA.', 'error');
    showNotification('Error al generar con IA: ' + (error.message || 'Intenta de nuevo.'), 'error');
  } finally {
    delete form.dataset.aiGenerating;
    setProductAiLoading(false);
  }
}

function setupProductAiControls() {
  const generateBtn = document.getElementById('product-ai-generate');
  const enhanceBtn = document.getElementById('product-ai-enhance');
  const usePriceBtn = document.getElementById('product-ai-use-price');

  if (generateBtn && generateBtn.dataset.bound !== 'true') {
    generateBtn.dataset.bound = 'true';
    generateBtn.addEventListener('click', function () {
      generateProductWithAI('generate');
    });
  }
  if (enhanceBtn && enhanceBtn.dataset.bound !== 'true') {
    enhanceBtn.dataset.bound = 'true';
    enhanceBtn.addEventListener('click', function () {
      generateProductWithAI('enhance');
    });
  }
  if (usePriceBtn && usePriceBtn.dataset.bound !== 'true') {
    usePriceBtn.dataset.bound = 'true';
    usePriceBtn.addEventListener('click', function () {
      const price = Number(usePriceBtn.dataset.price);
      const priceField = document.getElementById('product-price');
      if (priceField && Number.isFinite(price) && price > 0) {
        priceField.value = price.toFixed(2);
        window.markDashboardModalDirty?.('product-modal');
        showNotification('Precio sugerido aplicado.', 'success');
      }
    });
  }
}

// Render products
function getDashboardProductInitials(product) {
  return String(product?.name || 'Producto').trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase() || 'P';
}

function updateProductCatalogPagination(filteredCount, firstVisible, lastVisible) {
  const pagination = document.getElementById('products-pagination');
  const previous = document.getElementById('products-prev-page');
  const next = document.getElementById('products-next-page');
  const pageInfo = document.getElementById('products-page-info');
  const results = document.getElementById('products-results-status');
  const totalPages = Math.max(1, Math.ceil(filteredCount / dashboardProductCatalogState.pageSize));

  if (pagination) pagination.hidden = filteredCount <= dashboardProductCatalogState.pageSize;
  if (previous) previous.disabled = dashboardProductCatalogState.page <= 1;
  if (next) next.disabled = dashboardProductCatalogState.page >= totalPages;
  if (pageInfo) {
    pageInfo.textContent = `${getDashboardProductCopy('page')} ${dashboardProductCatalogState.page} ${getDashboardProductCopy('of')} ${totalPages}`;
  }
  if (results) {
    results.textContent = filteredCount > 0
      ? `${getDashboardProductCopy('showing')} ${firstVisible}-${lastVisible} ${getDashboardProductCopy('of')} ${filteredCount} ${getDashboardProductCopy('products')}`
      : '';
  }
}

function renderDashboardProductCard(product) {
  const name = escapeHtml(product?.name || 'Producto');
  const category = escapeHtml(product?.categoryName || getDashboardProductCopy('uncategorized'));
  const description = escapeHtml(product?.shortDescription || product?.description || getDashboardProductCopy('noDescription'));
  const isHidden = product?.available === false;
  const stockClass = typeof product?.stock === 'number'
    ? (product.stock === 0 ? 'is-sold-out' : 'is-in-stock')
    : 'is-unlimited';
  const stockCopy = typeof product?.stock === 'number'
    ? (product.stock === 0
      ? `<i class="fas fa-times-circle" aria-hidden="true"></i> ${getDashboardProductCopy('soldOut')}`
      : `<i class="fas fa-box" aria-hidden="true"></i> ${product.stock} ${getDashboardProductCopy('inStock')}`)
    : `<i class="fas fa-infinity" aria-hidden="true"></i> ${getDashboardProductCopy('unlimitedStock')}`;
  const variants = Array.isArray(product?.variants) ? product.variants.length : 0;

  return `
    <article class="product-card ${isHidden ? 'is-hidden-product' : ''}" data-product-id="${escapeHtml(product.id)}" aria-label="${name}" style="${isHidden ? 'opacity:.72;' : ''}">
      <div class="product-image">
        ${(product.imageUrl || product.image) ? `<img src="${escapeHtml(product.imageUrl || product.image)}" alt="${name}" loading="lazy" decoding="async" data-img-fallback><span class="dashboard-product-photo-fallback" hidden>${escapeHtml(getDashboardProductInitials(product))}</span>` : `<span class="dashboard-product-photo-fallback" aria-hidden="true">${escapeHtml(getDashboardProductInitials(product))}</span>`}
      </div>
      <div class="product-details">
        <div class="product-category-tag">${category}${isHidden ? ' · Oculto' : ''}</div>
        <h3 class="product-title">${name}</h3>
        <p class="product-description">${description}</p>
        <div class="product-price">${dashboardMoney(Number(product.price || 0))}</div>
        <div class="product-stock-info ${stockClass}">${stockCopy}</div>
        ${variants > 0 ? `<div class="product-variants"><i class="fas fa-layer-group" aria-hidden="true"></i> ${variants} ${getDashboardProductCopy(variants === 1 ? 'variant' : 'variants')}</div>` : ''}
      </div>
      <div class="product-actions" aria-label="${name}">
        <button type="button" class="btn btn-outline btn-sm" data-action="toggleProductAvailability" data-arg1="${product.id}" title="${isHidden ? 'Mostrar producto' : 'Ocultar producto'}" aria-label="${isHidden ? 'Mostrar' : 'Ocultar'} ${name}">
          <i class="fas ${isHidden ? 'fa-eye' : 'fa-eye-slash'}" aria-hidden="true"></i>
        </button>
        <button type="button" class="btn btn-outline btn-sm" data-action="duplicateProduct" data-arg1="${product.id}" title="${getDashboardProductCopy('duplicate')}" aria-label="${getDashboardProductCopy('duplicate')} ${name}">
          <i class="fas fa-copy" aria-hidden="true"></i>
        </button>
        <button type="button" class="btn btn-outline btn-sm" data-action="editProduct" data-arg1="${product.id}" title="${getDashboardProductCopy('edit')}" aria-label="${getDashboardProductCopy('edit')} ${name}">
          <i class="fas fa-edit" aria-hidden="true"></i>
        </button>
        <button type="button" class="btn btn-outline btn-sm btn-danger" data-action="deleteProduct" data-arg1="${product.id}" title="${getDashboardProductCopy('remove')}" aria-label="${getDashboardProductCopy('remove')} ${name}">
          <i class="fas fa-trash" aria-hidden="true"></i>
        </button>
      </div>
    </article>
  `;
}

function renderProducts() {
  const grid = document.getElementById('products-grid');
  if (!grid) {
    console.error('Products grid element not found!');
    return;
  }

  grid.setAttribute('aria-busy', 'false');
  grid.dataset.view = dashboardProductCatalogState.view;

  if (products.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" role="status">
        <i class="fas fa-box" aria-hidden="true"></i>
        <h3>${getDashboardProductCopy('emptyTitle')}</h3>
        <p>${getDashboardProductCopy('emptyDescription')}</p>
        <button type="button" class="btn btn-primary" data-action="showProductModal">
          <i class="fas fa-plus" aria-hidden="true"></i> ${getDashboardProductCopy('add')}
        </button>
      </div>
    `;
    updateProductCatalogPagination(0, 0, 0);
    return;
  }

  const filteredProducts = getFilteredDashboardProducts();
  if (filteredProducts.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" role="status">
        <i class="fas fa-search" aria-hidden="true"></i>
        <h3>${getDashboardProductCopy('noResultsTitle')}</h3>
        <p>${getDashboardProductCopy('noResultsDescription')}</p>
        <button type="button" class="btn btn-outline" id="products-clear-search-empty">${getDashboardProductCopy('clearSearch')}</button>
      </div>`;
    grid.querySelector('#products-clear-search-empty')?.addEventListener('click', function () {
      resetProductCatalogState({ preservePageSize: true });
      const search = document.getElementById('products-search');
      if (search) search.value = '';
      renderProducts();
      search?.focus();
    });
    updateProductCatalogPagination(0, 0, 0);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / dashboardProductCatalogState.pageSize));
  dashboardProductCatalogState.page = Math.min(Math.max(1, dashboardProductCatalogState.page), totalPages);
  const startIndex = (dashboardProductCatalogState.page - 1) * dashboardProductCatalogState.pageSize;
  const visibleProducts = filteredProducts.slice(startIndex, startIndex + dashboardProductCatalogState.pageSize);
  grid.innerHTML = visibleProducts.map(renderDashboardProductCard).join('');
  updateProductCatalogPagination(filteredProducts.length, startIndex + 1, startIndex + visibleProducts.length);
}

function setupProductCatalogControls() {
  const search = document.getElementById('products-search');
  let stockFilter = document.getElementById('products-stock-filter');
  if (!stockFilter && search?.parentElement) {
    stockFilter = document.createElement('select');
    stockFilter.id = 'products-stock-filter';
    stockFilter.style.cssText = 'max-width:100%;min-height:44px;';
    search.parentElement.insertAdjacentElement('afterend', stockFilter);
    stockFilter.addEventListener('change', () => {
      dashboardProductCatalogState.stockFilter = stockFilter.value;
      dashboardProductCatalogState.page = 1;
      renderProducts();
    });
  }
  if (stockFilter) {
    const locale = String(window.I18N?.currentLanguage || document.documentElement.lang || 'es').split('-')[0];
    const copy = {
      es: ['Filtrar por existencias', 'Todas las existencias', 'Pocas existencias (1–5)', 'Agotados'],
      en: ['Filter by stock', 'All stock levels', 'Low stock (1–5)', 'Out of stock'],
      pt: ['Filtrar por estoque', 'Todos os níveis de estoque', 'Estoque baixo (1–5)', 'Esgotados']
    }[locale] || ['Filtrar por existencias', 'Todas las existencias', 'Pocas existencias (1–5)', 'Agotados'];
    stockFilter.setAttribute('aria-label', copy[0]);
    stockFilter.replaceChildren();
    ['all', 'low', 'out'].forEach((value, index) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = copy[index + 1];
      stockFilter.appendChild(option);
    });
    stockFilter.value = dashboardProductCatalogState.stockFilter;
  }
  const pageSize = document.getElementById('products-page-size');
  const previous = document.getElementById('products-prev-page');
  const next = document.getElementById('products-next-page');
  const viewButtons = document.querySelectorAll('[data-products-view]');

  if (search && search.dataset.bound !== 'true') {
    search.dataset.bound = 'true';
    search.addEventListener('input', function () {
      dashboardProductCatalogState.query = search.value;
      dashboardProductCatalogState.page = 1;
      renderProducts();
    });
  }

  if (pageSize && pageSize.dataset.bound !== 'true') {
    pageSize.dataset.bound = 'true';
    pageSize.addEventListener('change', function () {
      const requestedSize = Number(pageSize.value);
      dashboardProductCatalogState.pageSize = DASHBOARD_PRODUCT_PAGE_SIZES.includes(requestedSize)
        ? requestedSize
        : DASHBOARD_PRODUCT_PAGE_SIZES[0];
      dashboardProductCatalogState.page = 1;
      renderProducts();
    });
  }

  if (previous && previous.dataset.bound !== 'true') {
    previous.dataset.bound = 'true';
    previous.addEventListener('click', function () {
      if (dashboardProductCatalogState.page <= 1) return;
      dashboardProductCatalogState.page -= 1;
      renderProducts();
      document.getElementById('products-section-title')?.focus({ preventScroll: true });
    });
  }

  if (next && next.dataset.bound !== 'true') {
    next.dataset.bound = 'true';
    next.addEventListener('click', function () {
      dashboardProductCatalogState.page += 1;
      renderProducts();
      document.getElementById('products-section-title')?.focus({ preventScroll: true });
    });
  }

  viewButtons.forEach(function (button) {
    if (button.dataset.bound === 'true') return;
    button.dataset.bound = 'true';
    button.addEventListener('click', function () {
      dashboardProductCatalogState.view = button.dataset.productsView === 'list' ? 'list' : 'grid';
      viewButtons.forEach(function (item) {
        const selected = item === button;
        item.classList.toggle('active', selected);
        item.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      renderProducts();
    });
  });
}

function commitLocalProduct(productId, productData) {
  if (!productId || !productData) return;
  const categoryName = productData.categoryName ||
    (productData.categoryId ? categories.find(cat => cat.id === productData.categoryId)?.name || 'Sin categoría' : 'Sin categoría');
  const localProduct = {
    id: productId,
    ...productData,
    categoryName,
    createdAt: productData.createdAt || new Date(),
    updatedAt: productData.updatedAt || new Date()
  };
  products = Array.isArray(products) ? products.filter(product => product.id !== productId) : [];
  products.unshift(localProduct);
  if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
  renderProducts();
  updateDashboardStats();
  updateGuidanceSteps();
}

// Show product modal - fixed to properly display
async function showProductModal(productId = null) {
  const modal = document.getElementById('product-modal');
  if (!modal) {
    console.error('Product modal not found');
    showNotification('Error: No se pudo abrir el modal de producto.', 'error');
    return;
  }

  // Reset form
  const form = document.getElementById('product-form');
  if (form) {
    form.reset();
    renderProductSuggestedPrice(null);
    setProductAiStatus('');
    // Clear any validation states
    form.querySelectorAll('input, select, textarea').forEach(field => {
      field.style.borderColor = '';
      field.classList.remove('error');
    });
  }

  // Update modal title. The data-i18n attribute tracks the mode so a
  // mid-modal language switch still translates the right variant.
  const modalTitle = document.getElementById('product-modal-title');
  if (modalTitle) {
    const titleKey = productId ? 'products-modal-title-edit' : 'products-modal-title-add';
    modalTitle.setAttribute('data-i18n', titleKey);
    modalTitle.textContent = window.I18N?.t?.(titleKey) || (productId ? 'Editar Producto' : 'Agregar Producto');
  }

  // Set current editing product ID
  currentEditingProductId = productId;

  // Populate category select - ensure it's done after categories are loaded
  populateCategorySelect();

  // Payment link fields are always enabled — no access restrictions

  // Reset image and variant state before an existing product is populated.
  const hasVariantsCheckbox = document.getElementById('product-has-variants');
  const variantsPanel = document.getElementById('variants-panel');
  const variantGroupsContainer = document.getElementById('variant-groups-container');
  if (hasVariantsCheckbox) hasVariantsCheckbox.checked = false;
  if (variantsPanel) variantsPanel.style.display = 'none';
  if (variantGroupsContainer) variantGroupsContainer.innerHTML = '';

  // Clear image preview
  const imagePreview = document.getElementById('image-preview');
  if (imagePreview) {
    imagePreview.innerHTML = '';
  }

  // Populate form if editing. This must happen after the reset above so saved
  // variants and the existing photo preview remain visible and editable.
  if (productId) {
    const product = products.find(p => p.id === productId);
    if (product) {
      populateProductForm(product);
    } else {
      console.warn('Product not found for editing:', productId);
      showNotification('Producto no encontrado.', 'error');
      return;
    }
  }

  window.clearDashboardFieldErrors?.(form);
  window.prepareDashboardModalOperation?.(modal, 'product');
  window.setDashboardModalOperationState?.(modal, 'idle');
  window.markDashboardModalClean?.(modal);
  window.openModal(modal, {
    initialFocus: '#product-name',
    onEscape: () => window.requestCloseDashboardModal?.(modal, { reason: 'escape' })
  });
}

// Populate product form
function populateProductForm(product) {
  const form = document.getElementById('product-form');
  if (!form) return;

  form.querySelector('#product-name').value = product.name || '';
  form.querySelector('#product-description').value = product.description || '';
  const shortDescriptionField = form.querySelector('#product-short-description');
  const seoKeywordsField = form.querySelector('#product-seo-keywords');
  if (shortDescriptionField) shortDescriptionField.value = product.shortDescription || '';
  if (seoKeywordsField) {
    seoKeywordsField.value = Array.isArray(product.seoKeywords)
      ? product.seoKeywords.join(', ')
      : (product.seoKeywords || '');
  }
  renderProductSuggestedPrice(product.aiSuggestedPrice || null);
  form.querySelector('#product-price').value = product.price || '';
  const stockField = form.querySelector('#product-stock');
  if (stockField) {
    stockField.value = typeof product.stock === 'number' ? product.stock : '';
  }
  form.querySelector('#product-category').value = product.categoryId || '';
  form.querySelector('#product-image').value = product.imageUrl || product.image || '';
  form.querySelector('#product-paypal-link').value = product.paypalLink || '';
  form.querySelector('#product-mercadolibre-link').value = product.mercadolibreLink || '';
  form.querySelector('#product-available').checked = product.available !== false;

  // Show image preview
  if (product.imageUrl || product.image) {
    handleImagePreview({ target: { value: product.imageUrl || product.image } });
  }

  // Populate variant fields
  const hasVariantsCheckbox = document.getElementById('product-has-variants');
  const variantsPanel = document.getElementById('variants-panel');
  const container = document.getElementById('variant-groups-container');

  if (hasVariantsCheckbox && variantsPanel && container) {
    if (Array.isArray(product.variants) && product.variants.length > 0) {
      hasVariantsCheckbox.checked = true;
      variantsPanel.style.display = 'block';
      container.innerHTML = '';
      product.variants.forEach(function (variant, idx) {
        addVariantGroupUI(variant.name, (variant.options || []).join(', '));
      });
    } else {
      hasVariantsCheckbox.checked = false;
      variantsPanel.style.display = 'none';
      container.innerHTML = '';
    }
  }
}

// DEAD CODE REMOVED: checkPaymentAccess() — PayPal infrastructure purged (free model)

// Save product - improved validation and error handling
async function saveProduct(e) {
  e.preventDefault();
  e.stopPropagation();

  const form = e.target;
  if (!form || form.id !== 'product-form') {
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
    message: 'Guardando el producto...'
  });
  const stopLoading = showLoadingButton(submitButton, 'Guardando producto...');
  const finishAttempt = (state, message = '') => {
    stopLoading();
    window.setDashboardModalOperationState?.(modal, state, { message });
  };
  let uploadedImageUrl = '';
  let previousImageUrl;
  let persistenceCommitted = false;
  let persistenceAttempted = false;
  let productWriteRef = null;
  let attemptedProductData = null;
  const targetStoreId = currentStore?.id || '';
  const targetOwnerId = currentUser?.uid || '';
  const targetProducts = Array.isArray(products) ? products.slice() : [];
  const targetCategories = Array.isArray(categories) ? categories.slice() : [];
  const operationKey = window.getDashboardModalOperationKey?.(modal, 'product') ||
    `product-${Date.now()}-${Math.random().toString(16).slice(2)}`;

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

    const productId = getCurrentEditingProductId();
    const formData = new FormData(form);

    // Get form values
    const productName = formData.get('product-name')?.trim();
    const productPrice = formData.get('product-price');
    const productCategory = formData.get('product-category');
    const productDescription = formData.get('product-description')?.trim() || '';
    const shortDescription = formData.get('product-short-description')?.trim() || '';
    const seoKeywordsRaw = formData.get('product-seo-keywords')?.trim() || '';
    const aiSuggestedPriceRaw = formData.get('product-ai-suggested-price')?.trim() || '';
    const productImage = formData.get('product-image')?.trim() || '';
    const paypalLink = formData.get('product-paypal-link')?.trim() || null;
    const mercadolibreLink = formData.get('product-mercadolibre-link')?.trim() || null;
    const productAvailable = formData.get('product-available') === 'on' || formData.get('product-available') === true;
    const stockRaw = formData.get('stock');
    const productStock = (stockRaw !== null && stockRaw !== '') ? parseInt(stockRaw, 10) : null;

    let finalImageUrl = productImage;
    const imageFile = document.getElementById('product-image-file')?.files[0];
    const imageFileFingerprint = imageFile
      ? `${imageFile.name}:${imageFile.size}:${imageFile.lastModified}`
      : '';
    if (imageFileFingerprint && form.dataset.pendingImageFingerprint === imageFileFingerprint) {
      uploadedImageUrl = form.dataset.pendingUploadedImageUrl || '';
      if (uploadedImageUrl) finalImageUrl = uploadedImageUrl;
    }

    // Validate required fields
    if (!productName) {
      finishAttempt('failed', 'Ingresa el nombre del producto.');
      window.setDashboardFieldError?.(form, 'product-name', 'Ingresa el nombre del producto.');
      showNotification('Por favor ingresa el nombre del producto.', 'error');
      form.querySelector('#product-name')?.focus();
      return;
    }

    if (!productPrice || isNaN(parseFloat(productPrice)) || parseFloat(productPrice) <= 0) {
      finishAttempt('failed', 'Ingresa un precio válido mayor a cero.');
      window.setDashboardFieldError?.(form, 'product-price', 'Ingresa un precio válido mayor a cero.');
      showNotification('Por favor ingresa un precio válido (mayor a $0).', 'error');
      form.querySelector('#product-price')?.focus();
      return;
    }

    // Validate category if categories exist
    if (targetCategories.length > 0 && !productCategory) {
      finishAttempt('failed', 'Selecciona una categoría para continuar.');
      window.setDashboardFieldError?.(form, 'product-category', 'Selecciona una categoría para continuar.');
      showNotification('Por favor selecciona una categoría.', 'error');
      form.querySelector('#product-category')?.focus();
      return;
    }

    // Payment links are free for all users — no access check needed

    // Ensure we have a store
    if (!targetStoreId || !targetOwnerId) {
      finishAttempt('failed', 'No hay una tienda activa para guardar este producto.');
      showNotification('Selecciona una tienda activa e inténtalo de nuevo.', 'error');
      return;
    }

    const existingProduct = productId ? targetProducts.find(product => product.id === productId) : null;
    const existingImageUrl = existingProduct?.imageUrl || existingProduct?.image || '';
    previousImageUrl = existingImageUrl;
    if (!imageFile && productImage && productImage !== existingImageUrl) {
      if (!isValidImageUrl(productImage)) {
        finishAttempt('failed', 'Usa un enlace HTTPS válido para la foto.');
        showNotification('Usa un enlace HTTPS válido para la foto del producto.', 'error');
        form.querySelector('#product-image')?.focus();
        return;
      }
      if (!(await canLoadImageUrl(productImage))) {
        finishAttempt('failed', 'No pudimos cargar la imagen indicada.');
        showNotification('No pudimos cargar esa imagen. Revisa el enlace o sube el archivo directamente.', 'error');
        form.querySelector('#product-image')?.focus();
        return;
      }
    }

    // Upload only after all product and store validation passes, avoiding
    // orphaned objects when another required field is invalid.
    if (imageFile && !uploadedImageUrl) {
      submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo imagen...';
      const safeFileName = imageFile.name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(-120) || 'product-image';
      try {
        uploadedImageUrl = await uploadImage(
          imageFile,
          `stores/${targetStoreId}/products/${Date.now()}_${safeFileName}`
        );
        finalImageUrl = uploadedImageUrl;
        form.dataset.pendingUploadedImageUrl = uploadedImageUrl;
        form.dataset.pendingImageFingerprint = imageFileFingerprint;
      } catch (uploadError) {
        console.error('Upload error:', uploadError);
        finishAttempt('failed', 'No pudimos subir la imagen. Puedes volver a intentarlo.');
        showNotification(uploadError.message || 'Error al subir la imagen.', 'error');
        return;
      }
    }

    // Read variant data from the form
    const hasVariants = document.getElementById('product-has-variants')?.checked || false;
    let variantsArray = [];
    if (hasVariants) {
      variantsArray = readVariantsFromForm();
    }

    const productData = {
      name: productName,
      description: productDescription,
      shortDescription: shortDescription,
      seoKeywords: seoKeywordsRaw.split(',').map(function (keyword) { return keyword.trim(); }).filter(Boolean),
      price: parseFloat(productPrice),
      categoryId: productCategory || null,
      imageUrl: finalImageUrl,
      image: finalImageUrl, // Keep both for compatibility
      paypalLink: paypalLink,
      mercadolibreLink: mercadolibreLink,
      available: productAvailable,
      storeId: targetStoreId,
      clientOperationId: operationKey,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    try {
      const parsedSuggestedPrice = aiSuggestedPriceRaw ? JSON.parse(aiSuggestedPriceRaw) : null;
      const normalizedSuggestedPrice = normalizeProductSuggestedPrice(parsedSuggestedPrice);
      if (normalizedSuggestedPrice) {
        productData.aiSuggestedPrice = normalizedSuggestedPrice;
      }
    } catch (_) {
      // The visible price field remains authoritative if hidden AI state is malformed.
    }

    // Store variants array if enabled and non-empty.
    // For new products we simply omit the field; for updates we use FieldValue.delete()
    // to clear any previously stored value.
    const hasValidVariants = hasVariants && variantsArray.length > 0;
    if (hasValidVariants) {
      productData.variants = variantsArray;
    }

    // Stock / inventory tracking: null means unlimited, a number means tracked.
    // For new products we simply omit the field; for updates we use FieldValue.delete()
    // to clear any previously stored value.
    const hasValidStock = productStock !== null && !isNaN(productStock) && productStock >= 0;
    if (hasValidStock) {
      productData.stock = productStock;
    }

    // Get category name for display
    const selectedCategory = targetCategories.find(cat => cat.id === productData.categoryId);
    productData.categoryName = selectedCategory ? selectedCategory.name : 'Sin categoría';
    if (productId) {
      // Update existing product
      // Preserve createdAt for updates
      const existingProduct = targetProducts.find(p => p.id === productId);
      if (existingProduct && existingProduct.createdAt) {
        productData.createdAt = existingProduct.createdAt;
      }

      // When editing, if user cleared the stock field, remove it from Firestore
      if (!hasValidStock) {
        productData.stock = firebase.firestore.FieldValue.delete();
      }

      // When editing, if variants were disabled/cleared, remove from Firestore
      if (!hasValidVariants) {
        productData.variants = firebase.firestore.FieldValue.delete();
      }

      productWriteRef = firebase.firestore()
        .collection('products')
        .doc(productId);
      attemptedProductData = productData;
      persistenceAttempted = true;
      await productWriteRef.update(productData);
      persistenceCommitted = true;
      window.markDashboardModalClean?.(modal);
      commitLocalProduct(productId, {
        ...(existingProduct || {}),
        ...productData,
        variants: hasValidVariants ? variantsArray : [],
        stock: hasValidStock ? productStock : null
      });

      stopLoading();
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'Producto actualizado correctamente.',
        buttonLabel: '¡Actualizado!'
      });
      showNotification('Producto actualizado exitosamente.', 'success');

      // Add animation to the updated product card
      setTimeout(() => {
        const productCard = document.querySelector(`[data-product-id="${productId}"]`);
        if (productCard) {
          addUpdatedItemAnimation(productCard);
        }
      }, 100);
    } else {
      // Create new product
      productData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      productData.userId = targetOwnerId;
      productData.ownerId = targetOwnerId;

      const docRef = firebase.firestore()
        .collection('products')
        .doc(operationKey);
      productWriteRef = docRef;
      attemptedProductData = productData;
      persistenceAttempted = true;
      await docRef.set(productData);
      persistenceCommitted = true;
      window.markDashboardModalClean?.(modal);
      commitLocalProduct(docRef.id, productData);
      stopLoading();
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'Producto creado correctamente.',
        buttonLabel: '¡Creado!'
      });
      showNotification('Producto creado exitosamente.', 'success');

      // Add animation to the new product card (will be handled by real-time listener)
      setTimeout(() => {
        const newProductCard = document.querySelector(`[data-product-id="${docRef.id}"]`);
        if (newProductCard) {
          addNewItemAnimation(newProductCard);
        }
      }, 100);
    }

    if (previousImageUrl && previousImageUrl !== finalImageUrl) {
      await deleteOwnedStorageImage(previousImageUrl, targetStoreId);
    }

    delete form.dataset.pendingUploadedImageUrl;
    delete form.dataset.pendingImageFingerprint;
    window.requestCloseDashboardModal?.(modal, { force: true, reason: 'saved' });

  } catch (error) {
    console.error('Error saving product:', error);
    stopLoading();

    if (!persistenceCommitted && persistenceAttempted && productWriteRef && attemptedProductData) {
      try {
        const snapshot = await productWriteRef.get();
        const persisted = snapshot.exists ? snapshot.data() : null;
        persistenceCommitted = Boolean(persisted) && persisted.clientOperationId === operationKey;
      } catch (verificationError) {
        console.warn('Could not verify ambiguous product write:', verificationError);
      }
    }

    if (persistenceCommitted) {
      delete form.dataset.pendingUploadedImageUrl;
      delete form.dataset.pendingImageFingerprint;
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'El producto se guardó, pero no pudimos actualizar esta vista.',
        buttonLabel: '¡Guardado!'
      });
      window.markDashboardModalClean?.(modal);
      window.requestCloseDashboardModal?.(modal, { force: true, reason: 'post-save-ui-failure' });
      showNotification('El producto se guardó. Actualiza la lista si todavía no aparece.', 'warning');
      return;
    }

    if (uploadedImageUrl && !persistenceAttempted) {
      try {
        await deleteOwnedStorageImage(uploadedImageUrl, targetStoreId);
      } catch (cleanupError) {
        console.warn('Could not clean up uncommitted product image:', cleanupError);
      }
      delete form.dataset.pendingUploadedImageUrl;
      delete form.dataset.pendingImageFingerprint;
    }
    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'No pudimos guardar el producto. Tus cambios siguen en el formulario.'
    });

    let errorMessage = 'Error al guardar el producto. Intenta de nuevo.';
    if (error.message) {
      errorMessage = `Error: ${error.message}`;
    }

    showNotification(errorMessage, 'error');
  }
}

// Handle image preview
function handleImagePreview(event) {
  const imageUrl = event.target.value;
  const preview = document.getElementById('image-preview');

  if (!preview) return;

  if (imageUrl && isValidImageUrl(imageUrl)) {
    preview.innerHTML = '';
    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = 'Preview';
    img.style.cssText = 'max-width: 200px; max-height: 200px; margin-top: 10px; border-radius: 8px;';
    preview.appendChild(img);
  } else {
    preview.innerHTML = '';
  }
}

// Validate image URL
function isValidImageUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch { return false; }
}

function canLoadImageUrl(url, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const image = new Image();
    let finished = false;
    const done = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(result);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    image.onload = () => done(image.naturalWidth > 0 && image.naturalHeight > 0);
    image.onerror = () => done(false);
    image.referrerPolicy = 'no-referrer';
    image.src = url;
  });
}

async function deleteOwnedStorageImage(url, storeId = currentStore?.id) {
  if (!url || !storeId) return false;
  try {
    // Storage compat is lazy; deleting is cleanup, so a failed load just
    // leaves the object in place.
    const storage = window.storage || await window.ensureFirebaseStorage?.();
    if (!storage) return false;
    const imageRef = storage.refFromURL(url);
    const allowedPrefix = `stores/${storeId}/`;
    if (!imageRef.fullPath?.startsWith(allowedPrefix)) return false;
    await imageRef.delete();
    return true;
  } catch (error) {
    console.warn('No se pudo limpiar la imagen anterior:', error.message || error);
    return false;
  }
}

// Helper functions for editing
function getCurrentEditingProductId() {
  return currentEditingProductId;
}

function editProduct(productId) {
  showProductModal(productId);
}

// Duplicate product — opens the product form pre-filled with source data
async function duplicateProduct(productId) {
  const source = products.find(function (p) { return p.id === productId; });
  if (!source) {
    showNotification('Producto no encontrado.', 'error');
    return;
  }

  // Open a blank "new product" modal (no productId = create mode)
  await showProductModal(null);

  // Pre-fill form fields with source data after modal opens
  const form = document.getElementById('product-form');
  if (!form) return;

  // Use requestAnimationFrame to ensure the modal has rendered
  requestAnimationFrame(function () {
    var nameField = form.querySelector('#product-name');
    var descField = form.querySelector('#product-description');
    var priceField = form.querySelector('#product-price');
    var shortField = form.querySelector('#product-short-description');
    var seoKeywordsField = form.querySelector('#product-seo-keywords');
    var categoryField = form.querySelector('#product-category');
    var imageField = form.querySelector('#product-image');
    var paypalField = form.querySelector('#product-paypal-link');
    var mlField = form.querySelector('#product-mercadolibre-link');
    var availableField = form.querySelector('#product-available');

    if (nameField) nameField.value = (source.name || '') + ' (copia)';
    if (descField) descField.value = source.description || '';
    if (shortField) shortField.value = source.shortDescription || '';
    if (seoKeywordsField) {
      seoKeywordsField.value = Array.isArray(source.seoKeywords)
        ? source.seoKeywords.join(', ')
        : (source.seoKeywords || '');
    }
    renderProductSuggestedPrice(source.aiSuggestedPrice || null);
    if (priceField) priceField.value = source.price || '';
    var stockField = form.querySelector('#product-stock');
    if (stockField) stockField.value = typeof source.stock === 'number' ? source.stock : '';
    if (categoryField) categoryField.value = source.categoryId || '';
    if (imageField) imageField.value = source.imageUrl || source.image || '';
    if (paypalField) paypalField.value = source.paypalLink || '';
    if (mlField) mlField.value = source.mercadolibreLink || '';
    if (availableField) availableField.checked = source.available !== false;

    // Show image preview if there is one
    if ((source.imageUrl || source.image) && typeof handleImagePreview === 'function') {
      handleImagePreview({ target: { value: source.imageUrl || source.image } });
    }

    // Duplicate variants if present
    var hasVariantsCheckbox = document.getElementById('product-has-variants');
    var variantsPanel = document.getElementById('variants-panel');
    var variantContainer = document.getElementById('variant-groups-container');
    if (hasVariantsCheckbox && variantsPanel && variantContainer) {
      if (Array.isArray(source.variants) && source.variants.length > 0) {
        hasVariantsCheckbox.checked = true;
        variantsPanel.style.display = 'block';
        variantContainer.innerHTML = '';
        source.variants.forEach(function (v) {
          addVariantGroupUI(v.name, (v.options || []).join(', '));
        });
      } else {
        hasVariantsCheckbox.checked = false;
        variantsPanel.style.display = 'none';
        variantContainer.innerHTML = '';
      }
    }

    // Update modal title to indicate duplication
    var modalTitle = document.getElementById('product-modal-title');
    if (modalTitle) modalTitle.textContent = 'Duplicar Producto';
    window.markDashboardModalDirty?.('product-modal');
  });
}

async function toggleProductAvailability(productId) {
  const targetStoreId = currentStore?.id || '';
  const product = products.find((item) => item.id === productId);
  if (!targetStoreId || !product || (product.storeId && product.storeId !== targetStoreId)) {
    showNotification('El producto ya no pertenece a la tienda seleccionada. Recarga la seccion.', 'error');
    return;
  }

  const available = product.available === false;
  try {
    await firebase.firestore()
      .collection('products')
      .doc(productId)
      .update({
        available,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    products = products.map((item) => item.id === productId ? { ...item, available } : item);
    if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
    renderProducts();
    showNotification(available ? 'Producto visible en la tienda.' : 'Producto oculto de la tienda.', 'success');
  } catch (error) {
    console.error('Error toggling product availability:', error);
    showNotification('No pudimos actualizar la visibilidad del producto.', 'error');
  }
}

// Delete product
async function deleteProduct(productId) {
  if (!confirm('¿Estás seguro de que quieres eliminar este producto?')) {
    return;
  }

  try {
    const targetStoreId = currentStore?.id || '';
    const product = products.find((item) => item.id === productId);
    if (!targetStoreId || !product || (product.storeId && product.storeId !== targetStoreId)) {
      showNotification('El producto ya no pertenece a la tienda seleccionada. Recarga la sección.', 'error');
      return;
    }
    await firebase.firestore()
      .collection('products')
      .doc(productId)
      .delete();
    products = products.filter((item) => item.id !== productId);
    if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
    renderProducts();
    updateDashboardStats();
    updateGuidanceSteps();

    await deleteOwnedStorageImage(product.imageUrl || product.image || '', targetStoreId);

    // Real-time listener will automatically update the UI
    showNotification('Producto eliminado exitosamente.', 'success');
  } catch (error) {
    console.error('Error deleting product:', error);
    showNotification('Error al eliminar el producto.', 'error');
  }
}

// Fallback manual loading functions
async function loadProductsManually() {
  try {
    if (!currentStore || !currentStore.id) {
      console.warn('No store found, cannot load products');
      products = [];
      renderProducts();
      return;
    }

    // Load products by storeId
    const productsSnapshot = await firebase.firestore()
      .collection('products')
      .where('storeId', '==', currentStore.id)
      .get();
    products = productsSnapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        ...data,
        // Ensure categoryName is populated
        categoryName: data.categoryName || (data.categoryId ?
          categories.find(cat => cat.id === data.categoryId)?.name || 'Sin categoría' : 'Sin categoría')
      };
    });

    // Sort products by createdAt on the client side (newest first)
    products.sort((a, b) => {
      const dateA = a.createdAt ? (a.createdAt.toDate ? a.createdAt.toDate() : new Date(a.createdAt)) : new Date(0);
      const dateB = b.createdAt ? (b.createdAt.toDate ? b.createdAt.toDate() : new Date(b.createdAt)) : new Date(0);
      return dateB - dateA;
    });
    if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
    renderProducts();
    updateDashboardStats();
    updateGuidanceSteps();
  } catch (error) {
    console.error('Error loading products manually:', error);
    window.showDashboardLoadError?.('products-grid', 'No pudimos cargar los productos.', loadProductsManually);
    showNotification('Error al cargar los productos.', 'error');
  }
}

// ============================================
// Variant UI helpers for dashboard product form
// ============================================

// Toggle the variants panel visibility
function toggleVariantsPanel() {
  const checkbox = document.getElementById('product-has-variants');
  const panel = document.getElementById('variants-panel');
  if (!checkbox || !panel) return;
  panel.style.display = checkbox.checked ? 'block' : 'none';
  // If turning on and no groups exist, add one empty group
  if (checkbox.checked) {
    const container = document.getElementById('variant-groups-container');
    if (container && container.children.length === 0) {
      addVariantGroupUI();
    }
  }
}

// Add a variant group row to the form
function addVariantGroupUI(nameValue, optionsValue) {
  const container = document.getElementById('variant-groups-container');
  if (!container) return;
  if (container.children.length >= 3) {
    showNotification('Máximo 3 grupos de variantes por producto.', 'warning');
    return;
  }

  const idx = container.children.length;
  const row = document.createElement('div');
  row.className = 'variant-group-row';
  row.style.cssText = 'display:flex;gap:8px;align-items:flex-start;margin-bottom:8px;flex-wrap:wrap;';
  row.innerHTML =
    '<input type="text" class="variant-group-name" placeholder="Nombre (ej. Talla, Color)" value="' + escapeHtml(nameValue || '') + '" style="flex:1;min-width:120px;padding:8px;border:1px solid var(--border-color,#ddd);border-radius:var(--radius-sm,6px);font-size:0.9em;">' +
    '<input type="text" class="variant-group-options" placeholder="Opciones separadas por coma (ej. S, M, L)" value="' + escapeHtml(optionsValue || '') + '" style="flex:2;min-width:180px;padding:8px;border:1px solid var(--border-color,#ddd);border-radius:var(--radius-sm,6px);font-size:0.9em;">' +
    '<button type="button" data-action="removeVariantGroupUI" data-arg1="self" style="padding:8px 10px;background:#dc3545;color:#fff;border:none;border-radius:var(--radius-sm,6px);cursor:pointer;font-size:0.85em;" title="Eliminar grupo"><i class="fas fa-trash"></i></button>';

  container.appendChild(row);
  window.markDashboardModalDirty?.('product-modal');
}

// Remove a variant group row
function removeVariantGroupUI(btn) {
  const row = btn.closest('.variant-group-row');
  if (row) {
    row.remove();
    window.markDashboardModalDirty?.('product-modal');
  }
}

// Read variant data from the form into an array
function readVariantsFromForm() {
  var container = document.getElementById('variant-groups-container');
  if (!container) return [];
  var results = [];
  var rows = container.querySelectorAll('.variant-group-row');
  rows.forEach(function (row) {
    var nameInput = row.querySelector('.variant-group-name');
    var optionsInput = row.querySelector('.variant-group-options');
    var name = (nameInput ? nameInput.value : '').trim();
    var rawOptions = (optionsInput ? optionsInput.value : '').trim();
    if (!name || !rawOptions) return;
    var options = rawOptions.split(',').map(function (o) { return o.trim(); }).filter(function (o) { return o.length > 0; });
    // Enforce max 10 options per group
    if (options.length > 10) {
      options = options.slice(0, 10);
      showNotification('Máximo 10 opciones por grupo. Se recortaron las opciones de "' + name + '".', 'warning');
    }
    if (options.length > 0) {
      results.push({ name: name, options: options });
    }
  });
  return results;
}

window.toggleVariantsPanel = toggleVariantsPanel;
window.addVariantGroupUI = addVariantGroupUI;
window.removeVariantGroupUI = removeVariantGroupUI;
window.readVariantsFromForm = readVariantsFromForm;

window.showProductModal = showProductModal;
window.editProduct = editProduct;
window.duplicateProduct = duplicateProduct;
window.toggleProductAvailability = toggleProductAvailability;
window.deleteProduct = deleteProduct;
window.renderProducts = renderProducts;
window.getFilteredDashboardProducts = getFilteredDashboardProducts;
window.resetProductCatalogState = resetProductCatalogState;
window.setupProductCatalogControls = setupProductCatalogControls;
window.handleImagePreview = handleImagePreview;
window.generateProductWithAI = generateProductWithAI;
window.setupProductAiControls = setupProductAiControls;
window.deleteOwnedStorageImage = deleteOwnedStorageImage;

document.addEventListener('DOMContentLoaded', function () {
  setupProductAiControls();
  setupProductCatalogControls();
});

window.addEventListener('languageChanged', function () {
  setupProductCatalogControls();
  if (document.getElementById('products-section')?.classList.contains('active')) {
    renderProducts();
  }
});
