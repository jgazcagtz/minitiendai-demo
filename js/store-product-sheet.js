// Store Product Sheet Module — extracted from store.js
// Handles the product detail bottom sheet (mobile-style product view).
// Depends on globals: window.categories (from store.js)
// Depends on functions: escapeHtml (utils.js), showNotification (toast.js), window.addToCart (cart.js)

// --- Product Detail Bottom Sheet ---
let sheetProductData = null;
let sheetQty = 1;
let sheetSelectedVariants = {}; // { groupName: selectedOption }
let sheetSession = 0;
let sheetAddPending = false;

function productSheetText(key, replacements) {
  return window.StoreLocale?.t(key, replacements) || key;
}

function productSheetMoney(value, entity) {
  return window.StoreFormat?.formatMoney(value, { entity }) || `$${Number(value || 0).toFixed(2)}`;
}

function openProductSheet(product) {
  if (!product) return;
  sheetSession += 1;
  sheetAddPending = false;
  sheetProductData = product;
  sheetQty = 1;

  const sheet = document.getElementById('product-detail-sheet');
  if (!sheet) return;
  const wasActive = sheet.classList.contains('active');
  document.getElementById('sheet-reviews-section')?.remove();

  // Populate sheet
  const imageContainer = document.getElementById('sheet-image-container');
  const categoryEl = document.getElementById('sheet-category');
  const nameEl = document.getElementById('sheet-name');
  const descEl = document.getElementById('sheet-description');
  const priceEl = document.getElementById('sheet-price');
  const qtyEl = document.getElementById('sheet-qty');

  if (imageContainer) {
    imageContainer.innerHTML = window.StoreMedia.render(product, {
      imageClass: 'sheet-image',
      loading: 'eager',
      sizes: '(max-width: 600px) 100vw, 600px',
      fallbackLabel: productSheetText('productImage')
    });
  }

  const category = (window.categories || []).find(c => c.id === product.categoryId);
  if (categoryEl) categoryEl.textContent = category ? category.name : '';
  if (nameEl) nameEl.textContent = product.name || '';
  if (descEl) descEl.textContent = product.description || '';
  if (priceEl) {
    if (product.originalPrice && product.originalPrice > product.price) {
      priceEl.innerHTML = `${escapeHtml(productSheetMoney(product.price, product))} <span class="original-price">${escapeHtml(productSheetMoney(product.originalPrice, product))}</span>`;
    } else {
      priceEl.textContent = productSheetMoney(product.price, product);
    }
  }
  if (qtyEl) qtyEl.textContent = '1';

  // Render variant selectors
  sheetSelectedVariants = {};
  let existingVariantsEl = document.getElementById('sheet-variants');
  if (existingVariantsEl) existingVariantsEl.remove();

  if (Array.isArray(product.variants) && product.variants.length > 0) {
    const variantsContainer = document.createElement('div');
    variantsContainer.id = 'sheet-variants';
    variantsContainer.className = 'sheet-variants';

    product.variants.forEach(function (group, groupIndex) {
      const groupDiv = document.createElement('div');
      groupDiv.className = 'sheet-variant-group';
      groupDiv.setAttribute('role', 'group');
      groupDiv.setAttribute('aria-labelledby', `sheet-variant-label-${groupIndex}`);
      const label = document.createElement('div');
      label.id = `sheet-variant-label-${groupIndex}`;
      label.className = 'sheet-variant-label';
      label.textContent = group.name;
      groupDiv.appendChild(label);

      const optionsWrap = document.createElement('div');
      optionsWrap.className = 'sheet-variant-options';

      (group.options || []).forEach(function (opt) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = opt;
        btn.className = 'sheet-variant-option';
        btn.setAttribute('aria-pressed', 'false');
        btn.setAttribute('data-variant-group', group.name);
        btn.setAttribute('data-variant-option', opt);
        btn.addEventListener('click', function () {
          if (sheetAddPending) return;
          sheetSelectedVariants[group.name] = opt;
          optionsWrap.querySelectorAll('button').forEach(function (b) {
            b.setAttribute('aria-pressed', String(b.getAttribute('data-variant-option') === opt));
          });
          updateSheetAddBtnState();
        });
        optionsWrap.appendChild(btn);
      });

      groupDiv.appendChild(optionsWrap);
      variantsContainer.appendChild(groupDiv);
    });
    const hint = document.createElement('p');
    hint.id = 'sheet-variant-hint';
    hint.className = 'sheet-variant-hint';
    hint.textContent = productSheetText('selectProductOptions');
    variantsContainer.appendChild(hint);

    sheet.querySelector('.sheet-body')?.appendChild(variantsContainer);
  }

  // Show stock status in sheet
  const stockEl = document.getElementById('sheet-stock');
  const addBtn = document.getElementById('sheet-add-btn');
  const isOutOfStock = typeof product.stock === 'number' && product.stock === 0;

  if (stockEl) {
    stockEl.hidden = typeof product.stock !== 'number';
    stockEl.removeAttribute('data-stock-state');
    if (typeof product.stock === 'number') {
      if (product.stock === 0) {
        stockEl.textContent = productSheetText('soldOut');
        stockEl.dataset.stockState = 'out';
      } else if (product.stock <= 5) {
        stockEl.textContent = productSheetText('lowStock', { count: product.stock });
        stockEl.dataset.stockState = 'low';
      } else {
        stockEl.textContent = productSheetText('inStock', { count: product.stock });
        stockEl.dataset.stockState = 'available';
      }
    }
  }

  if (addBtn) {
    if (isOutOfStock) {
      addBtn.disabled = true;
      addBtn.innerHTML = `<i class="fas fa-ban"></i> ${escapeHtml(productSheetText('soldOut'))}`;
    } else {
      addBtn.innerHTML = `<i class="fas fa-cart-plus"></i> ${escapeHtml(productSheetText('addToCart'))}`;
    }
  }
  updateSheetAddBtnState();

  // Show sheet
  sheet.classList.add('active');
  sheet.setAttribute('aria-hidden', 'false');
  sheet.removeAttribute('inert');
  sheet.inert = false;
  if (window.lockModalScroll) window.lockModalScroll(sheet);
  else document.body.style.overflow = 'hidden';
  if (!wasActive && window.engageFocusTrap) window.engageFocusTrap(sheet);
  renderRelatedProducts(product);
  const sheetContent = sheet.querySelector('.sheet-scroll-body');
  if (sheetContent) sheetContent.scrollTop = 0;

  // Deep-link sync (?product=slug): opening pushes one Back entry; switching
  // to a related product rewrites the current entry's slug in place.
  const slug = window.storeProductSlug ? window.storeProductSlug(product) : '';
  if (slug && window.MiniTiendaOverlayHistory) {
    const url = new URL(window.location.href);
    url.searchParams.set('product', slug);
    if (wasActive) window.MiniTiendaOverlayHistory.replaceCurrent(url.toString());
    else window.MiniTiendaOverlayHistory.push('product-sheet', url.toString());
  }

  // Related products replace their own focused button. Keep keyboard focus in
  // the sheet and show the new product from the beginning.
  if (wasActive) sheet.querySelector('.sheet-close-btn')?.focus({ preventScroll: true });
  document.dispatchEvent(new CustomEvent('product-sheet-opened', { detail: { product } }));
}

