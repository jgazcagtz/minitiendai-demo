// Cart Checkout Module — extracted from cart.js
// Manages payment modals, customer info collection, order confirmation, and payment processing.
// Depends on globals: cart, storeData, customerInfo, selectedPaymentMethod (from cart.js)
// Depends on functions: showNotification (toast.js), escapeHtml (utils.js), renderCartItems, updateCartDisplay, submitOrderToServer (from cart.js)

function normalizeCheckoutPhone(value) {
  const resolver = window.MiniTiendAIStoreCapabilities;
  if (resolver?.normalizePhone) return resolver.normalizePhone(value);
  return '';
}

function resolveCheckoutCapabilities(store = getEffectiveStoreData()) {
  const resolver = window.MiniTiendAIStoreCapabilities;
  if (!resolver?.resolve) {
    console.error('MiniTiendAIStoreCapabilities is required before cart-checkout.js');
    return {
      whatsapp: { id: 'whatsapp', available: false, phone: '', url: '' },
      paypal: { id: 'paypal', available: false, url: '', sdkAvailable: false },
      mercadopago: { id: 'mercadopago', available: false, url: '' },
      available: [],
      hasOrderChannel: false
    };
  }
  return resolver.resolve(store, { paypalSdkAvailable: typeof paypal !== 'undefined' });
}

function checkoutText(key, replacements = {}, fallback = key) {
  const translated = window.StoreLocale?.t?.(key, replacements);
  if (translated && translated !== key) return translated;
  const englishFallbacks = {
    addressRequired: 'Enter the delivery address.',
    checkoutPopupBlocked: 'The browser blocked the new window. Allow pop-ups and try again; your cart is intact.',
    checkoutValidationHeading: 'Correct these fields to continue:',
    couldNotOpenProvider: 'The provider could not be opened',
    couldNotOpenWhatsapp: 'WhatsApp could not be opened',
    emailInvalid: 'Enter a valid email address.',
    openAgain: 'Open again',
    openMercadoPago: 'Open Mercado Pago',
    openPaypal: 'Open PayPal',
    openWhatsapp: 'Open WhatsApp',
    orderConflict: 'The order changed while it was being saved. Review it and try again.',
    orderNotRegistered: 'Order not registered',
    orderOffline: 'We could not connect. Check your connection; we kept your cart and details.',
    orderPendingAction: 'Order {number} is pending. Use “{provider}” to continue; payment has not been confirmed yet.',
    orderRateLimited: 'There are too many attempts. Wait a moment and try again.',
    orderRegisteredPending: 'Order {number} was registered as pending.',
    orderRegisteredTitle: 'Order registered',
    orderSaveFailed: 'We could not register the order. We kept your cart and details so you can retry.',
    phoneInvalid: 'Enter a valid phone number with 10 to 15 digits.',
    providerOpenedPending: 'Order {number} is still pending. We kept your cart until you complete the process.',
    providerOpenedTitle: 'Continue in the new window',
    registeringOrder: 'Registering order…',
    retryOrder: 'Try again',
    unregisteredWhatsappCopy: 'No order or tracking number was created. Confirm directly with the business; your cart remains saved.',
    unregisteredWhatsappTitle: 'Conversation opened without registration',
    whatsappCartMessage: 'Hello! I would like to place this order:\n\n{items}\n\n*Total:* {total}\n\nCan you confirm it?'
  };
  const template = window.StoreLocale?.getLocale?.() === 'en' && englishFallbacks[key]
    ? englishFallbacks[key]
    : fallback;
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(replacements, name) ? String(replacements[name]) : match
  ));
}

function checkoutMoney(value, entity) {
  return window.StoreFormat?.formatMoney(value, { entity }) || `$${Number(value || 0).toFixed(2)}`;
}

function checkoutDiscount(value) {
  return window.StoreFormat?.formatDiscount(value) || `-$${Number(value || 0).toFixed(2)}`;
}

const integratedPaymentLabels = Object.freeze({ stripe: 'Stripe', mercadopago: 'Mercado Pago', paypal: 'PayPal' });
let integratedPaymentRequest = 0;

function integratedCheckoutText(key) {
  const copy = {
    es: { hosted: 'Pago integrado: el proveedor confirma el resultado.', manual: 'Enlace manual: el negocio debe verificar el pago.', loading: 'Consultando pagos integrados…', unavailable: 'No pudimos consultar los pagos integrados. Puedes reabrir este paso para intentar de nuevo.', continue: 'Continuar al pago seguro', track: 'Consultar pedido', newOrder: 'Iniciar otro pedido', conflict: 'Hay un pedido registrado con datos distintos. Consulta su pago antes de iniciar otro pedido.', processed: 'Este pago ya fue procesado. Consulta el estado actual del pedido.', terminal: 'El intento de pago terminó sin un cobro confirmado. Usa “Iniciar otro pedido” para crear un pedido nuevo.', sessionFailed: 'El pedido está registrado, pero el pago todavía no está disponible. Reintenta para recuperar el mismo pedido; no se confirmó ningún pago.' },
    en: { hosted: 'Integrated payment: the provider confirms the result.', manual: 'Manual link: the business must verify payment.', loading: 'Checking integrated payment options…', unavailable: 'We could not check integrated payments. Reopen this step to try again.', continue: 'Continue to secure payment', track: 'Track order', newOrder: 'Start a new order', conflict: 'An order with different details is already registered. Check its payment before starting another order.', processed: 'This payment was already processed. Track the current order status.', terminal: 'The payment attempt ended without a confirmed charge. Use “Start a new order” to create another order.', sessionFailed: 'The order is registered, but payment is not available yet. Retry to recover the same order; no payment has been confirmed.' },
    pt: { hosted: 'Pagamento integrado: o provedor confirma o resultado.', manual: 'Link manual: a loja precisa verificar o pagamento.', loading: 'Consultando pagamentos integrados…', unavailable: 'Não foi possível consultar os pagamentos integrados. Reabra esta etapa para tentar novamente.', continue: 'Continuar para o pagamento seguro', track: 'Consultar pedido', newOrder: 'Iniciar outro pedido', conflict: 'Já existe um pedido com dados diferentes. Consulte o pagamento antes de iniciar outro pedido.', processed: 'Este pagamento já foi processado. Consulte o status atual do pedido.', terminal: 'A tentativa terminou sem uma cobrança confirmada. Use “Iniciar outro pedido” para criar outro pedido.', sessionFailed: 'O pedido foi registrado, mas o pagamento ainda não está disponível. Tente novamente para recuperar o mesmo pedido; nenhum pagamento foi confirmado.' }
  };
  return (copy[window.StoreLocale?.getLocale?.()] || copy.es)[key];
}

function validateHostedCheckoutUrl(value, method) {
  try {
    const url = new URL(value);
    const hosts = {
      stripe_checkout: ['checkout.stripe.com'],
      mercadopago_checkout: ['www.mercadopago.com.mx', 'sandbox.mercadopago.com.mx', 'www.mercadopago.com', 'sandbox.mercadopago.com'],
      paypal_checkout: ['www.paypal.com', 'www.sandbox.paypal.com']
    };
    return url.protocol === 'https:' && !url.username && !url.password && hosts[method]?.includes(url.hostname) ? url.href : '';
  } catch { return ''; }
}

