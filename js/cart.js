// Cart functionality
let cart = [];
let storeData = null;
const cartReadOnlyPreview = new URLSearchParams(window.location.search).get('thumbnail') === '1';

// Customer info for checkout
let customerInfo = {
  name: '',
  phone: '',
  email: '',
  address: '',
  deliveryType: 'pickup', // 'delivery' or 'pickup'
  notes: ''
};

// Selected payment method
let selectedPaymentMethod = null;

// Applied coupon state
let appliedCoupon = null;       // { id, code, discountType, discountValue, ... }
let couponDiscountAmount = 0;   // Calculated discount in currency

// Shipping state
let selectedShippingMethod = null; // 'delivery' or 'pickup'
let shippingCost = 0;              // Calculated shipping cost in currency

function cartText(key, replacements) {
  return window.StoreLocale?.t(key, replacements) || key;
}

function cartMoney(value, entity) {
  return window.StoreFormat?.formatMoney(value, { entity }) || `$${Number(value || 0).toFixed(2)}`;
}

function cartDiscount(value) {
  return window.StoreFormat?.formatDiscount(value) || `-$${Number(value || 0).toFixed(2)}`;
}

function syncCartState(totalItems, totalPrice) {
  window.cart = cart;
  window.MiniTiendAI = window.MiniTiendAI || {};
  window.MiniTiendAI.cart = cart;
  window.dispatchEvent(new CustomEvent('cart-updated', {
    detail: {
      items: cart,
      totalItems: totalItems ?? cart.reduce((sum, item) => sum + item.quantity, 0),
      totalPrice: totalPrice ?? cart.reduce((sum, item) => sum + (item.price * item.quantity), 0)
    }
  }));
}

window.getCartItems = function () {
  return cart.slice();
};
syncCartState(0, 0);

// Function to set store data from store.js
window.setStoreData = function (data) {
  storeData = data;
  loadCartFromStorage();
  if (!cartReadOnlyPreview) {
    loadRememberedCustomerInfo();
    revalidateCartAgainstCatalog();
  }
  updateCartDisplay();
};

function getStoreIdForStorage() {
  const effectiveStore = storeData || window.storeData;
  if (effectiveStore && effectiveStore.id) return String(effectiveStore.id);
  const params = new URLSearchParams(window.location.search);
  const storeId = window.storeIdFromLocation ? window.storeIdFromLocation() : params.get('id');
  if (storeId) return storeId;
  const demoId = params.get('demo');
  return demoId ? `demo:${demoId}` : 'preview';
}

function getCartStorageKey() {
  return `ministore:cart:${getStoreIdForStorage()}`;
}

function getOrderIdempotencyStorageKey() {
  return `ministore:order-key:${getStoreIdForStorage()}`;
}

function getPaymentAttemptStorageKey() {
  return `ministore:payment-attempt:${getStoreIdForStorage()}`;
}

// Durable order state: the payment-resume attempt must survive the browser
// discarding the tab session while the customer is on the provider's page,
// so it lives in localStorage keyed per store (C5).
function readOrderState(storageKey) {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}
function writeOrderState(storageKey, value) {
  try { localStorage.setItem(storageKey, value); return true; } catch { return false; }
}
function removeOrderState(storageKey) {
  try { localStorage.removeItem(storageKey); } catch { /* storage unavailable */ }
}

function getSavedPaymentAttempt() {
  try {
    const saved = JSON.parse(readOrderState(getPaymentAttemptStorageKey()) || 'null');
    const payload = saved?.payload;
    if (saved?.version !== 1 || payload?.storeId !== getStoreIdForStorage() ||
        payload.idempotencyKey !== readOrderState(getOrderIdempotencyStorageKey()) ||
        !['stripe_checkout', 'mercadopago_checkout', 'paypal_checkout'].includes(payload.paymentMethod) ||
        !Array.isArray(payload.items) || !payload.items.length) return null;
    return saved;
  } catch { return null; }
}

function notifyPaymentAttemptUpdated() {
  window.dispatchEvent(new CustomEvent('payment-attempt-updated'));
}

window.getSavedPaymentAttempt = getSavedPaymentAttempt;
// Derived from js/state-machines.js. refund_pending/disputed are included
// since the 2026-11 state-machine audit: an in-flight refund or dispute must
// not dead-end the buyer (they can verify via tracking and start a new order).
window.canResetVerifiedPaymentStatus = status => (window.MiniTiendAIStateMachines
  ? window.MiniTiendAIStateMachines.isBuyerResettablePaymentStatus(status)
  : ['paid', 'partially_refunded', 'refunded', 'failed', 'expired', 'refund_pending', 'disputed'].includes(status));
window.resumeSavedPaymentAttempt = async function () {
  const saved = getSavedPaymentAttempt();
  if (!saved) return { ok: false, error: { code: 'payment_attempt_unavailable' } };
  return sendOrderRequest(saved.payload);
};

