  (function () {
    'use strict';

    function trackingText(key) {
      return window.StoreLocale?.t(key) || key;
    }

    // Manual-link payments (PayPal/MercadoLibre) show as "Sin verificar"
    // until the merchant confirms receipt — tell the buyer their next step.
    function unverifiedHintText() {
      var hints = {
        es: 'Si ya pagaste (transferencia o enlace), avisa al negocio para que confirme tu pedido aquí.',
        en: 'If you already paid (transfer or link), let the business know so they confirm your order here.',
        pt: 'Se você já pagou (transferência ou link), avise a loja para que confirme seu pedido aqui.'
      };
      return hints[window.StoreLocale?.getLocale?.()] || hints.es;
    }

    function trackingPaymentText(status) {
      var labels = {
        es: { label: 'Pago', paid: 'Confirmado por el proveedor', pending: 'Pendiente de confirmación', unverified: 'Sin verificar: confirma con el negocio', failed: 'Fallido', expired: 'Vencido', refunded: 'Reembolsado', partially_refunded: 'Reembolso parcial', refund_pending: 'Reembolso en proceso', disputed: 'En disputa' },
        en: { label: 'Payment', paid: 'Confirmed by provider', pending: 'Awaiting confirmation', unverified: 'Unverified: confirm with the business', failed: 'Failed', expired: 'Expired', refunded: 'Refunded', partially_refunded: 'Partially refunded', refund_pending: 'Refund processing', disputed: 'Disputed' },
        pt: { label: 'Pagamento', paid: 'Confirmado pelo provedor', pending: 'Aguardando confirmação', unverified: 'Não verificado: confirme com a loja', failed: 'Falhou', expired: 'Expirado', refunded: 'Reembolsado', partially_refunded: 'Reembolso parcial', refund_pending: 'Reembolso em processamento', disputed: 'Em disputa' }
      };
      var copy = labels[window.StoreLocale?.getLocale?.()] || labels.es;
      return copy[status] || copy.pending;
    }

    // The dashboard order lifecycle writes pending/processing/completed
    // (js/dashboard-orders.js); the storefront fulfillment flow writes
    // confirmed/preparing/shipped/delivered. Both vocabularies must label,
    // or completed orders render as "Pendiente" (ui-audit 2026-10-17 P2).
    var STATUS_LABELS = {
      pending:    { key: 'statusPending',   icon: 'fas fa-clock',          tone: 'pending' },
      processing: { key: 'statusProcessing', icon: 'fas fa-spinner',       tone: 'processing' },
      confirmed:  { key: 'statusConfirmed', icon: 'fas fa-check-circle',   tone: 'confirmed' },
      preparing:  { key: 'statusPreparing', icon: 'fas fa-box-open',       tone: 'preparing' },
      shipped:    { key: 'statusShipped',   icon: 'fas fa-shipping-fast',  tone: 'shipped' },
      delivered:  { key: 'statusDelivered', icon: 'fas fa-check-double',   tone: 'delivered' },
      completed:  { key: 'statusCompleted', icon: 'fas fa-check-double',   tone: 'delivered' },
      cancelled:  { key: 'statusCancelled', icon: 'fas fa-times-circle',   tone: 'cancelled' }
    };

    window.toggleOrderTracking = function () {
      var section = document.getElementById('order-tracking-section');
      if (!section) return;
      updateLastOrderTrackingButton();
      var isHidden = section.classList.contains('hidden');
      section.classList.toggle('hidden');
      if (isHidden) {
        section.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    function updateLastOrderTrackingButton() {
      var button = document.getElementById('track-last-order-btn');
      if (!button) return;
      var lastOrder = window.getLastOrderForStore?.();
      button.classList.toggle('hidden', !lastOrder || !lastOrder.orderNumber || !lastOrder.contact);
    }

    window.fillLastOrderTracking = function () {
      var lastOrder = window.getLastOrderForStore?.();
      if (!lastOrder || !lastOrder.orderNumber || !lastOrder.contact) return;
      var section = document.getElementById('order-tracking-section');
      var numberInput = document.getElementById('track-order-number');
      var emailInput = document.getElementById('track-order-email');
      var phoneInput = document.getElementById('track-order-phone');
      if (section) section.classList.remove('hidden');
      if (numberInput) numberInput.value = lastOrder.orderNumber;
      // Prefill BOTH stored channels (legacy entries keep a single contact
      // string): the API verifies every channel the order kept, and a
      // phone-only order no longer dead-ends the lookup.
      var legacyContact = String(lastOrder.contact || '').trim();
      var storedEmail = String(lastOrder.email || '').trim() || (legacyContact.indexOf('@') !== -1 ? legacyContact : '');
      var storedPhone = String(lastOrder.phone || '').trim() || (legacyContact && legacyContact.indexOf('@') === -1 ? legacyContact : '');
      if (emailInput && storedEmail) emailInput.value = storedEmail;
      if (phoneInput && storedPhone) phoneInput.value = storedPhone;
      updateLastOrderTrackingButton();
      window.trackOrder?.();
    };

    function localizeTrackingContactFields() {
      var copy = {
        es: { email: 'Correo del Pedido', emailPh: 'Ej: tu@email.com', phone: 'Teléfono del Pedido', phonePh: 'Ej: 55 1234 5678', hint: 'Usa el teléfono y/o el correo que registraste al comprar.', invalidPhone: 'Ingresa el teléfono usado en el pedido (10 a 15 dígitos).' },
        en: { email: 'Order Email', emailPh: 'e.g. you@example.com', phone: 'Order Phone', phonePh: 'e.g. 55 1234 5678', hint: 'Use the phone and/or email you gave at checkout.', invalidPhone: 'Enter the phone used for the order (10 to 15 digits).' },
        pt: { email: 'E-mail do Pedido', emailPh: 'Ex.: voce@exemplo.com', phone: 'Telefone do Pedido', phonePh: 'Ex.: 55 1234 5678', hint: 'Use o telefone e/ou e-mail informado na compra.', invalidPhone: 'Informe o telefone usado no pedido (10 a 15 dígitos).' }
      }[window.StoreLocale?.getLocale?.()] || {};
      var set = function (id, text) {
        var el = document.getElementById(id);
        if (el && text) el.textContent = text;
      };
      set('track-order-email-label', copy.email);
      set('track-order-phone-label', copy.phone);
      set('track-order-contact-hint', copy.hint);
      var ph = function (id, text) {
        var el = document.getElementById(id);
        if (el && text) el.placeholder = text;
      };
      ph('track-order-email', copy.emailPh);
      ph('track-order-phone', copy.phonePh);
      return copy;
    }

    document.addEventListener('DOMContentLoaded', function () {
      updateLastOrderTrackingButton();
      localizeTrackingContactFields();
    });

    window.trackOrder = async function () {
      var orderNum   = (document.getElementById('track-order-number').value || '').trim();
      var email      = (document.getElementById('track-order-email')?.value || '').trim();
      var contact    = (document.getElementById('track-order-phone').value || '').trim();
      var resultsDiv = document.getElementById('order-tracking-results');
      var btn        = document.getElementById('track-order-btn');

      var phone = contact.replace(/\D/g, '');

      if (email && email.indexOf('@') === -1) {
        // Inline error instead of silently dropping the channel.
        resultsDiv.innerHTML =
          '<div class="tracking-inline-error" role="alert">' +
            '<i class="fas fa-exclamation-circle" aria-hidden="true"></i>' +
            escapeHtml(trackingText('invalidTrackingEmail')) +
          '</div>';
        resultsDiv.classList.remove('hidden');
        return;
      }
      // At least one channel is required; the API verifies every channel the
      // order actually stored (email-only orders used to dead-end here).
      if (!orderNum || (!phone && !email)) return;

      if (phone && (phone.length < 10 || phone.length > 15)) {
        var fieldCopy = localizeTrackingContactFields();
        resultsDiv.innerHTML =
          '<div style="text-align:center;padding:16px;color:#ef4444;font-size:0.95rem;">' +
            '<i class="fas fa-exclamation-circle" style="font-size:1.5rem;margin-bottom:8px;display:block;"></i>' +
            escapeHtml(fieldCopy.invalidPhone || trackingText('invalidTrackingContact')) +
          '</div>';
        resultsDiv.classList.remove('hidden');
        return;
      }

      // Show loading state
      var originalHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="loading-spinner"></span> ' + escapeHtml(trackingText('searching'));
      resultsDiv.classList.add('hidden');
      resultsDiv.innerHTML = '';

      try {
        // The API verifies every channel the order stored; the query carries
        // whichever channels the buyer provided. storeId scopes the lookup to
        // this storefront so a shared order number + contact pair can never
        // cross tenants.
        var contactQuery = '';
        if (phone) contactQuery += '&phone=' + encodeURIComponent(phone);
        if (email && email.indexOf('@') !== -1) contactQuery += '&email=' + encodeURIComponent(email);
        var storeId = String(window.storeData?.id || '').trim();
        if (storeId) contactQuery += '&storeId=' + encodeURIComponent(storeId);
        var url = '/api/track-order?orderNumber=' + encodeURIComponent(orderNum) + contactQuery;
        var resp = await fetch(url);
        var data = await resp.json();

        if (resp.status === 429) {
          resultsDiv.innerHTML =
            '<div class="tracking-inline-error" role="alert">' +
              '<i class="fas fa-hourglass-half" aria-hidden="true"></i>' +
              escapeHtml(trackingText('rateLimitedTracking')) +
            '</div>';
          resultsDiv.classList.remove('hidden');
          return;
        }

        if (!resp.ok || !data.ok) {
          resultsDiv.innerHTML =
            '<div style="text-align:center;padding:16px;color:#ef4444;font-size:0.95rem;">' +
              '<i class="fas fa-exclamation-circle" style="font-size:1.5rem;margin-bottom:8px;display:block;"></i>' +
              escapeHtml(data.error?.message || trackingText('orderNotFound')) +
            '</div>';
          resultsDiv.classList.remove('hidden');
          return;
        }

        // Build result HTML
        var statusInfo = STATUS_LABELS[data.status] || STATUS_LABELS.pending;
        var itemsHtml = (data.items || []).map(function (item) {
          return '<div class="tracking-row">' +
            '<span class="tracking-row-value">' + escapeHtml(item.name) + '</span>' +
            '<span class="tracking-row-value" style="font-weight:600;">x' + escapeHtml(String(item.quantity)) + '</span>' +
          '</div>';
        }).join('');

        var dateStr = '';
        if (data.createdAt) {
          try {
            var d = new Date(data.createdAt);
            dateStr = d.toLocaleDateString(document.documentElement.lang || 'es-MX', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          } catch (_) { dateStr = data.createdAt; }
        }

        resultsDiv.innerHTML =
          '<div class="tracking-result-card">' +
            /* Status banner — tone tokens keep contrast in both themes */
            '<div class="tracking-status-banner" data-tone="' + statusInfo.tone + '">' +
              '<i class="' + statusInfo.icon + '" style="font-size:1.4rem;display:block;margin-bottom:4px;" aria-hidden="true"></i>' +
              '<div style="font-weight:700;font-size:1.05rem;">' + escapeHtml(trackingText(statusInfo.key)) + '</div>' +
            '</div>' +
            /* Order details */
            '<div style="padding:16px;">' +
            '<p><strong>' + escapeHtml(trackingPaymentText('label')) + ':</strong> ' + escapeHtml(trackingPaymentText(data.paymentStatus || 'unverified')) + '</p>' +
            /* Manual-link payments (PayPal/MercadoLibre links) report as
               unverified until the merchant confirms — say what to do next
               instead of leaving a bare "Sin verificar" (2026-11 audit). */
            ((data.paymentStatus || 'unverified') === 'unverified'
              ? '<p style="font-size:0.85rem;color:var(--text-secondary,#666);margin:-6px 0 10px;">' +
                escapeHtml(unverifiedHintText()) + '</p>'
              : '') +
            '<div class="tracking-row">' +
              '<span style="color:var(--text-secondary, #888);">' + escapeHtml(trackingText('orderLabel')) + '</span>' +
              '<span class="tracking-row-value" style="font-weight:600;">' + escapeHtml(data.orderNumber) + '</span>' +
            '</div>' +
            (data.storeName ? '<div class="tracking-row">' +
              '<span style="color:var(--text-secondary, #888);">' + escapeHtml(trackingText('store')) + '</span>' +
              '<span class="tracking-row-value" style="font-weight:600;">' + escapeHtml(data.storeName) + '</span>' +
            '</div>' : '') +
            (dateStr ? '<div class="tracking-row">' +
              '<span style="color:var(--text-secondary, #888);">' + escapeHtml(trackingText('dateLabel')) + '</span>' +
              '<span class="tracking-row-value">' + escapeHtml(dateStr) + '</span>' +
            '</div>' : '') +
            /* Items */
            '<div style="margin-bottom:12px;">' +
            '<div style="font-weight:600;font-size:0.9rem;margin-bottom:6px;">' + escapeHtml(trackingText('productsLabel')) + '</div>' +
            itemsHtml +
            '</div>' +
            /* Total */
            '<div class="tracking-row" style="padding-top:10px;border-top:2px solid var(--border-color, #e2e8f0);font-size:1.05rem;font-weight:700;">' +
              '<span>' + escapeHtml(trackingText('total').replace(':', '')) + '</span>' +
              '<span class="tracking-row-value">' + escapeHtml(window.StoreFormat?.formatMoney(data.total, { currency: data.currency }) || ('$' + Number(data.total).toFixed(2))) + '</span>' +
            '</div>' +
            '</div>' +
          '</div>';
        resultsDiv.classList.remove('hidden');

        // Delivered orders never asked for a review (2026-11 audit): the
        // tracking card for delivered/completed orders opens the existing
        // per-product review form on the first ordered product still in the
        // catalog.
        if (data.status === 'delivered' || data.status === 'completed') {
          var reviewLabels = { es: '¿Ya lo recibiste? Deja una reseña', en: 'Got it already? Leave a review', pt: 'Já recebeu? Deixe uma avaliação' };
          var reviewButton = document.createElement('button');
          reviewButton.type = 'button';
          reviewButton.className = 'btn btn-primary';
          reviewButton.style.marginTop = '10px';
          reviewButton.textContent = reviewLabels[window.StoreLocale?.getLocale?.()] || reviewLabels.es;
          reviewButton.addEventListener('click', function () {
            var openSheetForReview = function () {
              var firstItemId = (data.items || []).map(function (item) { return item.id; }).filter(Boolean)[0];
              var product = (window.products || []).find(function (candidate) { return candidate && candidate.id === firstItemId; });
              if (!product || typeof window.openProductSheet !== 'function') {
                window.showNotification?.(
                  (window.StoreLocale?.getLocale?.() === 'en' ? 'This product is no longer in the catalog.' :
                   window.StoreLocale?.getLocale?.() === 'pt' ? 'Este produto não está mais no catálogo.' :
                   'Este producto ya no está en el catálogo.'), 'info');
                return;
              }
              window.openProductSheet(product);
              // The review form lives collapsed inside the product sheet —
              // open and scroll to it once the sheet renders.
              setTimeout(function () {
                try {
                  var toggle = document.getElementById('review-form-toggle');
                  if (toggle) {
                    toggle.click();
                    toggle.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                } catch (_) { /* sheet not ready — the buyer can open reviews manually */ }
              }, 400);
            };
            // The product sheet is a lazy feature: a buyer who never opened
            // "Detalles" has no window.openProductSheet yet (found by the
            // buyer-journey e2e, 2026-11-21). Load it on demand before opening.
            if (typeof window.openProductSheet !== 'function' && typeof window.ensureStoreProductSheet === 'function') {
              window.ensureStoreProductSheet().then(openSheetForReview, openSheetForReview);
            } else {
              openSheetForReview();
            }
          });
          resultsDiv.appendChild(reviewButton);
        }

        // Offer a fresh attempt only after a contact-verified server result.
        // Set derives from js/state-machines.js (refund/dispute included).
        const mayStartNewOrder = window.MiniTiendAIStateMachines
          ? window.MiniTiendAIStateMachines.isBuyerResettablePaymentStatus(data.paymentStatus)
          : ['paid', 'partially_refunded', 'refunded', 'failed', 'expired', 'refund_pending', 'disputed'].includes(data.paymentStatus);
        if (mayStartNewOrder) {
          var newOrderLabels = { es: 'Iniciar otro pedido', en: 'Start a new order', pt: 'Iniciar outro pedido' };
          var newOrderButton = document.createElement('button');
          newOrderButton.type = 'button'; newOrderButton.className = 'btn btn-outline';
          newOrderButton.textContent = newOrderLabels[window.StoreLocale?.getLocale?.()] || newOrderLabels.es;
          newOrderButton.addEventListener('click', async function () {
            await window.ensureStoreCheckout?.();
            window.MiniTiendAICheckout?.startNewOrderAfterVerification(data.orderNumber, data.paymentStatus);
          });
          resultsDiv.appendChild(newOrderButton);
        }

      } catch (err) {
        resultsDiv.innerHTML =
          '<div style="text-align:center;padding:16px;color:#ef4444;font-size:0.95rem;">' +
            '<i class="fas fa-wifi" style="font-size:1.5rem;margin-bottom:8px;display:block;"></i>' +
            escapeHtml(trackingText('connectionError')) +
          '</div>';
        resultsDiv.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    };
  })();