async function loadIntegratedPaymentOptions(store) {
  const container = document.querySelector('.payment-methods');
  if (!container || !store?.id) return;
  const request = ++integratedPaymentRequest;
  container.querySelectorAll('[data-integrated-payment], [data-integrated-status]').forEach(node => node.remove());
  const status = document.createElement('p');
  status.dataset.integratedStatus = 'true'; status.setAttribute('role', 'status');
  status.textContent = integratedCheckoutText('loading');
  container.appendChild(status);
  try {
    const response = await fetch(`/api/payments/session?storeId=${encodeURIComponent(store.id)}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.providers)) throw new Error('Payment options unavailable');
    if (request !== integratedPaymentRequest || getEffectiveStoreData()?.id !== store.id) return;
    status.remove();
    const providers = [...new Set(data.providers.map(entry => entry.provider).filter(provider => Object.hasOwn(integratedPaymentLabels, provider)))];
    for (const provider of providers) {
      const option = document.createElement('button');
      option.type = 'button'; option.className = 'payment-option';
      option.dataset.method = `${provider}_checkout`; option.dataset.integratedPayment = 'true';
      const heading = document.createElement('h3'); heading.textContent = integratedPaymentLabels[provider];
      const description = document.createElement('p'); description.textContent = integratedCheckoutText('hosted');
      option.append(heading, description);
      option.addEventListener('click', () => {
        selectedPaymentMethod = option.dataset.method;
        openOrderConfirmModal(option.dataset.method);
      });
      container.appendChild(option);
    }
    if (providers.length) container.querySelector('.no-payment-methods')?.remove();
  } catch {
    if (request === integratedPaymentRequest) status.textContent = integratedCheckoutText('unavailable');
  }
}

function showCheckoutDialog(modal, options = {}) {
  if (!modal) return;
  if (typeof window.switchModal === 'function') {
    window.switchModal(modal, options);
  } else {
    modal.classList.remove('hidden');
    modal.classList.add('show');
    modal.setAttribute?.('aria-hidden', 'false');
    modal.removeAttribute?.('inert');
    if (window.lockModalScroll) window.lockModalScroll(modal);
    else document.body.style.overflow = 'hidden';
    options.initialFocus?.focus?.();
  }
  // The whole checkout flow (info → payment → confirm) shares one Back entry
  // because switchModal replaces its members in place (B2).
  window.MiniTiendaOverlayHistory?.push('checkout');
}

function hideCheckoutDialog(modal) {
  if (!modal) return;
  const otherCheckoutDialogOpen = ['payment-modal', 'customer-info-modal', 'order-confirm-modal']
    .some((id) => id !== modal?.id && !document.getElementById(id)?.classList.contains('hidden'));
  if (typeof window.closeModal === 'function') {
    window.closeModal(modal);
  } else {
    modal.classList.remove('show');
    modal.classList.add('hidden');
    modal.setAttribute?.('aria-hidden', 'true');
    modal.setAttribute?.('inert', '');
    if (window.unlockModalScroll) window.unlockModalScroll(modal);
    else document.body.style.overflow = '';
  }
  // Only release the Back entry when the last checkout dialog closes — the
  // payment step hides the info dialog while switching between them.
  if (!otherCheckoutDialogOpen) window.MiniTiendaOverlayHistory?.pop('checkout');
}

function openPaymentModal() {
  if (cart.length === 0) {
    showNotification(checkoutText('addProductsFirst', {}, 'Agrega productos al carrito primero'), 'warning');
    return;
  }

  renderOrderItems();

  // Reset coupon UI when payment modal opens
  resetCouponUI();
  showCheckoutDialog(paymentModal, {
    initialFocus: document.getElementById('close-payment'),
    onEscape: closePaymentModal
  });

  // Show/Hide payment/checkout options based on store configuration
  const paypalOption = document.querySelector('.payment-option[data-method="paypal"]');
  const mercadoOption = document.querySelector('.payment-option[data-method="mercadolibre"]');
  const whatsappOption = document.querySelector('.payment-option[data-method="whatsapp"]');

  let hasAnyPaymentMethod = false;

  // Get effective store data
  const effectiveStore = getEffectiveStoreData();
  const capabilities = resolveCheckoutCapabilities(effectiveStore);

  if (!effectiveStore) {
    const paymentMethodsContainer = document.querySelector('.payment-methods');
    if (paymentMethodsContainer) {
      const existingFallback = paymentMethodsContainer.querySelector('.no-payment-methods');
      if (existingFallback) existingFallback.remove();
      const fallbackMsg = document.createElement('div');
      fallbackMsg.className = 'no-payment-methods';
      fallbackMsg.innerHTML = `
        <div style="text-align: center; padding: 2rem; color: var(--text-secondary);">
          <i class="fas fa-exclamation-triangle" style="font-size: 2rem; margin-bottom: 1rem; color: #ffc107;"></i>
          <p style="margin: 0;">${checkoutText('storeInfoUnavailable', {}, 'No se pudo cargar la información del negocio.')}</p>
          <p style="margin: 0.5rem 0 0; font-size: 0.9rem;">${checkoutText('storeInfoRetry', {}, 'Por favor recarga la página e inténtalo de nuevo.')}</p>
        </div>
      `;
      paymentMethodsContainer.appendChild(fallbackMsg);
    }
    return;
  }

  if (paypalOption) {
    if (capabilities.paypal.available) {
      paypalOption.style.display = 'flex';
      hasAnyPaymentMethod = true;
      // Update text if using link
      if (capabilities.paypal.url) {
        paypalOption.querySelector('p').textContent = integratedCheckoutText('manual');
      }
    } else {
      paypalOption.style.display = 'none';
    }
  }

  if (mercadoOption) {
    if (capabilities.mercadopago.available) {
      mercadoOption.style.display = 'flex';
      hasAnyPaymentMethod = true;
      mercadoOption.querySelector('p').textContent = integratedCheckoutText('manual');
    } else {
      mercadoOption.style.display = 'none';
    }
  }

  if (whatsappOption) {
    const hasValidWhatsapp = capabilities.whatsapp.available;
    whatsappOption.style.display = hasValidWhatsapp ? 'flex' : 'none';
    if (hasValidWhatsapp) hasAnyPaymentMethod = true;
  }

  // If no payment methods are available, show a message
  const paymentMethodsContainer = document.querySelector('.payment-methods');
  if (paymentMethodsContainer) {
    // Remove existing fallback message if any
    const existingFallback = paymentMethodsContainer.querySelector('.no-payment-methods');
    if (existingFallback) existingFallback.remove();

    if (!hasAnyPaymentMethod) {
      const fallbackMsg = document.createElement('div');
      fallbackMsg.className = 'no-payment-methods';
      fallbackMsg.innerHTML = `
        <div style="text-align: center; padding: 2rem; color: var(--text-secondary);">
          <i class="fas fa-info-circle" style="font-size: 2rem; margin-bottom: 1rem; color: #ffc107;"></i>
          <p style="margin: 0;">${checkoutText('noPaymentMethod', {}, 'Esta tienda aún no tiene un método de pago disponible.')}</p>
          <p style="margin: 0.5rem 0 0; font-size: 0.9rem;">${checkoutText('noPaymentSetup', {}, 'El negocio debe configurar un enlace de pago o un número de WhatsApp válido.')}</p>
        </div>
      `;
      paymentMethodsContainer.appendChild(fallbackMsg);
    }
  }

  void loadIntegratedPaymentOptions(effectiveStore);
}

function closePaymentModal() {
  hideCheckoutDialog(paymentModal);
}

// ============================================
// TWO-STEP CHECKOUT FUNCTIONS
// ============================================

// Step 1: Open Customer Info Modal
function openCustomerInfoModal() {
  if (cart.length === 0) {
    showNotification(checkoutText('addProductsFirst', {}, 'Agrega productos al carrito primero'), 'warning');
    return;
  }

  if (!customerInfoModal) {
    console.error('Customer info modal not found');
    // Fallback to old behavior
    openPaymentModal();
    return;
  }

  // Render order preview
  renderCustomerOrderPreview();

  if (typeof loadRememberedCustomerInfo === 'function') {
    loadRememberedCustomerInfo();
  }

  // Pre-fill form if we have saved data
  const nameInput = document.getElementById('customer-name');
  const phoneInput = document.getElementById('customer-phone');
  const emailInput = document.getElementById('customer-email');
  const notesInput = document.getElementById('customer-notes');
  const addressInput = document.getElementById('customer-address');
  const addressGroup = document.getElementById('address-group');
  const rememberInput = document.getElementById('remember-customer-info');

  if (nameInput && customerInfo.name) nameInput.value = customerInfo.name;
  if (phoneInput && customerInfo.phone) phoneInput.value = customerInfo.phone;
  if (emailInput && customerInfo.email) emailInput.value = customerInfo.email;
  if (addressInput && customerInfo.address) addressInput.value = customerInfo.address;
  if (notesInput && customerInfo.notes) notesInput.value = customerInfo.notes;
  if (rememberInput && typeof hasRememberedCustomerInfoForStore === 'function') {
    rememberInput.checked = hasRememberedCustomerInfoForStore();
  }

  // Build delivery options based on store shipping config
  buildDeliveryOptions();

  // Re-query radios after buildDeliveryOptions may have replaced DOM
  const deliveryRadio = document.getElementById('delivery-type-delivery');
  const pickupRadio = document.getElementById('delivery-type-pickup');

  // Set delivery type
  if (customerInfo.deliveryType === 'delivery' && deliveryRadio) {
    deliveryRadio.checked = true;
  } else if (pickupRadio) {
    pickupRadio.checked = true;
  }

  const syncDeliveryAddress = (deliveryType) => {
    const requiresAddress = deliveryType === 'delivery';
    if (addressGroup) addressGroup.style.display = requiresAddress ? 'block' : 'none';
    if (addressInput) addressInput.required = requiresAddress;
  };

  // Setup delivery type toggle
  const deliveryTypeInputs = document.querySelectorAll('input[name="delivery-type"]');
  deliveryTypeInputs.forEach(input => {
    input.onchange = (e) => {
      syncDeliveryAddress(e.target.value);
      // Update shipping cost display
      if (typeof updateShippingDisplay === 'function') {
        updateShippingDisplay(e.target.value);
      }
    };
  });

  // Initialize shipping display for current selection
  const currentDelivery = document.querySelector('input[name="delivery-type"]:checked');
  // A delivery-only store auto-selects delivery when its options are built.
  // Reflect that selection even when the buyer's saved preference was pickup.
  syncDeliveryAddress(currentDelivery?.value || 'pickup');
  if (typeof updateShippingDisplay === 'function') {
    updateShippingDisplay(currentDelivery ? currentDelivery.value : 'pickup');
  }

  const initialFocus = (nameInput && !nameInput.value)
    ? nameInput
    : (phoneInput && !phoneInput.value)
      ? phoneInput
      : document.getElementById('close-customer-info');
  showCheckoutDialog(customerInfoModal, { initialFocus, onEscape: closeCustomerInfoModal });
}

// Build delivery option radio buttons based on store shipping config
function buildDeliveryOptions() {
  const effectiveStore = getEffectiveStoreData();
  const shipping = effectiveStore?.shipping;
  const selector = document.getElementById('delivery-type-selector');
  if (!selector) return;

  // If no shipping config, keep defaults (both pickup and delivery shown)
  if (!shipping || !shipping.enabled) {
    return;
  }

  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const hasPickup = !!shipping.pickupEnabled;
  const hasDelivery = shipping.enabled;

  let html = '';

  // Delivery option
  if (hasDelivery) {
    let deliveryLabel = checkoutText('deliveryHome', {}, 'Envío a domicilio');
    if (shipping.freeShippingThreshold && subtotal >= shipping.freeShippingThreshold) {
      deliveryLabel = checkoutText('deliveryHomeFree', {}, 'Envío a domicilio (gratis)');
    } else if (shipping.flatRate) {
      deliveryLabel = checkoutText('deliveryHomePrice', { price: checkoutMoney(shipping.flatRate) }, 'Envío a domicilio ({price})');
    }

    html += '<label class="delivery-option">' +
      '<input type="radio" name="delivery-type" value="delivery" id="delivery-type-delivery">' +
      '<div class="delivery-option-content">' +
      '<i class="fas fa-motorcycle"></i>' +
      '<span>' + deliveryLabel + '</span>' +
      '</div></label>';
  }

  // Pickup option
  if (hasPickup) {
    html += '<label class="delivery-option">' +
      '<input type="radio" name="delivery-type" value="pickup" id="delivery-type-pickup">' +
      '<div class="delivery-option-content">' +
      '<i class="fas fa-store"></i>' +
      '<span>' + checkoutText('pickupFree', {}, 'Recoger en tienda (gratis)') + '</span>' +
      '</div></label>';
  }

  // Render options and auto-select
  if (html) {
    selector.innerHTML = html;
    // If only one option, auto-select it
    const radios = selector.querySelectorAll('input[type="radio"]');
    if (radios.length === 1) {
      radios[0].checked = true;
    } else {
      // Default to pickup when both available
      const pickupRadio = selector.querySelector('#delivery-type-pickup');
      if (pickupRadio) pickupRadio.checked = true;
    }
  }
}

function closeCustomerInfoModal() {
  hideCheckoutDialog(customerInfoModal);
}

function clearCheckoutValidation() {
  const form = document.getElementById('customer-info-form');
  if (!form) return;
  form.querySelectorAll?.('[aria-invalid="true"]').forEach(field => field.setAttribute('aria-invalid', 'false'));
  form.querySelectorAll?.('.checkout-field-error').forEach(error => {
    error.textContent = '';
    error.hidden = true;
  });
  const summary = document.getElementById('checkout-validation-summary');
  if (summary) {
    summary.hidden = true;
    summary.textContent = '';
  }
}

function showCheckoutValidation(errors) {
  const summary = document.getElementById('checkout-validation-summary');
  errors.forEach(({ field, errorId, message }) => {
    field?.setAttribute?.('aria-invalid', 'true');
    const error = document.getElementById(errorId);
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  });

  if (summary) {
    summary.textContent = '';
    const heading = document.createElement('strong');
    heading.textContent = checkoutText(
      'checkoutValidationHeading',
      { count: errors.length },
      errors.length === 1 ? 'Corrige este campo para continuar:' : 'Corrige estos campos para continuar:'
    );
    const list = document.createElement('ul');
    errors.forEach(({ field, message }) => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = `#${field.id}`;
      link.textContent = message;
      item.appendChild(link);
      list.appendChild(item);
    });
    summary.appendChild(heading);
    summary.appendChild(list);
    summary.hidden = false;
    summary.focus?.();
    // The summary's error links must focus their field WITHOUT fragment
    // navigation: a same-document hash jump pushes a history entry, and the
    // overlay-history popstate handler reads it as Back-to-base and closes
    // the checkout dialog on the user (real bug caught by the responsive
    // checkout e2e). Keep the hrefs as the no-JS fallback only.
    list.querySelectorAll('a[href^="#"]').forEach(link => {
      link.addEventListener('click', event => {
        const target = document.getElementById(String(link.hash || '').slice(1));
        if (!target) return;
        event.preventDefault();
        target.focus?.();
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    });
  } else {
    errors[0]?.field?.focus?.();
  }

  showNotification(errors[0].message, 'error');
}

// Handle customer info form submission
function handleCustomerInfoSubmit(e) {
  e.preventDefault();

  const nameInput = document.getElementById('customer-name');
  const phoneInput = document.getElementById('customer-phone');
  const emailInput = document.getElementById('customer-email');
  const notesInput = document.getElementById('customer-notes');
  const deliveryTypeInputs = document.querySelectorAll('input[name="delivery-type"]');
  const addressInput = document.getElementById('customer-address');
  clearCheckoutValidation();

  const name = nameInput?.value?.trim() || '';
  const phone = phoneInput?.value?.trim() || '';
  const email = emailInput?.value?.trim() || '';
  const notes = notesInput?.value?.trim() || '';
  const address = addressInput?.value?.trim() || '';

  // Get selected delivery type
  let deliveryType = 'pickup';
  deliveryTypeInputs.forEach(input => {
    if (input.checked) {
      deliveryType = input.value;
    }
  });

  const errors = [];
  if (!name) {
    errors.push({
      field: nameInput,
      errorId: 'customer-name-error',
      message: checkoutText('nameRequired', {}, 'Ingresa tu nombre.')
    });
  }

  if (!phone) {
    errors.push({
      field: phoneInput,
      errorId: 'customer-phone-error',
      message: checkoutText('phoneRequired', {}, 'Ingresa tu número de WhatsApp.')
    });
  } else if (!normalizeCheckoutPhone(phone)) {
    errors.push({
      field: phoneInput,
      errorId: 'customer-phone-error',
      message: checkoutText('phoneInvalid', {}, 'Ingresa un teléfono válido de 10 a 15 dígitos.')
    });
  }

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push({
      field: emailInput,
      errorId: 'customer-email-error',
      message: checkoutText('emailInvalid', {}, 'Ingresa un correo electrónico válido.')
    });
  }

  if (deliveryType === 'delivery' && !address) {
    errors.push({
      field: addressInput,
      errorId: 'customer-address-error',
      message: checkoutText('addressRequired', {}, 'Ingresa la dirección de entrega.')
    });
  }

  if (errors.length > 0) {
    showCheckoutValidation(errors);
    return;
  }

  // Save customer info
  customerInfo = {
    name: name,
    phone: phone,
    email: email,
    address: address,
    deliveryType: deliveryType,
    notes: notes
  };

  const rememberInput = document.getElementById('remember-customer-info');
  if (typeof persistCustomerInfoPreference === 'function') {
    persistCustomerInfoPreference(!!rememberInput?.checked);
  }

  // Atomically replace customer information with payment.
  openPaymentModal();
}