// Called only from an order-creation or contact-verified tracking response.
window.resetVerifiedPaymentAttempt = function (orderNumber, paymentStatus) {
  if (!orderNumber || !window.canResetVerifiedPaymentStatus(paymentStatus)) return false;
  try {
    const storageKey = getOrderIdempotencyStorageKey();
    const attemptKey = readOrderState(storageKey);
    // A provider can return from a custom domain to a different, empty origin.
    if (!attemptKey) return true;
    const lastOrder = getLastOrderForStore();
    if (lastOrder?.orderNumber !== orderNumber || lastOrder.idempotencyKey !== attemptKey) return false;
    const saved = getSavedPaymentAttempt();
    const itemIdentity = items => JSON.stringify(items.map(item => ({
      id: item.id, quantity: item.quantity,
      selectedVariants: Object.entries(item.selectedVariants || {}).sort(([a], [b]) => a.localeCompare(b))
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    const unchangedCart = saved && itemIdentity(saved.payload.items) === itemIdentity(cart);
    removeOrderState(storageKey);
    removeOrderState(getPaymentAttemptStorageKey());
    // Clear the purchased cart only when it still matches the frozen request.
    // Later edits belong to the next order and must survive payment recovery.
    if (unchangedCart && ['paid', 'partially_refunded', 'refunded'].includes(paymentStatus)) emptyCart({ rerender: false });
    notifyPaymentAttemptUpdated();
    return true;
  } catch {
    return false;
  }
};

function getCustomerInfoStorageKey() {
  return `ministore:customer-info:${getStoreIdForStorage()}`;
}

function getLastOrderStorageKey() {
  return `ministore:last-order:${getStoreIdForStorage()}`;
}

function readStoreJson(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn('Could not read local checkout state:', error);
    return null;
  }
}

function loadRememberedCustomerInfo() {
  const saved = readStoreJson(getCustomerInfoStorageKey());
  if (!saved || typeof saved !== 'object') return null;
  customerInfo = {
    name: saved.name || '',
    phone: saved.phone || '',
    email: saved.email || '',
    address: saved.address || '',
    deliveryType: saved.deliveryType || 'pickup',
    notes: saved.notes || ''
  };
  return { ...customerInfo };
}

function hasRememberedCustomerInfoForStore() {
  return !!readStoreJson(getCustomerInfoStorageKey());
}

function persistCustomerInfoPreference(remember) {
  try {
    if (remember) {
      localStorage.setItem(getCustomerInfoStorageKey(), JSON.stringify({
        name: customerInfo.name || '',
        phone: customerInfo.phone || '',
        email: customerInfo.email || '',
        address: customerInfo.address || '',
        deliveryType: customerInfo.deliveryType || 'pickup',
        notes: customerInfo.notes || '',
        updatedAt: new Date().toISOString()
      }));
    } else {
      localStorage.removeItem(getCustomerInfoStorageKey());
    }
  } catch (error) {
    console.warn('Could not persist checkout memory:', error);
  }
}

function saveLastOrderForStore(orderResult, submittedInfo = customerInfo) {
  if (!orderResult?.orderNumber) return;
  const contact = submittedInfo.email || submittedInfo.phone || '';
  if (!contact) return;
  try {
    localStorage.setItem(getLastOrderStorageKey(), JSON.stringify({
      orderId: orderResult.orderId || '',
      orderNumber: orderResult.orderNumber,
      idempotencyKey: readOrderState(getOrderIdempotencyStorageKey()) || '',
      contact,
      phone: submittedInfo.phone || '',
      email: submittedInfo.email || '',
      savedAt: new Date().toISOString()
    }));
  } catch (error) {
    console.warn('Could not save last order tracking state:', error);
  }
}

function getLastOrderForStore() {
  const saved = readStoreJson(getLastOrderStorageKey());
  if (!saved || !saved.orderNumber || !saved.contact) return null;
  return saved;
}

// Helper function to get effective store data (local storeData or fallback to window.storeData)
function getEffectiveStoreData() {
  // If local storeData has phone, use it; otherwise try window.storeData
  if (storeData && storeData.phone) {
    return storeData;
  }
  if (window.storeData && window.storeData.phone) {
    // Sync local storeData with window.storeData
    storeData = window.storeData;
    return storeData;
  }
  // Return whatever we have (storeData takes precedence)
  return storeData || window.storeData || null;
}

// DOM Elements
const cartIcon = document.getElementById('cart-icon');
const cartCount = document.getElementById('cart-count');
const cartModal = document.getElementById('cart-modal');
const cartItems = document.getElementById('cart-items');
const totalAmount = document.getElementById('total-amount');
const clearCartBtn = document.getElementById('clear-cart');
const checkoutBtn = document.getElementById('checkout-btn');
const closeCartBtn = document.getElementById('close-cart');

const paymentModal = document.getElementById('payment-modal');
const orderItems = document.getElementById('order-items');
const orderTotalAmount = document.getElementById('order-total-amount');
const closePaymentBtn = document.getElementById('close-payment');
const backToCartBtn = document.getElementById('back-to-cart');

// Two-step checkout modals
const customerInfoModal = document.getElementById('customer-info-modal');
const orderConfirmModal = document.getElementById('order-confirm-modal');

// Order number is now generated server-side by /api/create-order.
// This client-side fallback is only used for display strings (e.g., WhatsApp
// message) before the server confirms the real order number.
function generateOrderNumber() {
  if (window.generateOrderNumber && window.generateOrderNumber !== generateOrderNumber) {
    return window.generateOrderNumber();
  }
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const random = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
  return `PED-${year}${month}${day}-${hours}${minutes}${seconds}-${random}`;
}

// Server-side order creation — single source of truth.
// Returns { ok, orderId, orderNumber, total } on success, { ok: false, error } on failure.
async function submitOrderToServer({ paymentMethod, total, paymentId = null }) {
  const effectiveStore = getEffectiveStoreData();
  let storeId = effectiveStore?.id;
  if (!storeId) {
    storeId = window.storeIdFromLocation ? window.storeIdFromLocation() : new URLSearchParams(window.location.search).get('id');
  }

  if (!storeId) {
    console.error('submitOrderToServer: no storeId available');
    return { ok: false, error: { code: 'no_store_id', message: 'No store id' } };
  }

  const orderKey = getOrderIdempotencyStorageKey();
  const idempotencyKey = readOrderState(orderKey)
    || crypto.randomUUID();
  writeOrderState(orderKey, idempotencyKey);

  const payload = {
    storeId,
    items: cart.map(item => {
      const entry = { id: item.id, quantity: item.quantity };
      if (item.selectedVariants && Object.keys(item.selectedVariants).length > 0) {
        entry.selectedVariants = item.selectedVariants;
      }
      return entry;
    }),
    paymentMethod,
    deliveryType: customerInfo.deliveryType || 'pickup',
    customerName: customerInfo.name || '',
    customerPhone: customerInfo.phone || '',
    customerEmail: customerInfo.email || '',
    customerAddress: customerInfo.address || '',
    customerNotes: customerInfo.notes || '',
    // W10: explicit buyer opt-in for the store's marketing emails. The field
    // is only sent when consented — absence of the flag is never a consent.
    ...(document.getElementById('marketing-consent')?.checked === true && customerInfo.email
      ? { marketingConsent: true } : {}),
    locale: window.StoreLocale?.getLocale?.() || document.documentElement.lang?.slice(0, 2) || 'es',
    idempotencyKey
  };
  if (paymentId) payload.paymentId = paymentId;
  // Attach coupon data if a coupon was applied
  if (appliedCoupon && appliedCoupon.code) {
    payload.couponCode = appliedCoupon.code;
  }
  // Attach shipping data
  if (shippingCost > 0) {
    payload.shippingCost = shippingCost;
  }
  if (selectedShippingMethod) {
    payload.shippingMethod = selectedShippingMethod;
  }

  if (['stripe_checkout', 'mercadopago_checkout', 'paypal_checkout'].includes(paymentMethod)) {
    try {
      // Preserve the first exact request before transport, including a lost response.
      // Later cart edits must never overwrite the existing attempt's request.
      if (!getSavedPaymentAttempt()) {
        if (!writeOrderState(getPaymentAttemptStorageKey(), JSON.stringify({ version: 1, payload }))) {
          return { ok: false, error: { code: 'payment_attempt_storage_failed' } };
        }
        notifyPaymentAttemptUpdated();
      }
    } catch {
      return { ok: false, error: { code: 'payment_attempt_storage_failed' } };
    }
  }
  return sendOrderRequest(payload);
}

async function sendOrderRequest(payload) {
  const orderKey = getOrderIdempotencyStorageKey();
  try {
    const resp = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      console.error('submitOrderToServer failed:', resp.status, data);
      // Only an explicit server guarantee can release a rejected attempt.
      // Network errors and unmarked responses may already have created an order.
      const saved = getSavedPaymentAttempt();
      if (data.error?.orderNotCreated === true && saved &&
          payload.storeId === getStoreIdForStorage() &&
          readOrderState(orderKey) === payload.idempotencyKey &&
          JSON.stringify(saved.payload) === JSON.stringify(payload)) {
        removeOrderState(getPaymentAttemptStorageKey());
        removeOrderState(orderKey);
        notifyPaymentAttemptUpdated();
      }
      return { ok: false, error: data.error || { code: 'server_error', message: 'Order API error' } };
    }
    // Keep the same order identity during hosted payment recovery and browser return.
    // A new integrated order needs an explicit action after verified terminal status.
    const currentAttempt = payload.storeId === getStoreIdForStorage() &&
      readOrderState(orderKey) === payload.idempotencyKey;
    if (!currentAttempt) return data;
    if (!['stripe_checkout', 'mercadopago_checkout', 'paypal_checkout'].includes(payload.paymentMethod)) {
      removeOrderState(orderKey);
    } else {
      const saved = getSavedPaymentAttempt();
      try {
        if (saved?.payload.idempotencyKey === payload.idempotencyKey) {
          writeOrderState(getPaymentAttemptStorageKey(), JSON.stringify({ ...saved, orderNumber: data.orderNumber }));
        }
      } catch { /* A storage failure cannot undo the server's durable receipt. */ }
    }
    saveLastOrderForStore(data, { email: payload.customerEmail, phone: payload.customerPhone });
    notifyPaymentAttemptUpdated();
    return data;
  } catch (err) {
    console.error('submitOrderToServer network error:', err);
    return { ok: false, error: { code: 'network_error', message: err.message } };
  }
}

let cartInitialized = false;

async function runCheckoutAction(actionName, ...args) {
  try {
    if (!window.MiniTiendAICheckout && typeof window.ensureStoreCheckout === 'function') {
      await window.ensureStoreCheckout();
    }
    const action = window[actionName] || window.MiniTiendAICheckout?.[actionName];
    if (typeof action !== 'function') throw new Error('El pago no está disponible en este momento.');
    return await action(...args);
  } catch (error) {
    console.error('Checkout feature unavailable:', error);
    showNotification(error.message || 'El pago no está disponible en este momento.', 'error');
    return null;
  }
}

// Initialize cart whether the feature bundle arrived before or after DOM ready.
function initializeCart() {
  if (cartInitialized) return;
  cartInitialized = true;
  loadCartFromStorage();
  updateCartDisplay();
  setupCartEventListeners();

  // Check if storeData is already available (race condition fix)
  if (window.storeData) {
    setStoreData(window.storeData);
  }

  // Initialize cart icon state on page load — let CSS handle colors
  if (cart.length > 0) {
    cartIcon.classList.add('has-items');
  } else {
    cartIcon.classList.remove('has-items');
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeCart, { once: true });
else initializeCart();

function setupCartEventListeners() {
  // Cart modal events
  cartIcon.addEventListener('click', openCart);

  closeCartBtn.addEventListener('click', closeCart);
  clearCartBtn.addEventListener('click', clearCart);
  // Changed: Checkout now opens customer info modal first (Step 1)
  checkoutBtn.addEventListener('click', () => void runCheckoutAction('openCustomerInfoModal'));

  // Direct WhatsApp order with the cart detail (no customer-info step):
  // the message builder lives in cart-checkout.js next to the checkout
  // WhatsApp flow, so the click rides the same lazy-load path.
  const whatsappCartBtn = document.getElementById('cart-whatsapp-btn');
  if (whatsappCartBtn) {
    whatsappCartBtn.addEventListener('click', () => void runCheckoutAction('orderCartViaWhatsApp'));
  }

  // Payment modal events
  closePaymentBtn.addEventListener('click', () => void runCheckoutAction('closePaymentModal'));
  backToCartBtn.addEventListener('click', () => {
    void runCheckoutAction('openCustomerInfoModal'); // Go back to customer info, not cart
  });

  // Payment method selection - now opens confirmation modal
  document.querySelectorAll('.payment-option').forEach(option => {
    option.addEventListener('click', () => {
      selectedPaymentMethod = option.dataset.method;
      void runCheckoutAction('openOrderConfirmModal', option.dataset.method);
    });

    // Make payment options keyboard accessible
    option.setAttribute('tabindex', '0');
    option.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectedPaymentMethod = option.dataset.method;
        void runCheckoutAction('openOrderConfirmModal', option.dataset.method);
      }
    });
  });

  // Customer info modal events
  const closeCustomerInfoBtn = document.getElementById('close-customer-info');
  const backToCartFromInfoBtn = document.getElementById('back-to-cart-from-info');
  const customerInfoForm = document.getElementById('customer-info-form');

  if (closeCustomerInfoBtn) {
    closeCustomerInfoBtn.addEventListener('click', () => void runCheckoutAction('closeCustomerInfoModal'));
  }

  if (backToCartFromInfoBtn) {
    backToCartFromInfoBtn.addEventListener('click', () => {
      openCart();
    });
  }

  if (customerInfoForm) {
    customerInfoForm.addEventListener('submit', event => {
      event.preventDefault();
      void runCheckoutAction('handleCustomerInfoSubmit', event);
    });
  }

  // Order confirmation modal events
  const closeOrderConfirmBtn = document.getElementById('close-order-confirm');
  const backToPaymentBtn = document.getElementById('back-to-payment');
  const confirmOrderBtn = document.getElementById('confirm-order-btn');

  if (closeOrderConfirmBtn) {
    closeOrderConfirmBtn.addEventListener('click', () => void runCheckoutAction('closeOrderConfirmModal'));
  }

  if (backToPaymentBtn) {
    backToPaymentBtn.addEventListener('click', () => {
      void runCheckoutAction('openPaymentModal');
    });
  }

  if (confirmOrderBtn) {
    confirmOrderBtn.addEventListener('click', () => void runCheckoutAction('processConfirmedOrder'));
  }

  // Close modals when clicking outside
  window.addEventListener('click', (e) => {
    if (e.target === cartModal) {
      closeCart();
    }
    if (e.target === paymentModal) {
      void runCheckoutAction('closePaymentModal');
    }
    if (e.target === customerInfoModal) {
      void runCheckoutAction('closeCustomerInfoModal');
    }
    if (e.target === orderConfirmModal) {
      void runCheckoutAction('closeOrderConfirmModal');
    }
  });

}