function renderRelatedProducts(product) {
  const body = document.querySelector('#product-detail-sheet .sheet-body');
  if (!body) return;
  document.getElementById('sheet-related-products')?.remove();
  const related = (window.products || []).filter(item => item.id !== product.id && item.categoryId === product.categoryId).slice(0, 3);
  if (related.length === 0) return;
  const section = document.createElement('section');
  section.id = 'sheet-related-products';
  section.className = 'sheet-related-products';
  section.innerHTML = `<h3>${escapeHtml(productSheetText('relatedProducts'))}</h3><div>${related.map(item => `
    <button type="button" data-related-product="${escapeHtml(item.id)}">
      <span>${escapeHtml(item.name)}</span><strong>${escapeHtml(productSheetMoney(item.price, item))}</strong>
    </button>`).join('')}</div>`;
  section.addEventListener('click', event => {
    const button = event.target.closest('[data-related-product]');
    if (!button) return;
    const next = (window.products || []).find(item => String(item.id) === button.dataset.relatedProduct);
    if (next) openProductSheet(next);
  });
  body.appendChild(section);
}

function closeProductSheet(event) {
  if (event && event.target !== event.currentTarget) return;
  sheetSession += 1;
  sheetAddPending = false;
  const sheet = document.getElementById('product-detail-sheet');
  if (sheet) {
    sheet.classList.remove('active');
    sheet.setAttribute('aria-hidden', 'true');
    sheet.setAttribute('inert', '');
    sheet.inert = true;
    if (window.unlockModalScroll) window.unlockModalScroll(sheet);
    else document.body.style.overflow = '';
    if (window.releaseFocusTrap) window.releaseFocusTrap();
  }
  // Release the Back entry (and its ?product= URL) this sheet pushed.
  window.MiniTiendaOverlayHistory?.pop('product-sheet');
  // Clear reviews section so stale data doesn't show for the next product
  const reviewsSection = document.getElementById('sheet-reviews-section');
  if (reviewsSection) reviewsSection.innerHTML = '';
  // Clear variant selectors
  const variantsEl = document.getElementById('sheet-variants');
  if (variantsEl) variantsEl.remove();
  sheetSelectedVariants = {};
  sheetProductData = null;
  sheetQty = 1;
  document.dispatchEvent(new CustomEvent('product-sheet-closed'));
}

function updateSheetQty(delta) {
  if (sheetAddPending) return;
  const maxQty = (sheetProductData && typeof sheetProductData.stock === 'number')
    ? Math.min(99, sheetProductData.stock)
    : 99;
  sheetQty = Math.max(1, Math.min(maxQty, sheetQty + delta));
  const qtyEl = document.getElementById('sheet-qty');
  if (qtyEl) qtyEl.textContent = sheetQty;
  updateSheetAddBtnState();
}