// Step 3: Open Order Confirmation Modal
function openOrderConfirmModal(paymentMethod) {
  if (!orderConfirmModal) {
    console.error('Order confirm modal not found');
    // Fallback to old behavior
    selectPaymentMethod(paymentMethod);
    return;
  }

  if (checkoutPendingAction && checkoutPendingAction.selectedMethod !== paymentMethod) {
    checkoutPendingAction = null;
  }
  if (!checkoutPendingAction) resetCheckoutActionStatus();
  populateConfirmation(paymentMethod);
  showCheckoutDialog(orderConfirmModal, {
    initialFocus: document.getElementById('close-order-confirm'),
    onEscape: closeOrderConfirmModal
  });
}

function closeOrderConfirmModal() {
  hideCheckoutDialog(orderConfirmModal);
}

// Populate confirmation modal with order details
function populateConfirmation(paymentMethod) {
  const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  // Customer info
  const nameEl = document.getElementById('confirm-customer-name');
  const phoneEl = document.getElementById('confirm-customer-phone');
  const emailEl = document.getElementById('confirm-customer-email');
  const deliveryEl = document.getElementById('confirm-delivery-type');
  const addressEl = document.getElementById('confirm-customer-address');
  const notesEl = document.getElementById('confirm-customer-notes');

  if (nameEl) nameEl.innerHTML = `<i class="fas fa-user"></i> ${escapeHtml(customerInfo.name)}`;
  if (phoneEl) phoneEl.innerHTML = `<i class="fas fa-phone"></i> ${escapeHtml(customerInfo.phone)}`;

  // Email (optional)
  if (emailEl) {
    if (customerInfo.email) {
      emailEl.innerHTML = `<i class="fas fa-envelope"></i> ${escapeHtml(customerInfo.email)}`;
      emailEl.style.display = 'block';
    } else {
      emailEl.style.display = 'none';
    }
  }

  // Delivery type
  if (deliveryEl) {
    const deliveryLabel = customerInfo.deliveryType === 'delivery'
      ? `<i class="fas fa-truck"></i> ${checkoutText('delivery', {}, 'Entrega a domicilio')}`
      : `<i class="fas fa-store"></i> ${checkoutText('pickup', {}, 'Recoger en local')}`;
    deliveryEl.innerHTML = deliveryLabel;
    deliveryEl.style.display = 'block';
  }

  // Address (for delivery)
  if (addressEl) {
    if (customerInfo.deliveryType === 'delivery' && customerInfo.address) {
      addressEl.innerHTML = `<i class="fas fa-map-marker-alt"></i> ${escapeHtml(customerInfo.address)}`;
      addressEl.style.display = 'block';
    } else {
      addressEl.style.display = 'none';
    }
  }

  if (notesEl) {
    if (customerInfo.notes) {
      notesEl.innerHTML = `<i class="fas fa-sticky-note"></i> ${escapeHtml(customerInfo.notes)}`;
      notesEl.style.display = 'block';
    } else {
      notesEl.style.display = 'none';
    }
  }

  // Order items
  const itemsEl = document.getElementById('confirm-order-items');
  if (itemsEl) {
    itemsEl.innerHTML = cart.map(item => {
      const variantSuffix = item.selectedVariants
        ? ' <span style="font-size:0.85em;color:var(--text-secondary,#888);">(' + Object.values(item.selectedVariants).map(function (v) { return escapeHtml(v); }).join(' / ') + ')</span>'
        : '';
      return `
      <div class="confirm-order-item">
        <span>${escapeHtml(item.name)}${variantSuffix} x${item.quantity}</span>
        <span>${escapeHtml(checkoutMoney(item.price * item.quantity, item))}</span>
      </div>`;
    }).join('');
  }

  // Coupon discount in confirmation
  const confirmCouponLine = document.getElementById('confirm-coupon-line');
  const confirmCouponCode = document.getElementById('confirm-coupon-code');
  const confirmDiscountAmt = document.getElementById('confirm-discount-amount');

  let displayTotal = total;
  if (appliedCoupon && couponDiscountAmount > 0) {
    displayTotal = Math.max(0, Math.round((total - couponDiscountAmount) * 100) / 100);
    if (confirmCouponLine) confirmCouponLine.style.display = 'block';
    if (confirmCouponCode) confirmCouponCode.textContent = appliedCoupon.code;
    if (confirmDiscountAmt) confirmDiscountAmt.textContent = checkoutDiscount(couponDiscountAmount);
  } else {
    if (confirmCouponLine) confirmCouponLine.style.display = 'none';
  }

  // Add shipping cost to display total
  const currentShippingCost = (typeof shippingCost !== 'undefined') ? shippingCost : 0;
  displayTotal = Math.round((displayTotal + currentShippingCost) * 100) / 100;

  // Shipping line in confirmation
  const confirmShippingLine = document.getElementById('confirm-shipping-line');
  const confirmShippingAmt = document.getElementById('confirm-shipping-amount');
  if (currentShippingCost > 0) {
    if (confirmShippingLine) confirmShippingLine.style.display = 'block';
    if (confirmShippingAmt) confirmShippingAmt.textContent = checkoutMoney(currentShippingCost);
  } else if (customerInfo.deliveryType === 'delivery' && typeof shippingCost !== 'undefined') {
    if (confirmShippingLine) confirmShippingLine.style.display = 'block';
    if (confirmShippingAmt) confirmShippingAmt.textContent = checkoutText('free', {}, 'Gratis');
  } else {
    if (confirmShippingLine) confirmShippingLine.style.display = 'none';
  }

  // Total
  const totalEl = document.getElementById('confirm-order-total');
  if (totalEl) totalEl.textContent = checkoutMoney(displayTotal);

  // Payment method
  const methodEl = document.getElementById('confirm-payment-method');
  const methodLabels = {
    'stripe_checkout': 'Stripe',
    'mercadopago_checkout': 'Mercado Pago',
    'paypal_checkout': 'PayPal',
    'paypal': '<i class="fab fa-paypal"></i> PayPal',
    'mercadolibre': '<i class="fas fa-handshake"></i> Mercado Pago',
    'whatsapp': `<i class="fab fa-whatsapp"></i> ${checkoutText('whatsappCash', {}, 'WhatsApp / Efectivo')}`
  };
  if (methodEl) methodEl.innerHTML = methodLabels[paymentMethod] || escapeHtml(paymentMethod);

  // Show WhatsApp confirmation section if store has WhatsApp
  const whatsappSection = document.getElementById('whatsapp-confirm-section');
  const effectiveStore = getEffectiveStoreData();
  if (whatsappSection) {
    if (resolveCheckoutCapabilities(effectiveStore).whatsapp.available) {
      whatsappSection.classList.remove('hidden');
    } else {
      whatsappSection.classList.add('hidden');
    }
  }
}

