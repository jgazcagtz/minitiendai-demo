import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const reviewsSource = readFileSync(new URL('../js/store-reviews.js', import.meta.url), 'utf8');

const localeCases = {
  es: {
    htmlLang: 'es-MX',
    dateLocale: 'es-MX',
    title: 'Reseñas',
    countOne: '1 reseña',
    count: '2 reseñas',
    anonymous: 'Anónimo',
    ownerReply: 'Respuesta del negocio',
    empty: 'Aún no hay reseñas para este producto. Sé el primero.',
    write: 'Escribir una reseña',
    formTitle: 'Tu reseña',
    name: 'Tu nombre',
    namePlaceholder: 'Ej.: María G.',
    nameRequired: 'Ingresa tu nombre',
    rating: 'Calificación',
    starOne: '1 estrella',
    stars: '5 estrellas',
    comment: 'Comentario',
    commentPlaceholder: 'Comparte tu experiencia con este producto...',
    commentRequired: 'Escribe un comentario',
    submit: 'Enviar reseña',
    submitting: 'Enviando...',
    loading: 'Cargando reseñas...',
    tooLong: 'El comentario excede el límite de 500 caracteres.',
    rateLimited: 'Ya enviaste una reseña para este producto. Intenta de nuevo en 24 horas.',
    success: 'Rese\u00f1a enviada. Ser\u00e1 visible cuando el negocio la apruebe.',
    error: 'No se pudo enviar la reseña. Intenta de nuevo.'
  },
  en: {
    htmlLang: 'en',
    dateLocale: 'en-US',
    title: 'Reviews',
    countOne: '1 review',
    count: '2 reviews',
    anonymous: 'Anonymous',
    ownerReply: 'Reply from the business',
    empty: 'There are no reviews for this product yet. Be the first.',
    write: 'Write a review',
    formTitle: 'Your review',
    name: 'Your name',
    namePlaceholder: 'Example: Maria G.',
    nameRequired: 'Enter your name',
    rating: 'Rating',
    starOne: '1 star',
    stars: '5 stars',
    comment: 'Comment',
    commentPlaceholder: 'Share your experience with this product...',
    commentRequired: 'Write a comment',
    submit: 'Submit review',
    submitting: 'Submitting...',
    loading: 'Loading reviews...',
    tooLong: 'The comment exceeds the 500-character limit.',
    rateLimited: 'You already reviewed this product. Try again in 24 hours.',
    success: 'Review submitted. It becomes visible once the business approves it.',
    error: 'Unable to submit the review. Try again.'
  },
  pt: {
    htmlLang: 'pt-BR',
    dateLocale: 'pt-BR',
    title: 'Avaliações',
    countOne: '1 avaliação',
    count: '2 avaliações',
    anonymous: 'Anônimo',
    ownerReply: 'Resposta da loja',
    empty: 'Ainda não há avaliações para este produto. Seja o primeiro.',
    write: 'Escrever uma avaliação',
    formTitle: 'Sua avaliação',
    name: 'Seu nome',
    namePlaceholder: 'Ex.: Maria S.',
    nameRequired: 'Informe seu nome',
    rating: 'Avaliação',
    starOne: '1 estrela',
    stars: '5 estrelas',
    comment: 'Comentário',
    commentPlaceholder: 'Compartilhe sua experiência com este produto...',
    commentRequired: 'Escreva um comentário',
    submit: 'Enviar avaliação',
    submitting: 'Enviando...',
    loading: 'Carregando avaliações...',
    tooLong: 'O comentário excede o limite de 500 caracteres.',
    rateLimited: 'Você já avaliou este produto. Tente novamente em 24 horas.',
    success: 'Avaliação enviada. Ela ficará visível quando a loja aprová-la.',
    error: 'Não foi possível enviar a avaliação. Tente novamente.'
  }
};

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(value) {
    this.values.add(value);
  }

  remove(value) {
    this.values.delete(value);
  }

  contains(value) {
    return this.values.has(value);
  }

  toggle(value) {
    if (this.values.has(value)) {
      this.values.delete(value);
      return false;
    }
    this.values.add(value);
    return true;
  }
}