// Check if all variant groups have been selected and enable/disable add button
function updateSheetAddBtnState() {
  const addBtn = document.getElementById('sheet-add-btn');
  if (!addBtn || !sheetProductData) return;
  const isOutOfStock = typeof sheetProductData.stock === 'number' && sheetProductData.stock === 0;
  const allSelected = !Array.isArray(sheetProductData.variants) ||
    sheetProductData.variants.every(function (g) {
      return g.required === false || sheetSelectedVariants[g.name];
    });
  addBtn.disabled = isOutOfStock || !allSelected || sheetAddPending;
  addBtn.setAttribute('aria-busy', String(sheetAddPending));
  const hint = document.getElementById('sheet-variant-hint');
  if (hint) hint.hidden = allSelected || isOutOfStock;
  if (hint && !hint.hidden) addBtn.setAttribute('aria-describedby', hint.id);
  else addBtn.removeAttribute('aria-describedby');
  document.querySelectorAll('#sheet-variants button').forEach(button => {
    button.disabled = sheetAddPending;
  });
  const maxQty = typeof sheetProductData.stock === 'number' ? Math.min(99, sheetProductData.stock) : 99;
  document.querySelectorAll('.sheet-quantity button').forEach(button => {
    const atLimit = button.dataset.quantityChange === 'decrease' ? sheetQty <= 1 : sheetQty >= maxQty;
    button.disabled = sheetAddPending || isOutOfStock || atLimit;
  });
}

async function addFromSheet() {
  if (!sheetProductData || sheetAddPending) return;

  // Validate all variants selected
  if (Array.isArray(sheetProductData.variants) && sheetProductData.variants.length > 0) {
    const allSelected = sheetProductData.variants.every(function (g) {
      return g.required === false || sheetSelectedVariants[g.name];
    });
    if (!allSelected) {
      showNotification(productSheetText('variantsRequired'), 'warning');
      return;
    }
  }

  // Build product data with variant selections
  const productWithVariants = Object.assign({}, sheetProductData);
  if (Object.keys(sheetSelectedVariants).length > 0) {
    productWithVariants.selectedVariants = Object.assign({}, sheetSelectedVariants);
  }
  const requestedQuantity = sheetQty;
  const requestSession = sheetSession;
  const selectedOptions = Object.values(sheetSelectedVariants);
  const label = productWithVariants.name + (selectedOptions.length > 0 ? ` (${selectedOptions.join(' / ')})` : '');
  sheetAddPending = true;
  updateSheetAddBtnState();

  try {
    await window.ensureStoreCart?.();
    // Closing or replacing the sheet cancels an add still waiting for its cart.
    if (requestSession !== sheetSession) return;

    let addedQuantity = 0;
    let rejection = null;
    for (let i = 0; i < requestedQuantity; i++) {
      if (window.addToCart) {
        const result = window.addToCart(productWithVariants, { notify: false });
        if (!result?.ok) {
          rejection = result;
          break;
        }
        addedQuantity += result.quantityAdded || 1;
      }
    }

    if (addedQuantity > 0) {
      showNotification(productSheetText('quantityAdded', { name: label, count: addedQuantity }), 'success');
      closeProductSheet();
    } else if (rejection?.message) {
      showNotification(rejection.message, rejection.reason === 'out_of_stock' ? 'error' : 'warning');
    }
  } catch (error) {
    if (requestSession === sheetSession) showNotification(error.message, 'error');
  } finally {
    if (requestSession === sheetSession) {
      sheetAddPending = false;
      updateSheetAddBtnState();
    }
  }
}

// Make globally available
window.openProductSheet = openProductSheet;
window.closeProductSheet = closeProductSheet;
window.updateSheetQty = updateSheetQty;
window.addFromSheet = addFromSheet;

// Hook: open product sheet on card click (not on buttons)
document.addEventListener('click', (e) => {
  // Don't trigger on button clicks
  if (e.target.closest('.add-to-cart-btn') ||
    e.target.closest('.whatsapp-order-btn') ||
    e.target.closest('.quick-add-btn') ||
    e.target.closest('.quick-add-floating') ||
    e.target.closest('button, a')) {
    return;
  }

  const card = e.target.closest('.product-card');
  if (card && card.dataset.productData) {
    try {
      const product = JSON.parse(card.dataset.productData);
      openProductSheet(product);
    } catch (err) {
      console.error('Error opening product sheet:', err);
    }
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.getElementById('product-detail-sheet')?.classList.contains('active')) {
    closeProductSheet();
    return;
  }
  const card = event.target.closest('.product-card');
  if (!card || (event.key !== 'Enter' && event.key !== ' ')) return;
  if (event.target.closest('button, a, input, select')) return;
  event.preventDefault();
  try { openProductSheet(JSON.parse(card.dataset.productData)); } catch (_) { /* invalid card data */ }
});