// Build a unique cart key for a product + variant combination
function buildCartKey(productId, selectedVariants) {
  if (!selectedVariants || Object.keys(selectedVariants).length === 0) {
    return productId;
  }
  // Sort variant group names for a stable key (include group name to avoid collisions)
  const variantKey = Object.keys(selectedVariants)
    .sort()
    .map(function (k) { return k + ':' + selectedVariants[k]; })
    .join('_');
  return productId + '_' + variantKey;
}

// Cart operations with enhanced animations
function addToCart(product, options = {}) {
  const notify = options.notify !== false;
  const reject = (reason, message, type = 'warning') => {
    if (notify) showNotification(message, type);
    return { ok: false, reason, message, quantityAdded: 0 };
  };
  if (Array.isArray(product.variants) && product.variants.length > 0) {
    const selections = product.selectedVariants || {};
    const selectionsAreValid = product.variants.every(group => {
      const groupName = typeof group?.name === 'string' ? group.name : '';
      const options = Array.isArray(group?.options) ? group.options : [];
      if (group?.required === false && !selections[groupName]) return true;
      return groupName && options.includes(selections[groupName]);
    });
    if (!selectionsAreValid) {
      if (typeof window.openProductSheet === 'function') window.openProductSheet(product);
      return reject('variants_required', cartText('selectProductOptions'));
    }
  }

  // Stock validation: if stock is tracked (number) and is 0, block adding
  if (typeof product.stock === 'number' && product.stock === 0) {
    return reject('out_of_stock', cartText('productSoldOut', { name: product.name }), 'error');
  }

  const selectedVariants = product.selectedVariants || null;
  const cartKey = buildCartKey(product.id, selectedVariants);

  const existingItem = cart.find(item => item.cartKey === cartKey);

  // All variant lines reserve units from the same product inventory.
  if (typeof product.stock === 'number') {
    const currentQty = cart.reduce((quantity, item) => (
      String(item.id) === String(product.id) ? quantity + item.quantity : quantity
    ), 0);
    if (currentQty + 1 > product.stock) {
      return reject('stock_limit', cartText('stockLimit', { count: product.stock, name: product.name }));
    }
  }

  if (existingItem) {
    existingItem.quantity += 1;
  } else {
    const cartItem = {
      id: product.id,
      cartKey: cartKey,
      name: product.name,
      price: product.price,
      image: product.image,
      stock: typeof product.stock === 'number' ? product.stock : undefined,
      quantity: 1
    };
    if (selectedVariants && Object.keys(selectedVariants).length > 0) {
      cartItem.selectedVariants = selectedVariants;
    }
    cart.push(cartItem);
  }
  saveCartToStorage();
  updateCartDisplay();

  // Add visual feedback to the product card
  window.MiniTiendGrowth?.record('add_to_cart');
  const productId = String(product.id ?? '');
  const productCard = Array.from(document.querySelectorAll('.product-card[data-product-id]'))
    .find((candidate) => candidate.dataset.productId === productId);
  if (productCard) {
    const addButton = productCard.querySelector('.add-to-cart-btn');
    if (addButton) {
      // Add success animation to button
      addButton.classList.add('success');
      addButton.innerHTML = `<i class="fas fa-check"></i><span>${escapeHtml(cartText('added'))}</span>`;

      setTimeout(() => {
        addButton.classList.remove('success');
        addButton.innerHTML = `<i class="fas fa-shopping-cart"></i><span>${escapeHtml(cartText('addToCart'))}</span>`;
      }, 1500);
    }
  }

  if (notify) showNotification(cartText('addedToCart', { name: product.name }), 'success');
  return { ok: true, reason: null, quantityAdded: 1 };
}

