// Store Enhancements Module — extracted from store.js
// Handles UI polish: sticky nav, mobile bottom nav, skeleton loading, scroll spy, confetti, parallax.
// Depends on globals: window.cart, window.storeData (from store.js)
// Depends on functions: window.addToCart, window.renderCartItems (cart.js)

function storeEnhancementText(key, replacements) {
  return window.StoreLocale?.t(key, replacements) || key;
}

function enhancementMoney(value) {
  return window.StoreFormat?.formatMoney(value) || `$${Number(value || 0).toFixed(2)}`;
}

// ============================================
// PRODUCT SLUGS + DEEP LINKS (?product=slug)
// ============================================
// Same derivation as api/chatbot.js productSlug so client and server agree.
window.storeProductSlug = function (product) {
  const source = String(product?.slug || product?.name || '').toLowerCase().normalize('NFD');
  return source
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
};

window.findStoreProductBySlug = function (slug) {
  const key = String(slug || '').toLowerCase();
  if (!key) return null;
  return (window.products || []).find((product) => (
    window.storeProductSlug(product) === key || String(product.id) === key
  )) || null;
};

// ============================================
// OVERLAY HISTORY (Back button closes overlays)
// ============================================
// Back must never exit the store while a modal/sheet is open. Each overlay
// pushes one history entry; popstate closes overlays down to the target
// entry. The whole checkout flow (customer info → payment → confirm) shares
// the single 'checkout' entry because switchModal replaces its members.
(function initializeOverlayHistory() {
  const CHECKOUT_MODAL_IDS = ['order-confirm-modal', 'customer-info-modal', 'payment-modal'];
  const stack = [];
  let suppressing = false;

  const currentState = () => {
    try { return window.history.state || null; } catch (_) { return null; }
  };

  function closeOverlayById(id) {
    if (id === 'product-sheet') {
      window.closeProductSheet?.();
      return;
    }
    if (id === 'cart') {
      window.closeCart?.();
      return;
    }
    if (id === 'checkout') {
      CHECKOUT_MODAL_IDS.forEach((modalId) => {
        const modal = document.getElementById(modalId);
        if (modal && !modal.classList.contains('hidden')) window.closeModal?.(modal);
      });
    }
  }

  window.addEventListener('popstate', () => {
    const target = currentState()?.__storeOverlay || null;
    suppressing = true;
    try {
      while (stack.length && stack[stack.length - 1] !== target) {
        closeOverlayById(stack.pop());
      }
    } finally {
      suppressing = false;
    }
    if (!target) {
      // Back on the base entry: a deep-linked ?product= param must not linger
      // once its sheet has been dismissed.
      const params = new URLSearchParams(window.location.search);
      if (params.get('product')) {
        params.delete('product');
        const query = params.toString();
        try {
          window.history.replaceState(currentState(), '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
        } catch (_) { /* history unavailable */ }
      }
    }
  });

  window.MiniTiendaOverlayHistory = Object.freeze({
    push(id, url) {
      if (!id || suppressing) return;
      if (stack[stack.length - 1] === id) return;
      const previousLength = stack.length;
      stack.push(id);
      try {
        window.history.pushState({ __storeOverlay: id }, '', url || window.location.href);
      } catch (_) {
        stack.length = previousLength;
      }
    },
    replaceCurrent(url) {
      try { window.history.replaceState(currentState(), '', url); } catch (_) { /* history unavailable */ }
    },
    pop(id) {
      const index = stack.lastIndexOf(id);
      if (index === -1) return;
      stack.splice(index, 1);
      if (!suppressing && currentState()?.__storeOverlay === id) {
        window.history.back();
      }
    },
    isActive(id) {
      return stack[stack.length - 1] === id;
    }
  });
})();

// Deep links: opening /tienda/x?product=slug shows that product's sheet as
// soon as the catalog is interactive. Runs once — later popstate-driven
// closes never reopen it.
let deepLinkConsumed = false;
window.addEventListener('store-products-loaded', () => {
  if (deepLinkConsumed) return;
  const slug = new URLSearchParams(window.location.search).get('product');
  if (!slug) return;
  deepLinkConsumed = true;
  const product = window.findStoreProductBySlug(slug);
  if (!product) return;
  Promise.resolve(window.ensureStoreProductSheet ? window.ensureStoreProductSheet() : null)
    .catch(() => { /* sheet bundle unavailable */ })
    .then(() => window.openProductSheet?.(product));
});

// ============================================
// STICKY CATEGORY NAVIGATION
// ============================================
function setupStickyNav() {
  const categoriesNav = document.getElementById('categories-nav');
  if (!categoriesNav) return;
  if (categoriesNav.dataset.stickyNavReady === 'true') return;
  categoriesNav.dataset.stickyNavReady = 'true';

  window.addEventListener('scroll', () => {
    const scrollY = window.scrollY;

    // Add scrolled class for styling
    if (scrollY > 100) {
      categoriesNav.classList.add('scrolled');
    } else {
      categoriesNav.classList.remove('scrolled');
    }

  }, { passive: true });
}

// ============================================
// MOBILE BOTTOM NAVIGATION
// ============================================
function setupMobileBottomNav() {
  const mobileNav = document.getElementById('mobile-bottom-nav');
  if (!mobileNav) return;
  if (mobileNav.dataset.mobileNavReady === 'true') {
    updateMobileWhatsAppLink();
    return;
  }
  mobileNav.dataset.mobileNavReady = 'true';

  updateMobileWhatsAppLink();

  // Nav item click handlers
  mobileNav.querySelectorAll('.mobile-nav-item').forEach(item => {
    item.addEventListener('click', function (e) {
      const nav = this.dataset.nav;
      if (this.getAttribute('aria-disabled') === 'true') {
        e.preventDefault();
        if (typeof showNotification === 'function') {
          showNotification(storeEnhancementText('whatsappUnavailable'), 'warning');
        }
        return;
      }

      // Update active state
      mobileNav.querySelectorAll('.mobile-nav-item').forEach(i => i.classList.remove('active'));
      this.classList.add('active');

      // Handle navigation
      if (nav === 'home') {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (nav === 'cart') {
        e.preventDefault();
        openCartModal();
      } else if (nav === 'search') {
        e.preventDefault();
        window.focusSearch?.();
      }
    });
  });
}

function updateMobileWhatsAppLink() {
  const whatsappNav = document.getElementById('mobile-whatsapp-nav');
  if (!whatsappNav) return;
  const phoneNumber = String(window.storeData?.phone || '').replace(/\D/g, '');
  if (phoneNumber) {
    whatsappNav.href = `https://wa.me/${phoneNumber}?text=${encodeURIComponent(storeEnhancementText('whatsappInterest'))}`;
    whatsappNav.target = '_blank';
    whatsappNav.rel = 'noopener noreferrer';
    whatsappNav.hidden = false;
    whatsappNav.removeAttribute('tabindex');
    whatsappNav.removeAttribute('aria-disabled');
  } else {
    whatsappNav.href = '#';
    whatsappNav.removeAttribute('target');
    whatsappNav.removeAttribute('rel');
    whatsappNav.hidden = true;
    whatsappNav.tabIndex = -1;
    whatsappNav.setAttribute('aria-disabled', 'true');
  }
}

// Open cart modal function - calls cart.js openCart to ensure items are rendered
async function openCartModal() {
  if (typeof window.openCart !== 'function' && typeof window.ensureStoreCart === 'function') {
    try {
      await window.ensureStoreCart();
    } catch (error) {
      window.showNotification?.(error.message, 'error');
      return;
    }
  }
  // Use the openCart function from cart.js if available (it renders cart items)
  if (typeof window.openCart === 'function') {
    window.openCart();
    return;
  }

  // Fallback: render cart items manually before showing modal
  const cartModal = document.getElementById('cart-modal');
  if (cartModal) {
    // Try to render cart items if renderCartItems exists
    if (typeof window.renderCartItems === 'function') {
      window.renderCartItems();
    }
    cartModal.classList.remove('hidden');
    cartModal.classList.add('show');
    document.body.style.overflow = 'hidden';
  }
}
window.openCartModal = openCartModal;

// Update mobile cart badge
function updateMobileCartBadge(count) {
  const badge = document.getElementById('mobile-cart-badge');
  if (badge) {
    badge.textContent = count;
    badge.classList.toggle('hidden', count === 0);
  }
}
window.updateMobileCartBadge = updateMobileCartBadge;

// ============================================
// SKELETON LOADING
// ============================================
function showSkeletonLoading() {
  const loadingState = document.getElementById('loading-state');
  if (loadingState) {
    loadingState.style.display = 'contents';
  }
}

function hideSkeletonLoading() {
  const loadingState = document.getElementById('loading-state');
  if (loadingState) {
    loadingState.style.display = 'none';
  }
}

// --- Skeleton Loading Cards ---
function showSkeletonCards() {
  const grid = document.getElementById('products-grid');
  if (!grid) return;

  const count = 6;
  grid.innerHTML = '';

  for (let i = 0; i < count; i++) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';
    card.innerHTML = `
      <div class="skeleton-image skeleton-shimmer"></div>
      <div class="skeleton-line short skeleton-shimmer"></div>
      <div class="skeleton-line medium skeleton-shimmer"></div>
      <div class="skeleton-line skeleton-shimmer"></div>
      <div class="skeleton-line price skeleton-shimmer"></div>
    `;
    card.style.animationDelay = `${i * 0.1}s`;
    grid.appendChild(card);
  }
}

// Show skeletons on initial load
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    const grid = document.getElementById('products-grid');
    if (grid && grid.children.length === 0) {
      showSkeletonCards();
    }
  }, 100);
});

