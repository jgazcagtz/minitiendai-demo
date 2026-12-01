// Public template gallery for the landing page (personalization sprint 2026-10-31).
// Static catalog data only: templates, design presets and locale copy — no
// store data, no auth, no network beyond the script/preview frames themselves.
//
// Everything below the section header is built lazily: the catalog scripts
// (design registry + templates + thumbnail generator) are injected when the
// section first approaches the viewport, so the landing keeps its budget and
// the real storefront thumbnails stream in two at a time via the existing
// StoreDesignThumbnails queue.
(function initTemplateGallery(root) {
  'use strict';

  const SECTION_ID = 'templates';
  const GRID_ID = 'template-gallery-grid';
  const GALLERY_STYLESHEET = '/css/landing/template-gallery.css';
  const SCRIPTS = Object.freeze([
    '/js/store-design-registry.js',
    '/js/templates.js',
    '/js/store-design-thumbnails.js'
  ]);
  // The landing has no runtime i18n controller (locale routes are static),
  // so the client-built cards carry their own small table. Section headers
  // stay on data-i18n and are translated by the static renderer.
  const GALLERY_STRINGS = Object.freeze({
    es: Object.freeze({
      store: 'Tienda', menu: 'Menú', cta: 'Empezar con esta plantilla',
      categories: '{count} categorías', products: '{count} productos',
      showAll: 'Mostrar todas las plantillas', showFewer: 'Mostrar menos plantillas',
      loading: 'Cargando plantillas…',
      errorTitle: 'No pudimos cargar las plantillas',
      errorCopy: 'Revisa tu conexión y vuelve a intentarlo.',
      retry: 'Reintentar',
      thumbnailLoading: 'Vista previa', thumbnailFailed: 'Vista previa no disponible'
    }),
    en: Object.freeze({
      store: 'Store', menu: 'Menu', cta: 'Start with this template',
      categories: '{count} categories', products: '{count} products',
      showAll: 'Show all templates', showFewer: 'Show fewer templates',
      loading: 'Loading templates…',
      errorTitle: 'We could not load the templates',
      errorCopy: 'Check your connection and try again.',
      retry: 'Try again',
      thumbnailLoading: 'Preview', thumbnailFailed: 'Preview unavailable'
    }),
    pt: Object.freeze({
      store: 'Loja', menu: 'Cardápio', cta: 'Começar com este modelo',
      categories: '{count} categorias', products: '{count} produtos',
      showAll: 'Mostrar todos os modelos', showFewer: 'Mostrar menos modelos',
      loading: 'Carregando modelos…',
      errorTitle: 'Não foi possível carregar os modelos',
      errorCopy: 'Verifique sua conexão e tente novamente.',
      retry: 'Tentar novamente',
      thumbnailLoading: 'Prévia', thumbnailFailed: 'Prévia indisponível'
    })
  });

  // Only the first rows are exposed before the merchant expands: the catalog
  // renders 26 starters and clipping them with CSS left offscreen buttons
  // keyboard-focusable (storefront ux audit 2026-10-31, template gallery).
  const INITIAL_CARD_COUNT = 8;

  // Template starters ship names and prices, never photography. Each preview
  // card passes its own catalog slice through the v4 thumbnail bridge, and
  // these decorative emoji stand in for product photos inside the branded
  // fallback tiles so every card reads as its own niche at gallery scale.
  const TEMPLATE_PRODUCT_EMOJI = Object.freeze({
    'fashion-women': ['👗', '👠', '👚', '👖', '👜', '🧥', '👛', '🧣'],
    'tech-store': ['📱', '💻', '🎧', '🖥️', '⌚', '🖱️', '🔌', '📷'],
    'beauty-store': ['💄', '🧴', '💅', '🧼', '🪞', '🌸', '💐', '🫧'],
    'home-decor': ['🖼️', '🏺', '🪟', '🕯️', '🛋️', '🪑', '💡', '🧺'],
    'sports-store': ['👕', '👟', '🏋️', '🧘', '🚴', '⚽', '🥊', '🧢'],
    'toys-store': ['🧩', '🧱', '♟️', '🎲', '🧸', '🎨', '🪁', '🎠'],
    'art-supplies': ['🎨', '🖌️', '🖍️', '✏️', '📓', '📐', '✂️', '🪣'],
    'health-store': ['💊', '🍯', '🌿', '🧪', '💪', '🥤', '🫙', '🌱'],
    'books-store': ['📚', '📖', '✍️', '📓', '🎓', '🪶', '📕', '📙'],
    'gifts-store': ['🎁', '⌚', '📿', '🕯️', '🧸', '🌹', '🎀', '🛍️'],
    'grocery': ['🍚', '💧', '🍪', '🫘', '🥫', '🧻', '🧼', '🍞'],
    'hardware': ['🔨', '🪛', '🔧', '🪚', '🪣', '💡', '🔌', '⛏️'],
    'mascotas': ['🦴', '🐕', '🐈', '🛏️', '🧸', '🥫', '🎾', '🪥'],
    'papeleria': ['📓', '✏️', '🖊️', '📎', '📏', '📚', '✂️', '🗒️'],
    'vinateria': ['🍷', '🍺', '🥃', '🍾', '🫙', '🍸', '🥂', '🍹'],
    'estetica': ['💇', '💅', '💆', '🪞', '✂️', '💄', '🧖', '🫧'],
    'mexican-restaurant': ['🌮', '🫔', '🍲', '🍹', '🌽', '🫓', '🥑', '🍮'],
    'italian-restaurant': ['🍝', '🍕', '🍨', '🥖', '🧀', '🍷', '🫓', '🥗'],
    'cafe': ['☕', '🥐', '🍰', '🥪', '🫖', '🍪', '🥞', '🧁'],
    'sushi-restaurant': ['🍣', '🍤', '🍙', '🍱', '🥢', '🐟', '🥗', '🍡'],
    'bbq-restaurant': ['🥩', '🍖', '🍔', '🌽', '🥓', '🔥', '🍟', '🥪'],
    'vegetarian-restaurant': ['🥗', '🥙', '🍲', '🥑', '🥦', '🍓', '🥤', '🌯'],
    'seafood-restaurant': ['🦐', '🐟', '🦑', '🦞', '🍋', '🍚', '🥗', '🍤'],
    'fast-food': ['🍔', '🍟', '🥤', '🍗', '🌭', '🧅', '🍦', '🍪'],
    'breakfast-restaurant': ['🍳', '🥞', '🥓', '☕', '🫓', '🍞', '🥣', '🍓'],
    'dessert-shop': ['🍰', '🍨', '🍪', '🧁', '🍫', '🥧', '🍭', '🍩']
  });

  function templateProductEmoji(templateId, index) {
    const emojis = TEMPLATE_PRODUCT_EMOJI[templateId];
    if (!emojis || emojis.length === 0) return undefined;
    return emojis[index % emojis.length];
  }

  // Builds the strictly-bounded catalog slice the v4 preview bridge accepts:
  // the merchant sees this template's own name, categories and first products
  // instead of the shared restaurant demo. Invalid slices stay undefined so
  // the card keeps today's demo-based preview.
  function buildTemplateCatalog(template) {
    const categories = (template.categories || [])
      .slice(0, 6)
      .map(category => ({ name: String(category?.name || '').trim() }))
      .filter(category => category.name.length > 0 && category.name.length <= 80);
    const products = [];
    (template.products || []).slice(0, 8).forEach((product, index) => {
      const name = String(product?.name || '').trim();
      const price = Number(product?.price);
      if (!name || name.length > 120) return;
      if (!Number.isFinite(price) || price < 0) return;
      const emoji = templateProductEmoji(template.id, index);
      products.push(emoji ? { name, price, emoji } : { name, price });
    });
    if (categories.length < 1 || products.length < 1) return undefined;
    const catalog = { categories, products };
    const storeName = String(template.name || '').trim().slice(0, 120);
    if (storeName) catalog.storeName = storeName;
    const industry = String(template.industry || '').slice(0, 120);
    if (industry) catalog.industry = industry;
    return catalog;
  }

  let bootPromise = null;
  let renderedLocale = '';
  let catalogCards = [];
  let galleryExpanded = false;

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function currentLocale() {
    const value = root.I18N?.currentLanguage || (document.documentElement.lang || 'es').slice(0, 2);
    return ['es', 'en', 'pt'].includes(value) ? value : 'es';
  }

  function text(key) {
    return GALLERY_STRINGS[currentLocale()][key] || GALLERY_STRINGS.es[key] || key;
  }

  function gridElement() {
    return document.getElementById(GRID_ID);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-gallery-script="${src}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error(`No se pudo cargar ${src}`)), { once: true });
        if (existing.dataset.loaded === 'true') resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.dataset.galleryScript = src;
      script.addEventListener('load', () => {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      // A failed element must leave the DOM: retrying against a dead <script>
      // would wait on listeners that can never fire again.
      script.addEventListener('error', () => {
        script.remove();
        reject(new Error(`No se pudo cargar ${src}`));
      }, { once: true });
      document.head.appendChild(script);
    });
  }

  function loadStylesheet() {
    if (document.querySelector(`link[data-gallery-styles]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = GALLERY_STYLESHEET;
    link.dataset.galleryStyles = GALLERY_STYLESHEET;
    document.head.appendChild(link);
  }

  function boot() {
    if (bootPromise) return bootPromise;
    loadStylesheet();
    bootPromise = SCRIPTS.reduce(
      (chain, src) => chain.then(() => loadScript(src)),
      Promise.resolve()
    ).catch(error => {
      bootPromise = null;
      throw error;
    });
    return bootPromise;
  }

  function templateCard(template, storeType) {
    const design = root.StoreDesign || root.MiniTiendAIStoreDesign;
    const locale = currentLocale();
    const themeLabel = design?.getThemeLabel?.(template.theme, locale) || template.theme;
    const presetLabel = design?.getDesignPresetLabel?.(template.designPreset, locale) || template.designPreset;
    const layoutId = design?.getLayoutFamily?.(template.designPreset, { storeType }) || 'market';
    const thumbnail = root.StoreDesignThumbnails?.createMarkup?.({
      preset: template.designPreset,
      layoutId,
      theme: template.theme,
      label: template.name,
      loadingLabel: text('thumbnailLoading'),
      failedLabel: text('thumbnailFailed'),
      catalog: buildTemplateCatalog(template)
    }) || '';
    const typeChip = text(storeType === 'menu' ? 'menu' : 'store');
    return `
      <article class="template-gallery-card" data-template-id="${escapeHtml(template.id)}" data-store-type="${escapeHtml(storeType)}">
        <div class="template-gallery-thumb">${thumbnail}</div>
        <div class="template-gallery-body">
          <div class="template-gallery-chips" aria-label="${escapeHtml(template.name)}">
            <span class="template-gallery-chip template-gallery-chip--type">${escapeHtml(typeChip)}</span>
            <span class="template-gallery-chip">${escapeHtml(presetLabel)}</span>
            <span class="template-gallery-chip">${escapeHtml(themeLabel)}</span>
          </div>
          <h3 class="template-gallery-name">${escapeHtml(template.name)}</h3>
          <p class="template-gallery-copy">${escapeHtml(template.description)}</p>
          <p class="template-gallery-counts">${escapeHtml(
            `${text('categories').replace('{count}', String(template.categories?.length || 0))} · ${text('products').replace('{count}', String(template.products?.length || 0))}`
          )}</p>
          <button type="button" class="btn btn-primary template-gallery-cta"
            data-post-auth-intent="open-ai-assistant" data-landing-cta
            data-cta-name="start_template" data-placement="templates" data-outcome="unified"
            data-method="template" data-template-id="${escapeHtml(template.id)}" data-store-type="${escapeHtml(storeType)}">
            ${escapeHtml(text('cta'))}
          </button>
        </div>
      </article>
    `;
  }

  function buildCatalog() {
    const locale = currentLocale();
    renderedLocale = locale;
    const cards = [];
    // getTemplatesByType localizes + normalizes each starter; a missing
    // locale row throws inside localizeTemplate, so skip that card instead
    // of breaking the whole grid.
    try {
      root.getTemplatesByType('store', locale).forEach(template => {
        cards.push(templateCard(template, 'store'));
      });
    } catch (_) { /* incomplete catalog — render what we localized */ }
    try {
      root.getTemplatesByType('menu', locale).forEach(template => {
        cards.push(templateCard(template, 'menu'));
      });
    } catch (_) { /* incomplete catalog — render what we localized */ }
    catalogCards = cards;
  }

  function renderGrid() {
    const grid = gridElement();
    if (!grid || typeof root.getTemplatesByType !== 'function') return;
    buildCatalog();
    // Only the exposed slice is in the DOM: collapsed cards are not rendered
    // at all, so nothing offscreen stays keyboard-focusable.
    const visibleCount = galleryExpanded ? catalogCards.length : Math.min(INITIAL_CARD_COUNT, catalogCards.length);
    grid.innerHTML = catalogCards.slice(0, visibleCount).join('');
    grid.setAttribute('aria-busy', 'false');
    // Real storefront thumbnails mount through the shared lazy queue. CTA
    // buttons carry data-post-auth-intent and are dispatched by the landing
    // runtime's delegated creation flow — no local click handler needed.
    root.StoreDesignThumbnails?.mount?.(grid);
    syncExpandToggle();
  }

  function showLoadError() {
    const grid = gridElement();
    if (!grid) return;
    grid.setAttribute('aria-busy', 'false');
    // A load failure is recoverable: keep the section visible with a
    // localized retry instead of silently removing the gallery.
    grid.innerHTML = `
      <div class="template-gallery-status" role="alert">
        <i class="fas fa-cloud-exclamation" aria-hidden="true"></i>
        <h3>${escapeHtml(text('errorTitle'))}</h3>
        <p>${escapeHtml(text('errorCopy'))}</p>
        <button type="button" class="btn btn-outline template-gallery-retry" data-gallery-retry>
          ${escapeHtml(text('retry'))}
        </button>
      </div>
    `;
    grid.querySelector('[data-gallery-retry]')?.addEventListener('click', () => {
      grid.innerHTML = '';
      grid.setAttribute('aria-busy', 'true');
      showLoading();
      start(true);
    });
  }

  function showLoading() {
    const grid = gridElement();
    if (!grid || grid.querySelector('.template-gallery-status')) return;
    grid.setAttribute('aria-busy', 'true');
    grid.innerHTML = `
      <p class="template-gallery-status template-gallery-status--loading" role="status">
        ${escapeHtml(text('loading'))}
      </p>
    `;
  }

  function syncExpandToggle() {
    const grid = gridElement();
    const section = document.getElementById(SECTION_ID);
    if (!grid || !section) return;
    let button = section.querySelector('.template-gallery-expand');
    if (catalogCards.length <= INITIAL_CARD_COUNT) {
      if (button) button.remove();
      return;
    }
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-outline template-gallery-expand';
      button.setAttribute('aria-controls', GRID_ID);
      button.addEventListener('click', () => {
        galleryExpanded = !galleryExpanded;
        renderGrid();
        // The toggle itself stays focused: expanding never moves focus away,
        // and the new cards follow it in tab order.
        button.focus();
      });
      grid.insertAdjacentElement('afterend', button);
    }
    button.setAttribute('aria-expanded', String(galleryExpanded));
    button.textContent = galleryExpanded ? text('showFewer') : text('showAll');
  }

  function start(force = false) {
    const grid = gridElement();
    if (!grid) return;
    if (force) {
      grid.dataset.galleryReady = 'true';
    } else if (grid.dataset.galleryReady === 'true') {
      return;
    } else {
      grid.dataset.galleryReady = 'true';
    }
    showLoading();
    boot().then(() => {
      renderGrid();
    }).catch(error => {
      console.warn('[template-gallery] unavailable:', error?.message || error);
      showLoadError();
    });
  }

  // This script is deferred, so it runs before DOMContentLoaded with
  // readyState 'interactive' — always arm through the scroll gate below and
  // never boot synchronously (the empty grid sits inside the initial
  // rootMargin, which would spend the whole load budget on the catalog).
  const armOnLoad = () => {
    const grid = gridElement();
    if (!grid) return;
    const arm = () => {
      if (root.scrollY <= 0) return;
      root.removeEventListener('scroll', arm);
      if (typeof IntersectionObserver === 'function') {
        const observer = new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return;
          observer.disconnect();
          start();
        }, { rootMargin: '600px 0px' });
        observer.observe(grid);
      } else {
        start();
      }
    };
    root.addEventListener('scroll', arm, { passive: true });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', armOnLoad, { once: true });
  } else {
    armOnLoad();
  }

  root.addEventListener('languageChanged', () => {
    const grid = gridElement();
    if (!grid || grid.dataset.galleryReady !== 'true' || typeof root.getTemplatesByType !== 'function') return;
    if (renderedLocale === currentLocale()) return;
    // Re-render with the new locale copy; thumbnails re-enter the lazy queue.
    renderGrid();
  });
})(window);