function removeFromCart(cartKey) {
  cart = cart.filter(item => (item.cartKey || item.id) !== cartKey);
  saveCartToStorage();
  updateCartDisplay();
  renderCartItems();
}

function updateQuantity(cartKey, newQuantity) {
  const MAX_QUANTITY_PER_ITEM = 999;
  const item = cart.find(item => (item.cartKey || item.id) === cartKey);
  if (item) {
    const otherVariantQuantity = cart.reduce((quantity, candidate) => (
      candidate !== item && String(candidate.id) === String(item.id) ? quantity + candidate.quantity : quantity
    ), 0);
    const availableQuantity = typeof item.stock === 'number'
      ? Math.max(0, item.stock - otherVariantQuantity)
      : null;
    if (newQuantity <= 0) {
      removeFromCart(cartKey);
    } else if (availableQuantity !== null && newQuantity > availableQuantity) {
      showNotification(cartText('stockLimit', { count: item.stock, name: item.name }), 'warning');
      // Keep the other variant lines while capping this line to remaining stock.
      if (availableQuantity === 0) {
        removeFromCart(cartKey);
        return;
      }
      item.quantity = availableQuantity;
      saveCartToStorage();
      updateCartDisplay();
      renderCartItems();
    } else if (newQuantity > MAX_QUANTITY_PER_ITEM) {
      showNotification(cartText('maxUnits', { count: MAX_QUANTITY_PER_ITEM }), 'warning');
    } else {
      item.quantity = newQuantity;
      saveCartToStorage();
      updateCartDisplay();
      renderCartItems();
    }
  }
}