window.showSkeletonCards = showSkeletonCards;

// --- Scroll-Spy for Category Tabs ---
function setupScrollSpy() {
  const categoriesSection = document.getElementById('categories-section');
  if (!categoriesSection) return;
  if (categoriesSection.dataset.scrollSpyReady === 'true') return;
  categoriesSection.dataset.scrollSpyReady = 'true';

  // Add scroll shadow
  window.addEventListener('scroll', () => {
    if (window.scrollY > 100) {
      categoriesSection.classList.add('scrolled');
    } else {
      categoriesSection.classList.remove('scrolled');
    }
  }, { passive: true });
}

// Init scroll-spy after products loaded
window.addEventListener('products-loaded', () => {
  setTimeout(setupScrollSpy, 500);
  // The mobile empty-state bar must appear as soon as a catalog exists, not
  // only on the next cart mutation.
  updateStickyCartBar();
});

// Fallback init
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(setupScrollSpy, 2000);
});

// --- Sticky Bottom Cart Bar ---
// Mobile keeps the bar on screen even with an empty cart (2026-11 growth
// sprint): a buyer arriving from a shared link always has one tap-to-order
// surface. Empty state swaps the label to "Ver productos" and scrolls to the
// catalog instead of opening an empty cart modal. Desktop keeps the original
// slide-in-on-first-item behavior.
function updateStickyCartBar() {
  const cartBar = document.getElementById('sticky-cart-bar');
  if (!cartBar) return;

  const cart = typeof window.getCartItems === 'function'
    ? window.getCartItems()
    : (window.cart || []);
  const count = cart.reduce((sum, item) => sum + (item.quantity || 1), 0);
  const total = cart.reduce((sum, item) => sum + (item.price || 0) * (item.quantity || 1), 0);

  const countEl = document.getElementById('cart-bar-count');
  const totalEl = document.getElementById('cart-bar-total');
  // #cart-bar-total is the inner price span; the visible box (with the
  // chevron) is the outer .cart-bar-total wrapper.
  const totalWrapEl = cartBar.querySelector('.cart-bar-total');
  const labelEl = cartBar.querySelector('[data-store-i18n="viewCart"]');

  const isMobileViewport = typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 768px)').matches;
  const empty = count === 0;

  if (countEl) countEl.textContent = count;
  if (totalEl) totalEl.textContent = enhancementMoney(total);
  cartBar.classList.toggle('visible', count > 0 || (empty && isMobileViewport));
  cartBar.dataset.empty = empty ? 'true' : 'false';
  // "Ver productos 0 · $0.00" says nothing: the empty state drops the count
  // badge and the total keeps the bar a single clear action.
  if (countEl) countEl.hidden = empty;
  if (totalWrapEl) totalWrapEl.hidden = empty;

  if (labelEl) {
    // Swap the translated label key so language changes re-translate the
    // right string for whichever state the bar is in.
    labelEl.dataset.storeI18n = empty ? 'cartBarBrowse' : 'viewCart';
    labelEl.textContent = window.StoreLocale?.t(empty ? 'cartBarBrowse' : 'viewCart')
      || (empty ? 'Ver productos' : 'Ver carrito');
  }
  if (totalEl) totalEl.hidden = empty;
}