class FakeElement {
  constructor() {
    this.classList = new FakeClassList();
    this.disabled = false;
    this.innerHTML = '';
    this.listeners = {};
    this.style = {};
    this.value = '';
    this.focused = false;
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  appendChild() {}

  focus() {
    this.focused = true;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    }
  };
}

function successResponse(payload = { ok: true, reviews: [] }) {
  return { ok: true, json: async () => payload };
}

function createFormElements() {
  return Object.fromEntries(
    [
      'sheet-reviews-section',
      'review-form-toggle',
      'review-form-container',
      'review-comment',
      'review-char-count',
      'review-submit-form',
      'review-name',
      'review-submit-btn',
      'review-name-error',
      'review-comment-error'
    ].map((id) => [id, new FakeElement()])
  );
}

function loadReviewsModule({
  locale = 'es',
  htmlLang = localeCases[locale]?.htmlLang || 'es-MX',
  elements = { 'sheet-reviews-section': new FakeElement() },
  fetchImpl = vi.fn(async () => successResponse()),
  storage = createStorage(),
  useStoreLocale = true
} = {}) {
  const notifications = [];
  const ratingInput = { value: '5' };
  const documentListeners = new Map();
  const document = {
    documentElement: { lang: htmlLang },
    addEventListener(type, listener) {
      documentListeners.set(type, listener);
    },
    createElement() {
      return new FakeElement();
    },
    getElementById(id) {
      return elements[id] || null;
    },
    querySelector(selector) {
      if (selector === '#product-detail-sheet .sheet-body') return new FakeElement();
      if (selector === 'input[name="review-rating"]:checked') return ratingInput;
      return null;
    }
  };
  const window = {
    location: { search: '' },
    storeData: { id: 'store-1' }
  };
  if (useStoreLocale) window.StoreLocale = { getLocale: () => locale };

  const context = vm.createContext({
    URLSearchParams,
    console: { error: vi.fn(), warn: vi.fn() },
    document,
    escapeHtml,
    fetch: fetchImpl,
    localStorage: storage,
    showNotification(message, type) {
      notifications.push({ message, type });
    },
    window
  });
  vm.runInContext(reviewsSource, context, { filename: 'store-reviews.js' });
  return { context, documentListeners, elements, fetchImpl, notifications, ratingInput, storage, window };
}

function submitForm(runtime) {
  runtime.elements['review-submit-form'].listeners.submit({ preventDefault() {} });
}

