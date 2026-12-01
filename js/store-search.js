// Store Search Module — extracted from store.js
// Handles product search, filtering, view toggle (grid/list), and product count display.
// Depends on globals: window.products, window.categories, window.currentCategory (from store.js)
// Depends on functions: escapeHtml (utils.js), renderProducts (store-render.js), createProductCard (store-render.js)

// Current view mode
let currentViewMode = 'grid';
let searchQuery = '';
let currentSort = 'recommended';
let inStockOnly = false;

// Initialize premium features
function initPremiumFeatures() {
  setupSearch();
  setupViewToggle();
  setupCatalogControls();
  setupStickyNav();
  setupMobileBottomNav();
}

function setupCatalogControls() {
  const sort = document.getElementById('product-sort');
  const stock = document.getElementById('in-stock-only');
  if (sort && sort.dataset.ready !== 'true') {
    sort.addEventListener('change', () => { currentSort = sort.value; filterProducts(); });
    sort.dataset.ready = 'true';
  }
  if (stock && stock.dataset.ready !== 'true') {
    stock.addEventListener('change', () => { inStockOnly = stock.checked; filterProducts(); });
    stock.dataset.ready = 'true';
  }
}

// ============================================
// SEARCH FUNCTIONALITY
// ============================================
// Spanish-speaking shoppers type "cafe" for "café" and vice versa, so both
// sides of the comparison are lowercased and accent-stripped.
function normalizeSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// Light typo tolerance (C4): a query word of 4+ characters still matches a
// catalog word that is exactly one insertion/deletion/substitution away.
function withinOneEdit(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return true;
}

function fieldMatchesQuery(field, terms) {
  if (!field) return false;
  return terms.every(term => {
    if (field.includes(term)) return true;
    if (term.length < 4) return false;
    const words = field.split(/[^a-z0-9]+/).filter(word => word.length >= 3);
    return words.some(word => withinOneEdit(word, term));
  });
}

function setupSearch() {
  const searchInput = document.getElementById('product-search');
  const searchClear = document.getElementById('search-clear');

  if (!searchInput) return;
  if (searchInput.dataset.searchReady === 'true') return;
  searchInput.dataset.searchReady = 'true';

  // Debounce search for better performance
  let searchTimeout;
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      searchQuery = normalizeSearchText(e.target.value).trim();
      filterProducts();

      // Show/hide clear button
      if (searchClear) {
        searchClear.classList.toggle('hidden', !searchQuery);
      }
    }, 300);
  });

  // Clear search
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchQuery = '';
      searchClear.classList.add('hidden');
      filterProducts();
      searchInput.focus();
    });
  }
  const emptyReset = document.getElementById('empty-state-reset');
  if (emptyReset && emptyReset.dataset.ready !== 'true') {
    emptyReset.addEventListener('click', resetStoreFilters);
    emptyReset.dataset.ready = 'true';
  }
}

function resetStoreFilters() {
  searchQuery = '';
  inStockOnly = false;
  currentSort = 'recommended';
  window.currentCategory = 'all';
  const searchInput = document.getElementById('product-search');
  const searchClear = document.getElementById('search-clear');
  const stock = document.getElementById('in-stock-only');
  const sort = document.getElementById('product-sort');
  if (searchInput) searchInput.value = '';
  searchClear?.classList.add('hidden');
  if (stock) stock.checked = false;
  if (sort) sort.value = 'recommended';
  // Use the category control's own activation path so the selected tab,
  // keyboard entry point and catalog label all return to "All" together.
  if (typeof window.filterByCategory === 'function') window.filterByCategory('all');
  else filterProducts();
  // The reset button disappears when results return. Keep keyboard users at
  // a useful visible control instead of leaving focus on the page body.
  searchInput?.focus();
}
window.resetStoreFilters = resetStoreFilters;

// Focus search (for mobile nav)
function focusSearch() {
  const searchInput = document.getElementById('product-search');
  if (searchInput) {
    searchInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => searchInput.focus(), 300);
  }
}
window.focusSearch = focusSearch;

