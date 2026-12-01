// Store Reviews Module — product reviews inside the product detail bottom sheet
// Depends on globals: window.db (firebase.js), window.storeData (store.js)
// Depends on functions: escapeHtml (utils.js), showNotification (toast.js)

(function () {
  'use strict';

  const MAX_COMMENT_LENGTH = 500;
  const RATE_LIMIT_MS = 24 * 60 * 60 * 1000; // 24 hours
  const REVIEWS_LIMIT = 5;
  const LS_KEY = 'minitiendai_reviews_ratelimit';
  let reviewViewSession = 0;

  // Responses and form submissions belong to the product view that started
  // them. A slow request must never replace another product's review form.
  document.addEventListener('product-sheet-opened', () => { reviewViewSession += 1; });
  document.addEventListener('product-sheet-closed', () => { reviewViewSession += 1; });
  const COPY = Object.freeze({
    es: Object.freeze({
      dateLocale: 'es-MX',
      title: 'Reseñas',
      reviewCountOne: '{count} reseña',
      reviewCountMany: '{count} reseñas',
      anonymous: 'Anónimo',
      ownerReply: 'Respuesta del negocio',
      empty: 'Aún no hay reseñas para este producto. Sé el primero.',
      writeReview: 'Escribir una reseña',
      yourReview: 'Tu reseña',
      yourName: 'Tu nombre',
      namePlaceholder: 'Ej.: María G.',
      nameRequired: 'Ingresa tu nombre',
      rating: 'Calificación',
      starOne: '{count} estrella',
      starMany: '{count} estrellas',
      comment: 'Comentario',
      commentPlaceholder: 'Comparte tu experiencia con este producto...',
      commentRequired: 'Escribe un comentario',
      submit: 'Enviar reseña',
      submitting: 'Enviando...',
      loading: 'Cargando reseñas...',
      commentTooLong: 'El comentario excede el límite de {max} caracteres.',
      rateLimited: 'Ya enviaste una reseña para este producto. Intenta de nuevo en 24 horas.',
      success: 'Reseña enviada. Será visible cuando el negocio la apruebe.',
      submitError: 'No se pudo enviar la reseña. Intenta de nuevo.',
      myReviewTitle: 'Tu reseña',
      myReviewPending: 'Tu reseña está en revisión. Se publicará cuando el negocio la apruebe.',
      myReviewApproved: 'Tu reseña está publicada. ¡Gracias por compartir tu experiencia!',
      myReviewRejected: 'Tu reseña fue rechazada.',
      moderationReasonPrefix: 'Motivo: ',
      appealIntro: '¿Consideras que fue un error? Cuéntanos tu versión y MiniTiendAI la revisará.',
      appealPlaceholder: 'Cuéntanos por qué debería publicarse tu reseña…',
      appealLabel: 'Mensaje de apelación',
      appealSubmit: 'Enviar apelación',
      appealSubmitting: 'Enviando…',
      appealSent: 'Tu apelación fue enviada. MiniTiendAI la revisará.',
      appealError: 'No se pudo enviar la apelación. Intenta de nuevo.',
      appealShort: 'Escribe un mensaje breve para la apelación.'
    }),
    en: Object.freeze({
      dateLocale: 'en-US',
      title: 'Reviews',
      reviewCountOne: '{count} review',
      reviewCountMany: '{count} reviews',
      anonymous: 'Anonymous',
      ownerReply: 'Reply from the business',
      empty: 'There are no reviews for this product yet. Be the first.',
      writeReview: 'Write a review',
      yourReview: 'Your review',
      yourName: 'Your name',
      namePlaceholder: 'Example: Maria G.',
      nameRequired: 'Enter your name',
      rating: 'Rating',
      starOne: '{count} star',
      starMany: '{count} stars',
      comment: 'Comment',
      commentPlaceholder: 'Share your experience with this product...',
      commentRequired: 'Write a comment',
      submit: 'Submit review',
      submitting: 'Submitting...',
      loading: 'Loading reviews...',
      commentTooLong: 'The comment exceeds the {max}-character limit.',
      rateLimited: 'You already reviewed this product. Try again in 24 hours.',
      success: 'Review submitted. It becomes visible once the business approves it.',
      submitError: 'Unable to submit the review. Try again.',
      myReviewTitle: 'Your review',
      myReviewPending: 'Your review is in review. It will be published once the business approves it.',
      myReviewApproved: 'Your review is published. Thanks for sharing your experience!',
      myReviewRejected: 'Your review was rejected.',
      moderationReasonPrefix: 'Reason: ',
      appealIntro: 'Think that was a mistake? Tell us your side and MiniTiendAI will review it.',
      appealPlaceholder: 'Tell us why your review should be published…',
      appealLabel: 'Appeal message',
      appealSubmit: 'Send appeal',
      appealSubmitting: 'Sending…',
      appealSent: 'Your appeal was sent. MiniTiendAI will review it.',
      appealError: 'Unable to send the appeal. Try again.',
      appealShort: 'Write a short message for the appeal.'
    }),
    pt: Object.freeze({
      dateLocale: 'pt-BR',
      title: 'Avaliações',
      reviewCountOne: '{count} avaliação',
      reviewCountMany: '{count} avaliações',
      anonymous: 'Anônimo',
      ownerReply: 'Resposta da loja',
      empty: 'Ainda não há avaliações para este produto. Seja o primeiro.',
      writeReview: 'Escrever uma avaliação',
      yourReview: 'Sua avaliação',
      yourName: 'Seu nome',
      namePlaceholder: 'Ex.: Maria S.',
      nameRequired: 'Informe seu nome',
      rating: 'Avaliação',
      starOne: '{count} estrela',
      starMany: '{count} estrelas',
      comment: 'Comentário',
      commentPlaceholder: 'Compartilhe sua experiência com este produto...',
      commentRequired: 'Escreva um comentário',
      submit: 'Enviar avaliação',
      submitting: 'Enviando...',
      loading: 'Carregando avaliações...',
      commentTooLong: 'O comentário excede o limite de {max} caracteres.',
      rateLimited: 'Você já avaliou este produto. Tente novamente em 24 horas.',
      success: 'Avaliação enviada. Ela ficará visível quando a loja aprová-la.',
      submitError: 'Não foi possível enviar a avaliação. Tente novamente.',
      myReviewTitle: 'Sua avaliação',
      myReviewPending: 'Sua avaliação está em revisão. Será publicada quando a loja aprová-la.',
      myReviewApproved: 'Sua avaliação está publicada. Obrigado por compartilhar!',
      myReviewRejected: 'Sua avaliação foi rejeitada.',
      moderationReasonPrefix: 'Motivo: ',
      appealIntro: 'Acha que foi um erro? Conte sua versão e o MiniTiendAI revisará.',
      appealPlaceholder: 'Conte por que sua avaliação deveria ser publicada…',
      appealLabel: 'Mensagem de apelação',
      appealSubmit: 'Enviar apelação',
      appealSubmitting: 'Enviando…',
      appealSent: 'Sua apelação foi enviada. O MiniTiendAI revisará.',
      appealError: 'Não foi possível enviar a apelação. Tente novamente.',
      appealShort: 'Escreva uma mensagem breve para a apelação.'
    })
  });

  function normalizeReviewLocale(value) {
    var locale = String(value || '').toLowerCase();
    if (locale === 'pt' || locale.indexOf('pt-') === 0 || locale.indexOf('pt_') === 0) return 'pt';
    if (locale === 'en' || locale.indexOf('en-') === 0 || locale.indexOf('en_') === 0) return 'en';
    if (locale === 'es' || locale.indexOf('es-') === 0 || locale.indexOf('es_') === 0) return 'es';
    return null;
  }

  function getReviewLocale() {
    var configuredLocale =
      window.StoreLocale && typeof window.StoreLocale.getLocale === 'function' ? window.StoreLocale.getLocale() : null;
    return (
      normalizeReviewLocale(configuredLocale) ||
      normalizeReviewLocale(document.documentElement && document.documentElement.lang) ||
      'es'
    );
  }

  function reviewText(key, replacements) {
    var locale = getReviewLocale();
    var value = COPY[locale][key] || COPY.es[key] || key;
    return String(value).replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
      return replacements && Object.prototype.hasOwnProperty.call(replacements, name)
        ? String(replacements[name])
        : match;
    });
  }

  // ============================================
  // RATE LIMIT (localStorage-based)
  // ============================================

  function getRateLimitStore() {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    } catch (_) {
      return {};
    }
  }

  function setRateLimitStore(data) {
    // Prune old entries (keep max 200)
    var keys = Object.keys(data);
    if (keys.length > 200) {
      keys.sort(function (a, b) { return data[a] - data[b]; })
        .slice(0, keys.length - 100)
        .forEach(function (k) { delete data[k]; });
    }
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
    } catch (_) { /* storage full — ignore */ }
  }

  function isRateLimited(reviewerName, productId) {
    var store = getRateLimitStore();
    var key = (reviewerName || '').trim().toLowerCase() + '::' + productId;
    var ts = store[key];
    return ts && (Date.now() - ts < RATE_LIMIT_MS);
  }

  function markReviewSubmitted(reviewerName, productId) {
    var store = getRateLimitStore();
    var key = (reviewerName || '').trim().toLowerCase() + '::' + productId;
    store[key] = Date.now();
    setRateLimitStore(store);
  }

  // ============================================
  // REVIEW API OPERATIONS
  // ============================================

  function getStoreId() {
    if (window.storeData && window.storeData.id) return window.storeData.id;
    if (typeof window.storeIdFromLocation === 'function') return window.storeIdFromLocation();
    var params = new URLSearchParams(window.location.search);
    return params.get('id') || null;
  }

  /**
   * Load reviews for a product. Returns array of review objects, `null` when
   * the fetch itself failed (so the UI can tell "no reviews yet" apart from
   * "could not load reviews" — C6), and [] only for a confirmed empty list.
   * Loads the public review DTO through the server boundary.
   */
  async function loadProductReviews(productId) {
    var storeId = getStoreId();
    if (!storeId || !productId) return [];

    try {
      var response = await fetch('/api/reviews?storeId=' + encodeURIComponent(storeId) + '&productId=' + encodeURIComponent(productId), {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
      var result = await response.json().catch(function () { return {}; });
      if (!response.ok || !result.ok) return null;
      if (!Array.isArray(result.reviews)) return [];
      return result.reviews.slice(0, REVIEWS_LIMIT);
    } catch (error) {
      console.error('Error loading reviews:', error);
      return null;
    }
  }

  /**
   * Submit a new review to Firestore.
   * data: { reviewerName, rating, comment }
   */
  async function submitReview(productId, productName, data) {
    var storeId = getStoreId();
    if (!storeId || !productId) {
      throw new Error(reviewText('submitError'));
    }

    var reviewDoc = {
      storeId: storeId,
      productId: productId,
      reviewerName: (data.reviewerName || '').trim().substring(0, 100),
      rating: Math.min(5, Math.max(1, parseInt(data.rating) || 5)),
      comment: (data.comment || '').trim().substring(0, MAX_COMMENT_LENGTH)
    };
    var response = await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(reviewDoc)
    });
    var result = await response.json().catch(function () { return {}; });
    if (!response.ok || !result.ok) {
      throw new Error(reviewText('submitError'));
    }
    // Audit B1: the review is pending moderation. Keep the manage token so
    // the author can appeal a rejection (ecommerce moderation pattern).
    if (result.reviewId && result.manageToken) {
      try {
        localStorage.setItem('minitiendai:review-token:' + result.reviewId, result.manageToken);
        rememberMyReview(storeId, productId, result.reviewId);
      } catch (_) { /* storage unavailable */ }
    }
  }

  // ============================================
  // RENDER HELPERS
  // ============================================

  function renderStars(rating, extraClass) {
    var html = '';
    for (var i = 1; i <= 5; i++) {
      if (i <= rating) {
        html += '<i class="fas fa-star' + (extraClass ? ' ' + extraClass : '') + '"></i>';
      } else {
        html += '<i class="fas fa-star empty' + (extraClass ? ' ' + extraClass : '') + '"></i>';
      }
    }
    return html;
  }

  function computeAverage(reviews) {
    if (!reviews || reviews.length === 0) return 0;
    var sum = reviews.reduce(function (s, r) { return s + (r.rating || 0); }, 0);
    return Math.round((sum / reviews.length) * 10) / 10;
  }

  function formatReviewDate(createdAt) {
    if (!createdAt) return '';
    var date = createdAt.toDate ? createdAt.toDate() : new Date(createdAt);
    return date.toLocaleDateString(reviewText('dateLocale'), { year: 'numeric', month: 'short', day: 'numeric' });
  }

  /**
   * Build full reviews HTML and inject it into the product sheet body.
   */
  function renderReviews(reviews, productId, productName) {
    var container = document.getElementById('sheet-reviews-section');
    if (!container) return;
    var viewSession = ++reviewViewSession;

    // Fetch failure is its own state — distinct from "no reviews yet" —
    // with a retry that re-runs the load (C6).
    if (reviews === null) {
      container.innerHTML =
        '<div class="reviews-empty reviews-error">' +
        '<i class="fas fa-wifi-slash" aria-hidden="true"></i>' +
        '<p>' + reviewText('reviewsLoadError') + '</p>' +
        '<button type="button" class="btn btn-outline review-retry-btn" data-review-retry="1">' +
        '<i class="fas fa-redo" aria-hidden="true"></i> ' + reviewText('reviewsRetry') +
        '</button>' +
        '</div>';
      var retryBtn = container.querySelector('[data-review-retry]');
      if (retryBtn) {
        retryBtn.addEventListener('click', async function () {
          container.innerHTML =
            '<div class="reviews-empty"><i class="fas fa-spinner fa-spin"></i><p>' + reviewText('loading') + '</p></div>';
          var reloaded = await loadProductReviews(productId);
          if (viewSession !== reviewViewSession) return;
          renderReviews(reloaded, productId, productName);
        });
      }
      return;
    }

    var avg = computeAverage(reviews);
    var count = reviews.length;

    var html = '';

    // Header
    html += '<div class="reviews-section-header">';
    html += '<h3><i class="fas fa-star"></i> ' + reviewText('title') + '</h3>';
    html += '</div>';

    // Summary (only if there are reviews)
    if (count > 0) {
      html += '<div class="reviews-summary">';
      html += '<span class="reviews-avg-rating">' + avg.toFixed(1) + '</span>';
      html += '<div>';
      html += '<div class="reviews-avg-stars">' + renderStars(Math.round(avg)) + '</div>';
      html +=
        '<span class="reviews-count">' +
        reviewText(count === 1 ? 'reviewCountOne' : 'reviewCountMany', { count: count }) +
        '</span>';
      html += '</div>';
      html += '</div>';
    }

    // Reviews list
    if (count > 0) {
      html += '<div class="reviews-list">';
      reviews.forEach(function (review) {
        html += '<div class="review-card">';
        html += '<div class="review-card-header">';
        html += '<span class="review-author">' + escapeHtml(review.reviewerName || reviewText('anonymous')) + '</span>';
        html += '<span class="review-date">' + formatReviewDate(review.createdAt) + '</span>';
        html += '</div>';
        html += '<div class="review-stars">' + renderStars(review.rating || 0) + '</div>';
        if (review.comment) {
          html += '<p class="review-comment">' + escapeHtml(review.comment) + '</p>';
        }
        // W9: the merchant's public reply, when one exists.
        if (review.ownerReply && review.ownerReply.text) {
          html += '<div class="review-owner-reply">';
          html += '<span class="review-owner-reply-label">' + escapeHtml(reviewText('ownerReply')) + '</span>';
          html += '<p class="review-owner-reply-text">' + escapeHtml(review.ownerReply.text) + '</p>';
          html += '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="reviews-empty">';
      html += '<i class="fas fa-comment-dots"></i>';
      html += '<p>' + reviewText('empty') + '</p>';
      html += '</div>';
    }

    // "Write a Review" toggle button
    html += '<button type="button" class="review-form-toggle" id="review-form-toggle">';
    html += '<i class="fas fa-pen"></i> ' + reviewText('writeReview');
    html += '</button>';

    // Review form (hidden by default)
    html += '<div class="review-form hidden" id="review-form-container">';
    html += '<h4>' + reviewText('yourReview') + '</h4>';
    html += '<form id="review-submit-form" novalidate>';

    // Name field
    html += '<div class="review-form-group">';
    html += '<label for="review-name">' + reviewText('yourName') + '</label>';
    html +=
      '<input type="text" id="review-name" placeholder="' +
      reviewText('namePlaceholder') +
      '" maxlength="100" autocomplete="off">';
    html += '<span class="review-form-error" id="review-name-error">' + reviewText('nameRequired') + '</span>';
    html += '</div>';

    // Star selector
    html += '<div class="review-form-group">';
    html += '<div class="review-rating-label" id="review-rating-label">' + reviewText('rating') + '</div>';
    html += '<div class="star-rating-selector" id="star-rating-selector" role="radiogroup" aria-labelledby="review-rating-label">';
    for (var i = 5; i >= 1; i--) {
      html +=
        '<input type="radio" name="review-rating" id="star-' +
        i +
        '" value="' +
        i +
        '" aria-label="' + reviewText(i === 1 ? 'starOne' : 'starMany', { count: i }) + '"' +
        (i === 5 ? ' checked' : '') +
        '>';
      html +=
        '<label for="star-' +
        i +
        '" title="' +
        reviewText(i === 1 ? 'starOne' : 'starMany', { count: i }) +
        '"><i class="fas fa-star"></i></label>';
    }
    html += '</div>';
    html += '</div>';

    // Comment
    html += '<div class="review-form-group">';
    html += '<label for="review-comment">' + reviewText('comment') + '</label>';
    html +=
      '<textarea id="review-comment" placeholder="' +
      reviewText('commentPlaceholder') +
      '" maxlength="' +
      MAX_COMMENT_LENGTH +
      '" rows="3"></textarea>';
    html += '<div class="review-char-count" id="review-char-count">0 / ' + MAX_COMMENT_LENGTH + '</div>';
    html += '<span class="review-form-error" id="review-comment-error">' + reviewText('commentRequired') + '</span>';
    html += '</div>';

    // Submit
    html += '<button type="submit" class="review-submit-btn" id="review-submit-btn">';
    html += '<i class="fas fa-paper-plane"></i> ' + reviewText('submit');
    html += '</button>';

    html += '</form>';
    html += '</div>';

    // Author status / appeal panel (ui-audit 2026-10-17 P3) — the manage
    // token kept after submit lets the author follow moderation and appeal.
    html += '<div class="my-review-panel hidden" id="sheet-my-review-panel"></div>';

    container.innerHTML = html;

    // Attach event listeners
    attachReviewFormListeners(productId, productName, viewSession);
    renderMyReviewPanel(productId, viewSession);
  }

  function myReviewPointerKey(storeId, productId) {
    return 'minitiendai:my-review:' + storeId + ':' + productId;
  }

  function rememberMyReview(storeId, productId, reviewId) {
    try {
      localStorage.setItem(myReviewPointerKey(storeId, productId), reviewId);
    } catch (_) { /* storage unavailable */ }
  }

  async function fetchMyReviewStatus(storeId, reviewId, manageToken) {
    try {
      var url = '/api/reviews?storeId=' + encodeURIComponent(storeId) +
        '&mine=' + encodeURIComponent(reviewId) +
        '&manageToken=' + encodeURIComponent(manageToken);
      var response = await fetch(url, { headers: { Accept: 'application/json' } });
      var result = await response.json().catch(function () { return {}; });
      if (!response.ok || !result.ok || !result.mine) return null;
      return result.mine;
    } catch (_) {
      return null;
    }
  }

  async function submitAppeal(storeId, reviewId, manageToken, message, panel) {
    try {
      var response = await fetch('/api/reviews-appeal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ storeId: storeId, reviewId: reviewId, manageToken: manageToken, message: message })
      });
      var result = await response.json().catch(function () { return {}; });
      if (!response.ok || !result.ok) {
        showNotification(result.error?.message || reviewText('appealError'), 'error');
        return false;
      }
      showNotification(reviewText('appealSent'), 'success');
      if (panel) panel.classList.add('hidden');
      return true;
    } catch (_) {
      showNotification(reviewText('appealError'), 'error');
      return false;
    }
  }

  async function renderMyReviewPanel(productId, viewSession) {
    var panel = document.getElementById('sheet-my-review-panel');
    if (!panel) return;
    var storeId = getStoreId();
    var reviewId = null;
    var manageToken = null;
    try {
      reviewId = localStorage.getItem(myReviewPointerKey(storeId, productId));
      if (reviewId) manageToken = localStorage.getItem('minitiendai:review-token:' + reviewId);
    } catch (_) { /* storage unavailable */ }
    if (!reviewId || !manageToken) return;

    var mine = await fetchMyReviewStatus(storeId, reviewId, manageToken);
    if (!mine || viewSession !== reviewViewSession || !panel.isConnected) return;

    var html = '<h4><i class="fas fa-user-check"></i> ' + reviewText('myReviewTitle') + '</h4>';
    if (mine.status === 'pending') {
      html += '<p class="my-review-status">' + reviewText('myReviewPending') + '</p>';
    } else if (mine.status === 'approved') {
      html += '<p class="my-review-status">' + reviewText('myReviewApproved') + '</p>';
    } else if (mine.status === 'rejected') {
      html += '<p class="my-review-status my-review-status--rejected">' + reviewText('myReviewRejected') + '</p>';
      if (mine.moderationReason) {
        html += '<p class="my-review-reason">' + reviewText('moderationReasonPrefix') + escapeHtml(mine.moderationReason) + '</p>';
      }
      html += '<p class="my-review-appeal-intro">' + reviewText('appealIntro') + '</p>';
      html += '<form class="my-review-appeal-form" id="my-review-appeal-form" novalidate>';
      html += '<label class="sr-only" for="my-review-appeal-message">' + reviewText('appealLabel') + '</label>';
      html += '<textarea id="my-review-appeal-message" rows="2" maxlength="500" placeholder="' + reviewText('appealPlaceholder') + '"></textarea>';
      html += '<button type="submit" class="btn btn-primary" id="my-review-appeal-submit">' + reviewText('appealSubmit') + '</button>';
      html += '</form>';
    } else if (mine.status === 'appeal') {
      html += '<p class="my-review-status">' + reviewText('appealSent') + '</p>';
    }
    panel.innerHTML = html;
    panel.classList.remove('hidden');

    var appealForm = document.getElementById('my-review-appeal-form');
    if (appealForm) {
      appealForm.addEventListener('submit', function (event) {
        event.preventDefault();
        var textarea = document.getElementById('my-review-appeal-message');
        var submitBtn = document.getElementById('my-review-appeal-submit');
        var message = (textarea?.value || '').trim();
        if (message.length < 3) {
          showNotification(reviewText('appealShort'), 'warning');
          textarea?.focus();
          return;
        }
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = reviewText('appealSubmitting');
        }
        submitAppeal(storeId, reviewId, manageToken, message, panel).then(function (sent) {
          if (!sent && submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = reviewText('appealSubmit');
          }
        });
      });
    }
  }

  // ============================================
  // EVENT LISTENERS
  // ============================================

  function attachReviewFormListeners(productId, productName, viewSession) {
    // Toggle form visibility
    var toggleBtn = document.getElementById('review-form-toggle');
    var formContainer = document.getElementById('review-form-container');
    if (toggleBtn && formContainer) {
      toggleBtn.addEventListener('click', function () {
        formContainer.classList.toggle('hidden');
        if (!formContainer.classList.contains('hidden')) {
          toggleBtn.style.display = 'none';
          var nameInput = document.getElementById('review-name');
          if (nameInput) nameInput.focus();
        }
      });
    }

    // Character counter
    var commentEl = document.getElementById('review-comment');
    var charCount = document.getElementById('review-char-count');
    if (commentEl && charCount) {
      commentEl.addEventListener('input', function () {
        var len = commentEl.value.length;
        charCount.textContent = len + ' / ' + MAX_COMMENT_LENGTH;
        if (len > MAX_COMMENT_LENGTH) {
          charCount.classList.add('over-limit');
        } else {
          charCount.classList.remove('over-limit');
        }
      });
    }

    // Form submit
    var form = document.getElementById('review-submit-form');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        handleReviewSubmit(productId, productName, viewSession);
      });
    }
  }

  async function handleReviewSubmit(productId, productName, viewSession) {
    if (viewSession !== reviewViewSession) return;
    var nameInput = document.getElementById('review-name');
    var commentInput = document.getElementById('review-comment');
    var ratingInput = document.querySelector('input[name="review-rating"]:checked');
    var submitBtn = document.getElementById('review-submit-btn');
    var nameError = document.getElementById('review-name-error');
    var commentError = document.getElementById('review-comment-error');
    if (submitBtn?.disabled) return;

    // Reset errors
    if (nameError) nameError.classList.remove('visible');
    if (commentError) commentError.classList.remove('visible');

    // Validate name
    var name = (nameInput ? nameInput.value : '').trim();
    if (!name) {
      if (nameError) nameError.classList.add('visible');
      if (nameInput) nameInput.focus();
      return;
    }

    // Validate comment
    var comment = (commentInput ? commentInput.value : '').trim();
    if (!comment) {
      if (commentError) commentError.classList.add('visible');
      if (commentInput) commentInput.focus();
      return;
    }

    if (comment.length > MAX_COMMENT_LENGTH) {
      if (typeof showNotification === 'function') {
        showNotification(reviewText('commentTooLong', { max: MAX_COMMENT_LENGTH }), 'error');
      }
      return;
    }

    var rating = ratingInput ? parseInt(ratingInput.value) : 5;

    // Rate limit check
    if (isRateLimited(name, productId)) {
      if (typeof showNotification === 'function') {
        showNotification(reviewText('rateLimited'), 'warning');
      }
      return;
    }

    // Disable button
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + reviewText('submitting');
    }

    try {
      await submitReview(productId, productName, {
        reviewerName: name,
        rating: rating,
        comment: comment
      });

      // Mark rate limit
      markReviewSubmitted(name, productId);
      if (viewSession !== reviewViewSession) return;

      if (typeof showNotification === 'function') {
        showNotification(reviewText('success'), 'success');
      }

      // Reload and re-render reviews
      var reviews = await loadProductReviews(productId);
      if (viewSession !== reviewViewSession) return;
      renderReviews(reviews, productId, productName);
    } catch (error) {
      if (viewSession !== reviewViewSession) return;
      console.error('Error submitting review:', error);
      if (typeof showNotification === 'function') {
        showNotification(reviewText('submitError'), 'error');
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fas fa-paper-plane"></i> ' + reviewText('submit');
      }
    }
  }

  // ============================================
  // INTEGRATION WITH PRODUCT SHEET
  // ============================================

  /**
   * Called when the product sheet opens.
   * Injects the reviews container into the sheet body (if not present)
   * and loads reviews for the given product.
   */
  async function initProductReviews(product) {
    var viewSession = ++reviewViewSession;
    if (!product || !product.id) return;

    if (new URLSearchParams(window.location.search).get('preview') === '1') {
      document.getElementById('sheet-reviews-section')?.remove();
      return;
    }

    if (window.storeData?.designSettings?.reviewsEnabled === false) {
      document.getElementById('sheet-reviews-section')?.remove();
      return;
    }

    // Ensure the reviews container exists in the sheet body
    var sheetBody = document.querySelector('#product-detail-sheet .sheet-body');
    if (!sheetBody) return;

    var container = document.getElementById('sheet-reviews-section');
    if (!container) {
      container = document.createElement('div');
      container.id = 'sheet-reviews-section';
      container.className = 'reviews-section';
      sheetBody.appendChild(container);
    }

    // Show loading state
    container.innerHTML =
      '<div class="reviews-empty"><i class="fas fa-spinner fa-spin"></i><p>' + reviewText('loading') + '</p></div>';

    // Load and render
    var reviews = await loadProductReviews(product.id);
    if (viewSession !== reviewViewSession) return;
    renderReviews(reviews, product.id, product.name || '');
  }

  // ============================================
  // DASHBOARD: Load all reviews for a store
  // ============================================

  /**
   * Loads recent reviews across all products for the store owner dashboard.
   * Returns array of review objects.
   */
  async function loadAllStoreReviews(storeId, limit) {
    limit = limit || 20;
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
      console.error('Error loading all store reviews:', error);
      return [];
    }
  }

  // ============================================
  // EXPOSE GLOBALLY
  // ============================================

  window.loadProductReviews = loadProductReviews;
  window.submitReview = submitReview;
  window.renderReviews = renderReviews;
  window.initProductReviews = initProductReviews;
  window.loadAllStoreReviews = loadAllStoreReviews;
  window.reviewHelpers = {
    renderStars: renderStars,
    computeAverage: computeAverage,
    formatReviewDate: formatReviewDate,
    MAX_COMMENT_LENGTH: MAX_COMMENT_LENGTH
  };

})();
