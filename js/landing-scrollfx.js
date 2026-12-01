/* MiniTiendAI landing scroll FX — restrained motion layer for /, /en/, /pt/.
   Fully additive: hidden initial states live behind html.sfx-live, which this
   script adds only after a successful setup and never when the visitor asks
   for reduced motion. No JS, reduced motion, or a failed prerequisite leaves
   the plain landing untouched.

   The only scroll-driven scene is one compact sticky product journey
   (~170vh, desktop only) built from real product screenshots. Everything
   else is a one-way entrance. Contractual text — pricing, fees, percentages —
   is never queried, wrapped, rewritten, or animated here; it stays exactly
   as the server rendered it. */
(function landingScrollFX(root) {
  'use strict';

  const doc = root.document;
  if (!doc || !doc.documentElement || !doc.querySelector) return;
  const htmlEl = doc.documentElement;
  const body = doc.body;
  if (!body || !body.classList || !body.classList.contains('landing-page')) return;

  const motionQuery = typeof root.matchMedia === 'function'
    ? root.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  if (!motionQuery) return;
  if (motionQuery.matches) return;

  /* Prerequisites are validated before the DOM is touched. A missing API used
     to leave three oversized inert sections in the document; now any gap
     aborts with the no-JavaScript rendering intact. */
  if (typeof root.IntersectionObserver !== 'function') return;
  if (typeof root.requestAnimationFrame !== 'function') return;
  if (typeof root.cancelAnimationFrame !== 'function') return;
  if (typeof root.matchMedia !== 'function') return;

  const desktopQuery = root.matchMedia('(min-width: 900px)');
  const journeyQuery = root.matchMedia('(min-width: 900px) and (min-height: 640px)');

  const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
  const lerp = (from, to, t) => from + (to - from) * t;
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  const LOCALE = (() => {
    const path = root.location.pathname;
    if (/^\/en(\/|$)/.test(path)) return 'en';
    if (/^\/pt(\/|$)/.test(path)) return 'pt';
    return 'es';
  })();

  const JOURNEY = {
    es: {
      kicker: 'Así se ve en el producto real',
      title: 'De tu descripción al pedido',
      sub: 'Tres capturas reales de MiniTiendAI, sin maquetas: crea, personaliza y recibe el pedido.',
      note: 'Capturas reales del producto (demos en vivo, 2026).',
      steps: [
        {
          label: 'Crea',
          title: 'Describe tu negocio',
          caption: 'StoreCraft AI convierte la descripción en una base editable.',
          src: 'storecraft-wizard', width: 640, height: 724,
          alt: 'Ventana real de StoreCraft AI con la descripción del negocio y ejemplos listos para generar'
        },
        {
          label: 'Personaliza',
          title: 'Hazlo tuyo',
          caption: 'El mismo catálogo con el tema y los colores de tu marca.',
          src: 'boutique-themed', width: 960, height: 640,
          alt: 'Tienda de demostración Moda Elegante en tema oscuro, con catálogo y categorías'
        },
        {
          label: 'Recibe pedidos',
          title: 'El cliente ordena',
          caption: 'El carrito arma el resumen del pedido, listo para confirmar por WhatsApp.',
          src: 'restaurant-cart', width: 960, height: 680,
          alt: 'Carrito real del menú de demostración El Sabor con productos y resumen del pedido'
        }
      ]
    },
    en: {
      kicker: 'How it looks in the real product',
      title: 'From your description to the order',
      sub: 'Three real MiniTiendAI captures, no mockups: create, customize, receive the order.',
      note: 'Real product captures (live demos, 2026).',
      steps: [
        {
          label: 'Create',
          title: 'Describe your business',
          caption: 'StoreCraft AI turns the description into an editable starting point.',
          src: 'storecraft-wizard', width: 640, height: 724,
          alt: 'Real StoreCraft AI window with the business description and ready-to-generate examples'
        },
        {
          label: 'Customize',
          title: 'Make it yours',
          caption: 'The same catalog wearing your brand theme and colors.',
          src: 'boutique-themed', width: 960, height: 640,
          alt: 'Elegant Fashion demo store in dark theme, with catalog and categories'
        },
        {
          label: 'Get orders',
          title: 'The customer orders',
          caption: 'The cart builds the order summary, ready to confirm on WhatsApp.',
          src: 'restaurant-cart', width: 960, height: 680,
          alt: 'Real cart from the El Sabor demo menu with products and the order summary'
        }
      ]
    },
    pt: {
      kicker: 'Como é no produto real',
      title: 'Da sua descrição ao pedido',
      sub: 'Três capturas reais da MiniTiendAI, sem montagens: crie, personalize e receba o pedido.',
      note: 'Capturas reais do produto (demos ao vivo, 2026).',
      steps: [
        {
          label: 'Crie',
          title: 'Descreva seu negócio',
          caption: 'O StoreCraft AI transforma a descrição em uma base editável.',
          src: 'storecraft-wizard', width: 640, height: 724,
          alt: 'Janela real do StoreCraft AI com a descrição do negócio e exemplos prontos para gerar'
        },
        {
          label: 'Personalize',
          title: 'Deixe com a sua cara',
          caption: 'O mesmo catálogo com o tema e as cores da sua marca.',
          src: 'boutique-themed', width: 960, height: 640,
          alt: 'Loja demo Moda Elegante em tema escuro, com catálogo e categorias'
        },
        {
          label: 'Receba pedidos',
          title: 'O cliente pede',
          caption: 'O carrinho monta o resumo do pedido, pronto para confirmar pelo WhatsApp.',
          src: 'restaurant-cart', width: 960, height: 680,
          alt: 'Carrinho real do cardápio demo El Sabor com produtos e resumo do pedido'
        }
      ]
    }
  }[LOCALE];

  const JOURNEY_STATES = 3;

  let viewH = 0;
  let dirty = true;
  let loopRunning = false;
  let rafId = 0;
  let tornDown = false;
  const tracked = [];
  let revealObserver = null;
  let progressEl = null;
  let headerEl = null;
  let heroVisual = null;
  let stepsCtl = null;
  let journeyCtl = null;

  /* ── frame loop ─────────────────────────────────────────────────────── */

  function startLoop() {
    if (loopRunning || tornDown) return;
    loopRunning = true;
    rafId = root.requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) root.cancelAnimationFrame(rafId);
    rafId = 0;
    loopRunning = false;
  }

  function tick() {
    if (tornDown) return;
    if (doc.hidden) {
      loopRunning = false;
      return;
    }
    if (dirty) {
      dirty = false;
      update();
    }
    if (!dirty) {
      loopRunning = false;
      return;
    }
    rafId = root.requestAnimationFrame(tick);
  }

  function update() {
    const scrollY = root.scrollY || root.pageYOffset || 0;
    if (progressEl) {
      const docHeight = Math.max(1, htmlEl.scrollHeight - root.innerHeight);
      progressEl.style.transform = `scaleX(${clamp01(scrollY / docHeight).toFixed(4)})`;
    }
    if (headerEl) headerEl.classList.toggle('sfx-scrolled', scrollY > 24);

    /* Geometry pass first: every read happens before the first write. */
    const visible = [];
    for (const item of tracked) {
      const rect = item.el.getBoundingClientRect();
      if (rect.bottom < -rect.height * 0.5 || rect.top > root.innerHeight + rect.height * 0.5) {
        visible.push({ item, rect, skip: true });
        continue;
      }
      const progress = clamp01((root.innerHeight - rect.top) / (root.innerHeight + rect.height));
      visible.push({ item, rect, progress, skip: false });
    }

    for (const entry of visible) {
      if (entry.skip) continue;
      const { item, rect, progress } = entry;
      item.el.style.setProperty('--p', progress.toFixed(4));
      if (item.fn) item.fn(progress, rect);
    }
  }

  function pinProgress(rect) {
    return clamp01(-rect.top / Math.max(1, rect.height - viewH));
  }

  function track(el, fn) {
    if (el) tracked.push({ el, fn });
  }

  /* ── reveal on enter ────────────────────────────────────────────────── */

  function setupReveals() {
    revealObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('sfx-in');
        revealObserver.unobserve(entry.target);
      }
    }, { threshold: 0.16, rootMargin: '0px 0px -7% 0px' });

    doc.querySelectorAll('[data-sfx]').forEach((el) => revealObserver.observe(el));
  }

  function markReveal(el, index) {
    if (!el) return;
    el.setAttribute('data-sfx', '');
    el.style.setProperty('--si', String(index || 0));
  }

  function revealGroup(container, selector, base) {
    if (!container) return;
    container.querySelectorAll(selector).forEach((el, index) => markReveal(el, (base || 0) + index));
  }

  /* Keyboard focus must never sit on an invisible control: focusing anything
     inside an entrance-animated block reveals the whole block immediately.
     Pointer focus is excluded on purpose — revealing mid-mousedown moves the
     block under the cursor and the ensuing click misses its target. */
  function onFocusIn(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    if (!target.matches(':focus-visible')) return;
    const animated = target.closest('[data-sfx]');
    if (animated) animated.classList.add('sfx-in');
  }

  /* ── living text ────────────────────────────────────────────────────── */

  function splitWords(el) {
    if (!el || el.children.length > 0) return;
    const text = el.textContent;
    if (!text || !text.trim()) return;
    const fragment = doc.createDocumentFragment();
    let wordIndex = 0;
    text.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) {
        fragment.appendChild(doc.createTextNode(part));
        return;
      }
      const outer = doc.createElement('span');
      outer.className = 'sfx-w';
      outer.style.setProperty('--wi', String(wordIndex));
      wordIndex += 1;
      const inner = doc.createElement('span');
      inner.className = 'sfx-wi';
      inner.textContent = part;
      outer.appendChild(inner);
      fragment.appendChild(outer);
    });
    el.textContent = '';
    el.appendChild(fragment);
    markReveal(el, 1);
  }

  function setupLivingText() {
    doc.querySelectorAll('.hero-title, .section-header h2, .free-offer h2, .cta-section h2')
      .forEach(splitWords);
  }

  /* ── header hairline ────────────────────────────────────────────────── */

  function setupHeader() {
    headerEl = doc.querySelector('.header');
    if (!headerEl) return;
    progressEl = doc.createElement('div');
    progressEl.className = 'sfx-progress';
    progressEl.setAttribute('aria-hidden', 'true');
    headerEl.appendChild(progressEl);
  }

  /* ── hero visual drift (desktop only) ───────────────────────────────── */

  function setupHeroDrift() {
    heroVisual = doc.querySelector('.hero-visual');
    if (!heroVisual) return;
    track(heroVisual.closest('.hero'), (progress) => {
      if (!desktopQuery.matches) return;
      heroVisual.style.setProperty('--sfx-drift', `${((0.5 - progress) * 46).toFixed(1)}px`);
      heroVisual.style.setProperty('--sfx-tilt', `${(1 + (0.5 - progress) * 2.4).toFixed(2)}deg`);
    });
  }

  /* ── creation steps: drawing line ───────────────────────────────────── */

  function setupSteps() {
    const grid = doc.querySelector('.creation-steps-grid');
    if (!grid) return;
    const line = doc.createElement('div');
    line.className = 'sfx-steps-line';
    line.setAttribute('aria-hidden', 'true');
    line.innerHTML = '<i></i>';
    grid.appendChild(line);
    const fill = line.querySelector('i');
    const badges = grid.querySelectorAll('.creation-step-card > span');
    stepsCtl = { line, fill };
    track(grid, (progress) => {
      const t = clamp01((progress - 0.08) / 0.64);
      if (fill) fill.style.transform = `scaleX(${t.toFixed(4)})`;
      badges.forEach((badge, index) => {
        badge.classList.toggle('is-lit', t >= 0.12 + index * 0.3);
      });
    });
  }

  /* ── the one sticky scene: real screenshots, creation → order ───────── */

  function journeyImage(step) {
    const base = `/assets/images/landing/${step.src}`;
    const width640 = `${base}-640`;
    const width960 = `${base}-960`;
    const has960 = step.width >= 960;
    const srcset = (ext) => has960
      ? `${width640}.${ext} 640w, ${width960}.${ext} 960w`
      : `${width640}.${ext} 640w`;
    return `
      <picture>
        <source type="image/webp" srcset="${srcset('webp')}">
        <img src="${has960 ? `${width960}.jpg` : `${width640}.jpg`}" srcset="${srcset('jpg')}"
          sizes="(min-width: 1200px) 46rem, 60vw" width="${step.width}" height="${step.height}"
          alt="${step.alt}" loading="lazy" decoding="async">
      </picture>`;
  }

  function setupJourney() {
    if (!journeyQuery.matches) return;
    const anchor = doc.querySelector('#free');
    if (!anchor) return;

    const section = doc.createElement('section');
    section.className = 'landing-section sfx-journey';
    section.setAttribute('aria-labelledby', 'sfx-journey-title');
    section.innerHTML = `
      <div class="section-header">
        <span class="section-kicker">${JOURNEY.kicker}</span>
        <h2 id="sfx-journey-title">${JOURNEY.title}</h2>
        <p>${JOURNEY.sub}</p>
      </div>
      <div class="sfx-journey-stage">
        <div class="sfx-journey-frames">
          ${JOURNEY.steps.map((step, index) => `
            <figure class="sfx-journey-frame${index === 0 ? ' is-active' : ''}" data-journey-frame="${index}">
              ${journeyImage(step)}
              <figcaption><b>${step.title}</b><span>${step.caption}</span></figcaption>
            </figure>`).join('')}
        </div>
        <div class="sfx-journey-rail">
          ${JOURNEY.steps.map((step, index) => `
            <button type="button" class="sfx-journey-item${index === 0 ? ' is-active' : ''}" data-journey-index="${index}"
              aria-label="${step.label}: ${step.title}"${index === 0 ? ' aria-current="true"' : ''}>
              <span class="sfx-journey-num">0${index + 1}</span>
              <span class="sfx-journey-label">${step.label}</span>
              <i class="sfx-journey-bar" aria-hidden="true"></i>
            </button>`).join('')}
        </div>
      </div>
      <p class="sfx-journey-note">${JOURNEY.note}</p>`;
    anchor.parentNode.insertBefore(section, anchor);

    splitWords(section.querySelector('h2'));
    revealGroup(section, '.section-header > *');
    section.querySelectorAll('.sfx-journey-item').forEach((item, index) => markReveal(item, index));
    markReveal(section.querySelector('.sfx-journey-note'), 0);

    const frames = [...section.querySelectorAll('.sfx-journey-frame')];
    const items = [...section.querySelectorAll('.sfx-journey-item')];
    let activeIndex = 0;

    const show = (index) => {
      if (index === activeIndex) return;
      activeIndex = index;
      frames.forEach((frame, frameIndex) => {
        frame.classList.toggle('is-active', frameIndex === index);
        frame.classList.toggle('is-done', frameIndex < index);
      });
      items.forEach((item, itemIndex) => {
        item.classList.toggle('is-active', itemIndex === index);
        if (itemIndex === index) item.setAttribute('aria-current', 'true');
        else item.removeAttribute('aria-current');
      });
    };

    items.forEach((item) => {
      item.addEventListener('click', () => {
        if (tornDown) return;
        const index = Number(item.dataset.journeyIndex) || 0;
        const rect = section.getBoundingClientRect();
        const pinTotal = Math.max(1, rect.height - viewH);
        const top = rect.top + (root.scrollY || 0) + pinTotal * ((index + 0.35) / JOURNEY_STATES);
        root.scrollTo({ top, behavior: 'smooth' });
      });
    });

    track(section, (progress, rect) => {
      section.style.setProperty('--p', progress.toFixed(4));
      const floatIndex = pinProgress(rect) * JOURNEY_STATES;
      const index = Math.min(JOURNEY_STATES - 1, Math.floor(floatIndex));
      const local = easeOut(clamp01(floatIndex - index));
      show(index);
      const active = items[index];
      if (active) active.style.setProperty('--sp', local.toFixed(4));
      section.style.setProperty('--sp', local.toFixed(4));
    });

    journeyCtl = { section, items };
  }

  /* ── lifecycle ──────────────────────────────────────────────────────── */

  function onScroll() {
    if (tornDown) return;
    dirty = true;
    startLoop();
  }

  let resizeTimer = 0;
  function onResize() {
    if (tornDown) return;
    viewH = root.innerHeight;
    dirty = true;
    root.clearTimeout(resizeTimer);
    resizeTimer = root.setTimeout(onScroll, 120);
  }

  function onVisibilityChange() {
    if (tornDown) return;
    if (doc.hidden) stopLoop();
    else onScroll();
  }

  function teardown() {
    if (tornDown) return;
    tornDown = true;
    stopLoop();
    root.clearTimeout(resizeTimer);
    root.removeEventListener('scroll', onScroll);
    root.removeEventListener('resize', onResize);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    doc.removeEventListener('focusin', onFocusIn);
    if (motionQuery.removeEventListener) motionQuery.removeEventListener('change', teardown);
    if (journeyQuery.removeEventListener) journeyQuery.removeEventListener('change', onJourneyBreakpoint);
    if (revealObserver) revealObserver.disconnect();
    if (progressEl && progressEl.parentNode) progressEl.parentNode.removeChild(progressEl);
    if (stepsCtl && stepsCtl.line && stepsCtl.line.parentNode) stepsCtl.line.parentNode.removeChild(stepsCtl.line);
    if (journeyCtl && journeyCtl.section && journeyCtl.section.parentNode) {
      journeyCtl.section.parentNode.removeChild(journeyCtl.section);
    }
    htmlEl.classList.remove('sfx-live');
    htmlEl.classList.add('sfx-static');
  }

  function onJourneyBreakpoint(event) {
    // Leaving the desktop/tall breakpoint collapses the sticky scene to the
    // plain document flow. Recovery is deliberately one-way: re-growing the
    // window keeps the static landing until reload, which keeps a session
    // from ever stackiing two initializations.
    if (!event.matches) teardown();
  }

  function init() {
    viewH = root.innerHeight;

    const anchors = ['.header', '.hero', '#demo', '.creation-steps-grid', '.features', '#free', '#faq', '.cta-section', '.content-discovery', '.footer'];
    for (const selector of anchors) {
      if (!doc.querySelector(selector)) return;
    }

    setupHeader();
    setupLivingText();
    doc.querySelectorAll('.section-header').forEach((header) => revealGroup(header, ':scope > *'));

    const heroContent = doc.querySelector('.hero-content');
    if (heroContent) revealGroup(heroContent, ':scope > *');
    markReveal(doc.querySelector('.hero-visual'), 2);
    revealGroup(doc, '.demo-proof .proof-tabs');
    revealGroup(doc, '.demo-proof .proof-panel');
    revealGroup(doc, '.features .feature-card');
    revealGroup(doc, '.landing-faq-list .landing-faq-item');
    const freeCopy = doc.querySelector('.free-offer-copy');
    if (freeCopy) revealGroup(freeCopy, ':scope > *');
    const ctaContent = doc.querySelector('.cta-content');
    if (ctaContent) revealGroup(ctaContent, ':scope > *');
    const discovery = doc.querySelector('.content-discovery');
    if (discovery) revealGroup(discovery, ':scope > *');
    revealGroup(doc.querySelector('.footer'), '.footer-brand, .footer nav, .footer-bottom');

    setupHeroDrift();
    setupSteps();
    setupJourney();
    setupReveals();

    root.addEventListener('scroll', onScroll, { passive: true });
    root.addEventListener('resize', onResize, { passive: true });
    doc.addEventListener('visibilitychange', onVisibilityChange);
    doc.addEventListener('focusin', onFocusIn, true);
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', teardown);
    if (journeyQuery.addEventListener) journeyQuery.addEventListener('change', onJourneyBreakpoint);

    dirty = true;
    htmlEl.classList.add('sfx-live');
    startLoop();
  }

  try {
    init();
  } catch (_) {
    teardown();
  }
})(window);
