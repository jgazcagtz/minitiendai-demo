// Dashboard Reviews Module — moderation surface for the store owner
// Depends on globals: currentStore (dashboard.js), window.db (firebase.js)
// Depends on functions: escapeHtml (utils.js), showNotification (toast.js)
// Depends on: loadAllStoreReviews, reviewHelpers (store-reviews.js or inline)
//
// ui-audit 2026-10-17 P3: status colors ride --status-* tokens (dark-mode
// contrast), rows wrap at 360px, the owner average counts approved reviews
// only, approve/reject both arm, the reject form lands after the card, and
// copy is localized es/en/pt like dashboard-payments.js.

(function () {
  'use strict';

  const PAGE_SIZE = 20;

  const COPY = Object.freeze({
    es: Object.freeze({
      dateLocale: 'es-ES',
      anonymous: 'Anónimo',
      product: 'Producto',
      empty: 'Aún no hay reseñas de clientes.',
      emptyHint: 'Las reseñas aparecerán aquí cuando tus clientes valoren tus productos.',
      reviewsTotal: '{count} reseñas publicadas',
      pendingCount: '{count} en revisión',
      rejectedCount: '{count} rechazadas',
      appealCount: '{count} en apelación',
      pending: 'Pendiente',
      rejected: 'Rechazada',
      appeal: 'En apelación',
      approve: 'Aprobar',
      approveArmed: '¿Aprobar?',
      reject: 'Rechazar',
      rejectArmed: '¿Rechazar?',
      rejectReasonLabel: 'Motivo del rechazo',
      rejectReasonPlaceholder: 'Motivo del rechazo (visible para el cliente)',
      rejectReasonShort: 'Escribe un motivo breve para el rechazo.',
      confirmReject: 'Confirmar rechazo',
      sending: 'Enviando…',
      cancel: 'Cancelar',
      rejectReasonPrefix: 'Motivo del rechazo: ',
      appealNote: 'En apelación: MiniTiendAI resolverá si la reseña se publica.',
      appealClarifies: 'El autor aclara: ',
      approvedToast: 'Reseña aprobada y publicada.',
      replyLabel: 'Respuesta del negocio:',
      replySuggest: 'Responder con IA',
      replyPanelLabel: 'Sugerencias de respuesta',
      replyLoading: 'Generando 3 variantes de respuesta…',
      replyPickHint: 'Elige una variante, edítala y publícala:',
      replyTextareaLabel: 'Respuesta del negocio a la reseña',
      replyPublish: 'Publicar respuesta',
      replyPublishedToast: 'Respuesta publicada. Ya es visible en tu tienda.',
      replyError: 'No se pudieron generar respuestas. Inténtalo de nuevo.',
      replyPremium: 'Responder reseñas con IA es parte de MiniTiendAI Premium.',
      rejectedToast: 'Reseña rechazada. El autor puede apelar.',
      reloadHint: 'Actualiza la página para moderar reseñas.',
      loadError: 'Error al cargar las reseñas.',
      loadMore: 'Cargar más reseñas',
      loading: 'Cargando reseñas...'
    }),
    en: Object.freeze({
      dateLocale: 'en-US',
      anonymous: 'Anonymous',
      product: 'Product',
      empty: 'No customer reviews yet.',
      emptyHint: 'Reviews will appear here when your customers rate your products.',
      reviewsTotal: '{count} published reviews',
      pendingCount: '{count} in review',
      rejectedCount: '{count} rejected',
      appealCount: '{count} in appeal',
      pending: 'Pending',
      rejected: 'Rejected',
      appeal: 'In appeal',
      approve: 'Approve',
      approveArmed: 'Approve?',
      reject: 'Reject',
      rejectArmed: 'Reject?',
      rejectReasonLabel: 'Rejection reason',
      rejectReasonPlaceholder: 'Rejection reason (visible to the customer)',
      rejectReasonShort: 'Write a short reason for the rejection.',
      confirmReject: 'Confirm rejection',
      sending: 'Sending…',
      cancel: 'Cancel',
      rejectReasonPrefix: 'Rejection reason: ',
      appealNote: 'In appeal: MiniTiendAI will decide whether the review is published.',
      appealClarifies: 'The author clarifies: ',
      approvedToast: 'Review approved and published.',
      replyLabel: 'Business reply:',
      replySuggest: 'Reply with AI',
      replyPanelLabel: 'Reply suggestions',
      replyLoading: 'Generating 3 reply variants…',
      replyPickHint: 'Pick a variant, edit it, and publish:',
      replyTextareaLabel: 'Business reply to the review',
      replyPublish: 'Publish reply',
      replyPublishedToast: 'Reply published. It is now visible in your store.',
      replyError: 'We could not generate replies. Please try again.',
      replyPremium: 'AI review replies are part of MiniTiendAI Premium.',
      rejectedToast: 'Review rejected. The author can appeal.',
      reloadHint: 'Reload the page to moderate reviews.',
      loadError: 'Error loading reviews.',
      loadMore: 'Load more reviews',
      loading: 'Loading reviews...'
    }),
    pt: Object.freeze({
      dateLocale: 'pt-BR',
      anonymous: 'Anônimo',
      product: 'Produto',
      empty: 'Ainda não há avaliações de clientes.',
      emptyHint: 'As avaliações aparecerão aqui quando seus clientes avaliarem seus produtos.',
      reviewsTotal: '{count} avaliações publicadas',
      pendingCount: '{count} em revisão',
      rejectedCount: '{count} rejeitadas',
      appealCount: '{count} em apelação',
      pending: 'Pendente',
      rejected: 'Rejeitada',
      appeal: 'Em apelação',
      approve: 'Aprovar',
      approveArmed: 'Aprovar?',
      reject: 'Rejeitar',
      rejectArmed: 'Rejeitar?',
      rejectReasonLabel: 'Motivo da rejeição',
      rejectReasonPlaceholder: 'Motivo da rejeição (visível para o cliente)',
      rejectReasonShort: 'Escreva um motivo breve para a rejeição.',
      confirmReject: 'Confirmar rejeição',
      sending: 'Enviando…',
      cancel: 'Cancelar',
      rejectReasonPrefix: 'Motivo da rejeição: ',
      appealNote: 'Em apelação: o MiniTiendAI decidirá se a avaliação será publicada.',
      appealClarifies: 'O autor esclarece: ',
      approvedToast: 'Avaliação aprovada e publicada.',
      replyLabel: 'Resposta do negócio:',
      replySuggest: 'Responder com IA',
      replyPanelLabel: 'Sugestões de resposta',
      replyLoading: 'Gerando 3 variantes de resposta…',
      replyPickHint: 'Escolha uma variante, edite-a e publique:',
      replyTextareaLabel: 'Resposta do negócio à avaliação',
      replyPublish: 'Publicar resposta',
      replyPublishedToast: 'Resposta publicada. Já está visível na sua loja.',
      replyError: 'Não foi possível gerar respostas. Tente novamente.',
      replyPremium: 'Responder avaliações com IA faz parte do MiniTiendAI Premium.',
      rejectedToast: 'Avaliação rejeitada. O autor pode recorrer.',
      reloadHint: 'Recarregue a página para moderar avaliações.',
      loadError: 'Erro ao carregar avaliações.',
      loadMore: 'Carregar mais avaliações',
      loading: 'Carregando avaliações...'
    })
  });

  function normalizeLocale(value) {
    var locale = String(value || '').toLowerCase();
    if (locale === 'pt' || locale.indexOf('pt-') === 0 || locale.indexOf('pt_') === 0) return 'pt';
    if (locale === 'en' || locale.indexOf('en-') === 0 || locale.indexOf('en_') === 0) return 'en';
    return 'es';
  }

  function reviewsText(key, replacements) {
    var documentLang = typeof document !== 'undefined' && document.documentElement ? document.documentElement.lang : '';
    var locale = typeof window.resolveLocale === 'function'
      ? window.resolveLocale()
      : normalizeLocale(documentLang);
    var value = COPY[locale][key] || COPY.es[key] || key;
    return String(value).replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
      return replacements && Object.prototype.hasOwnProperty.call(replacements, name)
        ? String(replacements[name])
        : match;
    });
  }

  // ============================================
  // HELPERS (inline copies in case store-reviews.js is not loaded)
  // ============================================

  function renderStars(rating) {
    if (window.reviewHelpers && window.reviewHelpers.renderStars) {
      return window.reviewHelpers.renderStars(rating);
    }
    var html = '';
    for (var i = 1; i <= 5; i++) {
      html += i <= rating
        ? '<i class="fas fa-star" style="color:#f59e0b;"></i>'
        : '<i class="fas fa-star" style="color:#d1d5db;"></i>';
    }
    return html;
  }

  function formatDate(createdAt) {
    if (!createdAt) return '';
    var date = createdAt.toDate ? createdAt.toDate() : new Date(createdAt);
    return date.toLocaleDateString(reviewsText('dateLocale'), { year: 'numeric', month: 'short', day: 'numeric' });
  }

  /**
   * Load store reviews. Uses the shared function if available,
   * otherwise queries Firestore directly.
   */
  async function loadReviews(storeId, limit) {
    limit = limit || PAGE_SIZE;
    if (typeof window.loadAllStoreReviews === 'function') {
      return window.loadAllStoreReviews(storeId, limit);
    }

    // Fallback direct query
    if (!storeId || !window.db) return [];
    try {
      var snapshot;
      try {
        snapshot = await window.db
          .collection('stores').doc(storeId)
          .collection('reviews')
          .orderBy('createdAt', 'desc')
          .limit(limit)
          .get();
      } catch (err) {
        if (err.code === 'failed-precondition') {
          snapshot = await window.db
            .collection('stores').doc(storeId)
            .collection('reviews')
            .limit(limit)
            .get();
        } else {
          throw err;
        }
      }
      var reviews = [];
      snapshot.forEach(function (doc) {
        reviews.push(Object.assign({ id: doc.id }, doc.data()));
      });
      reviews.sort(function (a, b) {
        var da = a.createdAt && a.createdAt.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
        var db2 = b.createdAt && b.createdAt.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
        return db2 - da;
      });
      return reviews.slice(0, limit);
    } catch (error) {
      console.error('Error loading dashboard reviews:', error);
      throw error;
    }
  }

  // ============================================
  // RENDER DASHBOARD REVIEWS
  // ============================================

  var loadedCount = 0;

  function renderDashboardReviews(reviews, hasMore) {
    var container = document.getElementById('dashboard-reviews-list');
    if (!container) return;
    loadedCount = reviews.length;

    if (!reviews || reviews.length === 0) {
      container.innerHTML =
        '<div style="text-align:center; padding:40px; color:var(--text-secondary, #718096);">' +
        '<i class="fas fa-comment-dots" style="font-size:2.5rem; margin-bottom:12px; opacity:0.4; display:block;"></i>' +
        '<p style="margin:0; font-size:0.95rem;">' + escapeHtml(reviewsText('empty')) + '</p>' +
        '<p style="margin:6px 0 0; font-size:0.85rem; opacity:0.7;">' + escapeHtml(reviewsText('emptyHint')) + '</p>' +
        '</div>';
      return;
    }

    // The owner's public average counts approved reviews only — pending
    // and rejected entries never inflate the stars shoppers might see.
    var approved = reviews.filter(function (r) {
      var status = r.status === undefined ? 'approved' : r.status;
      return status === 'approved';
    });
    var pendingCount = reviews.filter(function (r) { return r.status === 'pending'; }).length;
    var rejectedCount = reviews.filter(function (r) { return r.status === 'rejected'; }).length;
    var appealCount = reviews.filter(function (r) { return r.status === 'appeal'; }).length;

    var totalRating = approved.reduce(function (s, r) { return s + (r.rating || 0); }, 0);
    var avgRating = approved.length ? Math.round((totalRating / approved.length) * 10) / 10 : 0;

    var html = '';

    // Summary bar
    html += '<div style="display:flex; align-items:center; gap:16px; padding:16px 20px; background:var(--bg-body, #f7f8fa); border-radius:12px; margin-bottom:16px; flex-wrap:wrap;">';
    html += '<div style="font-size:2rem; font-weight:800; color:var(--text-color, #1a202c);">' + avgRating.toFixed(1) + '</div>';
    html += '<div>';
    html += '<div style="display:flex; gap:2px; font-size:1rem;">' + renderStars(Math.round(avgRating)) + '</div>';
    html += '<div style="font-size:0.85rem; color:var(--text-secondary, #718096);">' + escapeHtml(reviewsText('reviewsTotal', { count: approved.length })) + '</div>';
    html += '</div>';
    var moderationCounts = [
      pendingCount ? reviewsText('pendingCount', { count: pendingCount }) : '',
      rejectedCount ? reviewsText('rejectedCount', { count: rejectedCount }) : '',
      appealCount ? reviewsText('appealCount', { count: appealCount }) : ''
    ].filter(Boolean);
    if (moderationCounts.length) {
      html += '<div style="display:flex; gap:8px; flex-wrap:wrap; margin-left:auto;">';
      moderationCounts.forEach(function (label) {
        html += '<span class="dashboard-review-badge" data-status="pending">' + escapeHtml(label) + '</span>';
      });
      html += '</div>';
    }
    html += '</div>';

    // Reviews list
    reviews.forEach(function (review) {
      html += '<div class="dashboard-review-item">';

      // Header row (wraps — Aprobar/Rechazar must never clip at 360px)
      html += '<div class="dashboard-review-header">';
      html += '<div class="dashboard-review-identity">';
      var initial = (review.reviewerName || '?').charAt(0).toUpperCase();
      html += '<div style="width:32px; height:32px; border-radius:50%; background:var(--primary-color, #6366f1); color:white; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:0.85rem; flex-shrink:0;">' + escapeHtml(initial) + '</div>';
      html += '<div style="min-width:0;">';
      html += '<div style="font-weight:600; font-size:0.9rem; color:var(--text-color, #1a202c);">' + escapeHtml(review.reviewerName || reviewsText('anonymous')) + '</div>';
      html += '<div style="font-size:0.8rem; color:var(--text-secondary, #718096); overflow-wrap:anywhere;">' + escapeHtml(review.productName || reviewsText('product')) + '</div>';
      html += '</div>';
      html += '</div>';
      // Audit B1: moderation replaces hard delete — owners approve/reject
      // pending reviews; appeals are resolved by MiniTiendAI.
      var status = review.status === undefined ? 'approved' : review.status;
      var statusBadge = status !== 'approved'
        ? '<span class="dashboard-review-badge" data-status="' + escapeHtml(status) + '">' + escapeHtml(reviewsText(status === 'appeal' ? 'appeal' : status)) + '</span>'
        : '';

      html += '<div class="dashboard-review-meta">';
      if (statusBadge) html += statusBadge;
      html += '<div style="font-size:0.75rem; color:var(--text-tertiary, #a0aec0);">' + escapeHtml(formatDate(review.createdAt)) + '</div>';
      if (review.id && status === 'pending') {
        html += '<button type="button" class="dashboard-review-approve" data-review-id="' + escapeHtml(review.id) + '"' +
          ' aria-label="' + escapeHtml(reviewsText('approve') + ': ' + (review.reviewerName || reviewsText('anonymous'))) + '">' +
          escapeHtml(reviewsText('approve')) + '</button>';
        html += '<button type="button" class="dashboard-review-reject" data-review-id="' + escapeHtml(review.id) + '"' +
          ' aria-label="' + escapeHtml(reviewsText('reject') + ': ' + (review.reviewerName || reviewsText('anonymous'))) + '">' +
          escapeHtml(reviewsText('reject')) + '</button>';
      }
      html += '</div>';
      html += '</div>';

      // Stars
      html += '<div style="display:flex; gap:2px; font-size:0.85rem; margin-bottom:6px;">' + renderStars(review.rating || 0) + '</div>';

      // Comment
      if (review.comment) {
        html += '<p style="margin:0; font-size:0.9rem; color:var(--text-secondary, #4a5568); line-height:1.5; word-break:break-word;">' + escapeHtml(review.comment) + '</p>';
      }

      if (status === 'rejected' && review.moderationReason) {
        html += '<p class="dashboard-review-note dashboard-review-note--rejected">' + escapeHtml(reviewsText('rejectReasonPrefix') + review.moderationReason) + '</p>';
      }
      if (status === 'appeal') {
        html += '<p class="dashboard-review-note dashboard-review-note--appeal">' + escapeHtml(reviewsText('appealNote')) + '</p>';
        if (review.appealMessage) {
          html += '<p class="dashboard-review-note dashboard-review-note--appeal">' + escapeHtml(reviewsText('appealClarifies') + review.appealMessage) + '</p>';
        }
      }

      // W9 (premium): merchant reply to an approved review. The suggestion
      // flow never auto-publishes — the merchant edits and clicks publish.
      if (status === 'approved' && review.ownerReply?.text) {
        html += '<p class="dashboard-review-note dashboard-review-note--reply" data-owner-reply>' +
          '<strong>' + escapeHtml(reviewsText('replyLabel')) + '</strong> ' +
          escapeHtml(review.ownerReply.text) + '</p>';
      }
      if (status === 'approved' && review.id) {
        var store = window.currentStore;
        // The always-loaded js/premium-plan.js decides (expiry included).
        var premium = Boolean(window.MiniTiendAIPremiumUi?.isPremium?.(store));
        if (premium) {
          html += '<button type="button" class="dashboard-review-reply" data-review-id="' + escapeHtml(review.id) + '">' +
            '<i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> ' + escapeHtml(reviewsText('replySuggest')) +
            '</button>';
        }
      }

      html += '</div>';
    });

    if (hasMore) {
      html += '<button type="button" class="dashboard-review-load-more">' + escapeHtml(reviewsText('loadMore')) + '</button>';
    }

    container.innerHTML = html;
  }

  // ============================================
  // MODERATION (audit B1: approve / reject with reason; no hard delete)
  // ============================================

  async function moderateReview(storeId, reviewId, action, reason, button) {
    if (!window.StoreApi || !window.StoreApi.authenticatedRequest) {
      showNotification(reviewsText('reloadHint'), 'error');
      return;
    }
    if (button) button.disabled = true;
    try {
      var result = await window.StoreApi.authenticatedRequest('/api/reviews-moderate', {
        body: { storeId: storeId, reviewId: reviewId, action: action, ...(reason ? { reason: reason } : {}) }
      });
      showNotification(result.status === 'approved' ? reviewsText('approvedToast') : reviewsText('rejectedToast'), 'success');
      loadDashboardReviews();
    } catch (error) {
      console.error('Error moderating review:', error);
      if (button) button.disabled = false;
      showNotification(error.message || reviewsText('loadError'), 'error');
    }
  }

  function mountRejectReasonForm(button, storeId, reviewId) {
    var row = document.createElement('div');
    row.style.cssText = 'display:flex; gap:8px; margin:8px 0 0; align-items:center; flex-wrap:wrap;';
    var input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 300;
    input.placeholder = reviewsText('rejectReasonPlaceholder');
    input.style.cssText = 'flex:1; min-width:180px; min-height:var(--control-min-size, 44px); padding:6px 10px; border:1px solid var(--border-color, #e2e8f0); border-radius:8px; font-size:0.8rem;';
    input.setAttribute('aria-label', reviewsText('rejectReasonLabel'));
    var confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = reviewsText('confirmReject');
    confirmBtn.className = 'btn btn-outline';
    confirmBtn.style.cssText = 'min-height:var(--control-min-size, 44px); padding:6px 12px; font-size:0.78rem; white-space:nowrap;';
    confirmBtn.addEventListener('click', function () {
      var reason = input.value.trim();
      if (reason.length < 3) {
        input.focus();
        showNotification(reviewsText('rejectReasonShort'), 'warning');
        return;
      }
      confirmBtn.disabled = true;
      confirmBtn.textContent = reviewsText('sending');
      moderateReview(storeId, reviewId, 'reject', reason, confirmBtn);
      row.remove();
    });
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = reviewsText('cancel');
    cancelBtn.className = 'btn btn-outline';
    cancelBtn.style.cssText = 'min-height:var(--control-min-size, 44px); padding:6px 12px; font-size:0.78rem; white-space:nowrap;';
    cancelBtn.addEventListener('click', function () { row.remove(); });
    row.append(input, confirmBtn, cancelBtn);
    // The form belongs after the whole card — mounting it inside the
    // wrapping header row clipped it at small widths (ui-audit P3).
    var card = button.closest('.dashboard-review-item');
    if (card && card.parentNode) card.parentNode.insertBefore(row, card.nextSibling);
    input.focus();
  }

  function armButton(button, plainKey, armedKey) {
    if (button.dataset.armed === 'true') return true;
    button.dataset.armed = 'true';
    button.textContent = reviewsText(armedKey);
    setTimeout(function () {
      if (!button.isConnected) return;
      button.dataset.armed = 'false';
      button.textContent = reviewsText(plainKey);
    }, 4000);
    return false;
  }

  // W9: the AI reply panel — three editable variants, publish only on an
  // explicit merchant click through the moderated reply action.
  async function mountReplyPanel(button, storeId, reviewId) {
    var card = button.closest('.dashboard-review-item');
    if (!card) return;
    var existing = card.parentNode.querySelector('.dashboard-reply-panel[data-review-id="' + reviewId + '"]');
    if (existing) { existing.remove(); return; }
    document.querySelectorAll('.dashboard-reply-panel').forEach(function (panel) { panel.remove(); });

    var panel = document.createElement('div');
    panel.className = 'dashboard-reply-panel';
    panel.dataset.reviewId = reviewId;
    panel.style.cssText = 'margin:8px 0 12px; padding:12px; border:1px solid var(--border-color, #e2e8f0); border-radius:10px; background:var(--bg-body, #f7f8fa);';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', reviewsText('replyPanelLabel'));
    var status = document.createElement('p');
    status.style.cssText = 'margin:0 0 8px; font-size:0.82rem; color:var(--text-secondary, #718096);';
    status.textContent = reviewsText('replyLoading');
    panel.appendChild(status);
    var textarea = document.createElement('textarea');
    textarea.maxLength = 500;
    textarea.rows = 3;
    textarea.style.cssText = 'width:100%; min-height:72px; padding:8px 10px; border:1px solid var(--border-color, #e2e8f0); border-radius:8px; font-size:0.85rem; margin:8px 0;';
    textarea.setAttribute('aria-label', reviewsText('replyTextareaLabel'));
    textarea.hidden = true;
    var choices = document.createElement('div');
    choices.style.cssText = 'display:flex; flex-direction:column; gap:6px;';
    var publish = document.createElement('button');
    publish.type = 'button';
    publish.className = 'btn btn-primary btn-small';
    publish.textContent = reviewsText('replyPublish');
    publish.disabled = true;
    publish.hidden = true;
    publish.addEventListener('click', async function () {
      publish.disabled = true;
      try {
        await window.StoreApi.authenticatedRequest('/api/reviews-moderate', {
          body: { storeId: storeId, reviewId: reviewId, action: 'reply', reply: textarea.value }
        });
        showNotification(reviewsText('replyPublishedToast'), 'success');
        panel.remove();
        loadDashboardReviews();
      } catch (error) {
        publish.disabled = false;
        showNotification(error.message || reviewsText('replyError'), 'error');
      }
    });
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-outline btn-small';
    cancel.textContent = reviewsText('cancel');
    cancel.addEventListener('click', function () { panel.remove(); });
    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex; gap:8px;';
    actions.append(publish, cancel);

    try {
      var result = await window.StoreApi.authenticatedRequest('/api/ai-review-reply', {
        body: { storeId: storeId, reviewId: reviewId }
      });
      var suggestions = Array.isArray(result?.suggestions) ? result.suggestions : [];
      if (!suggestions.length) throw new Error('empty');
      status.textContent = reviewsText('replyPickHint');
      suggestions.forEach(function (text) {
        var option = document.createElement('button');
        option.type = 'button';
        option.className = 'btn btn-outline btn-small dashboard-reply-option';
        option.style.cssText = 'text-align:left; white-space:normal; font-size:0.8rem; min-height:0;';
        option.textContent = text;
        option.addEventListener('click', function () {
          textarea.value = text;
          textarea.hidden = false;
          publish.hidden = false;
          publish.disabled = false;
          textarea.focus();
        });
        choices.appendChild(option);
      });
    } catch (error) {
      status.textContent = error?.code === 'premium_required'
        ? reviewsText('replyPremium')
        : reviewsText('replyError');
    }
    panel.append(status, choices, textarea, actions);
    if (card.parentNode) card.parentNode.insertBefore(panel, card.nextSibling);
  }

  function handleModerateClick(event) {
    var store = window.currentStore;
    if (!store || !store.id) return;
    var loadMore = event.target.closest('.dashboard-review-load-more');
    if (loadMore) {
      reviewsPageSize += PAGE_SIZE;
      loadDashboardReviews();
      return;
    }
    // W9: AI reply suggestions (premium) for an approved review.
    var reply = event.target.closest('.dashboard-review-reply');
    if (reply) {
      if (reply.disabled) return;
      void mountReplyPanel(reply, store.id, reply.dataset.reviewId);
      return;
    }
    // Both actions arm on the first tap — approve firing instantly while
    // reject armed made the pair feel inconsistent (ui-audit P3).
    var approve = event.target.closest('.dashboard-review-approve');
    if (approve) {
      if (approve.disabled) return;
      if (!armButton(approve, 'approve', 'approveArmed')) return;
      moderateReview(store.id, approve.dataset.reviewId, 'approve', '', approve);
      return;
    }
    var reject = event.target.closest('.dashboard-review-reject');
    if (reject) {
      if (reject.disabled) return;
      if (!armButton(reject, 'reject', 'rejectArmed')) return;
      mountRejectReasonForm(reject, store.id, reject.dataset.reviewId);
    }
  }

  // ============================================
  // LOAD AND RENDER
  // ============================================

  var reviewsPageSize = PAGE_SIZE;

  async function loadDashboardReviews() {
    var store = window.currentStore;
    if (!store || !store.id) return;

    var container = document.getElementById('dashboard-reviews-list');
    if (container) {
      container.innerHTML =
        '<div style="text-align:center; padding:30px; color:var(--text-secondary, #718096);">' +
        '<i class="fas fa-spinner fa-spin" style="font-size:1.5rem; margin-bottom:8px; display:block;"></i>' +
        '<p style="margin:0;">' + escapeHtml(reviewsText('loading')) + '</p>' +
        '</div>';
    }

    try {
      var reviews = await loadReviews(store.id, reviewsPageSize + 1);
      var hasMore = reviews.length > reviewsPageSize;
      renderDashboardReviews(hasMore ? reviews.slice(0, reviewsPageSize) : reviews, hasMore);
    } catch (error) {
      window.showDashboardLoadError?.('dashboard-reviews-list', 'No pudimos cargar las reseñas.', loadDashboardReviews);
      showNotification(reviewsText('loadError'), 'error');
    }
  }

  // ============================================
  // EXPOSE GLOBALLY
  // ============================================

  window.loadDashboardReviews = loadDashboardReviews;
  window.renderDashboardReviews = renderDashboardReviews;

  // Moderation buttons are re-rendered on every load; delegate on the document.
  document.addEventListener('click', handleModerateClick);

})();