function emptyCart({ rerender = true } = {}) {
  cart = [];
  appliedCoupon = null;
  couponDiscountAmount = 0;
  shippingCost = 0;
  selectedShippingMethod = null;
  saveCartToStorage();
  updateCartDisplay();
  if (rerender) renderCartItems();
}

function clearCart() {
  emptyCart();
  closeCart();
  showNotification(cartText('cartCleared'), 'info');
}

function updateCartDisplay() {
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const totalPrice = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const previousCount = cartCount ? cartCount.textContent : '';
  syncCartState(totalItems, totalPrice);

  // Update cart count
  if (cartCount) {
    cartCount.textContent = totalItems;
    const label = cartText(totalItems === 1 ? 'cartCountOne' : 'cartCountMany', { count: totalItems });
    cartCount.setAttribute('aria-label', label);
  } else {
    console.error('cartCount element not found');
  }

  // Update mobile cart badge (premium feature)
  if (window.updateMobileCartBadge) {
    window.updateMobileCartBadge(totalItems);
  }

  // Update cart icon visibility and styling — CSS handles colors
  if (cartIcon) {
    if (totalItems > 0) {
      cartIcon.classList.add('has-items');
    } else {
      cartIcon.classList.remove('has-items');
    }
    // Let responsive CSS decide whether this redundant floating control is
    // visible; an inline value would override the mobile bottom navigation.
    cartIcon.style.removeProperty('display');
  }

  // Add animation to count badge
  if (cartCount && previousCount !== totalItems.toString()) {
    cartCount.style.transform = 'scale(1.2)';
    setTimeout(() => {
      cartCount.style.transform = 'scale(1)';
    }, 200);
  }
}

function setCartActionAvailability(hasItems) {
  [clearCartBtn, checkoutBtn].forEach(button => {
    if (!button) return;
    button.hidden = !hasItems;
    button.disabled = !hasItems;
    if (hasItems) button.removeAttribute('aria-disabled');
    else button.setAttribute('aria-disabled', 'true');
  });
  // "Pedir por WhatsApp" only makes sense with items in the cart AND a
  // resolvable merchant number (same capability resolver as checkout). The
  // message builder itself loads with the checkout bundle.
  const whatsappCartBtn = document.getElementById('cart-whatsapp-btn');
  if (whatsappCartBtn) {
    const whatsappReady = hasItems && Boolean(
      window.MiniTiendAIStoreCapabilities?.resolve(getEffectiveStoreData())?.whatsapp?.available
    );
    whatsappCartBtn.hidden = !whatsappReady;
    whatsappCartBtn.disabled = !whatsappReady;
  }
}

function renderCartItems() {
  setCartActionAvailability(cart.length > 0);
  if (cart.length === 0) {
    const emptyTitle = window.StoreLocale?.t('emptyTitle') || 'Tu carrito está vacío';
    const emptyCopy = window.StoreLocale?.t('emptyCopy') || 'Agrega productos para comenzar tu compra';
    const continueShopping = window.StoreLocale?.t('continueShopping') || 'Continuar comprando';
    cartItems.innerHTML = `
      <div class="empty-state">
        <i class="fas fa-shopping-cart" aria-hidden="true"></i>
        <h2>${escapeHtml(emptyTitle)}</h2>
        <p>${escapeHtml(emptyCopy)}</p>
        <button type="button" class="btn btn-primary" data-cart-action="continue" data-empty-cart-focus>
          <i class="fas fa-store" aria-hidden="true"></i>
          ${escapeHtml(continueShopping)}
        </button>
      </div>
    `;
    totalAmount.textContent = cartMoney(0);
    if (cartModal && !cartModal.classList.contains('hidden')) {
      requestAnimationFrame(() => cartItems.querySelector('[data-empty-cart-focus]')?.focus());
    }
    return;
  }

  cartItems.innerHTML = cart.map(item => {
    const key = escapeHtml(item.cartKey || item.id);
    const imageHtml = item.image
      ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" width="96" height="96" sizes="96px" loading="lazy" decoding="async" data-cart-img-fallback>`
      : '<i class="fas fa-image" aria-hidden="true"></i>';
    const variantLabel = item.selectedVariants
      ? '<div style="font-size:0.8em;color:var(--text-secondary,#888);margin-top:2px;">' + Object.entries(item.selectedVariants).map(function (e) { return escapeHtml(e[0]) + ': ' + escapeHtml(e[1]); }).join(' &middot; ') + '</div>'
      : '';
    return `
    <div class="cart-item" data-cart-key="${key}">
      <div class="cart-item-image">
        ${imageHtml}
      </div>
      <div class="cart-item-info">
        <h3>${escapeHtml(item.name)}</h3>
        ${variantLabel}
        <div class="cart-item-price">${escapeHtml(cartMoney(item.price, item))}</div>
      </div>
      <div class="cart-item-quantity" role="group" aria-label="${escapeHtml(cartText('cartQuantity'))}">
        <button class="quantity-btn minus" data-cart-action="decrement" data-cart-key="${key}" aria-label="${escapeHtml(cartText('decreaseCartQuantity'))}">
          <i class="fas fa-minus" aria-hidden="true"></i>
        </button>
        <input class="quantity quantity-input" type="number" inputmode="numeric" min="0" max="999" step="1"
          value="${item.quantity}" data-cart-key="${key}" aria-label="${escapeHtml(cartText('cartQuantity'))}">
        <button class="quantity-btn plus" data-cart-action="increment" data-cart-key="${key}" aria-label="${escapeHtml(cartText('increaseCartQuantity'))}">
          <i class="fas fa-plus" aria-hidden="true"></i>
        </button>
      </div>
      <div class="cart-item-total" aria-label="${escapeHtml(cartText('subtotal'))}">
        ${escapeHtml(cartMoney(item.price * item.quantity, item))}
      </div>
      <button class="remove-item" data-cart-action="remove" data-cart-key="${key}" aria-label="${escapeHtml(cartText('removeFromCart', { name: item.name }))}">
        <i class="fas fa-trash" aria-hidden="true"></i>
      </button>
    </div>`;
  }).join('');

  const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  totalAmount.textContent = cartMoney(total);
}