describe('store review locale rendering', () => {
  for (const [locale, expected] of Object.entries(localeCases)) {
    it(`renders complete ${locale} review copy and accessible star titles`, () => {
      const runtime = loadReviewsModule({ locale });
      const container = runtime.elements['sheet-reviews-section'];

      runtime.window.renderReviews([], 'product-1', 'Product');
      for (const text of [
        expected.title,
        expected.empty,
        expected.write,
        expected.formTitle,
        expected.name,
        expected.namePlaceholder,
        expected.nameRequired,
        expected.rating,
        `title="${expected.starOne}"`,
        expected.stars,
        expected.comment,
        expected.commentPlaceholder,
        expected.commentRequired,
        expected.submit
      ]) {
        expect(container.innerHTML).toContain(text);
      }

      runtime.window.renderReviews(
        [
          { rating: 5, reviewerName: '', createdAt: '2026-08-26T12:00:00.000Z' },
          { rating: 3, reviewerName: 'Ada', createdAt: '2026-08-25T12:00:00.000Z' }
        ],
        'product-1',
        'Product'
      );
      expect(container.innerHTML).toContain(expected.count);
      expect(container.innerHTML).toContain(expected.anonymous);
      expect(container.innerHTML).toContain(
        new Date('2026-08-26T12:00:00.000Z').toLocaleDateString(expected.dateLocale, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        })
      );

      runtime.window.renderReviews(
        [{ rating: 5, reviewerName: 'Ada', createdAt: '2026-08-26T12:00:00.000Z' }],
        'product-1',
        'Product'
      );
      expect(container.innerHTML).toContain(expected.countOne);

      // W9: the merchant's public reply renders under the review, with its
      // localized label and the reply text escaped.
      runtime.window.renderReviews(
        [{ rating: 4, reviewerName: 'Ada', createdAt: '2026-08-26T12:00:00.000Z',
          ownerReply: { text: 'Gracias <b>Ada</b>! Te esperamos.', at: '2026-08-27T12:00:00.000Z' } }],
        'product-1',
        'Product'
      );
      expect(container.innerHTML).toContain(`class="review-owner-reply-label">${expected.ownerReply}`);
      expect(container.innerHTML).toContain('Gracias &lt;b&gt;Ada&lt;/b&gt;! Te esperamos.');
      expect(container.innerHTML).not.toContain('<b>Ada</b>');
      // A review without a reply renders no reply block.
      runtime.window.renderReviews(
        [{ rating: 4, reviewerName: 'Ada', createdAt: '2026-08-26T12:00:00.000Z' }],
        'product-1',
        'Product'
      );
      expect(container.innerHTML).not.toContain('review-owner-reply');
    });
  }

  it('uses the html lang when StoreLocale is unavailable', () => {
    const runtime = loadReviewsModule({ locale: 'es', htmlLang: 'pt-BR', useStoreLocale: false });
    runtime.window.renderReviews([], 'product-1', 'Produto');
    expect(runtime.elements['sheet-reviews-section'].innerHTML).toContain(localeCases.pt.title);
  });

  for (const [locale, expected] of Object.entries(localeCases)) {
    it(`localizes ${locale} loading, validation, success, and error states without changing the review request`, async () => {
      const elements = createFormElements();
      let resolveLoading;
      const loadingFetch = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLoading = resolve;
          })
      );
      const loadingRuntime = loadReviewsModule({ locale, elements, fetchImpl: loadingFetch });
      const loadingPromise = loadingRuntime.window.initProductReviews({ id: 'product-1', name: 'Product' });
      expect(elements['sheet-reviews-section'].innerHTML).toContain(expected.loading);
      resolveLoading(successResponse());
      await loadingPromise;

      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(successResponse({ ok: true }))
        .mockResolvedValueOnce(successResponse({ ok: true, reviews: [] }));
      const runtime = loadReviewsModule({ locale, elements: createFormElements(), fetchImpl });
      runtime.window.renderReviews([], 'product-1', 'Product');
      runtime.elements['review-name'].value = 'Ada';
      runtime.elements['review-comment'].value = 'Useful product';
      submitForm(runtime);
      expect(runtime.elements['review-submit-btn'].innerHTML).toContain(expected.submitting);

      await vi.waitFor(() => {
        expect(runtime.notifications).toContainEqual({ message: expected.success, type: 'success' });
      });
      expect(fetchImpl).toHaveBeenNthCalledWith(
        1,
        '/api/reviews',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            storeId: 'store-1',
            productId: 'product-1',
            reviewerName: 'Ada',
            rating: 5,
            comment: 'Useful product'
          })
        })
      );

      const tooLongRuntime = loadReviewsModule({ locale, elements: createFormElements() });
      tooLongRuntime.window.renderReviews([], 'product-1', 'Product');
      tooLongRuntime.elements['review-name'].value = 'Ada';
      tooLongRuntime.elements['review-comment'].value = 'x'.repeat(501);
      submitForm(tooLongRuntime);
      expect(tooLongRuntime.notifications).toContainEqual({ message: expected.tooLong, type: 'error' });

      const rateLimitStorage = createStorage({
        minitiendai_reviews_ratelimit: JSON.stringify({ 'ada::product-1': Date.now() })
      });
      const rateLimitedRuntime = loadReviewsModule({
        locale,
        elements: createFormElements(),
        storage: rateLimitStorage
      });
      rateLimitedRuntime.window.renderReviews([], 'product-1', 'Product');
      rateLimitedRuntime.elements['review-name'].value = 'Ada';
      rateLimitedRuntime.elements['review-comment'].value = 'Useful product';
      submitForm(rateLimitedRuntime);
      expect(rateLimitedRuntime.notifications).toContainEqual({ message: expected.rateLimited, type: 'warning' });

      const failedFetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ ok: false, error: { message: 'provider detail' } })
      });
      const failedRuntime = loadReviewsModule({ locale, elements: createFormElements(), fetchImpl: failedFetch });
      failedRuntime.window.renderReviews([], 'product-1', 'Product');
      failedRuntime.elements['review-name'].value = 'Ada';
      failedRuntime.elements['review-comment'].value = 'Useful product';
      submitForm(failedRuntime);
      await vi.waitFor(() => {
        expect(failedRuntime.notifications).toContainEqual({ message: expected.error, type: 'error' });
      });
      expect(failedRuntime.elements['review-submit-btn'].innerHTML).toContain(expected.submit);
    });
  }
});