// Filter products by category AND search
function filterProducts() {
  const currentCat = window.currentCategory || 'all';
  let filteredProducts = window.products || [];

  // Filter by category
  if (currentCat !== 'all') {
    filteredProducts = filteredProducts.filter(p => p.categoryId === currentCat);
  }

  // Filter by search query
  const searchTerms = searchQuery ? searchQuery.split(/\s+/).filter(term => term.length >= 2) : [];
  if (searchQuery) {
    filteredProducts = filteredProducts.filter(p => {
      const name = normalizeSearchText(p.name);
      const description = normalizeSearchText(p.description);
      const category = normalizeSearchText(window.categories.find(c => c.id === p.categoryId)?.name);
      // Whole-phrase hit first (previous behavior), then per-word matching
      // with one-edit typo tolerance.
      if (name.includes(searchQuery) || description.includes(searchQuery) || category.includes(searchQuery)) return true;
      if (!searchTerms.length) return false;
      return fieldMatchesQuery(name, searchTerms) ||
        fieldMatchesQuery(description, searchTerms) ||
        fieldMatchesQuery(category, searchTerms);
    });
  }
  // store-render.js reads this to wrap matching card names in <mark>.
  window.__storeSearchHighlight = searchTerms;

  if (inStockOnly) {
    filteredProducts = filteredProducts.filter(product => typeof product.stock !== 'number' || product.stock > 0);
  }

  filteredProducts = [...filteredProducts];
  if (currentSort === 'price-asc') filteredProducts.sort((a, b) => Number(a.price) - Number(b.price));
  if (currentSort === 'price-desc') filteredProducts.sort((a, b) => Number(b.price) - Number(a.price));
  if (currentSort === 'newest') {
    filteredProducts.sort((a, b) => {
      const date = value => value?.toDate ? value.toDate().getTime() : new Date(value || 0).getTime();
      return date(b.createdAt) - date(a.createdAt);
    });
  }

  renderProducts(filteredProducts);
  updateProductsCount(filteredProducts.length);
  const filtersActive = Boolean(searchQuery || inStockOnly || currentCat !== 'all' || currentSort !== 'recommended');
  const featured = document.getElementById('featured-section');
  if (filtersActive) {
    featured?.classList.add('hidden');
  } else if (typeof window.renderFeaturedProducts === 'function') {
    window.renderFeaturedProducts();
  }
}

// ============================================
// VIEW TOGGLE (Grid/List)
// ============================================
function setupViewToggle() {
  const viewToggleContainer = document.querySelector('.view-toggle');
  if (!viewToggleContainer) return;
  if (viewToggleContainer.dataset.viewToggleReady === 'true') return;
  viewToggleContainer.dataset.viewToggleReady = 'true';
  applyViewMode();

  viewToggleContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.view-toggle-btn');
    if (!btn) return;

    const view = btn.dataset.view;
    if (view === currentViewMode) return;

    currentViewMode = view;

    // Apply view mode
    applyViewMode();
  });
}

function applyViewMode() {
  const grid = document.getElementById('products-grid');
  if (!grid) return;

  document.querySelectorAll('.view-toggle-btn').forEach(button => {
    const selected = button.dataset.view === currentViewMode;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  if (currentViewMode === 'list') {
    grid.classList.add('list-view');
  } else {
    grid.classList.remove('list-view');
  }

}

// ============================================
// PRODUCTS COUNT
// ============================================
function updateProductsCount(count) {
  const countEl = document.getElementById('products-total');
  if (countEl) {
    const total = count !== undefined ? count : (window.products?.length || 0);
    countEl.textContent = total;
    countEl.classList.add('count-update');
    setTimeout(() => countEl.classList.remove('count-update'), 300);
  }
}

// Window global exports
window.focusSearch = focusSearch;
window.initPremiumFeatures = initPremiumFeatures;
window.filterProducts = filterProducts;
window.updateProductsCount = updateProductsCount;
window.applyViewMode = applyViewMode;