if (cartItems) {
  cartItems.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cart-action]');
    if (!btn) return;
    const cartKey = btn.dataset.cartKey || btn.dataset.productId;
    const action = btn.dataset.cartAction;
    if (action === 'increment') {
      const item = cart.find(i => (i.cartKey || i.id) === cartKey);
      if (item) updateQuantity(cartKey, item.quantity + 1);
    } else if (action === 'decrement') {
      const item = cart.find(i => (i.cartKey || i.id) === cartKey);
      if (item) updateQuantity(cartKey, item.quantity - 1);
    } else if (action === 'remove') {
      removeFromCart(cartKey);
    } else if (action === 'continue') {
      closeCart();
    }
  });

  // Editable quantity: typing a number goes through the same stock-capped
  // updateQuantity path as the +/- buttons (C5).
  cartItems.addEventListener('change', (e) => {
    const input = e.target.closest('.quantity-input');
    if (!input) return;
    const parsed = Number.parseInt(input.value, 10);
    updateQuantity(input.dataset.cartKey, Number.isFinite(parsed) ? parsed : 0);
  });
  cartItems.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const input = e.target.closest('.quantity-input');
    if (!input) return;
    e.preventDefault();
    input.blur();
  });
}

// Cart item image fallback (error does not bubble — capture listener).
// data-cart-action namespace keeps these controls out of the page-wide
// data-action dispatcher (ui-audit 2026-10-17 Phase 1).
document.addEventListener('error', (event) => {
  const img = event.target;
  if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-cart-img-fallback')) return;
  if (img.parentElement) img.parentElement.innerHTML = '<i class="fas fa-image" aria-hidden="true"></i>';
}, true);

function renderOrderItems() {
  orderItems.innerHTML = cart.map(item => {
    const variantInfo = item.selectedVariants
      ? '<div style="font-size:0.8em;color:var(--text-secondary,#888);margin-top:2px;">' + Object.values(item.selectedVariants).map(function (v) { return escapeHtml(v); }).join(' / ') + '</div>'
      : '';
    return `
    <div class="order-item">
      <div class="order-item-info">
        <h3>${escapeHtml(item.name)}</h3>
        ${variantInfo}
        <span class="order-item-quantity">x${item.quantity}</span>
      </div>
      <div class="order-item-price">
        ${escapeHtml(cartMoney(item.price * item.quantity, item))}
      </div>
    </div>`;
  }).join('');

  const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  orderTotalAmount.textContent = cartMoney(total);
}

// Modal operations with enhanced animations
function openCart() {
  renderCartItems();
  const initialFocus = cart.length === 0
    ? cartItems.querySelector('[data-empty-cart-focus]')
    : closeCartBtn;

  if (typeof window.switchModal === 'function') {
    window.switchModal(cartModal, { initialFocus, onEscape: closeCart });
  } else {
    cartModal.classList.remove('hidden');
    cartModal.classList.add('show');
    cartModal.setAttribute('aria-hidden', 'false');
    cartModal.removeAttribute('inert');
    if (window.lockModalScroll) window.lockModalScroll(cartModal);
    else document.body.style.overflow = 'hidden';
    initialFocus?.focus();
  }
  // Back closes the cart before it can exit the store (B2).
  window.MiniTiendaOverlayHistory?.push('cart');

  // Pre-warm the lazy checkout bundle so the cart's checkout/WhatsApp actions
  // run inside the original click's user-gesture window — Safari and strict
  // popup blockers kill window.open after an awaited script load.
  if (typeof window.ensureStoreCheckout === 'function') {
    window.ensureStoreCheckout().catch(() => { /* the action handlers retry the load */ });
  }

  // Add animation to cart items
  const renderedCartItems = document.querySelectorAll('.cart-item');
  renderedCartItems.forEach((item, index) => {
    item.style.opacity = '0';
    item.style.transform = 'translateY(20px)';
    setTimeout(() => {
      item.style.transition = 'all 0.3s ease';
      item.style.opacity = '1';
      item.style.transform = 'translateY(0)';
    }, index * 100);
  });

}

function closeCart() {
  if (typeof window.closeModal === 'function') {
    window.closeModal(cartModal);
  } else {
    cartModal.classList.remove('show');
    cartModal.classList.add('hidden');
    cartModal.setAttribute('aria-hidden', 'true');
    cartModal.setAttribute('inert', '');
    if (window.unlockModalScroll) window.unlockModalScroll(cartModal);
    else document.body.style.overflow = '';
  }
  window.MiniTiendaOverlayHistory?.pop('cart');
}

// Expose cart functions globally for mobile navigation
window.openCart = openCart;
window.closeCart = closeCart;
window.renderCartItems = renderCartItems;

// Render order preview in customer info modal
function renderCustomerOrderPreview() {
  const previewContainer = document.getElementById('customer-order-preview');
  const totalDisplay = document.getElementById('customer-order-total');

  if (!previewContainer) return;

  const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  previewContainer.innerHTML = cart.map(item => {
    const variantSuffix = item.selectedVariants
      ? ' <span style="font-size:0.85em;color:var(--text-secondary,#888);">(' + Object.values(item.selectedVariants).map(function (v) { return escapeHtml(v); }).join(' / ') + ')</span>'
      : '';
    return `
    <div class="order-preview-item">
      <span class="item-name">
        <span class="item-qty">x${item.quantity}</span>
        ${escapeHtml(item.name)}${variantSuffix}
      </span>
      <span class="item-price">${escapeHtml(cartMoney(item.price * item.quantity, item))}</span>
    </div>`;
  }).join('');

  if (totalDisplay) {
    totalDisplay.textContent = cartMoney(total);
  }
}

// Checkout functions — moved to cart-checkout.js