/**
 * @typedef {Object} CheckoutOrderResult
 * @property {boolean} ok
 * @property {string=} orderNumber
 * @property {number=} total
 * @property {{code?: string, message?: string}=} error
 */

let checkoutPendingAction = null;
let failedCheckoutAttempt = null;
let verifiedHostedOrder = null;

function updateVerifiedNewOrderAction(orderNumber = '', status = '') {
  verifiedHostedOrder = window.canResetVerifiedPaymentStatus?.(status) ? { orderNumber, status } : null;
  const button = document.getElementById('checkout-new-order');
  if (button) { button.hidden = !verifiedHostedOrder; button.textContent = integratedCheckoutText('newOrder'); }
}

function startNewOrderAfterVerification(orderNumber = verifiedHostedOrder?.orderNumber, status = verifiedHostedOrder?.status) {
  if (!window.resetVerifiedPaymentAttempt?.(orderNumber, status)) {
    const recoveryMessages = {
      es: 'Hay otro intento de compra guardado en este navegador. Consulta el último pedido o reintenta esa compra para verificar su pago antes de iniciar otro pedido.',
      en: 'Another checkout attempt is saved in this browser. Check the last order or retry that checkout to verify its payment before starting another order.',
      pt: 'Há outra tentativa de compra salva neste navegador. Consulte o último pedido ou tente essa compra novamente para verificar o pagamento antes de iniciar outro pedido.'
    };
    showNotification(recoveryMessages[window.StoreLocale?.getLocale?.()] || recoveryMessages.es, 'error');
    return false;
  }
  checkoutPendingAction = null;
  failedCheckoutAttempt = null;
  updateVerifiedNewOrderAction();
  resetCheckoutActionStatus();
  const confirmation = document.getElementById('order-confirm-modal');
  if (confirmation) hideCheckoutDialog(confirmation);
  openCustomerInfoModal();
  return true;
}