function openCartFromBar() {
  const cartBar = document.getElementById('sticky-cart-bar');
  const cart = typeof window.getCartItems === 'function'
    ? window.getCartItems()
    : (window.cart || []);
  const count = cart.reduce((sum, item) => sum + (item.quantity || 1), 0);
  if (count === 0) {
    // Empty bar = "browse products": one tap lands on the catalog, not on an
    // empty-cart dead end.
    const grid = document.getElementById('products-grid');
    if (grid) {
      grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
  }
  if (typeof openCartModal === 'function') {
    openCartModal();
  }
}
window.openCartFromBar = openCartFromBar;

// data-action wrappers for storefront controls whose real implementations
// live in lazily-loaded scripts (ui-audit 2026-10-17 Phase 1) — resolved at
// click time so the lazy feature only needs to exist once its UI does.
function startNewOrderAfterVerification() {
  window.MiniTiendAICheckout?.startNewOrderAfterVerification();
}
window.startNewOrderAfterVerification = startNewOrderAfterVerification;

function resumePaymentAttempt() {
  window.MiniTiendAIPaymentResume?.resume();
}
window.resumePaymentAttempt = resumePaymentAttempt;

function reloadPage() {
  window.location.reload();
}
window.reloadPage = reloadPage;

// Hook into cart updates — single consolidated wrapper
const originalAddToCart = window.addToCart;
if (originalAddToCart) {
  window.addToCart = function (product, ...args) {
    const result = originalAddToCart.apply(this, arguments);
    // Update sticky cart bar
    updateStickyCartBar();
    // Trigger cart pop animation (WOW #4)
    const productId = String(product?.id ?? '');
    const card = Array.from(document.querySelectorAll('.product-card[data-product-id]'))
      .find((candidate) => candidate.dataset.productId === productId);
    if (card) {
      triggerCartPop(card);
    } else {
      triggerCartPop(null);
    }
    return result;
  };
}

// Also update cart bar on renderCartItems
const origRenderCartItems = window.renderCartItems;
if (origRenderCartItems) {
  window.renderCartItems = function (...args) {
    const result = origRenderCartItems.apply(this, args);
    updateStickyCartBar();
    return result;
  };
}

// Update on load
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(updateStickyCartBar, 2000);
});

