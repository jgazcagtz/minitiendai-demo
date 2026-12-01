(function () {
  'use strict';

  var dataElement = document.getElementById('kb-content-data');
  if (!dataElement) return;

  var payload;
  try {
    payload = JSON.parse(dataElement.textContent || '{}');
  } catch (error) {
    console.error('[kb] Could not read help content.', error);
    return;
  }

  var articles = Array.isArray(payload.articles) ? payload.articles : [];
  var categoryIds = Array.isArray(payload.categoryIds) ? payload.categoryIds : [];
  var localeButtons = Array.from(document.querySelectorAll('[data-kb-locale]'));
  var articlesRoot = document.getElementById('kb-articles');
  var quickLinks = document.getElementById('kb-quick-links');
  var searchInput = document.getElementById('kb-search');
  var resultStatus = document.getElementById('kb-result-status');
  var noResults = document.getElementById('kb-no-results');
  var backToTop = document.getElementById('kb-back-to-top');

  function normalizeLocale(value) {
    var locale = String(value || '').toLowerCase().split(/[-_]/)[0];
    return locale === 'en' || locale === 'pt' ? locale : 'es';
  }

  function initialLocale() {
    var query = new URLSearchParams(window.location.search).get('lang');
    if (query === 'es' || query === 'en' || query === 'pt') return query;
    return normalizeLocale(document.documentElement.lang || navigator.language);
  }

  var state = { locale: initialLocale(), query: '' };

  function copy() {
    return payload.pageCopy?.[state.locale] || payload.pageCopy?.es || {};
  }

  function categoryLabel(categoryId) {
    return payload.categoryCopy?.[categoryId]?.[state.locale]
      || payload.categoryCopy?.[categoryId]?.es
      || categoryId;
  }

  function localizedArticle(article) {
    var translation = article?.translations?.[state.locale] || article?.translations?.es;
    return translation ? { article: article, translation: translation } : null;
  }

  function appendTextElement(parent, tag, className, value) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value;
    parent.appendChild(element);
    return element;
  }

  function renderAffiliateCard(parent) {
    var affiliate = payload.affiliate?.[state.locale] || payload.affiliate?.es;
    if (!affiliate?.href || !affiliate?.disclosure) return;

    var card = document.createElement('aside');
    card.className = 'kb-affiliate-card';
    card.dataset.affiliatePlacement = affiliate.placement || 'kb_domain';
    card.setAttribute('aria-label', affiliate.title || affiliate.action || 'Hostinger');
    appendTextElement(card, 'p', 'kb-affiliate-label', affiliate.eyebrow || affiliate.label || 'Patrocinado');
    appendTextElement(card, 'h4', '', affiliate.title || 'Hostinger');
    if (affiliate.body) appendTextElement(card, 'p', '', affiliate.body);

    var link = document.createElement('a');
    link.className = 'kb-affiliate-link';
    link.href = affiliate.href;
    link.target = '_blank';
    link.rel = affiliate.rel || 'sponsored noopener noreferrer';
    link.dataset.affiliatePartner = 'hostinger';
    link.dataset.affiliatePlacement = affiliate.placement || 'kb_domain';
    link.dataset.affiliateLocale = state.locale;
    link.textContent = affiliate.action || 'Hostinger';
    card.appendChild(link);
    appendTextElement(card, 'p', 'kb-affiliate-disclosure', affiliate.disclosure);
    parent.appendChild(card);
  }

  function renderArticle(entry) {
    var article = entry.article;
    var translation = entry.translation;
    var item = document.createElement('article');
    var anchor = 'help-' + article.id;
    var panelId = anchor + '-panel';
    item.className = 'kb-accordion-item';
    item.id = anchor;
    item.dataset.helpId = article.id;
    item.dataset.search = [
      translation.title,
      translation.summary,
      ...(translation.body || []),
      ...(translation.steps || []),
      ...(translation.keywords || [])
    ].join(' ').toLocaleLowerCase(state.locale);

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'kb-accordion-trigger';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', panelId);
    appendTextElement(trigger, 'span', 'kb-accordion-title', translation.title);
    var icon = document.createElement('i');
    icon.className = 'fas fa-chevron-down';
    icon.setAttribute('aria-hidden', 'true');
    trigger.appendChild(icon);

    var content = document.createElement('div');
    content.className = 'kb-accordion-content';
    content.id = panelId;
    content.hidden = true;
    var body = document.createElement('div');
    body.className = 'kb-accordion-body';
    appendTextElement(body, 'p', 'kb-article-summary', translation.summary);
    (translation.body || []).forEach(function (paragraph) {
      appendTextElement(body, 'p', '', paragraph);
    });
    if (Array.isArray(translation.steps) && translation.steps.length > 0) {
      appendTextElement(body, 'h3', 'kb-steps-title', copy().steps || 'Steps');
      var list = document.createElement('ol');
      translation.steps.forEach(function (step) {
        appendTextElement(list, 'li', '', step);
      });
      body.appendChild(list);
    }
    if (article.id === 'custom-domain-connect') renderAffiliateCard(body);

    var meta = document.createElement('div');
    meta.className = 'kb-article-meta';
    appendTextElement(meta, 'span', '', (copy().updated || 'Updated') + ' ' + article.updatedAt);
    var dashboardLink = document.createElement('a');
    dashboardLink.href = '/dashboard.html#' + article.destination;
    dashboardLink.textContent = copy().openDashboard || 'Open dashboard';
    meta.appendChild(dashboardLink);
    body.appendChild(meta);
    content.appendChild(body);

    function setOpen(open, updateHash) {
      item.classList.toggle('active', open);
      trigger.setAttribute('aria-expanded', String(open));
      content.hidden = !open;
      if (open && updateHash) history.replaceState(null, '', '#' + anchor);
    }

    trigger.addEventListener('click', function () {
      setOpen(trigger.getAttribute('aria-expanded') !== 'true', true);
    });
    item._setOpen = setOpen;
    item.append(trigger, content);
    return item;
  }

  function normalizedSearch(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase(state.locale)
      .trim();
  }

  function visibleEntries() {
    var query = normalizedSearch(state.query);
    return articles
      .map(localizedArticle)
      .filter(Boolean)
      .filter(function (entry) {
        if (!query) return true;
        var searchable = normalizedSearch([
          entry.translation.title,
          entry.translation.summary,
          ...(entry.translation.body || []),
          ...(entry.translation.steps || []),
          ...(entry.translation.keywords || [])
        ].join(' '));
        return query.split(/\s+/).every(function (token) { return searchable.includes(token); });
      });
  }

  function renderCategoryLinks(entries) {
    quickLinks.replaceChildren();
    categoryIds.forEach(function (categoryId) {
      if (!entries.some(function (entry) { return entry.article.category === categoryId; })) return;
      var link = document.createElement('a');
      link.className = 'kb-quick-link';
      link.href = '#cat-' + categoryId;
      var icon = document.createElement('i');
      icon.className = 'fas fa-book-open';
      icon.setAttribute('aria-hidden', 'true');
      link.appendChild(icon);
      appendTextElement(link, 'span', '', categoryLabel(categoryId));
      quickLinks.appendChild(link);
    });
  }

  function renderArticles() {
    var entries = visibleEntries();
    articlesRoot.replaceChildren();
    renderCategoryLinks(entries);
    categoryIds.forEach(function (categoryId) {
      var categoryEntries = entries.filter(function (entry) {
        return entry.article.category === categoryId;
      });
      if (categoryEntries.length === 0) return;
      var section = document.createElement('section');
      section.className = 'kb-category';
      section.id = 'cat-' + categoryId;
      var header = document.createElement('div');
      header.className = 'kb-category-header';
      var icon = document.createElement('span');
      icon.className = 'kb-category-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = '<i class="fas fa-book-open"></i>';
      header.appendChild(icon);
      appendTextElement(header, 'h2', '', categoryLabel(categoryId));
      section.appendChild(header);
      var accordion = document.createElement('div');
      accordion.className = 'kb-accordion';
      categoryEntries.forEach(function (entry) { accordion.appendChild(renderArticle(entry)); });
      section.appendChild(accordion);
      articlesRoot.appendChild(section);
    });

    noResults.hidden = entries.length !== 0;
    noResults.classList.toggle('visible', entries.length === 0);
    resultStatus.textContent = state.query
      ? (entries.length === 1 ? copy().resultOne : String(copy().resultMany || '').replace('{count}', entries.length))
      : '';
    openHashArticle(false);
  }

  function updatePageCopy() {
    var current = copy();
    document.documentElement.lang = current.htmlLang || state.locale;
    document.title = current.pageTitle || document.title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', current.description || '');
    document.getElementById('kb-eyebrow').textContent = current.eyebrow || '';
    document.getElementById('kb-heading').textContent = current.heading || '';
    document.getElementById('kb-intro').textContent = current.intro || '';
    searchInput.placeholder = current.searchPlaceholder || '';
    document.querySelector('label[for="kb-search"]').textContent = current.searchLabel || '';
    quickLinks.setAttribute('aria-label', current.categoryNav || '');
    document.getElementById('kb-no-results-title').textContent = current.noResultsTitle || '';
    document.getElementById('kb-no-results-text').textContent = current.noResultsText || '';
    document.getElementById('kb-support-link').textContent = current.support || '';
    document.getElementById('kb-footer-note').textContent = current.footer || '';
    backToTop.setAttribute('aria-label', current.backToTop || '');
    document.querySelector('.kb-dashboard-link').textContent = current.dashboard || 'Dashboard';
    localeButtons.forEach(function (button) {
      var active = button.dataset.kbLocale === state.locale;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (typeof window.applyMiniTiendAITheme === 'function') {
      window.applyMiniTiendAITheme(document.documentElement.getAttribute('data-theme'));
    }
  }

  function openHashArticle(focus) {
    var id = window.location.hash.slice(1);
    if (!id.startsWith('help-')) return;
    var item = document.getElementById(id);
    if (!item || typeof item._setOpen !== 'function') return;
    item._setOpen(true, false);
    if (focus) item.querySelector('.kb-accordion-trigger')?.focus({ preventScroll: true });
    item.scrollIntoView({ block: 'start' });
  }

  localeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      state.locale = normalizeLocale(button.dataset.kbLocale);
      var url = new URL(window.location.href);
      url.pathname = state.locale === 'es' ? '/kb.html' : '/' + state.locale + '/kb.html';
      url.searchParams.delete('lang');
      window.location.assign(url.pathname + url.search + url.hash);
    });
  });

  searchInput.addEventListener('input', function () {
    state.query = searchInput.value;
    renderArticles();
  });

  window.addEventListener('hashchange', function () { openHashArticle(true); });
  window.addEventListener('scroll', function () {
    backToTop.classList.toggle('visible', window.scrollY > 500);
  }, { passive: true });
  backToTop.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });

  updatePageCopy();
  renderArticles();
})();