// Storage operations
function saveCartToStorage() {
  if (cartReadOnlyPreview) return;
  try {
    localStorage.setItem(getCartStorageKey(), JSON.stringify(cart));
    localStorage.removeItem('cart');
  } catch (error) {
    console.error('Error saving cart to storage:', error);
  }
}

function loadCartFromStorage() {
  if (cartReadOnlyPreview) {
    cart = [];
    syncCartState();
    return;
  }
  try {
    localStorage.removeItem('cart');
    const savedCart = localStorage.getItem(getCartStorageKey());
    if (savedCart) {
      const parsed = JSON.parse(savedCart);
      if (!Array.isArray(parsed)) { cart = []; syncCartState(); return; }
      cart = parsed.filter(item =>
        item &&
        typeof item.id === 'string' && item.id.length > 0 &&
        typeof item.name === 'string' &&
        typeof item.price === 'number' && Number.isFinite(item.price) && item.price >= 0 &&
        typeof item.quantity === 'number' && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 999
      );
      // Backfill cartKey for any items loaded from storage that lack it
      cart.forEach(function (item) {
        if (!item.cartKey) {
          item.cartKey = buildCartKey(item.id, item.selectedVariants || null);
        }
      });
      if (cart.length !== parsed.length) {
        console.warn('loadCartFromStorage: filtered out invalid cart items');
        saveCartToStorage();
      }
    }
  } catch (error) {
    console.error('Error loading cart from storage:', error);
    cart = [];
  } finally {
    syncCartState();
  }
}

function revalidateCartAgainstCatalog() {
  const catalog = Array.isArray(window.products) ? window.products : [];
  if (catalog.length === 0 || cart.length === 0) return;
  const byId = new Map(catalog.map(product => [String(product.id), product]));
  const reservedByProduct = new Map();
  cart = cart.filter(item => {
    const product = byId.get(String(item.id));
    if (!product || product.available === false) return false;
    if (!Array.isArray(product.variants) || product.variants.length === 0) return true;
    const selections = item.selectedVariants || {};
    return product.variants.every(group => {
      if (group?.required === false && !selections[group.name]) return true;
      return Array.isArray(group.options) && group.options.includes(selections[group.name]);
    });
  }).map(item => {
    const product = byId.get(String(item.id));
    const productId = String(product.id);
    const reservedQuantity = reservedByProduct.get(productId) || 0;
    const quantity = typeof product.stock === 'number'
      ? Math.min(item.quantity, Math.max(0, product.stock - reservedQuantity))
      : item.quantity;
    reservedByProduct.set(productId, reservedQuantity + quantity);
    return Object.assign({}, item, {
      name: product.name,
      price: Number(product.price),
      image: product.imageUrl || product.image || '',
      stock: typeof product.stock === 'number' ? product.stock : undefined,
      quantity
    });
  }).filter(item => item.quantity > 0);
  saveCartToStorage();
  syncCartState();
}

window.addEventListener('store-products-loaded', () => {
  revalidateCartAgainstCatalog();
  updateCartDisplay();
});

// showNotification — provided by toast.js (loaded via <script defer>)

// ============================================
// COUPON CODE APPLICATION (storefront)
// ============================================

// Apply a coupon code entered by the customer
async function applyCouponCode() {
  const input = document.getElementById('coupon-code-input');
  const msgEl = document.getElementById('coupon-message');
  const applyBtn = document.getElementById('apply-coupon-btn');
  if (!input) return;

  const code = input.value.trim().toUpperCase();
  if (!code) {
    showCouponMessage(cartText('couponEnter'), 'error');
    return;
  }

  const effectiveStore = getEffectiveStoreData();
  let storeId = effectiveStore?.id;
  if (!storeId) {
    storeId = window.storeIdFromLocation ? window.storeIdFromLocation() : new URLSearchParams(window.location.search).get('id');
  }
  if (!storeId) {
    showCouponMessage(cartText('couponStoreMissing'), 'error');
    return;
  }

  // Show loading
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
  }

  try {
    const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const response = await fetch('/api/coupons/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ storeId, code, subtotal })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      throw new Error(data?.error?.message || cartText('couponInvalid'));
    }
    const coupon = data.coupon;
    const discount = Number(data.discountAmount) || 0;
    appliedCoupon = coupon;
    couponDiscountAmount = discount;

    // Update UI
    showCouponApplied(coupon, discount, subtotal);
    showCouponMessage('', 'hide');
    resetCouponApplyBtn();

  } catch (error) {
    console.error('Error applying coupon:', error);
    showCouponMessage(error.message || cartText('couponCheckError'), 'error');
    resetCouponApplyBtn();
  }
}

// Remove applied coupon
function removeCouponCode() {
  appliedCoupon = null;
  couponDiscountAmount = 0;

  const input = document.getElementById('coupon-code-input');
  if (input) {
    input.value = '';
    input.disabled = false;
  }

  // Hide applied info
  const appliedInfo = document.getElementById('coupon-applied-info');
  if (appliedInfo) appliedInfo.style.display = 'none';

  // Hide discount line
  const discountLine = document.getElementById('coupon-discount-line');
  if (discountLine) discountLine.style.display = 'none';

  // Reset total display
  const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const orderTotalEl = document.getElementById('order-total-amount');
  if (orderTotalEl) orderTotalEl.textContent = cartMoney(total);

  // Show apply button again
  const applyBtn = document.getElementById('apply-coupon-btn');
  if (applyBtn) applyBtn.style.display = '';

  showCouponMessage(cartText('couponRemoved'), 'info');
  setTimeout(() => showCouponMessage('', 'hide'), 2000);
}