// Crossing the mobile breakpoint changes whether the empty bar stays on
// screen; re-evaluate so a rotated/resized viewport matches its layout.
if (typeof window.matchMedia === 'function') {
  window.matchMedia('(max-width: 768px)').addEventListener?.('change', () => {
    updateStickyCartBar();
  });
}

window.addEventListener('cart-updated', () => {
  updateStickyCartBar();
});

// --- Cart Pop Animation ---
function triggerCartPop(sourceElement) {
  // Pop the count badge
  const countEl = document.getElementById('cart-bar-count');
  if (countEl) {
    countEl.classList.remove('pop');
    void countEl.offsetWidth; // force reflow
    countEl.classList.add('pop');
    setTimeout(() => countEl.classList.remove('pop'), 500);
  }

  // Pulse the cart bar
  const cartBar = document.getElementById('sticky-cart-bar');
  if (cartBar) {
    cartBar.classList.remove('pulse');
    void cartBar.offsetWidth;
    cartBar.classList.add('pulse');
    setTimeout(() => cartBar.classList.remove('pulse'), 700);
  }

  // Fly +1 from source
  if (sourceElement) {
    const rect = sourceElement.getBoundingClientRect();
    const fly = document.createElement('div');
    fly.className = 'cart-fly-plus';
    fly.textContent = '+1';
    fly.style.left = `${rect.left + rect.width / 2 - 10}px`;
    fly.style.top = `${rect.top}px`;
    document.body.appendChild(fly);
    setTimeout(() => fly.remove(), 800);
  }
}

// --- Confetti on Store Save ---
function triggerConfetti() {
  const container = document.createElement('div');
  container.className = 'confetti-container';

  const colors = ['#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444'];

  for (let i = 0; i < 40; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDelay = `${Math.random() * 0.8}s`;
    piece.style.animationDuration = `${1.5 + Math.random() * 1.5}s`;
    piece.style.width = `${6 + Math.random() * 8}px`;
    piece.style.height = `${6 + Math.random() * 8}px`;
    container.appendChild(piece);
  }

  document.body.appendChild(container);
  setTimeout(() => container.remove(), 3500);
}