describe('product review view ownership', () => {
  it('keeps the latest product reviews when the earlier product responds last', async () => {
    const requests = new Map();
    const runtime = loadReviewsModule({
      fetchImpl: vi.fn(url => new Promise(resolve => requests.set(new URL(url, 'https://test.invalid').searchParams.get('productId'), resolve)))
    });
    const first = runtime.window.initProductReviews({ id: 'product-a', name: 'First product' });
    const second = runtime.window.initProductReviews({ id: 'product-b', name: 'Second product' });
    requests.get('product-b')(successResponse({ ok: true, reviews: [{ reviewerName: 'Current buyer', rating: 5 }] }));
    await second;
    requests.get('product-a')(successResponse({ ok: true, reviews: [{ reviewerName: 'Stale buyer', rating: 1 }] }));
    await first;
    expect(runtime.elements['sheet-reviews-section'].innerHTML).toContain('Current buyer');
    expect(runtime.elements['sheet-reviews-section'].innerHTML).not.toContain('Stale buyer');
  });

  it('does not repopulate a dismissed sheet after its review request completes', async () => {
    let finish;
    const runtime = loadReviewsModule({ fetchImpl: vi.fn(() => new Promise(resolve => { finish = resolve; })) });
    const request = runtime.window.initProductReviews({ id: 'product-a' });
    runtime.documentListeners.get('product-sheet-closed')();
    runtime.elements['sheet-reviews-section'].innerHTML = '';
    finish(successResponse({ ok: true, reviews: [{ reviewerName: 'Late buyer', rating: 5 }] }));
    await request;
    expect(runtime.elements['sheet-reviews-section'].innerHTML).toBe('');
  });

  it('sends a review once and does not replace another product after submission', async () => {
    let finish;
    const fetchImpl = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const runtime = loadReviewsModule({ elements: createFormElements(), fetchImpl });
    runtime.window.renderReviews([], 'product-a', 'First product');
    runtime.elements['review-name'].value = 'Ada';
    runtime.elements['review-comment'].value = 'Useful product';
    submitForm(runtime);
    submitForm(runtime);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    runtime.window.renderReviews([{ reviewerName: 'Current buyer', rating: 4 }], 'product-b', 'Second product');
    finish(successResponse({ ok: true }));
    await vi.waitFor(() => expect(runtime.storage.getItem('minitiendai_reviews_ratelimit')).toContain('ada::product-a'));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(runtime.elements['sheet-reviews-section'].innerHTML).toContain('Current buyer');
    expect(runtime.notifications).toEqual([]);
  });

  it('ignores a slow refresh after the submitted product is replaced', async () => {
    let finishRefresh;
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(successResponse({ ok: true }))
      .mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
    const runtime = loadReviewsModule({ elements: createFormElements(), fetchImpl });
    runtime.window.renderReviews([], 'product-a', 'First product');
    runtime.elements['review-name'].value = 'Ada';
    runtime.elements['review-comment'].value = 'Useful product';
    submitForm(runtime);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    runtime.window.renderReviews([{ reviewerName: 'Current buyer', rating: 4 }], 'product-b', 'Second product');
    finishRefresh(successResponse({ ok: true, reviews: [{ reviewerName: 'Stale buyer', rating: 5 }] }));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(runtime.elements['sheet-reviews-section'].innerHTML).toContain('Current buyer');
    expect(runtime.elements['sheet-reviews-section'].innerHTML).not.toContain('Stale buyer');
  });
});