// UI helpers for coupon section
function showCouponApplied(coupon, discount, subtotal) {
  const input = document.getElementById('coupon-code-input');
  const applyBtn = document.getElementById('apply-coupon-btn');
  const appliedInfo = document.getElementById('coupon-applied-info');
  const appliedText = document.getElementById('coupon-applied-text');
  const discountLine = document.getElementById('coupon-discount-line');
  const discountLabel = document.getElementById('discount-label');
  const discountAmount = document.getElementById('discount-amount');
  const orderTotalEl = document.getElementById('order-total-amount');

  // Disable input and hide apply button
  if (input) input.disabled = true;
  if (applyBtn) applyBtn.style.display = 'none';

  // Show applied info
  const discountDesc = coupon.discountType === 'percentage'
    ? cartText('couponPercent', { value: coupon.discountValue })
    : cartText('couponFixed', { value: cartMoney(coupon.discountValue) });

  if (appliedInfo) {
    appliedInfo.style.display = 'block';
  }
  if (appliedText) {
    appliedText.innerHTML = `<i class="fas fa-check-circle"></i> <strong>${escapeHtml(coupon.code)}</strong> — ${discountDesc}`;
  }

  // Show discount line
  if (discountLine) discountLine.style.display = 'block';
  if (discountLabel) discountLabel.textContent = coupon.code;
  if (discountAmount) discountAmount.textContent = cartDiscount(discount);

  // Update total
  const newTotal = Math.max(0, subtotal - discount);
  if (orderTotalEl) orderTotalEl.textContent = cartMoney(newTotal);

  showNotification(cartText('couponApplied', { code: coupon.code, amount: cartDiscount(discount) }), 'success');
}

function showCouponMessage(text, type) {
  const msgEl = document.getElementById('coupon-message');
  if (!msgEl) return;
  if (type === 'hide' || !text) {
    msgEl.style.display = 'none';
    delete msgEl.dataset.type;
    return;
  }
  msgEl.style.display = 'block';
  // Color comes from theme vars keyed by data-type (css/store/modals.css),
  // so dark mode and custom store themes stay correct (C8).
  msgEl.dataset.type = type === 'error' ? 'error' : (type === 'info' ? 'info' : 'success');
  msgEl.textContent = text;
}

function resetCouponApplyBtn() {
  const applyBtn = document.getElementById('apply-coupon-btn');
  if (applyBtn) {
    applyBtn.disabled = false;
    applyBtn.innerHTML = escapeHtml(cartText('apply'));
  }
}

// Get the final total accounting for coupon discounts and shipping
function getFinalTotal() {
  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const discount = Number.isFinite(couponDiscountAmount) ? couponDiscountAmount : 0;
  const shipping = Number.isFinite(shippingCost) ? shippingCost : 0;
  const afterDiscount = Math.max(0, Math.round((subtotal - discount) * 100) / 100);
  return Math.round((afterDiscount + shipping) * 100) / 100;
}

// Calculate shipping cost based on store config and selected method
function calculateShippingCost(method) {
  const effectiveStore = getEffectiveStoreData();
  const shipping = effectiveStore?.shipping;
  if (!shipping || !shipping.enabled) {
    shippingCost = 0;
    selectedShippingMethod = method || 'pickup';
    return 0;
  }

  selectedShippingMethod = method || 'pickup';

  if (method === 'delivery') {
    const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    // Check if free shipping threshold is met
    if (shipping.freeShippingThreshold && subtotal >= shipping.freeShippingThreshold) {
      shippingCost = 0;
    } else {
      shippingCost = shipping.flatRate || 0;
    }
  } else {
    // pickup is free
    shippingCost = 0;
  }

  return shippingCost;
}

// Update shipping display elements in the customer info modal
function updateShippingDisplay(method) {
  const cost = calculateShippingCost(method);
  const effectiveStore = getEffectiveStoreData();
  const shipping = effectiveStore?.shipping;

  // Shipping cost display
  const costDisplay = document.getElementById('shipping-cost-display');
  if (costDisplay) {
    if (method === 'delivery' && shipping && shipping.enabled) {
      costDisplay.style.display = 'block';
      if (cost === 0) {
        costDisplay.innerHTML = `<i class="fas fa-gift free-shipping-line"></i> <strong class="free-shipping-line">${escapeHtml(cartText('freeShipping'))}</strong>`;
      } else {
        costDisplay.innerHTML = `<i class="fas fa-truck"></i> ${escapeHtml(cartText('shippingCost'))} <strong>${escapeHtml(cartMoney(cost))}</strong>`;
      }
    } else {
      costDisplay.style.display = 'none';
    }
  }

  // Pickup address display
  const pickupDisplay = document.getElementById('pickup-address-display');
  const pickupText = document.getElementById('pickup-address-text');
  if (pickupDisplay && pickupText) {
    if (method === 'pickup' && shipping && shipping.pickupEnabled && shipping.pickupAddress) {
      pickupDisplay.style.display = 'block';
      pickupText.textContent = shipping.pickupAddress;
    } else {
      pickupDisplay.style.display = 'none';
    }
  }

  // Shipping line in order preview
  const shippingLine = document.getElementById('shipping-line-preview');
  const shippingLabel = document.getElementById('shipping-line-label');
  const shippingAmount = document.getElementById('shipping-line-amount');
  if (shippingLine) {
    if (method === 'delivery' && shipping && shipping.enabled) {
      shippingLine.style.display = 'block';
      if (shippingLabel) shippingLabel.textContent = cartText(cost === 0 ? 'freeShipping' : 'shipping');
      if (shippingAmount) shippingAmount.textContent = cost === 0 ? cartText('free') : cartMoney(cost);
    } else {
      shippingLine.style.display = 'none';
    }
  }

  // Update the total display in customer order preview (account for coupon discount)
  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const discount = Number.isFinite(couponDiscountAmount) ? couponDiscountAmount : 0;
  const totalDisplay = document.getElementById('customer-order-total');
  if (totalDisplay) {
    totalDisplay.textContent = cartMoney(Math.max(0, subtotal - discount + cost));
  }
}

// Export coupon functions globally
window.applyCouponCode = applyCouponCode;
window.removeCouponCode = removeCouponCode;
window.getFinalTotal = getFinalTotal;
window.calculateShippingCost = calculateShippingCost;
window.updateShippingDisplay = updateShippingDisplay;
window.loadRememberedCustomerInfo = loadRememberedCustomerInfo;
window.hasRememberedCustomerInfoForStore = hasRememberedCustomerInfoForStore;
window.persistCustomerInfoPreference = persistCustomerInfoPreference;
window.getLastOrderForStore = getLastOrderForStore;

// Export functions for use in store.js
window.addToCart = addToCart;
window.updateQuantity = updateQuantity;
window.removeFromCart = removeFromCart;
window.openCart = openCart;
window.closeCart = closeCart;