function showSaveSuccess(storeName) {
  // Trigger confetti
  triggerConfetti();

  // Show success overlay
  const overlay = document.createElement('div');
  overlay.className = 'save-success-overlay';
  overlay.innerHTML = `
    <div class="save-success-check"><i class="fas fa-check"></i></div>
    <div class="save-success-text"> ¡${escapeHtml(storeName) || 'Tu tienda'} está lista!</div>
  `;
  overlay.onclick = () => {
    overlay.classList.remove('active');
    setTimeout(() => overlay.remove(), 300);
  };
  document.body.appendChild(overlay);

  requestAnimationFrame(() => overlay.classList.add('active'));
  setTimeout(() => {
    overlay.classList.remove('active');
    setTimeout(() => overlay.remove(), 300);
  }, 3000);
}

window.triggerConfetti = triggerConfetti;
window.showSaveSuccess = showSaveSuccess;

// --- Swipe-to-Close Bottom Sheet ---
(function setupSwipeToClose() {
  let startY = 0;
  let currentY = 0;
  let isDragging = false;

  document.addEventListener('DOMContentLoaded', () => {
    const sheet = document.getElementById('product-detail-sheet');
    if (!sheet) return;

    const content = sheet.querySelector('.sheet-content');
    const dragHandle = sheet.querySelector('.sheet-drag-handle');
    if (!content || !dragHandle) return;

    dragHandle.addEventListener('touchstart', (e) => {
      startY = e.touches[0].clientY;
      isDragging = true;
      content.style.transition = 'none';
    }, { passive: true });

    dragHandle.addEventListener('touchmove', (e) => {
      if (!isDragging) return;
      currentY = e.touches[0].clientY;
      const deltaY = Math.max(0, currentY - startY);
      content.style.transform = `translateY(${deltaY}px)`;
    }, { passive: true });

    dragHandle.addEventListener('touchend', () => {
      if (!isDragging) return;
      isDragging = false;
      content.style.transition = '';
      const deltaY = currentY - startY;

      if (deltaY > 100) {
        // Swipe down far enough — close
        closeProductSheet();
      }
      content.style.transform = '';
    });
  });
})();

// --- Parallax Scroll Effect ---
(function setupParallax() {
  document.addEventListener('DOMContentLoaded', () => {
    const header = document.querySelector('.store-header');
    if (!header) return;

    window.addEventListener('scroll', () => {
      const scrollY = window.scrollY;
      const headerHeight = header.offsetHeight;
      if (scrollY < headerHeight * 1.5) {
        const parallaxY = scrollY * 0.4;
        header.style.backgroundPositionY = `${parallaxY}px`;
      }
    }, { passive: true });
  });
})();

// --- Animated Generation Progress ---
function animateGenerationSteps() {
  const steps = document.querySelectorAll('.ai-generating-steps .ai-step');
  if (steps.length === 0) return;

  let currentStep = 0;

  function activateStep() {
    if (currentStep >= steps.length) return;

    // Complete previous step
    if (currentStep > 0) {
      steps[currentStep - 1].classList.remove('active');
      steps[currentStep - 1].classList.add('completed');
    }

    // Activate current step
    steps[currentStep].classList.add('active');
    currentStep++;

    // Schedule next step
    if (currentStep < steps.length) {
      setTimeout(activateStep, 2000 + Math.random() * 1500);
    }
  }

  // Reset all steps
  steps.forEach(s => {
    s.classList.remove('active', 'completed');
  });

  // Start animation
  setTimeout(activateStep, 500);
}

window.animateGenerationSteps = animateGenerationSteps;

// Auto-start when generating section becomes visible
const generatingObserver = new MutationObserver((mutations) => {
  mutations.forEach((mutation) => {
    if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
      const section = document.querySelector('.ai-modal-section[data-section="generating"]');
      if (section && !section.classList.contains('hidden')) {
        animateGenerationSteps();
      }
    }
  });
});

document.addEventListener('DOMContentLoaded', () => {
  const section = document.querySelector('.ai-modal-section[data-section="generating"]');
  if (section) {
    generatingObserver.observe(section, { attributes: true, attributeFilter: ['class'] });
  }
});