function setCheckoutButton(label, icon = 'fa-check') {
  const button = document.getElementById('confirm-order-btn');
  if (button) button.innerHTML = `<i class="fas ${icon}"></i> ${label}`;
}

function setCheckoutActionStatus(kind, title, message) {
  const status = document.getElementById('checkout-action-status');
  const titleElement = document.getElementById('checkout-action-title');
  const messageElement = document.getElementById('checkout-action-message');
  if (!status) return;
  status.hidden = false;
  status.dataset.state = kind;
  status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  if (titleElement) titleElement.textContent = title;
  if (messageElement) messageElement.textContent = message;
  status.focus?.();
}

function resetCheckoutActionStatus() {
  failedCheckoutAttempt = null;
  updateVerifiedNewOrderAction();
  const status = document.getElementById('checkout-action-status');
  if (status) {
    status.hidden = true;
    status.removeAttribute('data-state');
  }
  const unregisteredButton = document.getElementById('continue-whatsapp-unregistered');
  if (unregisteredButton) unregisteredButton.hidden = true;
  const backButton = document.getElementById('back-to-payment');
  if (backButton) backButton.disabled = false;
  setCheckoutButton(checkoutText('confirmOrder', {}, 'Confirmar pedido'));
}

function checkoutFailureMessage(result) {
  const code = String(result?.error?.code || '').toLowerCase();
  const locale = window.StoreLocale?.getLocale?.();
  // Coupon refusals carry their own reason — mapping them to "no pudimos
  // registrar el pedido" told buyers their order failed when only the
  // coupon was rejected (2026-11 audit). Locale-direct, trilingual.
  const couponMessages = {
    coupon_not_found: { es: 'El código de descuento no existe. Revísalo o continúa sin descuento.', en: 'That discount code does not exist. Check it or continue without a discount.', pt: 'O código de desconto não existe. Confira ou continue sem desconto.' },
    coupon_invalid: { es: 'El código de descuento no es válido. Revísalo o continúa sin descuento.', en: 'The discount code is not valid. Check it or continue without a discount.', pt: 'O código de desconto não é válido. Confira ou continue sem desconto.' },
    coupon_expired: { es: 'El descuento ya expiró. Puedes continuar sin él.', en: 'The discount has expired. You can continue without it.', pt: 'O desconto expirou. Você pode continuar sem ele.' },
    coupon_inactive: { es: 'El descuento no está activo ahora. Puedes continuar sin él.', en: 'The discount is not active right now. You can continue without it.', pt: 'O desconto não está ativo agora. Você pode continuar sem ele.' },
    coupon_max_uses: { es: 'El descuento alcanzó su límite de usos. Puedes continuar sin él.', en: 'The discount reached its usage limit. You can continue without it.', pt: 'O desconto atingiu o limite de usos. Você pode continuar sem ele.' },
    coupon_min_order: { es: 'Tu pedido no alcanza el mínimo para el descuento. Agrega más productos o continúa sin él.', en: 'Your order does not reach the discount minimum. Add more items or continue without it.', pt: 'Seu pedido não atinge o mínimo do desconto. Adicione mais itens ou continue sem ele.' },
    coupon_validation_failed: { es: 'No pudimos validar el descuento. Intenta de nuevo o continúa sin él.', en: 'We could not validate the discount. Try again or continue without it.', pt: 'Não conseguimos validar o desconto. Tente novamente ou continue sem ele.' }
  };
  if (couponMessages[code]) return couponMessages[code][locale] || couponMessages[code].es;
  if (code === 'invalid_email') {
    const messages = { es: 'Revisa el correo electrónico antes de continuar.', en: 'Check the email address before continuing.', pt: 'Confira o endereço de e-mail antes de continuar.' };
    return messages[locale] || messages.es;
  }
  if (code === 'rate_limited' || code === 'too_many_requests') {
    return checkoutText('orderRateLimited', {}, 'Hay demasiados intentos. Espera un momento y vuelve a intentar.');
  }
  if (code === 'network_error' || code === 'offline') {
    return checkoutText('orderOffline', {}, 'No pudimos conectar. Revisa tu conexión; conservamos tu carrito y tus datos.');
  }
  if (code === 'conflict' || code === 'order_conflict' || code === 'idempotency_conflict' || code === 'order_idempotency_conflict') {
    return checkoutText('orderConflict', {}, 'El pedido cambió mientras se registraba. Revisa los datos y vuelve a intentar.');
  }
  return checkoutText('orderSaveFailed', {}, 'No pudimos registrar el pedido. Conservamos tu carrito y tus datos para que puedas reintentar.');
}

// WhatsApp renders *text* as bold and every \n starts a new line: buyer-typed
// content must never be able to forge message structure. Collapse asterisks
// and line breaks (plus the runs they leave) into single spaces so a crafted
// note like "*Total:* $1" cannot inject a fake total line above the real one.
function sanitizeWhatsAppText(value) {
  return String(value ?? '')
    .replace(/[*\n\r]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildWhatsAppOrderUrl(total, paymentType, orderNumber = '', serverItems = null) {
  const store = getEffectiveStoreData();
  const capability = resolveCheckoutCapabilities(store).whatsapp;
  if (!capability.available) return '';

  const isEnglish = window.StoreLocale?.getLocale?.() === 'en';
  const copy = isEnglish
    ? {
        hello: 'Hello! I would like to place an order:', order: 'Order number', customer: 'Customer',
        phone: 'Phone', delivery: 'Delivery', home: 'Home delivery', pickup: 'Store pickup',
        address: 'Address', pickupAt: 'Pick up at', notes: 'Notes', products: 'Products',
        shipping: 'Shipping', free: 'Free', coupon: 'Coupon', subtotal: 'Subtotal',
        discounted: 'Discounted total', total: 'Total', payment: 'Payment method', cash: 'Cash / arrange payment'
      }
    : {
        hello: '¡Hola! Quiero hacer un pedido:', order: 'Número de pedido', customer: 'Cliente',
        phone: 'Teléfono', delivery: 'Entrega', home: 'A domicilio', pickup: 'Recoger en local',
        address: 'Dirección', pickupAt: 'Recoger en', notes: 'Notas', products: 'Productos',
        shipping: 'Envío', free: 'Gratis', coupon: 'Cupón', subtotal: 'Subtotal',
        discounted: 'Total con descuento', total: 'Total', payment: 'Método de pago', cash: 'Efectivo / acordar pago'
      };

  // Item lines come from the server-validated order (result.items): the
  // local cart can hold stale prices from a mid-session price change, and the
  // WhatsApp receipt must add up to the server total the order was charged
  // with. The cart stays as a display fallback when no server list arrives.
  const sourceItems = Array.isArray(serverItems) && serverItems.length > 0 ? serverItems : cart;
  const orderItems = sourceItems.map(item => {
    const variantText = item.selectedVariants
      ? ` (${Object.values(item.selectedVariants).map(value => sanitizeWhatsAppText(value)).join(' / ')})`
      : '';
    return `• ${sanitizeWhatsAppText(item.name)}${variantText} x${item.quantity} - ${checkoutMoney(item.price * item.quantity, item)}`;
  }).join('\n');

  let message = `${copy.hello}\n\n`;
  if (orderNumber) message += `*${copy.order}:* ${sanitizeWhatsAppText(orderNumber)}\n\n`;
  message += `*${copy.customer}:* ${sanitizeWhatsAppText(customerInfo.name)}\n`;
  message += `*${copy.phone}:* ${sanitizeWhatsAppText(customerInfo.phone)}\n`;
  if (customerInfo.email) message += `*Email:* ${sanitizeWhatsAppText(customerInfo.email)}\n`;
  if (customerInfo.deliveryType === 'delivery') {
    message += `*${copy.delivery}:* ${copy.home}\n`;
    if (customerInfo.address) message += `*${copy.address}:* ${sanitizeWhatsAppText(customerInfo.address)}\n`;
  } else {
    message += `*${copy.delivery}:* ${copy.pickup}\n`;
    if (store?.shipping?.pickupEnabled && store.shipping.pickupAddress) {
      message += `*${copy.pickupAt}:* ${sanitizeWhatsAppText(store.shipping.pickupAddress)}\n`;
    }
  }
  if (customerInfo.notes) message += `*${copy.notes}:* ${sanitizeWhatsAppText(customerInfo.notes)}\n`;
  message += `\n*${copy.products}:*\n${orderItems}\n\n`;

  const currentShippingCost = typeof shippingCost !== 'undefined' ? shippingCost : 0;
  if (customerInfo.deliveryType === 'delivery') {
    message += `*${copy.shipping}:* ${currentShippingCost > 0 ? checkoutMoney(currentShippingCost) : copy.free}\n`;
  }
  if (appliedCoupon && couponDiscountAmount > 0) {
    const subtotal = sourceItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    message += `*${copy.coupon}:* ${sanitizeWhatsAppText(appliedCoupon.code)} (${checkoutDiscount(couponDiscountAmount)})\n`;
    message += `*${copy.subtotal}:* ${checkoutMoney(subtotal)}\n`;
    message += `*${copy.discounted}:* ${checkoutMoney(total)}\n\n`;
  } else {
    message += `*${copy.total}:* ${checkoutMoney(total)}\n\n`;
  }
  message += paymentType === 'mercadolibre'
    ? `*${copy.payment}:* Mercado Pago`
    : `*${copy.payment}:* ${copy.cash}`;

  return `${capability.url}?text=${encodeURIComponent(message)}`;
}

// Direct WhatsApp order from the cart ("Pedir por WhatsApp"): the same
// product-line + total message shape buildWhatsAppOrderUrl sends after
// checkout, without forcing the buyer through the customer-info step. The
// merchant's configured number is normalized by the shared capability
// resolver — never hardcoded.
function buildCartWhatsAppUrl() {
  if (cart.length === 0) return '';
  const capability = resolveCheckoutCapabilities().whatsapp;
  if (!capability.available) return '';
  const items = cart.map(item => {
    const variantText = item.selectedVariants
      ? ` (${Object.values(item.selectedVariants).join(' / ')})`
      : '';
    return `• ${item.name}${variantText} x${item.quantity} - ${checkoutMoney(item.price * item.quantity, item)}`;
  }).join('\n');
  const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const message = checkoutText('whatsappCartMessage', {
    items,
    total: checkoutMoney(total)
  }, '¡Hola! Quiero hacer este pedido:\n\n{items}\n\n*Total:* {total}\n\n¿Me lo pueden confirmar?');
  return `${capability.url}?text=${encodeURIComponent(message)}`;
}

function orderCartViaWhatsApp() {
  const url = buildCartWhatsAppUrl();
  if (!url) {
    showNotification(checkoutText('whatsappUnavailable', {}, 'WhatsApp no está disponible para esta tienda.'), 'error');
    return;
  }
  window.open(url, '_blank', 'noopener');
}

function showFailedCheckout(method, total, result) {
  updateVerifiedNewOrderAction();
  checkoutPendingAction = null;
  failedCheckoutAttempt = { method, total };
  const message = checkoutFailureMessage(result);
  if (['idempotency_conflict', 'order_idempotency_conflict'].includes(result?.error?.code)) {
    const lastOrder = window.getLastOrderForStore?.();
    if (lastOrder?.orderNumber) {
      checkoutPendingAction = { selectedMethod: method, orderNumber: lastOrder.orderNumber, trackOnly: true, label: integratedCheckoutText('track') };
      failedCheckoutAttempt = null;
      setCheckoutActionStatus('pending', checkoutText('orderRegisteredTitle', {}, 'Pedido registrado'), integratedCheckoutText('conflict'));
      setCheckoutButton(checkoutPendingAction.label, 'fa-search');
      return { ok: false, error: result.error, existingOrder: true };
    }
  }
  setCheckoutActionStatus('error', checkoutText('orderNotRegistered', {}, 'Pedido no registrado'), message);
  setCheckoutButton(checkoutText('retryOrder', {}, 'Reintentar'), 'fa-redo');
  const unregisteredButton = document.getElementById('continue-whatsapp-unregistered');
  if (unregisteredButton) unregisteredButton.hidden = method !== 'whatsapp';
  showNotification(message, result?.error?.code === 'rate_limited' ? 'warning' : 'error');
  return { ok: false, error: result?.error };
}

function buildPayPalOrderUrl(targetUrl, total) {
  try {
    const url = new URL(targetUrl);
    const hostname = url.hostname.toLowerCase();
    if (hostname !== 'paypal.me' && hostname !== 'www.paypal.me') return url.toString();

    const cleanPath = url.pathname.replace(/\/+$/, '');
    if (cleanPath.split('/').filter(Boolean).length !== 1) return '';
    // Qualify the amount with the store currency (paypal.me/USER/10.00MXN):
    // an unqualified amount assumes the recipient's default currency and
    // mischarges non-USD stores (ui-audit 2026-10-17 P2).
    const currency = window.StoreFormat?.currentCurrency?.() || 'MXN';
    url.pathname = `${cleanPath}/${total.toFixed(2)}${currency}`;
    return url.toString();
  } catch {
    return '';
  }
}

async function prepareCheckoutAction(selectedMethod, serverMethod, total, targetUrl) {
  const result = await saveOrderWithCustomerInfo(serverMethod, total);
  if (!result.ok) return showFailedCheckout(selectedMethod, total, result);
  window.MiniTiendGrowth?.record('order_created', {
    order_id: result.orderNumber,
    store_id: typeof currentStore !== 'undefined' ? currentStore?.id : '', method: serverMethod
  });

  const roundedServerTotal = typeof result.total === 'number' && Number.isFinite(result.total)
    ? Math.round(result.total * 100) / 100
    : null;
  const serverTotal = Number.isFinite(roundedServerTotal) ? roundedServerTotal : null;
  if (selectedMethod === 'paypal' && !(serverTotal > 0)) {
    return showFailedCheckout(selectedMethod, total, {
      ok: false,
      error: {
        code: 'invalid_order_response',
        message: 'Missing authoritative order total'
      }
    });
  }
  const actionTotal = serverTotal !== null && serverTotal >= 0 ? serverTotal : total;
  const actionUrl = selectedMethod === 'paypal'
    ? buildPayPalOrderUrl(targetUrl, actionTotal)
    : targetUrl;
  if (selectedMethod === 'paypal' && !actionUrl) {
    return showFailedCheckout(selectedMethod, total, {
      ok: false,
      error: {
        code: 'invalid_payment_link',
        message: 'Invalid PayPal payment link'
      }
    });
  }

  const labels = {
    paypal: checkoutText('openPaypal', {}, 'Abrir PayPal'),
    mercadolibre: checkoutText('openMercadoPago', {}, 'Abrir Mercado Pago'),
    whatsapp: checkoutText('openWhatsapp', {}, 'Abrir WhatsApp')
  };
  checkoutPendingAction = {
    selectedMethod,
    serverMethod,
    total: actionTotal,
    orderNumber: result.orderNumber,
    url: selectedMethod === 'paypal'
      ? actionUrl
      : (selectedMethod === 'whatsapp'
          ? buildWhatsAppOrderUrl(actionTotal, serverMethod, result.orderNumber, result.items)
          : targetUrl),
    label: labels[selectedMethod]
  };
  failedCheckoutAttempt = null;

  const unregisteredButton = document.getElementById('continue-whatsapp-unregistered');
  if (unregisteredButton) unregisteredButton.hidden = true;
  const backButton = document.getElementById('back-to-payment');
  if (backButton) backButton.disabled = true;
  setCheckoutActionStatus(
    'pending',
    checkoutText('orderRegisteredTitle', {}, 'Pedido registrado'),
    checkoutText(
      'orderPendingAction',
      { number: result.orderNumber, provider: labels[selectedMethod] },
      `El pedido ${result.orderNumber} quedó pendiente. Usa “${labels[selectedMethod]}” para continuar; todavía no se ha confirmado el pago.`
    )
  );
  setCheckoutButton(labels[selectedMethod], 'fa-external-link-alt');
  showNotification(
    checkoutText('orderRegisteredPending', { number: result.orderNumber }, `Pedido ${result.orderNumber} registrado como pendiente.`),
    'info'
  );
  return { ok: true, orderNumber: result.orderNumber, pendingAction: true };
}

async function processIntegratedPayment(method, total) {
  const result = await saveOrderWithCustomerInfo(method, total);
  if (!result.ok) return showFailedCheckout(method, total, result);
  updateVerifiedNewOrderAction(result.orderNumber, result.paymentSession?.status);
  // "Already processed by the provider" set derives from js/state-machines.js.
  const processedByProvider = window.MiniTiendAIStateMachines
    ? window.MiniTiendAIStateMachines.isBuyerProcessedPaymentStatus(result.paymentSession?.status)
    : ['paid', 'partially_refunded', 'refund_pending', 'refunded', 'disputed'].includes(result.paymentSession?.status);
  if (processedByProvider) {
    failedCheckoutAttempt = null;
    checkoutPendingAction = { selectedMethod: method, orderNumber: result.orderNumber, trackOnly: true, label: integratedCheckoutText('track') };
    setCheckoutActionStatus('pending', checkoutText('orderRegisteredTitle', {}, 'Pedido registrado'), integratedCheckoutText('processed'));
    setCheckoutButton(checkoutPendingAction.label, 'fa-search');
    return { ok: true, orderNumber: result.orderNumber, pendingAction: true };
  }
  const url = validateHostedCheckoutUrl(result.paymentSession?.url, method);
  if (!url) {
    failedCheckoutAttempt = { method, total };
    checkoutPendingAction = null;
    setCheckoutActionStatus('pending', checkoutText('orderRegisteredTitle', {}, 'Pedido registrado'), integratedCheckoutText(['failed', 'expired'].includes(result.paymentSession?.status) ? 'terminal' : 'sessionFailed'));
    setCheckoutButton(checkoutText('retryOrder', {}, 'Reintentar'), 'fa-redo');
    return { ok: false, orderNumber: result.orderNumber, error: { code: 'payment_session_unavailable' } };
  }
  checkoutPendingAction = { selectedMethod: method, serverMethod: method, total: result.total, orderNumber: result.orderNumber, url, label: integratedCheckoutText('continue') };
  failedCheckoutAttempt = null;
  document.getElementById('continue-whatsapp-unregistered')?.setAttribute('hidden', '');
  const backButton = document.getElementById('back-to-payment');
  if (backButton) backButton.disabled = true;
  setCheckoutActionStatus('pending', checkoutText('orderRegisteredTitle', {}, 'Pedido registrado'), checkoutText('orderPendingAction', { number: result.orderNumber, provider: integratedPaymentLabels[method.replace('_checkout', '')] }, `El pedido ${result.orderNumber} sigue pendiente de confirmación del proveedor.`));
  setCheckoutButton(checkoutPendingAction.label, 'fa-external-link-alt');
  return { ok: true, orderNumber: result.orderNumber, pendingAction: true };
}

function openCheckoutWindow(url) {
  if (!url) return false;
  try {
    const popup = window.open(url, '_blank');
    if (!popup) return false;
    try { popup.opener = null; } catch { /* Cross-origin windows can reject assignment. */ }
    return true;
  } catch {
    return false;
  }
}

function performPendingCheckoutAction() {
  if (!checkoutPendingAction) return false;
  if (checkoutPendingAction.trackOnly) {
    const number = checkoutPendingAction.orderNumber;
    closeOrderConfirmModal();
    const tracking = document.getElementById('order-tracking-section');
    if (tracking?.classList.contains('hidden')) window.toggleOrderTracking?.();
    const numberInput = document.getElementById('track-order-number');
    const emailInput = document.getElementById('track-order-email');
    const phoneInput = document.getElementById('track-order-phone');
    if (numberInput) numberInput.value = number;
    const storedContact = String(customerInfo.email || customerInfo.phone || '').trim();
    if (emailInput && storedContact.includes('@')) emailInput.value = storedContact;
    if (phoneInput) {
      if (!storedContact.includes('@')) phoneInput.value = storedContact;
      phoneInput.focus();
    }
    return true;
  }
  if (!openCheckoutWindow(checkoutPendingAction.url)) {
    const message = checkoutText(
      'checkoutPopupBlocked',
      {},
      'El navegador bloqueó la nueva ventana. Permite ventanas emergentes y vuelve a intentarlo; tu carrito sigue intacto.'
    );
    setCheckoutActionStatus('error', checkoutText('couldNotOpenProvider', {}, 'No se pudo abrir el proveedor'), message);
    showNotification(message, 'error');
    return false;
  }

  window.MiniTiendGrowth?.record('order_channel_open', { method: checkoutPendingAction.selectedMethod });
  setCheckoutActionStatus(
    'opened',
    checkoutText('providerOpenedTitle', {}, 'Continúa en la nueva ventana'),
    checkoutText(
      'providerOpenedPending',
      { number: checkoutPendingAction.orderNumber },
      `El pedido ${checkoutPendingAction.orderNumber} sigue pendiente. Conservamos el carrito hasta que completes el proceso.`
    )
  );
  setCheckoutButton(checkoutText('openAgain', {}, 'Abrir de nuevo'), 'fa-external-link-alt');
  return true;
}

function continueWhatsAppWithoutRegistration() {
  if (failedCheckoutAttempt?.method !== 'whatsapp') return false;
  const url = buildWhatsAppOrderUrl(failedCheckoutAttempt.total, 'whatsapp', '');
  if (!openCheckoutWindow(url)) {
    const message = checkoutText('checkoutPopupBlocked', {}, 'El navegador bloqueó WhatsApp. Permite ventanas emergentes y vuelve a intentarlo.');
    setCheckoutActionStatus('error', checkoutText('couldNotOpenWhatsapp', {}, 'No se pudo abrir WhatsApp'), message);
    showNotification(message, 'error');
    return false;
  }
  setCheckoutActionStatus(
    'unregistered',
    checkoutText('unregisteredWhatsappTitle', {}, 'Conversación abierta sin registro'),
    checkoutText(
      'unregisteredWhatsappCopy',
      {},
      'No se creó un pedido ni un número de seguimiento. Confirma directamente con el negocio; tu carrito permanece guardado.'
    )
  );
  return true;
}

// Process the confirmed order
async function processConfirmedOrder() {
  if (checkoutPendingAction) return performPendingCheckoutAction();
  window.MiniTiendGrowth?.record('begin_checkout');

  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const total = typeof getFinalTotal === 'function' ? getFinalTotal() : subtotal;

  const confirmBtn = document.getElementById('confirm-order-btn');
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${checkoutText('registeringOrder', {}, 'Registrando pedido…')}`;
  }

  try {
    switch (selectedPaymentMethod) {
      case 'stripe_checkout':
      case 'mercadopago_checkout':
      case 'paypal_checkout':
        return await processIntegratedPayment(selectedPaymentMethod, total);
      case 'paypal':
        return await processPayPalPaymentWithCustomerInfo(total);
      case 'mercadolibre':
        return await processMercadoLibrePaymentWithCustomerInfo(total);
      case 'whatsapp':
        return await processWhatsAppOrderWithCustomerInfo(total);
      default:
        showNotification(checkoutText('invalidPayment', {}, 'Método de pago no válido'), 'error');
        return { ok: false, error: { code: 'invalid_payment_method' } };
    }
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
    }
    if (checkoutPendingAction) {
      setCheckoutButton(checkoutPendingAction.label, 'fa-external-link-alt');
    } else if (failedCheckoutAttempt) {
      setCheckoutButton(checkoutText('retryOrder', {}, 'Reintentar'), 'fa-redo');
    } else {
      setCheckoutButton(checkoutText('confirmOrder', {}, 'Confirmar pedido'));
    }
  }
}

// ============================================
// PAYMENT PROCESSING WITH CUSTOMER INFO
// ============================================

async function processPayPalPaymentWithCustomerInfo(total) {
  const capability = resolveCheckoutCapabilities().paypal;
  if (!capability.url) {
    showNotification(checkoutText('paypalUnavailable', {}, 'PayPal no está disponible en este momento.'), 'error');
    return { ok: false, error: { code: 'paypal_unavailable' } };
  }
  return prepareCheckoutAction('paypal', 'paypal_link', total, capability.url);
}

async function processMercadoLibrePaymentWithCustomerInfo(total) {
  const capability = resolveCheckoutCapabilities().mercadopago;
  if (!capability.url) {
    showNotification(checkoutText('mercadoInvalid', {}, 'Mercado Pago no está disponible en este momento.'), 'error');
    return { ok: false, error: { code: 'mercadopago_unavailable' } };
  }
  return prepareCheckoutAction('mercadolibre', 'mercadopago_link', total, capability.url);
}

async function processWhatsAppOrderWithCustomerInfo(total, paymentType = 'whatsapp') {
  const capability = resolveCheckoutCapabilities().whatsapp;
  if (!capability.available) {
    showNotification(checkoutText('businessWhatsappInvalid', {}, 'El número de WhatsApp del negocio no está configurado o no es válido.'), 'error');
    return { ok: false, error: { code: 'whatsapp_unavailable' } };
  }
  return prepareCheckoutAction('whatsapp', paymentType, total, '');
}

// Server-side order creation is the only source of tracking numbers.
/** @returns {Promise<CheckoutOrderResult>} */
async function saveOrderWithCustomerInfo(paymentMethod, total, _ignoredOrderNumber = null) {
  const result = await submitOrderToServer({ paymentMethod, total });
  if (!result || typeof result.ok !== 'boolean') {
    return {
      ok: false,
      error: { code: 'invalid_order_response', message: 'Invalid order API response' }
    };
  }
  if (result?.ok && (typeof result.orderNumber !== 'string' || !result.orderNumber.trim())) {
    return {
      ok: false,
      error: { code: 'invalid_order_response', message: 'Missing server order number' }
    };
  }
  return result;
}

// Payment methods (legacy - kept for compatibility)
function selectPaymentMethod(method) {
  selectedPaymentMethod = method;
  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const total = typeof getFinalTotal === 'function' ? getFinalTotal() : subtotal;
  if (['stripe_checkout', 'mercadopago_checkout', 'paypal_checkout'].includes(method)) return processIntegratedPayment(method, total);
  if (method === 'paypal') return processPayPalPayment(total);
  if (method === 'mercadolibre') return processMercadoLibrePayment(total);
  if (method === 'whatsapp') return processWhatsAppOrder(total);
  showNotification(checkoutText('invalidPayment', {}, 'Método de pago no válido'), 'error');
  return Promise.resolve({ ok: false, error: { code: 'invalid_payment_method' } });
}

function processPayPalPayment(total) {
  return processPayPalPaymentWithCustomerInfo(total);
}

async function processMercadoLibrePayment(total) {
  return processMercadoLibrePaymentWithCustomerInfo(total);
}

async function processWhatsAppOrder(total) {
  return processWhatsAppOrderWithCustomerInfo(total);
}

// Reset coupon UI elements to their initial state.
// Called when the payment modal opens so a previously applied coupon is reflected,
// or the UI is clean for a new attempt.
function resetCouponUI() {
  const input = document.getElementById('coupon-code-input');
  const applyBtn = document.getElementById('apply-coupon-btn');
  const appliedInfo = document.getElementById('coupon-applied-info');
  const discountLine = document.getElementById('coupon-discount-line');
  const msgEl = document.getElementById('coupon-message');

  if (appliedCoupon && couponDiscountAmount > 0) {
    // A coupon is already applied — show its state
    if (input) { input.value = appliedCoupon.code; input.disabled = true; }
    if (applyBtn) applyBtn.style.display = 'none';
    if (appliedInfo) {
      appliedInfo.style.display = 'block';
      const appliedText = document.getElementById('coupon-applied-text');
      const discountDesc = appliedCoupon.discountType === 'percentage'
        ? checkoutText('couponPercent', { value: appliedCoupon.discountValue }, `${appliedCoupon.discountValue}% de descuento`)
        : checkoutText('couponFixed', { value: checkoutMoney(appliedCoupon.discountValue) }, `${checkoutMoney(appliedCoupon.discountValue)} de descuento`);
      if (appliedText) appliedText.innerHTML = `<i class="fas fa-check-circle"></i> <strong>${escapeHtml(appliedCoupon.code)}</strong> — ${discountDesc}`;
    }
    if (discountLine) {
      discountLine.style.display = 'block';
      const discountLabel = document.getElementById('discount-label');
      const discountAmount = document.getElementById('discount-amount');
      if (discountLabel) discountLabel.textContent = appliedCoupon.code;
      if (discountAmount) discountAmount.textContent = checkoutDiscount(couponDiscountAmount);
    }
    // Update total display
    const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const finalTotal = Math.max(0, subtotal - couponDiscountAmount);
    const orderTotalEl = document.getElementById('order-total-amount');
    if (orderTotalEl) orderTotalEl.textContent = checkoutMoney(finalTotal);
  } else {
    // No coupon — reset everything
    if (input) { input.value = ''; input.disabled = false; }
    if (applyBtn) { applyBtn.style.display = ''; applyBtn.disabled = false; applyBtn.textContent = checkoutText('apply', {}, 'Aplicar'); }
    if (appliedInfo) appliedInfo.style.display = 'none';
    if (discountLine) discountLine.style.display = 'none';
    if (msgEl) msgEl.style.display = 'none';
  }
}

// Window global exports for functions referenced from HTML onclick or other files
window.openPaymentModal = openPaymentModal;
window.closePaymentModal = closePaymentModal;
window.openCustomerInfoModal = openCustomerInfoModal;
window.closeCustomerInfoModal = closeCustomerInfoModal;
window.openOrderConfirmModal = openOrderConfirmModal;
window.closeOrderConfirmModal = closeOrderConfirmModal;
window.selectPaymentMethod = selectPaymentMethod;
window.normalizeCheckoutPhone = normalizeCheckoutPhone;
window.buildCartWhatsAppUrl = buildCartWhatsAppUrl;
window.orderCartViaWhatsApp = orderCartViaWhatsApp;
window.MiniTiendAICheckout = Object.freeze({
  buildWhatsAppOrderUrl,
  buildCartWhatsAppUrl,
  orderCartViaWhatsApp,
  checkoutFailureMessage,
  continueWhatsAppWithoutRegistration,
  handleCustomerInfoSubmit,
  openCheckoutWindow,
  performPendingCheckoutAction,
  processConfirmedOrder,
  resolveCheckoutCapabilities,
  loadIntegratedPaymentOptions,
  validateHostedCheckoutUrl,
  startNewOrderAfterVerification,
  saveOrderWithCustomerInfo
});

if (typeof document !== 'undefined') {
  const continueUnregisteredButton = document.getElementById('continue-whatsapp-unregistered');
  continueUnregisteredButton?.addEventListener('click', continueWhatsAppWithoutRegistration);
}
