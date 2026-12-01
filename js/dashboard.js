// Dashboard functionality for MiniTiendAI
// Handles store management, products, categories, and deployment

// Global variables
let currentStore = null;
let products = [];
let categories = [];
let currentEditingProductId = null;
let currentEditingCategoryId = null;
let allBusinesses = []; // All user's businesses
let orders = []; // All orders for current business
let ordersListener = null;

function syncDashboardGlobals() {
  window.currentStore = currentStore || null;
  window.currentUser = currentUser || null;
  window.products = Array.isArray(products) ? products : [];
  window.categories = Array.isArray(categories) ? categories : [];
  window.orders = Array.isArray(orders) ? orders : [];
  window.MiniTiendaDomains?.syncFeatureSurfaces?.(currentStore);
  // The sidebar dims business-only sections while no business is selected, so
  // the nav itself explains why those sections show an empty state.
  if (typeof document !== 'undefined' && document.body) {
    document.body.dataset.hasStore = currentStore ? 'true' : 'false';
  }
}

window.syncDashboardGlobals = syncDashboardGlobals;
syncDashboardGlobals();

// ============================================
// SKELETON LOADING HELPERS
// ============================================

/**
 * Build skeleton placeholder HTML for a given section type.
 * @param {'products'|'categories'|'orders'} type
 * @param {number} count  Number of skeleton cards to render (default 6)
 * @returns {string} HTML string
 */
function buildSkeletonHTML(type, count = 6) {
  if (type === 'categories') {
    const card = `
      <div class="skeleton-card skeleton-card--category">
        <div class="skeleton-line skeleton-line--title skeleton-shimmer"></div>
        <div class="skeleton-line skeleton-line--desc skeleton-shimmer"></div>
        <div class="skeleton-line skeleton-line--desc-short skeleton-shimmer"></div>
        <div class="skeleton-footer">
          <div class="skeleton-btn skeleton-shimmer"></div>
          <div class="skeleton-btn skeleton-shimmer"></div>
        </div>
      </div>`;
    return `<div class="skeleton-grid">${card.repeat(count)}</div>`;
  }

  if (type === 'orders') {
    const card = `
      <div class="skeleton-card skeleton-card--order">
        <div class="skeleton-circle skeleton-shimmer"></div>
        <div class="skeleton-body">
          <div class="skeleton-line skeleton-line--title skeleton-shimmer"></div>
          <div class="skeleton-line skeleton-line--desc skeleton-shimmer"></div>
        </div>
      </div>`;
    return card.repeat(count);
  }

  // Default: products
  const card = `
    <div class="skeleton-card">
      <div class="skeleton-image skeleton-shimmer"></div>
      <div class="skeleton-body">
        <div class="skeleton-line skeleton-line--tag skeleton-shimmer"></div>
        <div class="skeleton-line skeleton-line--title skeleton-shimmer"></div>
        <div class="skeleton-line skeleton-line--desc skeleton-shimmer"></div>
        <div class="skeleton-line skeleton-line--desc-short skeleton-shimmer"></div>
        <div class="skeleton-line skeleton-line--price skeleton-shimmer"></div>
      </div>
      <div class="skeleton-footer">
        <div class="skeleton-btn skeleton-shimmer"></div>
        <div class="skeleton-btn skeleton-shimmer"></div>
      </div>
    </div>`;
  return `<div class="skeleton-grid">${card.repeat(count)}</div>`;
}

/**
 * Show skeleton placeholders inside a container.
 * Safe to call multiple times — replaces existing content.
 */
function showSkeleton(containerId, type, count) {
  const el = document.getElementById(containerId);
  if (el) {
    el.setAttribute('aria-busy', 'true');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = `<span class="sr-only">Cargando...</span>${buildSkeletonHTML(type, count)}`;
  }
}

/**
 * Remove skeleton placeholders only if they are still present.
 * (Render functions replace innerHTML anyway, so this is a safety net.)
 */
function removeSkeleton(containerId) {
  const el = document.getElementById(containerId);
  if (el && el.querySelector('.skeleton-card')) {
    el.innerHTML = '';
    el.setAttribute('aria-busy', 'false');
  }
}

function showDashboardLoadError(containerId, message, retryFunction) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.setAttribute('aria-busy', 'false');
  container.innerHTML = `
    <div class="empty-state dashboard-load-error" role="alert">
      <i class="fas fa-cloud-exclamation" aria-hidden="true"></i>
      <h3>No pudimos cargar esta sección</h3>
      <p>${escapeHtml(message || 'Revisa tu conexión e intenta de nuevo.')}</p>
      <button type="button" class="btn btn-outline"><i class="fas fa-rotate-right" aria-hidden="true"></i> Reintentar</button>
    </div>`;
  const button = container.querySelector('button');
  if (button && typeof retryFunction === 'function') {
    button.addEventListener('click', function () {
      container.setAttribute('aria-busy', 'true');
      retryFunction();
    }, { once: true });
  }
}

function relocateGrowthPromotions() {
  const destination = document.getElementById('growth-promotions');
  const services = document.getElementById('growth-services');
  if (!destination || destination.dataset.ready === 'true') return;

  document.querySelectorAll('.content-section:not(#marketing-section) .upgrade-cta-section').forEach(promotion => {
    const sectionId = promotion.closest('.content-section')?.id || 'dashboard';
    promotion.dataset.sourceSection = sectionId.replace('-section', '');
    destination.appendChild(promotion);
  });

  destination.dataset.ready = 'true';
  if (services) services.hidden = destination.children.length === 0;
}

function updateDashboardStaticLocale() {
  const groupKeys = [
    'dashboard-group-home',
    'dashboard-group-create',
    'dashboard-group-sell',
    'dashboard-group-store',
    'dashboard-group-grow',
    'dashboard-group-help'
  ];
  document.querySelectorAll('.workflow-nav-list > .nav-group-label').forEach((label, index) => {
    const key = groupKeys[index];
    if (key) label.textContent = window.I18N?.t?.(key) || label.textContent;
  });
}

window.addEventListener('languageChanged', updateDashboardStaticLocale);

window.buildSkeletonHTML = buildSkeletonHTML;
window.showSkeleton = showSkeleton;
window.removeSkeleton = removeSkeleton;
window.showDashboardLoadError = showDashboardLoadError;

// Real-time listeners
let productsListener = null;
let categoriesListener = null;
let storeListener = null;

const MOBILE_PRIMARY_SECTIONS = ['overview', 'ai-assistant', 'orders', 'products'];

// Overview readiness guidance is resolved per render so a saved EN/PT
// preference (or a live language switch) never leaves Spanish copy behind.
function stageCopy(es, en, pt) {
  const lang = (window.I18N?.currentLanguage || document.documentElement?.lang || 'es').slice(0, 2);
  return lang === 'en' ? en : lang === 'pt' ? pt : es;
}

function dashboardStageCopyFor(stage) {
  const stages = {
    'no-store': {
      eyebrow: stageCopy('Empieza aquí', 'Start here', 'Comece aqui'),
      title: stageCopy('Crea tu primera tienda', 'Create your first store', 'Crie sua primeira loja'),
      description: stageCopy(
        'StoreCraft AI puede generar una tienda completa, o puedes iniciar con plantilla, importación o modo manual.',
        'StoreCraft AI can generate a complete store, or you can start from a template, import, or manual mode.',
        'O StoreCraft AI pode gerar uma loja completa, ou você pode começar com modelo, importação ou modo manual.'
      ),
      primaryLabel: stageCopy('Crear con IA', 'Create with AI', 'Criar com IA'),
      primaryIcon: 'fa-magic',
      action: 'create',
      secondaryLabel: stageCopy('Ver opciones', 'See options', 'Ver opções'),
      secondaryIcon: 'fa-layer-group',
      secondaryAction: 'create'
    },
    'empty-draft': {
      eyebrow: stageCopy('Borrador vacío', 'Empty draft', 'Rascunho vazio'),
      title: stageCopy('Agrega productos para empezar a vender', 'Add products to start selling', 'Adicione produtos para começar a vender'),
      description: stageCopy(
        'Tu tienda existe, pero todavía necesita productos o categorías antes de publicar.',
        'Your store exists, but it still needs products or categories before publishing.',
        'Sua loja existe, mas ainda precisa de produtos ou categorias antes de publicar.'
      ),
      primaryLabel: stageCopy('Generar con IA', 'Generate with AI', 'Gerar com IA'),
      primaryIcon: 'fa-magic',
      action: 'ai-assistant',
      secondaryLabel: stageCopy('Agregar productos', 'Add products', 'Adicionar produtos'),
      secondaryIcon: 'fa-box',
      secondaryAction: 'products'
    },
    'ready-draft': {
      eyebrow: stageCopy('Lista para revisar', 'Ready to review', 'Pronta para revisar'),
      title: stageCopy('Previsualiza y publica tu tienda', 'Preview and publish your store', 'Pré-visualize e publique sua loja'),
      description: stageCopy(
        'Ya tienes estructura de venta. Revisa diseño, WhatsApp y publica cuando todo se vea correcto.',
        'You have a selling structure. Review design, WhatsApp, and publish once everything looks right.',
        'Você já tem estrutura de venda. Revise design, WhatsApp e publique quando tudo estiver correto.'
      ),
      primaryLabel: stageCopy('Publicar', 'Publish', 'Publicar'),
      primaryIcon: 'fa-rocket',
      action: 'deploy',
      secondaryLabel: stageCopy('Vista previa', 'Preview', 'Prévia'),
      secondaryIcon: 'fa-eye',
      secondaryAction: 'preview'
    },
    published: {
      eyebrow: stageCopy('Tienda publicada', 'Store published', 'Loja publicada'),
      title: stageCopy('Gestiona pedidos y crecimiento', 'Manage orders and growth', 'Gerencie pedidos e crescimento'),
      description: stageCopy(
        'Tu tienda ya está activa. Revisa pedidos, productos y oportunidades de marketing.',
        'Your store is live. Check orders, products, and marketing opportunities.',
        'Sua loja está ativa. Acompanhe pedidos, produtos e oportunidades de marketing.'
      ),
      primaryLabel: stageCopy('Ver pedidos', 'View orders', 'Ver pedidos'),
      primaryIcon: 'fa-shopping-cart',
      action: 'orders',
      secondaryLabel: stageCopy('Analíticas', 'Analytics', 'Análises'),
      secondaryIcon: 'fa-chart-line',
      secondaryAction: 'analytics'
    }
  };
  return stages[stage] || stages['no-store'];
}

function deriveStoreStage(store = currentStore, metrics = {}) {
  if (!store) return 'no-store';
  const productCount = Number.isFinite(metrics.products) ? metrics.products : products.length;
  const categoryCount = Number.isFinite(metrics.categories) ? metrics.categories : categories.length;
  const active = window.MiniTiendAIStoreLifecycle?.isStoreActive(store) !== false;
  const publication = window.MiniTiendAIStorePublication;
  const published = active && (publication
    ? publication.isStorePublished(store)
    : store.published === true || store.deployed === true);

  if (published) return 'published';
  if (productCount === 0 && categoryCount === 0) return 'empty-draft';
  return 'ready-draft';
}

function runStoreStatusAction(action) {
  if (action === 'create') {
    if (typeof showBusinessCreationModal === 'function') {
      showBusinessCreationModal();
    }
    return;
  }
  if (action === 'preview') {
    if (currentStore?.id && typeof viewBusinessStore === 'function') {
      viewBusinessStore(currentStore.id);
    }
    return;
  }
  if (action && typeof showSection === 'function') {
    showSection(action);
  }
}

function updateStoreStatusWorkspace() {
  const workspace = document.getElementById('store-status-workspace');
  if (!workspace) return;

  const stage = deriveStoreStage();
  const copy = dashboardStageCopyFor(stage);
  workspace.dataset.stage = stage;

  const eyebrow = document.getElementById('store-status-eyebrow');
  const title = document.getElementById('store-status-title');
  const description = document.getElementById('store-status-description');
  const primary = document.getElementById('store-status-primary-action');
  const secondary = document.getElementById('store-status-secondary-action');

  if (eyebrow) eyebrow.textContent = copy.eyebrow;
  if (title) title.textContent = copy.title;
  if (description) description.textContent = copy.description;

  if (primary) {
    primary.innerHTML = `<i class="fas ${copy.primaryIcon}"></i><span>${copy.primaryLabel}</span>`;
    primary.dataset.statusAction = copy.action;
  }

  if (secondary) {
    secondary.innerHTML = `<i class="fas ${copy.secondaryIcon}"></i><span>${copy.secondaryLabel}</span>`;
    secondary.dataset.statusAction = copy.secondaryAction;
    secondary.hidden = stage === 'no-store' && copy.secondaryAction === 'create';
  }
}

document.addEventListener('click', (event) => {
  if (!event.target || typeof event.target.closest !== 'function') return;
  const button = event.target.closest('#store-status-primary-action, #store-status-secondary-action');
  if (!button) return;
  runStoreStatusAction(button.dataset.statusAction);
});

window.deriveStoreStage = deriveStoreStage;
window.updateStoreStatusWorkspace = updateStoreStatusWorkspace;

// Readiness guidance re-renders with the chosen language.
window.addEventListener('languageChanged', updateStoreStatusWorkspace);

// Initialization guards
let authUnsubscribe = null;
let eventListenersInitialized = false;
let globalClickHandlersInitialized = false;

function scheduleFirstTimeExperience() {
  if (!allBusinesses || allBusinesses.length === 0) {
    const studioEnabled = window.MiniTiendaFeatureFlags?.isEnabled?.('storeStudioV3') === true && Boolean(window.StoreStudio);
    if (!studioEnabled || window.StoreStudio.claimFirstRun(currentUser?.uid)) {
      setTimeout(() => showBusinessCreationModal(), 1500);
    }
    return;
  }

  const createdAtValue = currentStore?.createdAt;
  const createdAt = createdAtValue
    ? (createdAtValue.toDate ? createdAtValue.toDate() : new Date(createdAtValue))
    : null;
  const recentlyCreated = createdAt instanceof Date
    && Number.isFinite(createdAt.getTime())
    && createdAt > new Date(Date.now() - 5 * 60 * 1000);
  const dismissed = localStorage.getItem('minitiendai_tutorial_dismissed') === 'true';
  const seen = localStorage.getItem('minitiendai_tutorial_seen') === 'true';
  if (!recentlyCreated && (dismissed || seen)) return;

  Promise.resolve(checkFirstTimeUser()).catch(error => {
    console.error('Could not load first-time tutorial:', error);
  });
}

// Initialize dashboard
async function initializeDashboard() {
  // Test if dashboard elements exist
  const dashboardContainer = document.querySelector('.dashboard-container');
  const overviewSection = document.getElementById('overview-section');
  const upgradeCtaSection = document.querySelector('.upgrade-cta-section');
  showLoadingState();

  // Cross-origin handoff (app.minitiendai.com): the marketing site signs the
  // visitor in and forwards a one-time ticket. Redeem it before the auth
  // listener subscribes so the signed-in path wins; a failed redeem falls
  // through to the signed-out branch, which returns the visitor to the site.
  const appRouting = window.MiniTiendAIAppRouting;
  const handoff = appRouting?.consumeHandoff?.() || null;
  if (handoff?.ticket) {
    try {
      await appRouting.redeemSessionTicket(handoff.ticket);
    } catch (error) {
      console.warn('[dashboard] Session handoff failed:', error?.message || error);
    }
  }

  // Clean up previous auth listener to prevent duplication
  if (authUnsubscribe) authUnsubscribe();

  authUnsubscribe = firebase.auth().onAuthStateChanged(async (user) => {
    if (user) {
      // A signed-in visitor on the marketing origin (old bookmark or link)
      // gets handed off to the app origin, where the dashboard lives now.
      if (await appRouting?.bridgeFromMarketingDashboard?.()) return;
      // BUG-023 FIX: Ensure user document exists (race condition from Google sign-in redirect)
      // The doc read and the token claims are independent; parallelizing them
      // removes one serial round trip from every dashboard boot.
      const [userDoc, idTokenResult] = await Promise.all([
        firebase.firestore()
          .collection('users')
          .doc(user.uid)
          .get(),
        user.getIdTokenResult()
      ]);

      if (!userDoc.exists) {
        console.warn('BUG-023: User document missing on dashboard load, creating now...');
        const defaults = typeof window.buildDefaultUserDoc === 'function'
          ? window.buildDefaultUserDoc(user)
          : { email: user.email, uid: user.uid, createdAt: new Date(), updatedAt: new Date(), subscriptionStatus: 'free', isSuperAdmin: false, aiFeatureUsed: false, aiGenerationCount: 0, storesCreated: 0, storeCount: 0, storeType: null };
        await firebase.firestore().collection('users').doc(user.uid).set(defaults);
      } else if (idTokenResult.claims.admin === true) {
        window.location.href = window.MiniTiendAIAppRouting?.adminDashboardUrl?.() || '/admin-dashboard.html';
        return;
      }

      currentUser = user;
      syncDashboardGlobals();
      document.getElementById('user-email').textContent = user.email;

      if (!user.emailVerified) {
        // Never block the whole app on verification: surface a persistent
        // banner and keep loading so the merchant can still work.
        hideLoadingState();
        showEmailVerificationBanner(user);
      }

      try {
        await loadStoreData();

        // setupRealTimeListeners called within loadStoreData -> loadAllBusinesses -> selectBusiness
        // console.log('Setting up real-time listeners...');
        // setupRealTimeListeners();
        setupDashboardEventListeners();
        showSectionFromLocationHash();
        consumePostAuthIntent();
        updateDashboardStats();
        scheduleFirstTimeExperience();
        hideLoadingState();
        // Publish/deploy code is adapter-backed (updateStoreUrl calls during
        // boot already pull it on demand); prefetch it once the merchant can
        // interact so the overview publish widget fills in without blocking
        // the boot bundle.
        const scheduleIdle = window.requestIdleCallback || ((fn) => window.setTimeout(fn, 1200));
        scheduleIdle(() => { window.DashboardFeatures?.load('deploy').catch(() => {}); });
      } catch (error) {
        console.error('Error during dashboard initialization:', error);
        hideLoadingState();
        showNotification('Error al cargar el dashboard. Por favor recarga la página.', 'error');
      }
    } else {
      window.location.href = window.MiniTiendAIAppRouting?.marketingHomeUrl?.() || '/index.html';
    }
  });
}

// Show loading state
function showLoadingState() {
  const loadingDiv = document.getElementById('initial-loading');
  if (loadingDiv) {
    loadingDiv.style.display = 'flex';
  }
}

// Hide loading state
function hideLoadingState() {
  const loadingDiv = document.getElementById('initial-loading');
  if (loadingDiv) {
    loadingDiv.style.display = 'none';
  }
}

function setStoreSeoStatus(message, type = 'info') {
  const status = document.getElementById('store-seo-status');
  if (!status) return;
  status.textContent = message || '';
  status.className = `ai-form-status ${message ? 'visible' : ''} ${type}`;
}

function setStoreSeoLoading(isLoading) {
  const button = document.getElementById('store-seo-generate');
  if (!button) return;
  button.disabled = isLoading;
  button.classList.toggle('is-loading', isLoading);
}

function collectStoreSeoData(form) {
  const keywordValue = form.querySelector('#store-keywords')?.value || '';
  return {
    metaTitle: form.querySelector('#store-seo-title')?.value?.trim() || '',
    metaDescription: form.querySelector('#store-seo-description')?.value?.trim() || '',
    slogan: form.querySelector('#store-seo-slogan')?.value?.trim() || '',
    socialBio: form.querySelector('#store-seo-social-bio')?.value?.trim() || '',
    whatsappWelcome: form.querySelector('#store-seo-whatsapp')?.value?.trim() || '',
    keywords: keywordValue.split(',').map(function (keyword) { return keyword.trim(); }).filter(Boolean)
  };
}

function applyStoreSeoData(data) {
  const form = document.getElementById('store-form');
  if (!form || !data) return;

  const title = form.querySelector('#store-seo-title');
  const description = form.querySelector('#store-seo-description');
  const slogan = form.querySelector('#store-seo-slogan');
  const socialBio = form.querySelector('#store-seo-social-bio');
  const whatsapp = form.querySelector('#store-seo-whatsapp');
  const keywords = form.querySelector('#store-keywords');

  const firstText = (...values) => values.find(value => typeof value === 'string' && value.trim());
  if (title) title.value = firstText(data.metaTitle, data.seoTitle, data.title) || title.value || '';
  if (description) description.value = firstText(data.metaDescription, data.description) || description.value || '';
  if (slogan) slogan.value = firstText(data.storeSlogan, data.slogan) || slogan.value || '';
  if (socialBio) socialBio.value = firstText(data.socialBio, data.instagramBio) || socialBio.value || '';
  if (whatsapp) whatsapp.value = firstText(data.whatsappWelcome, data.marketingCopy) || whatsapp.value || '';
  const generatedKeywords = Array.isArray(data.keywords)
    ? data.keywords.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim())
    : [];
  if (keywords && generatedKeywords.length) keywords.value = generatedKeywords.join(', ');
  window.markSettingsFormDirty?.();
}

async function getDashboardIdToken() {
  try {
    const user = firebase.auth().currentUser;
    return user ? await user.getIdToken() : '';
  } catch (error) {
    console.warn('Could not get dashboard auth token:', error.message);
    return '';
  }
}

async function generateStoreSeoWithAI() {
  const form = document.getElementById('store-form');
  if (!form || form.dataset.seoGenerating === 'true') return;

  const storeName = form.querySelector('#store-name')?.value?.trim() || currentStore?.name || '';
  if (!storeName) {
    showNotification('Agrega el nombre de la tienda antes de optimizar SEO.', 'warning');
    form.querySelector('#store-name')?.focus();
    return;
  }

  const targetStoreId = currentStore?.id || '';
  const submittedSnapshot = window.getSettingsFormSnapshot?.(form);
  const requestData = {
    storeName,
    storeDescription: form.querySelector('#store-description')?.value?.trim() || currentStore?.description || '',
    industry: form.querySelector('#store-industry')?.value || currentStore?.industry || '',
    products: products.slice(0, 10).map(function (product) {
      return { name: product.name || '', price: product.price || 0 };
    }),
    categories: categories.slice(0, 20).map(function (category) {
      return { name: category.name || '' };
    }),
    language: currentStore?.language || document.documentElement.lang || 'es'
  };
  const isCurrentStore = () => (currentStore?.id || '') === targetStoreId;
  form.dataset.seoGenerating = 'true';
  setStoreSeoLoading(true);
  setStoreSeoStatus('Generando SEO con IA...', 'info');

  try {
    const authToken = await getDashboardIdToken();
    const response = await fetch('/api/ai-seo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(authToken ? { 'Authorization': 'Bearer ' + authToken } : {})
      },
      body: JSON.stringify(requestData)
    });

    const payload = await response.json().catch(function () { return {}; });
    if (!response.ok || !payload.ok || !payload.success) {
      throw new Error(payload.error?.message || 'No se pudo generar SEO con IA.');
    }

    if (!isCurrentStore()) return;
    if (submittedSnapshot !== window.getSettingsFormSnapshot?.(form)) {
      const language = document.documentElement.lang || 'es';
      setStoreSeoStatus(language.startsWith('en')
        ? 'Your edits were kept. Generate again to use the updated store.'
        : language.startsWith('pt')
          ? 'Suas alterações foram mantidas. Gere novamente para usar a loja atualizada.'
          : 'Conservamos tus cambios. Genera de nuevo para usar la tienda actualizada.', 'info');
      return;
    }
    applyStoreSeoData(payload.data);
    setStoreSeoStatus('SEO generado. Revisa los textos y guarda la configuración.', 'success');
    showNotification('SEO generado con IA.', 'success');
  } catch (error) {
    console.error('Store SEO AI error:', error);
    if (!isCurrentStore()) return;
    setStoreSeoStatus(error.message || 'Error al generar SEO con IA.', 'error');
    showNotification('Error al generar SEO: ' + (error.message || 'Intenta de nuevo.'), 'error');
  } finally {
    delete form.dataset.seoGenerating;
    setStoreSeoLoading(false);
  }
}

function setupStoreSeoControls() {
  const button = document.getElementById('store-seo-generate');
  if (!button || button.dataset.bound === 'true') return;
  button.dataset.bound = 'true';
  button.addEventListener('click', generateStoreSeoWithAI);
}

function closeMobileSectionSwitcher(options = {}) {
  const switcher = document.getElementById('mobile-section-switcher');
  const moreButton = document.getElementById('mobile-more-nav');
  const wasOpen = Boolean(switcher && !switcher.classList.contains('hidden'));
  if (switcher) {
    switcher.classList.add('hidden');
    switcher.setAttribute('aria-hidden', 'true');
    switcher.setAttribute('inert', '');
    switcher.inert = true;
    window.unlockModalScroll?.(switcher);
    if (wasOpen && window.getActiveModal?.() === switcher && window.releaseFocusTrap) {
      window.releaseFocusTrap({ restoreFocus: options.restoreFocus !== false });
    } else if (wasOpen && options.restoreFocus !== false && moreButton?.focus) {
      requestAnimationFrame(function () { moreButton.focus({ preventScroll: true }); });
    }
  }
  if (moreButton) {
    moreButton.setAttribute('aria-expanded', 'false');
    const activeSection = document.querySelector('.content-section.active')?.id?.replace(/-section$/, '');
    moreButton.classList.toggle('active', Boolean(activeSection && !MOBILE_PRIMARY_SECTIONS.includes(activeSection)));
  }
}

function openMobileSectionSwitcher() {
  const switcher = document.getElementById('mobile-section-switcher');
  const moreButton = document.getElementById('mobile-more-nav');
  const closeButton = document.getElementById('mobile-section-switcher-close');
  if (switcher) {
    switcher.classList.remove('hidden');
    switcher.setAttribute('aria-hidden', 'false');
    switcher.removeAttribute('inert');
    switcher.inert = false;
    // The sheet scrolls on its own; keep the page behind it still.
    window.lockModalScroll?.(switcher);
  }
  if (moreButton) {
    moreButton.setAttribute('aria-expanded', 'true');
    moreButton.classList.add('active');
  }
  if (switcher && window.engageFocusTrap) {
    window.engageFocusTrap(switcher, {
      initialFocus: closeButton,
      restoreFocus: moreButton,
      onEscape: closeMobileSectionSwitcher
    });
  } else if (closeButton) {
    requestAnimationFrame(function () { closeButton.focus({ preventScroll: true }); });
  }
}

function toggleMobileSectionSwitcher() {
  const switcher = document.getElementById('mobile-section-switcher');
  if (!switcher) return;
  if (switcher.classList.contains('hidden')) {
    openMobileSectionSwitcher();
  } else {
    closeMobileSectionSwitcher();
  }
}

function setupMobileSectionSwitcher() {
  const switcher = document.getElementById('mobile-section-switcher');
  const closeButton = document.getElementById('mobile-section-switcher-close');
  if (!switcher || switcher.dataset.bound === 'true') return;
  switcher.dataset.bound = 'true';

  switcher.querySelectorAll('[data-mobile-section]').forEach(function (button) {
    button.addEventListener('click', function () {
      const section = button.getAttribute('data-mobile-section');
      closeMobileSectionSwitcher();
      showSection(section);
      scrollDashboardToTop();
    });
  });

  if (closeButton) {
    closeButton.addEventListener('click', closeMobileSectionSwitcher);
  }

  window.matchMedia?.('(min-width: 769px)').addEventListener?.('change', event => {
    if (!event.matches || switcher.classList.contains('hidden')) return;
    const hadFocus = switcher.contains(document.activeElement);
    closeMobileSectionSwitcher({ restoreFocus: false });
    if (hadFocus) focusDashboardPageTitle();
  });

  if (!window.engageFocusTrap) {
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !switcher.classList.contains('hidden')) {
        closeMobileSectionSwitcher();
      }
    });
  }
}

const SIDEBAR_STATE_STORAGE_KEY = 'minitiendai_sidebar_state';
const SIDEBAR_DESKTOP_QUERY = '(min-width: 901px)';
const SIDEBAR_MEDIUM_QUERY = '(min-width: 901px) and (max-width: 1180px)';

function focusDashboardPageTitle() {
  const title = document.getElementById('page-title');
  if (!title) return;
  title.setAttribute('tabindex', '-1');
  title.focus({ preventScroll: true });
}

function closeDashboardSidebar(options = {}) {
  const sidebar = document.getElementById('sidebar');
  const trigger = document.getElementById('menu-toggle');
  if (!sidebar) return;
  const wasOpen = sidebar.classList.contains('open');
  sidebar.classList.remove('open');
  trigger?.setAttribute('aria-expanded', 'false');
  // Keep the trigger's announced action in sync with its state (i18n-aware).
  const openKey = 'dashboard-menu-open';
  const openLabel = window.I18N?.t?.(openKey);
  trigger?.setAttribute('data-i18n-aria-label', openKey);
  trigger?.setAttribute('aria-label', typeof openLabel === 'string' && openLabel !== openKey ? openLabel : 'Abrir menú lateral');
  const activeModal = window.getActiveModal?.();
  if (wasOpen && (activeModal === sidebar || activeModal?.classList.contains('modal'))) {
    window.releaseFocusTrap?.({ restoreFocus: activeModal === sidebar && options.restoreFocus !== false });
  } else if (wasOpen && options.restoreFocus !== false) {
    trigger?.focus({ preventScroll: true });
  }
  // The same sidebar becomes an ordinary navigation landmark on desktop.
  sidebar.removeAttribute('role');
  sidebar.removeAttribute('aria-modal');
  sidebar.removeAttribute('aria-hidden');
}

function openDashboardSidebar() {
  const sidebar = document.getElementById('sidebar');
  const trigger = document.getElementById('menu-toggle');
  if (!sidebar || window.matchMedia?.(SIDEBAR_DESKTOP_QUERY).matches) return;
  closeMobileSectionSwitcher({ restoreFocus: false });
  sidebar.classList.add('open');
  trigger?.setAttribute('aria-expanded', 'true');
  // Keep the trigger's announced action in sync with its state (i18n-aware).
  const closeKey = 'dashboard-menu-close';
  const closeLabel = window.I18N?.t?.(closeKey);
  trigger?.setAttribute('data-i18n-aria-label', closeKey);
  trigger?.setAttribute('aria-label', typeof closeLabel === 'string' && closeLabel !== closeKey ? closeLabel : 'Cerrar menú lateral');
  sidebar.setAttribute('aria-label', sidebar.querySelector('nav')?.getAttribute('aria-label') || 'Menu');
  if (window.engageFocusTrap) {
    window.engageFocusTrap(sidebar, {
      initialFocus: document.getElementById('close-sidebar'),
      restoreFocus: trigger,
      onEscape: closeDashboardSidebar
    });
  } else {
    document.getElementById('close-sidebar')?.focus();
  }
}

function readSidebarPreference() {
  try {
    const saved = localStorage.getItem(SIDEBAR_STATE_STORAGE_KEY);
    return saved === 'collapsed' || saved === 'expanded' ? saved : null;
  } catch (_) {
    return null;
  }
}

function writeSidebarPreference(state) {
  try {
    localStorage.setItem(SIDEBAR_STATE_STORAGE_KEY, state);
  } catch (_) {
    /* storage blocked */
  }
}

function translateDashboardLabel(key, fallback) {
  return window.I18N?.t ? window.I18N.t(key) : fallback;
}

function syncSidebarNavTitles() {
  document.querySelectorAll('.sidebar .nav-link').forEach(function (link) {
    const label = link.querySelector('span:not(.badge)')?.textContent?.trim();
    if (!label) return;
    link.setAttribute('title', label);
    link.setAttribute('aria-label', label);
  });
}

function updateSidebarRailButton(state) {
  const button = document.getElementById('sidebar-rail-toggle');
  if (!button) return;
  const collapsed = state === 'collapsed';
  const label = collapsed
    ? translateDashboardLabel('dashboard-sidebar-expand', 'Expandir barra lateral')
    : translateDashboardLabel('dashboard-sidebar-collapse', 'Contraer barra lateral');
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
  button.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
}

function resolveInitialSidebarState() {
  const saved = readSidebarPreference();
  if (saved) return saved;
  if (window.matchMedia?.(SIDEBAR_MEDIUM_QUERY).matches) return 'collapsed';
  return 'expanded';
}

function applySidebarState(state, options = {}) {
  const canUseRail = window.matchMedia?.(SIDEBAR_DESKTOP_QUERY).matches ?? true;
  const nextState = canUseRail && state === 'collapsed' ? 'collapsed' : 'expanded';
  if (document.body) document.body.dataset.sidebarState = nextState;
  updateSidebarRailButton(nextState);
  syncSidebarNavTitles();
  if (options.persist) writeSidebarPreference(nextState);
}

function setupSidebarRail() {
  const button = document.getElementById('sidebar-rail-toggle');
  if (!button || button.dataset.bound === 'true') return;
  button.dataset.bound = 'true';

  applySidebarState(resolveInitialSidebarState());

  button.addEventListener('click', function () {
    const current = document.body?.dataset.sidebarState === 'collapsed' ? 'collapsed' : 'expanded';
    applySidebarState(current === 'collapsed' ? 'expanded' : 'collapsed', { persist: true });
  });

  const desktopQuery = window.matchMedia?.(SIDEBAR_DESKTOP_QUERY);
  const mediumQuery = window.matchMedia?.(SIDEBAR_MEDIUM_QUERY);
  const handleViewportChange = function () {
    const saved = readSidebarPreference();
    const hadDrawerFocus = Boolean(document.querySelector('.sidebar.open')?.contains(document.activeElement));
    if (desktopQuery?.matches) closeDashboardSidebar({ restoreFocus: false });
    applySidebarState(saved || (mediumQuery?.matches ? 'collapsed' : 'expanded'));
    if (desktopQuery?.matches && hadDrawerFocus) focusDashboardPageTitle();
  };
  desktopQuery?.addEventListener?.('change', handleViewportChange);
  mediumQuery?.addEventListener?.('change', handleViewportChange);
  window.addEventListener('languageChanged', function () {
    updateSidebarRailButton(document.body?.dataset.sidebarState || 'expanded');
    syncSidebarNavTitles();
  });
}

function showEmailVerificationBanner(user) {
  var container = document.querySelector('.dashboard-container');
  if (!container || document.getElementById('email-verification-banner')) return;

  // The app stays fully usable; this banner just keeps the verification
  // reminder (with resend and re-check actions) in front of the merchant.
  var banner = document.createElement('aside');
  banner.id = 'email-verification-banner';
  banner.className = 'email-verification-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = [
    '<div class="verification-banner-icon"><i class="fas fa-envelope"></i></div>',
    '<div class="verification-banner-copy">',
    '<strong>Verifica tu correo electrónico</strong>',
    '<span>Enviamos un enlace a <strong>' + escapeHtml(user.email) + '</strong>. Puedes seguir usando el panel mientras tanto.</span>',
    '</div>',
    '<div class="verification-banner-actions">',
    '<button id="resend-verification-btn" class="btn btn-outline btn-small" type="button"><i class="fas fa-paper-plane"></i> Reenviar</button>',
    '<button id="verification-check-btn" class="btn btn-primary btn-small" type="button"><i class="fas fa-sync-alt"></i> Ya verifiqué</button>',
    '</div>'
  ].join('');
  container.insertBefore(banner, container.firstChild);

  document.getElementById('resend-verification-btn').addEventListener('click', function () {
    user.sendEmailVerification().then(function () {
      showNotification('Correo de verificación reenviado. Revisa tu bandeja de entrada.', 'success');
    }).catch(function () {
      showNotification('Error al reenviar. Intenta de nuevo en unos segundos.', 'error');
    });
  });

  document.getElementById('verification-check-btn').addEventListener('click', function () {
    user.reload().then(function () {
      if (user.emailVerified) {
        var existing = document.getElementById('email-verification-banner');
        if (existing) existing.remove();
        showNotification('Correo verificado. ¡Gracias!', 'success');
      } else {
        showNotification('Tu correo aún no está verificado. Revisa tu bandeja de entrada y haz clic en el enlace.', 'warning');
      }
    });
  });
}

// Setup event listeners (idempotent — safe to call multiple times)
function setupDashboardEventListeners() {
  if (eventListenersInitialized) return;
  eventListenersInitialized = true;
  // Navigation
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const section = link.getAttribute('data-section');
      closeDashboardSidebar({ restoreFocus: false });
      showSection(section, { focusHeading: section !== 'ai-assistant' });
    });
  });

  // Escape closes the mobile drawer and returns focus to its trigger.
  document.addEventListener('keydown', (e) => {
    if (window.engageFocusTrap || e.key !== 'Escape' || !sidebar || !sidebar.classList.contains('open')) return;
    closeDashboardSidebar();
  });
  relocateGrowthPromotions();

  // Mobile menu toggle
  const menuToggle = document.getElementById('menu-toggle');
  const sidebar = document.getElementById('sidebar');
  const closeSidebar = document.getElementById('close-sidebar');
  setupSidebarRail();

  if (menuToggle && sidebar) {
    menuToggle.addEventListener('click', openDashboardSidebar);
  }

  if (closeSidebar && sidebar) {
    closeSidebar.addEventListener('click', closeDashboardSidebar);
  }

  // Business Switcher
  const businessList = document.getElementById('business-list');
  if (businessList) {
    businessList.addEventListener('click', (e) => {
      // Handle "View Store" button click
      const viewBtn = e.target.closest('.view-store-btn');
      if (viewBtn) {
        e.preventDefault();
        e.stopPropagation();
        const businessId = viewBtn.dataset.businessId;
        viewBusinessStore(businessId);
        return;
      }

      // Handle item selection click
      const item = e.target.closest('.business-item');
      if (item) {
        e.preventDefault();
        e.stopPropagation();
        const businessId = item.dataset.businessId;
        if (businessId) {
          selectBusiness(businessId);
          closeBusinessSwitcher();
        }
      }
    });

    businessList.addEventListener('keydown', (e) => {
      const options = Array.from(businessList.querySelectorAll('[data-business-select]:not([aria-disabled="true"])'));
      const currentIndex = options.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        closeBusinessSwitcher();
        document.getElementById('business-switcher-btn')?.focus();
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        const item = e.target.closest('[data-business-select]');
        if (item?.dataset.businessId) {
          e.preventDefault();
          selectBusiness(item.dataset.businessId);
          closeBusinessSwitcher();
        }
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || options.length === 0) return;
      e.preventDefault();
      const nextIndex = e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? options.length - 1
          : e.key === 'ArrowDown'
            ? (currentIndex < 0 ? 0 : (currentIndex + 1) % options.length)
            : (currentIndex <= 0 ? options.length - 1 : currentIndex - 1);
      options[nextIndex]?.focus();
    });
  }

  const businessSwitcherBtn = document.getElementById('business-switcher-btn');
  if (businessSwitcherBtn) {
    businessSwitcherBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleBusinessSwitcher();
    });
  }

  const createNewBusinessBtn = document.getElementById('create-new-business-btn');
  if (createNewBusinessBtn) {
    createNewBusinessBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeBusinessSwitcher();
      showBusinessCreationModal();
    });
  }

  const createBusinessBtn = document.getElementById('create-business-btn');
  if (createBusinessBtn) {
    createBusinessBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showBusinessCreationModal();
    });
  }

  // Close sidebar and business switcher when clicking outside (guarded)
  if (!globalClickHandlersInitialized) {
    globalClickHandlersInitialized = true;
    document.addEventListener('click', (e) => {
      if (sidebar && menuToggle && !sidebar.contains(e.target) && !menuToggle.contains(e.target)) {
        const activeModal = window.getActiveModal?.();
        if (!activeModal || activeModal === sidebar) closeDashboardSidebar();
      }

      // Close business switcher if clicking outside
      const businessSwitcher = document.getElementById('business-switcher');
      if (businessSwitcher && !businessSwitcher.contains(e.target)) {
        closeBusinessSwitcher();
      }
    });
  }

  // Store form
  const storeForm = document.getElementById('store-form');
  if (storeForm) {
    storeForm.addEventListener('submit', saveStoreSettings);
  }
  setupStoreSeoControls();
  setupMobileSectionSwitcher();

  // Product form handler (guarded to prevent duplicates)
  const productForm = document.getElementById('product-form');
  if (productForm) {
    if (!productForm.hasAttribute('data-listener-added')) {
      productForm.setAttribute('data-listener-added', 'true');
      productForm.addEventListener('submit', (e) => {
        e.preventDefault();
        e.stopPropagation();
        saveProduct(e);
      });
    }
  }

  // Category form handler (guarded to prevent duplicates)
  const categoryForm = document.getElementById('category-form');
  if (categoryForm) {
    if (!categoryForm.hasAttribute('data-listener-added')) {
      categoryForm.setAttribute('data-listener-added', 'true');
      categoryForm.addEventListener('submit', (e) => {
        e.preventDefault();
        e.stopPropagation();
        saveCategory(e);
      });
    }
  }

  // Add product button - multiple possible locations
  const addProductBtn = document.getElementById('add-product-btn');
  if (addProductBtn) {
    addProductBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showProductModal();
    });
  }



  // The category-creation controls are wired through data-action
  // delegation (js/data-actions.js); the old #add-category-btn listener
  // targeted an id that never existed in the markup.



  // Deploy button
  const deployBtn = document.getElementById('deploy-btn');
  if (deployBtn) {
    deployBtn.addEventListener('click', deployStore);
  }

  // "Despublicar" — temporary unavailability with honest copy, distinct from
  // Archivar (which hides the business from the owner's own list). Everything
  // is kept; publishing again is one click (2026-11 audit: the action existed
  // server-side but no UI could reach it).
  const undeployBtn = document.getElementById('undeploy-btn');
  if (undeployBtn) {
    undeployBtn.addEventListener('click', async () => {
      const confirmed = window.confirm(
        '¿Despublicar tu tienda? Dejará de estar visible públicamente, pero se conservan todos tus productos, pedidos y configuración. Podrás publicarla de nuevo cuando quieras.'
      );
      if (!confirmed) return;
      try {
        await window.undeployStore?.();
      } catch (error) {
        console.warn('[undeploy] failed:', error?.message);
        window.showNotification?.('No se pudo despublicar la tienda. Intenta de nuevo.', 'error');
      }
    });
  }

  // Copy URL button
  const copyUrlBtn = document.getElementById('copy-url-btn');
  if (copyUrlBtn) {
    copyUrlBtn.addEventListener('click', copyStoreUrl);
  }

  // Tutorial button
  const tutorialBtn = document.getElementById('tutorial-btn');
  if (tutorialBtn) {
    tutorialBtn.addEventListener('click', showTutorial);
  }

  // Dashboard dialogs have one delegated lifecycle owner. Auth/legal dialogs
  // keep their own handlers and the AI assistant keeps its feature handler.
  document.addEventListener('click', handleDashboardModalClick);
  document.addEventListener('input', handleDashboardModalDirtyEvent);
  document.addEventListener('change', handleDashboardModalDirtyEvent);

  // Image preview for product form
  const productImageInput = document.getElementById('product-image');
  if (productImageInput) {
    productImageInput.addEventListener('input', handleImagePreview);
  }



  // Image preview for product file input
  const productImageFile = document.getElementById('product-image-file');
  if (productImageFile) {
    productImageFile.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (e) => {
          const preview = document.getElementById('image-preview');
          if (preview) {
            preview.innerHTML = `<img src="${e.target.result}" style="max-width: 200px; max-height: 200px; margin-top: 10px; border-radius: 8px;">`;
          }
        };
        reader.readAsDataURL(file);
      }
    });
  }

  // Image preview for store logo
  const storeLogoFile = document.getElementById('store-logo-file');
  if (storeLogoFile) {
    storeLogoFile.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (e) => {
          const preview = document.getElementById('store-logo-preview');
          if (preview) {
            preview.innerHTML = `<img src="${e.target.result}" style="max-width: 150px; max-height: 150px; object-fit: contain; border-radius: 8px; border: 1px solid #ddd;">`;
          }
        };
        reader.readAsDataURL(file);
      }
    });
  }


  // Shipping settings toggles
  const shippingEnabledCheckbox = document.getElementById('shipping-enabled');
  const shippingOptionsContainer = document.getElementById('shipping-options-container');
  const shippingPickupCheckbox = document.getElementById('shipping-pickup-enabled');
  const pickupAddressGroup = document.getElementById('pickup-address-group');

  if (shippingEnabledCheckbox && shippingOptionsContainer) {
    shippingEnabledCheckbox.addEventListener('change', () => {
      shippingOptionsContainer.style.display = shippingEnabledCheckbox.checked ? 'block' : 'none';
    });
  }

  if (shippingPickupCheckbox && pickupAddressGroup) {
    shippingPickupCheckbox.addEventListener('change', () => {
      pickupAddressGroup.style.display = shippingPickupCheckbox.checked ? 'block' : 'none';
    });
  }

  // Business creation form
  const businessCreationForm = document.getElementById('business-creation-form');
  if (businessCreationForm) {
    businessCreationForm.addEventListener('submit', handleBusinessCreation);
  }

  // Business type selector - setup when modal is shown
  // This will be handled in showBusinessCreationModal function

  // Order filter
  const orderFilter = document.getElementById('order-filter');
  if (orderFilter) {
    orderFilter.addEventListener('change', () => {
      currentPage = 1;
      renderOrders();
    });
  }

  const orderLifecycleFilter = document.getElementById('order-lifecycle-filter');
  if (orderLifecycleFilter) {
    orderLifecycleFilter.addEventListener('change', () => {
      currentPage = 1;
      selectedOrders.clear();
      updateBulkActionsBar();
      renderOrders();
    });
  }

  // Order search
  const orderSearch = document.getElementById('order-search');
  const searchClear = document.getElementById('search-clear');
  if (orderSearch) {
    let searchTimeout;
    orderSearch.addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        currentPage = 1;
        renderOrders();
        if (e.target.value) {
          if (searchClear) searchClear.style.display = 'flex';
        } else {
          if (searchClear) searchClear.style.display = 'none';
        }
      }, 300);
    });
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      if (orderSearch) orderSearch.value = '';
      searchClear.style.display = 'none';
      currentPage = 1;
      renderOrders();
    });
  }

  // Order sort
  const orderSort = document.getElementById('order-sort');
  if (orderSort) {
    orderSort.addEventListener('change', () => {
      currentPage = 1;
      renderOrders();
    });
  }

  // Order date range
  const orderDateRange = document.getElementById('order-date-range');
  if (orderDateRange) {
    orderDateRange.addEventListener('change', () => {
      currentPage = 1;
      renderOrders();
    });
  }

  const customerSearch = document.getElementById('customer-search');
  if (customerSearch) {
    customerSearch.addEventListener('input', () => {
      window.renderCustomers?.();
    });
  }
  const refreshCustomersBtn = document.getElementById('refresh-customers-btn');
  if (refreshCustomersBtn) {
    refreshCustomersBtn.addEventListener('click', () => {
      Promise.resolve(loadOrders(true)).finally(() => window.renderCustomers?.());
    });
  }

  // View toggle
  document.querySelectorAll('.view-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const view = e.currentTarget.getAttribute('data-view');
      const ordersList = document.getElementById('orders-list');
      if (ordersList) {
        ordersList.setAttribute('data-view', view);
        document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.view-btn').forEach(b => b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false'));
        e.currentTarget.classList.add('active');
        renderOrders();
      }
    });
  });

  // Pagination
  const prevPageBtn = document.getElementById('prev-page');
  const nextPageBtn = document.getElementById('next-page');
  if (prevPageBtn) {
    prevPageBtn.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderOrders();
      }
    });
  }
  if (nextPageBtn) {
    nextPageBtn.addEventListener('click', () => {
      currentPage++;
      renderOrders();
    });
  }

  // Bulk actions
  const bulkDeselect = document.getElementById('bulk-deselect');
  const bulkExport = document.getElementById('bulk-export');
  const bulkPrint = document.getElementById('bulk-print');
  const bulkStatus = document.getElementById('bulk-status');
  const bulkArchive = document.getElementById('bulk-archive');
  const bulkRestore = document.getElementById('bulk-restore');
  const bulkDelete = document.getElementById('bulk-delete');

  if (bulkDeselect) {
    bulkDeselect.addEventListener('click', () => {
      selectedOrders.clear();
      updateBulkActionsBar();
      renderOrders();
    });
  }

  if (bulkExport) {
    bulkExport.addEventListener('click', () => {
      if (selectedOrders.size === 0) {
        showNotification('Selecciona al menos un pedido.', 'error');
        return;
      }
      const selectedOrdersList = orders.filter(o => selectedOrders.has(o.id));
      if (typeof exportOrdersToExcel === 'function') {
        exportOrdersToExcel(selectedOrdersList, currentStore?.name || 'Tienda');
      }
    });
  }

  if (bulkPrint) {
    bulkPrint.addEventListener('click', () => {
      if (selectedOrders.size === 0) {
        showNotification('Selecciona al menos un pedido.', 'error');
        return;
      }
      printSelectedOrders();
    });
  }

  if (bulkStatus) {
    bulkStatus.addEventListener('click', () => {
      if (selectedOrders.size === 0) {
        showNotification('Selecciona al menos un pedido.', 'error');
        return;
      }
      showBulkStatusModal();
    });
  }

  if (bulkArchive) {
    bulkArchive.addEventListener('click', () => {
      if (selectedOrders.size === 0) {
        showNotification('Selecciona al menos un pedido.', 'error');
        return;
      }
      bulkArchiveOrders();
    });
  }

  if (bulkRestore) {
    bulkRestore.addEventListener('click', () => {
      if (selectedOrders.size === 0) {
        showNotification('Selecciona al menos un pedido.', 'error');
        return;
      }
      bulkRestoreOrders();
    });
  }

  if (bulkDelete) {
    bulkDelete.addEventListener('click', () => {
      if (selectedOrders.size === 0) {
        showNotification('Selecciona al menos un pedido archivado.', 'error');
        return;
      }
      bulkDeleteArchivedOrders();
    });
  }

  // Refresh orders button
  const refreshOrdersBtn = document.getElementById('refresh-orders-btn');
  if (refreshOrdersBtn) {
    refreshOrdersBtn.addEventListener('click', () => {
      currentPage = 1;
      selectedOrders.clear();
      loadOrders();
    });
  }

  // Create order button
  const createOrderBtn = document.getElementById('create-order-btn');
  if (createOrderBtn) {
    // Remove any existing listeners by cloning
    const newBtn = createOrderBtn.cloneNode(true);
    createOrderBtn.parentNode.replaceChild(newBtn, createOrderBtn);

    // Add click handler
    newBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentStore) {
        showNotification('Selecciona un negocio primero.', 'error');
        return;
      }

      if (typeof showCreateOrderModal === 'function') {
        showCreateOrderModal();
      } else {
        console.error('showCreateOrderModal function not found');
        showNotification('Error: Función no disponible. Por favor recarga la página.', 'error');
      }
    });
  } else {
    console.warn('create-order-btn not found in DOM');
  }

  // Tutorial navigation
  const startTutorialBtn = document.getElementById('start-tutorial');
  const skipTutorialWelcomeBtn = document.getElementById('skip-tutorial-welcome');
  const prevStepBtn = document.getElementById('prev-step');
  const nextStepBtn = document.getElementById('next-step');
  const skipTutorialBtn = document.getElementById('skip-tutorial');
  const finishTutorialBtn = document.getElementById('finish-tutorial');

  if (startTutorialBtn) {
    startTutorialBtn.addEventListener('click', startTutorial);
  }
  if (skipTutorialWelcomeBtn) {
    skipTutorialWelcomeBtn.addEventListener('click', skipTutorial);
  }
  if (prevStepBtn) {
    prevStepBtn.addEventListener('click', () => changeTutorialStep('prev'));
  }
  if (nextStepBtn) {
    nextStepBtn.addEventListener('click', () => changeTutorialStep('next'));
  }
  if (skipTutorialBtn) {
    skipTutorialBtn.addEventListener('click', skipTutorial);
  }
  if (finishTutorialBtn) {
    finishTutorialBtn.addEventListener('click', finishTutorial);
  }

  // Step indicators
  document.querySelectorAll('.step-dot').forEach(dot => {
    dot.addEventListener('click', (e) => {
      const step = e.target.getAttribute('data-step');
      showTutorialStep(parseInt(step));
    });
  });
  window.addEventListener('hashchange', showSectionFromLocationHash);
  // pushState navigation needs popstate for Back/Forward (ui-audit P5) —
  // hashchange alone does not cover every history transition.
  window.addEventListener('popstate', showSectionFromLocationHash);
}

function showSectionFromLocationHash() {
  const sectionName = window.location.hash.replace('#', '').trim();
  if (!sectionName) return;

  const targetSection = document.getElementById(`${sectionName}-section`);
  if (targetSection) {
    showSection(sectionName, { updateHistory: false });
  }
}

function consumePostAuthIntent() {
  // Explicit deep links take precedence over a landing-page continuation.
  if (window.location.hash) return false;

  let rawIntent;
  let legacyIntent;
  try {
    rawIntent = sessionStorage.getItem('postAuthIntent');
    legacyIntent = sessionStorage.getItem('openAIAfterAuth') === 'true';
  } catch (_) {
    return false;
  }
  let intent = null;

  if (rawIntent) {
    try {
      intent = JSON.parse(rawIntent);
    } catch {
      intent = null;
    }
  }

  const isFresh = intent?.type === 'open-ai-assistant'
    && Number.isFinite(intent.createdAt)
    && Date.now() >= intent.createdAt
    // Canonical TTL lives in growth.js (MiniTiendGrowth.INTENT_TTL_MS); the
    // literal fallback only covers loads where growth.js failed.
    && Date.now() - intent.createdAt < (window.MiniTiendGrowth?.INTENT_TTL_MS ?? 10 * 60 * 1000);

  if (isFresh) {
    const storeType = intent.storeType === 'store' || intent.storeType === 'menu'
      ? intent.storeType
      : null;
    const locale = ['es', 'en', 'pt'].includes(intent.locale) ? intent.locale : null;
    if (storeType) {
      window.aiGenerationData = {
        ...(window.aiGenerationData || {}),
        storeType
      };
    }
    if (locale) {
      window.I18N?.setLanguage?.(locale);
      try {
        localStorage.setItem('aiAssistantLanguage', locale);
      } catch (_) {
        // The continuation still opens when storage is unavailable.
      }
    }
  }

  const promptDraft = isFresh && typeof intent.prompt === 'string'
    ? intent.prompt.trim().slice(0, 1800)
    : '';

  try {
    sessionStorage.removeItem('postAuthIntent');
    sessionStorage.removeItem('openAIAfterAuth');
  } catch (_) { /* Storage restrictions must not prevent a valid continuation. */ }

  if (!isFresh && !legacyIntent) return false;
  // Template starters (public gallery CTAs) open the creation modal with the
  // chosen template preselected — no topic required.
  if (isFresh && intent.templateId && window.MiniTiendGrowth) {
    const clean = window.MiniTiendGrowth.setContext(intent);
    void (async () => {
      const opened = window.applyGrowthStarterIntent ? await window.applyGrowthStarterIntent(clean) : false;
      if (!opened) openAIAssistantWithPrompt(promptDraft);
    })().catch(error => { console.warn('Starter continuation unavailable:', error); openAIAssistantWithPrompt(promptDraft); });
    return true;
  }
  if (isFresh && intent.topic && window.MiniTiendGrowth) {
    const clean = window.MiniTiendGrowth.setContext(intent);
    void (async () => {
      const opened = window.applyGrowthStarterIntent ? await window.applyGrowthStarterIntent(clean) : false;
      if (opened) {
        prefillBusinessBriefFromTopic(intent.topic);
      } else {
        openAIAssistantWithPrompt(promptDraft);
      }
    })().catch(error => { console.warn('Starter continuation unavailable:', error); openAIAssistantWithPrompt(promptDraft); });
    return true;
  }
  openAIAssistantWithPrompt(promptDraft);
  return true;
}

// Topic continuations (guide/solution CTAs) open the creation modal via
// applyGrowthStarterIntent; seeding the business brief with a topic-specific
// starter sentence (i18n key topic-brief-<topic>, es/en/pt) starts the
// merchant from their own context instead of a blank textarea. Never
// overwrites text the merchant already typed, and template starters skip it
// (the template IS the starting content).
function prefillBusinessBriefFromTopic(topic) {
  if (!topic || typeof topic !== 'string') return;
  const key = 'topic-brief-' + topic;
  const brief = window.I18N?.t?.(key);
  if (!brief || brief === key) return;
  const textarea = document.getElementById('business-description');
  if (!textarea || textarea.value.trim()) return;
  textarea.value = brief;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

// Continuation after signup: open StoreCraft AI and restore the idea the user
// typed before being asked for an account, so no prompt is lost in the handoff.
function openAIAssistantWithPrompt(promptDraft) {
  showSection('ai-assistant');
  if (!promptDraft) return;
  const input = document.getElementById('ai-prompt-input-embedded')
    || document.getElementById('ai-prompt-input');
  if (!input || input.value.trim()) return;
  input.value = promptDraft;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

function activateDashboardSectionFeature(sectionName, sectionElement) {
  if (!window.DashboardFeatures?.SECTION_FEATURES?.[sectionName]) return false;
  void window.DashboardFeatures.activateSection(sectionName, sectionElement).catch(error => {
    console.error(`Could not activate dashboard section ${sectionName}:`, error);
  });
  return true;
}

function renderStoreRequiredEmptyState(sectionName) {
  const section = document.getElementById(`${sectionName}-section`);
  if (!section || section.querySelector('.store-required-empty-state')) return;
  const card = document.createElement('aside');
  card.className = 'store-required-empty-state';
  card.setAttribute('role', 'status');
  card.innerHTML = [
    '<div class="store-required-icon"><i class="fas fa-store"></i></div>',
    '<h3>Esta sección pertenece a un negocio</h3>',
    '<p>Crea tu primer negocio para gestionar productos, pedidos y más; o selecciona uno existente en el selector de arriba.</p>',
    '<div class="store-required-actions">',
    '<button type="button" class="btn btn-primary" data-cta-name="create_business_empty_state"><i class="fas fa-magic"></i> Crear negocio con IA</button>',
    '</div>'
  ].join('');
  card.querySelector('button').addEventListener('click', () => {
    if (typeof window.showBusinessCreationModal === 'function') window.showBusinessCreationModal();
    else showSection('ai-assistant');
  });
  section.insertBefore(card, section.firstChild);
}

// Show section
function showSection(sectionName, options = {}) {
  const storeRequiredSections = new Set([
    'orders', 'products', 'categories', 'reviews', 'import', 'store', 'deploy', 'analytics', 'marketing'
  ]);
  if (storeRequiredSections.has(sectionName) && !currentStore) {
    showNotification('Crea o selecciona un negocio para usar esta sección.', 'warning');
    // The section still opens with an explanatory empty state instead of
    // bouncing the merchant back to overview.
    renderStoreRequiredEmptyState(sectionName);
  }

  const previousSection = document.querySelector('.content-section.active');

  // Hide all sections
  document.querySelectorAll('.content-section').forEach(section => {
    section.classList.remove('active', 'is-entering');
    section.setAttribute('aria-hidden', 'true');
  });

  if (sectionName === 'overview' && typeof window.renderOverviewPublishProgress === 'function') {
    window.renderOverviewPublishProgress();
  }

  // Remove active class from all nav links
  document.querySelectorAll('.nav-link').forEach(link => {
    link.classList.remove('active');
    link.removeAttribute('aria-current');
  });

  // Show selected section
  const selectedSection = document.getElementById(`${sectionName}-section`);
  if (selectedSection) {
    selectedSection.classList.add('active');
    // Initial markup stays visible immediately; only a section change enters.
    selectedSection.classList.toggle('is-entering', Boolean(
      previousSection && previousSection !== selectedSection && options.animate !== false
    ));
    selectedSection.setAttribute('aria-hidden', 'false');
    if (options.updateHistory !== false && window.location.hash !== `#${sectionName}`) {
      window.history.pushState({ dashboardSection: sectionName }, '', `#${sectionName}`);
    }
  } else {
    console.error('Section not found:', sectionName);
  }

  // Add active class to nav link
  const activeLink = document.querySelector(`[data-section="${sectionName}"]`);
  if (activeLink) {
    activeLink.classList.add('active');
    activeLink.setAttribute('aria-current', 'page');
  }

  // Sync mobile bottom nav active state
  document.querySelectorAll('.mobile-nav-item').forEach(item => {
    item.classList.remove('active');
    item.removeAttribute('aria-current');
    if (
      item.getAttribute('data-section') === sectionName ||
      (item.getAttribute('data-section') === 'more' && !MOBILE_PRIMARY_SECTIONS.includes(sectionName))
    ) {
      item.classList.add('active');
      item.setAttribute('aria-current', 'page');
    }
  });

  // Update page title
  const pageTitle = document.querySelector('.top-bar-content h2');
  if (pageTitle) {
    const titleKeys = {
      overview: 'dashboard-title',
      'ai-assistant': 'StoreCraft AI',
      orders: 'dashboard-orders',
      customers: 'Clientes',
      products: 'dashboard-products',
      categories: 'dashboard-categories',
      reviews: 'dashboard-reviews',
      import: 'dashboard-import',
      store: 'dashboard-config',
      deploy: 'dashboard-publish',
      analytics: 'dashboard-analytics',
      marketing: 'dashboard-marketing',
      premium: 'dashboard-premium',
      support: 'dashboard-support'
    };
    const key = titleKeys[sectionName] || 'dashboard-title';
    if (key === 'StoreCraft AI') {
      pageTitle.removeAttribute('data-i18n');
      pageTitle.textContent = key;
    } else {
      pageTitle.setAttribute('data-i18n', key);
      pageTitle.textContent = window.I18N?.t?.(key) || key;
    }
  }

  // Load section-specific data
  switch (sectionName) {
    case 'overview':
      updateStoreStatusWorkspace();
      if (currentStore) {
        updateDashboardStats();
        document.getElementById('selected-business-content').style.display = 'block';
        document.getElementById('business-cards-grid').style.display = 'none';
      } else {
        // Show business manager view
        document.getElementById('selected-business-content').style.display = 'none';
        document.getElementById('business-cards-grid').style.display = 'grid';
      }
      break;
    case 'ai-assistant':
      if (!activateDashboardSectionFeature(sectionName, selectedSection)) initializeEmbeddedAIAssistant();
      break;
    case 'orders':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'customers':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'products':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'categories':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'reviews':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'import':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'store':
      populateStoreForm();
      updateStoreUrl();
      loadCoupons();
      break;
    case 'deploy':
      updateStoreUrl();
      break;
    case 'analytics':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'marketing':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'premium':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
    case 'support':
      activateDashboardSectionFeature(sectionName, selectedSection);
      break;
  }

  if (options.focusHeading && selectedSection) {
    const heading = selectedSection.querySelector('h1, h2');
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      requestAnimationFrame(() => heading.focus({ preventScroll: true }));
    }
  }
}

function scrollDashboardToTop() {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' });
}

// Navigate to section — used by mobile bottom nav.
// Wraps showSection with mobile bottom nav active state sync.
function navigateToSection(sectionName) {
  if (sectionName === 'more') {
    toggleMobileSectionSwitcher();
    return;
  }
  closeMobileSectionSwitcher();
  showSection(sectionName);
  // Mobile nav sync is already handled inside showSection() — no duplication needed

  closeDashboardSidebar({ restoreFocus: false });

  // Scroll to top
  scrollDashboardToTop();
}


function compressImage(file, { maxWidth = 1200, maxHeight = 1200, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    if (file.type === 'image/gif') { resolve(file); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width <= maxWidth && height <= maxHeight && file.size < 500 * 1024) {
        resolve(file);
        return;
      }
      const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      const outputType = file.type === 'image/png' ? 'image/png' : 'image/webp';
      canvas.toBlob(blob => {
        if (!blob) { resolve(file); return; }
        const compressed = new File([blob], file.name.replace(/\.\w+$/, outputType === 'image/webp' ? '.webp' : '.png'), { type: outputType });
        resolve(compressed.size < file.size ? compressed : file);
      }, outputType, quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen.')); };
    img.src = url;
  });
}

// Upload image to Firebase Storage
async function uploadImage(file, path) {
  if (!file) return null;
  if (!window.storage && typeof window.ensureFirebaseStorage !== 'function') {
    console.error('Firebase Storage not initialized');
    throw new Error('El servicio de almacenamiento no está disponible.');
  }

  // Validate file type
  const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error('Tipo de archivo no permitido. Usa JPG, PNG, GIF o WebP.');
  }

  // Protect the browser from extreme source files, then optimize normal phone
  // photos before enforcing Firebase Storage's 5 MB object limit.
  const MAX_SOURCE_FILE_SIZE = 20 * 1024 * 1024;
  const MAX_FILE_SIZE = 5 * 1024 * 1024;
  if (file.size > MAX_SOURCE_FILE_SIZE) {
    throw new Error('La imagen original es demasiado grande. Máximo 20 MB.');
  }

  const optimized = await compressImage(file);
  if (optimized.size >= MAX_FILE_SIZE) {
    throw new Error('No pudimos reducir la imagen a menos de 5 MB. Elige una foto más pequeña.');
  }

  try {
    // Storage compat loads on first upload instead of at dashboard boot.
    const storage = window.storage || await window.ensureFirebaseStorage();
    const storageRef = storage.ref();
    const fileRef = storageRef.child(path);

    const snapshot = await fileRef.put(optimized);
    const downloadURL = await snapshot.ref.getDownloadURL();
    return downloadURL;
  } catch (error) {
    console.error('Error uploading image:', error);
    throw error;
  }
}

// Save store settings
async function saveStoreSettings(e) {
  e.preventDefault();

  const form = e.target;
  if (form.dataset.settingsSaving === 'true') return;
  const submitButton = form.querySelector('button[type="submit"]');
  // Store original text before showing loading state
  const originalButtonText = submitButton.innerHTML;
  const stopLoading = showLoadingButton(submitButton, 'Guardando configuración...');
  let uploadedLogoUrl;
  let previousLogoUrl;
  let uploadedHeroMediaUrl;
  const targetStore = currentStore;
  const targetStoreId = targetStore?.id || '';

  if (!targetStoreId) {
    stopLoading();
    showNotification('Selecciona una tienda antes de guardar la configuración.', 'error');
    return;
  }

  const submittedSnapshot = window.getSettingsFormSnapshot?.(form);
  form.dataset.settingsSaving = 'true';
  form.setAttribute('aria-busy', 'true');

  try {
    const formData = new FormData(form);

    const storeData = {
      name: form.querySelector('#store-name').value || formData.get('store-name'),
      description: form.querySelector('#store-description').value || formData.get('store-description'),
      email: form.querySelector('#store-email').value || formData.get('store-email'),
      phone: form.querySelector('#store-phone').value || formData.get('store-phone'),
      address: form.querySelector('#store-address').value || formData.get('store-address'),
      theme: form.querySelector('#store-theme').value || formData.get('store-theme'),
      designPreset: form.querySelector('#store-design-preset')?.value || formData.get('store-design-preset') || '',
      designSettings: window.getStoreSettingsDesignSettings?.() || {
        heroStyle: form.querySelector('#store-hero-style')?.value || 'centered',
        cardStyle: form.querySelector('#store-card-style')?.value || 'soft',
        density: form.querySelector('#store-density')?.value || 'comfortable',
        fontPairing: form.querySelector('#store-font-pairing')?.value || 'modern',
        ...(document.getElementById('store-section-controls')?.getDesignSettings?.() || {})
      },
      industry: form.querySelector('#store-industry').value || formData.get('store-industry'),
      keywords: form.querySelector('#store-keywords').value || formData.get('store-keywords'),
      hours: form.querySelector('#store-hours').value || formData.get('store-hours'),
      instagram: form.querySelector('#store-instagram').value || formData.get('store-instagram'),
      facebook: form.querySelector('#store-facebook').value || formData.get('store-facebook'),
      tiktok: form.querySelector('#store-tiktok').value || formData.get('store-tiktok'),
      twitter: form.querySelector('#store-twitter').value || formData.get('store-twitter'),
      youtube: form.querySelector('#store-youtube').value || formData.get('store-youtube'),
      linkedin: form.querySelector('#store-linkedin').value || formData.get('store-linkedin'),
      storeType: targetStore.storeType || 'store',
      // Server-normalized picker (GENERATION_CURRENCIES); legacy stores keep
      // their stored code when the select is missing or untouched.
      currency: window.StoreFormat?.normalizeCurrency?.(form.querySelector('#store-currency')?.value) || targetStore.currency || 'MXN',
      paypalMeLink: form.querySelector('#store-paypal-me')?.value || formData.get('store-paypal-me') || '',
      mercadoPagoLink: form.querySelector('#store-mercadopago-link')?.value || formData.get('store-mercadopago-link') || '',
      // telegramChatId is intentionally absent: it is bound server-side by
      // /api/telegram-bind, which validates the chat against the bot first
      // (audit A3). The "Probar Telegram" button performs the binding.
      updatedAt: new Date()
    };
    for (const platform of ['instagram', 'facebook', 'tiktok', 'twitter', 'youtube', 'linkedin']) {
      storeData[platform] = window.MiniTiendAISocial.normalizeSocialProfile(platform, storeData[platform]);
    }
    storeData.seo = collectStoreSeoData(form);

    // Shipping configuration
    const shippingEnabled = document.getElementById('shipping-enabled')?.checked || false;
    const flatRateVal = document.getElementById('shipping-flat-rate')?.value;
    const freeThresholdVal = document.getElementById('shipping-free-threshold')?.value;
    const pickupEnabled = document.getElementById('shipping-pickup-enabled')?.checked || false;
    const pickupAddress = document.getElementById('shipping-pickup-address')?.value?.trim() || '';

    storeData.shipping = {
      enabled: shippingEnabled,
      flatRate: flatRateVal ? parseFloat(flatRateVal) : 0,
      freeShippingThreshold: freeThresholdVal ? parseFloat(freeThresholdVal) : null,
      pickupEnabled: pickupEnabled,
      pickupAddress: pickupAddress
    };

    // Personalized storefront assistant. Lengths match the server sanitizer so
    // the stored shape never exceeds what /api/chatbot and the DTO expect.
    const assistantToneValue = form.querySelector('#assistant-tone')?.value;
    storeData.assistant = {
      enabled: form.querySelector('#assistant-enabled')?.checked !== false,
      name: (form.querySelector('#assistant-name')?.value || '').trim().slice(0, 40),
      tone: ['friendly', 'professional', 'fun', 'formal'].includes(assistantToneValue) ? assistantToneValue : 'friendly',
      greeting: (form.querySelector('#assistant-greeting')?.value || '').trim().slice(0, 200),
      instructions: (form.querySelector('#assistant-instructions')?.value || '').trim().slice(0, 1000),
      avatar: window.sanitizeAssistantAvatarValue?.(form.querySelector('#assistant-avatar')?.value) || '',
      quickQuestions: typeof window.collectAssistantQuickQuestions === 'function' ? window.collectAssistantQuickQuestions() : []
    };
    // Seller-declared return window (days) for Google merchant listings.
    const returnPolicyDaysVal = document.getElementById('return-policy-days')?.value;
    if (returnPolicyDaysVal !== undefined && returnPolicyDaysVal !== null && String(returnPolicyDaysVal).trim() !== '') {
      storeData.returnPolicyDays = Math.max(0, Math.min(365, Math.round(parseFloat(returnPolicyDaysVal) || 0)));
    }

    // All payment links are free for all users — no restrictions

    if (!storeData.name || storeData.name.trim().length < 2) {
      stopLoading();
      showNotification('El nombre de la tienda debe tener al menos 2 caracteres.', 'error');
      return;
    }

    // Duplicate-name guard (audit: "Combos Villa Clara" existed twice as two
    // active documents). Renaming is a direct owner Firestore write the rules
    // allow, so the dashboard enforces the same trim + case-folded uniqueness
    // that /api/stores/create enforces server-side. Archived businesses do
    // not conflict: their names are free to reuse.
    const nameField = form.querySelector('#store-name');
    nameField?.removeAttribute('aria-invalid');
    const submittedNameKey = String(storeData.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const nameConflict = (allBusinesses || []).find(business => (
      business &&
      business.id !== targetStoreId &&
      window.MiniTiendAIStoreLifecycle?.isStoreActive?.(business) !== false &&
      String(business.name ?? business.storeName ?? '').trim().replace(/\s+/g, ' ').toLowerCase() === submittedNameKey
    ));
    if (nameConflict) {
      stopLoading();
      if (nameField) {
        nameField.setAttribute('aria-invalid', 'true');
        nameField.focus();
      }
      showNotification(`Ya tienes otro negocio activo llamado "${storeData.name.trim()}". Usa un nombre diferente para no confundir tus pedidos.`, 'error');
      return;
    }

    if (storeData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(storeData.email)) {
      stopLoading();
      showNotification('Por favor ingresa un correo electrónico válido.', 'error');
      return;
    }

    if (storeData.phone && !/^\+?\d{10,15}$/.test(storeData.phone.replace(/[\s\-()]/g, ''))) {
      stopLoading();
      showNotification('El teléfono debe tener entre 10 y 15 dígitos.', 'error');
      return;
    }

    if (typeof storeData.keywords === 'string') {
      storeData.keywords = storeData.keywords.split(',').map(function (k) { return k.trim(); }).filter(Boolean);
    }
    if (!Array.isArray(storeData.keywords)) {
      storeData.keywords = [];
    }
    if (storeData.seo) {
      storeData.seo.keywords = storeData.keywords;
    }

    // Storefront merchandising copy. Sanitized with the same rules as the
    // server (lengths and list sizes); an all-empty form removes the block so
    // the public storefront shows no stale generated claims.
    const merchText = (id, maxLength) => String(form.querySelector(id)?.value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
    const merchandisingCopy = {
      heroHeadline: merchText('#store-merch-headline', 90),
      heroSubheadline: merchText('#store-merch-subheadline', 180),
      announcement: merchText('#store-merch-announcement', 120),
      trustBadges: String(form.querySelector('#store-merch-badges')?.value || '')
        .split('\n').map(line => line.replace(/\s+/g, ' ').trim().slice(0, 36)).filter(Boolean).slice(0, 4),
      featuredProductNames: merchText('#store-merch-featured', 480)
        .split(',').map(name => name.trim()).filter(Boolean).slice(0, 6)
    };
    const hasMerchandisingCopy = Object.values(merchandisingCopy).some(value => Array.isArray(value) ? value.length > 0 : value);
    // Explicit null clear: FieldValue.delete() sentinels do not survive the
    // JSON body (store-api.js stringify), so /api/stores/settings translates
    // null into the server-side delete.
    storeData.merchandising = hasMerchandisingCopy ? merchandisingCopy : null;

    if (window.StoreDesign) {
      window.StoreDesign.applyStoreDesignFields(storeData, {
        storeType: storeData.storeType,
        name: storeData.name,
        description: storeData.description,
        industry: storeData.industry,
        keywords: storeData.keywords
      });
    }

    // Renames go through /api/stores/rename so duplicate-active-name
    // enforcement is transactional on the server (2026-11 state-machine
    // audit: the client-side check raced against a stale business list).
    const previousStoreName = String(targetStore?.name ?? targetStore?.storeName ?? '').trim();
    const nextStoreName = String(storeData.name || '').trim();
    if (nextStoreName && nextStoreName !== previousStoreName) {
      try {
        await window.StoreApi.authenticatedRequest('/api/stores/rename', {
          body: { storeId: targetStoreId, name: nextStoreName }
        });
        // The endpoint already wrote the name; the direct update keeps
        // covering every other settings field.
        delete storeData.name;
        if (targetStore) targetStore.name = nextStoreName;
      } catch (renameError) {
        stopLoading();
        if (renameError?.code === 'store_name_already_used') {
          const nameFieldOnRenameFailure = form.querySelector('#store-name');
          nameFieldOnRenameFailure?.setAttribute('aria-invalid', 'true');
          nameFieldOnRenameFailure?.focus();
        }
        showNotification(renameError?.message || 'No se pudo renombrar la tienda.', 'error');
        return;
      }
    }

    // Upload only after validation so an invalid form cannot leave an orphan.
    const logoFile = document.getElementById('store-logo-file')?.files[0];
    previousLogoUrl = targetStore.logoUrl || targetStore.logo || '';
    if (logoFile) {
      if (submitButton) {
        submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo logo...';
      }
      const safeFileName = logoFile.name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(-120) || 'logo';
      uploadedLogoUrl = await uploadImage(logoFile, `stores/${targetStoreId}/logo_${Date.now()}_${safeFileName}`);
      storeData.logoUrl = uploadedLogoUrl;
      storeData.logo = uploadedLogoUrl;
    }

    // Hero image: same upload-after-validation contract as the logo. A staged
    // file wins over the URL field; a cleared field removes the hero and the
    // previous Storage object is swapped out below once Firestore accepts.
    const heroMediaFile = document.getElementById('store-hero-media-file')?.files[0];
    const previousHeroMediaUrl = targetStore.designSettings?.heroMediaUrl || '';
    if (heroMediaFile) {
      if (submitButton) {
        submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo imagen de portada...';
      }
      const safeHeroName = heroMediaFile.name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(-120) || 'hero';
      uploadedHeroMediaUrl = await uploadImage(heroMediaFile, `stores/${targetStoreId}/hero_${Date.now()}_${safeHeroName}`);
      storeData.designSettings = { ...(storeData.designSettings || {}), heroMediaUrl: uploadedHeroMediaUrl };
    }

    // Settings persist through /api/stores/settings (server-side field
    // allow-list + validation + server timestamp). The direct Firestore write
    // and the rules allow-list were two copies of one contract, and their
    // 2026-11-10 drift denied every save in production. `name` traveled
    // through /api/stores/rename above; `updatedAt` and `storeType` are
    // server-owned.
    const settingsPayload = { ...storeData };
    delete settingsPayload.name;
    delete settingsPayload.updatedAt;
    delete settingsPayload.storeType;
    await window.StoreApi.authenticatedRequest('/api/stores/settings', {
      body: { storeId: targetStoreId, settings: settingsPayload }
    });

    if (uploadedLogoUrl && previousLogoUrl && previousLogoUrl !== uploadedLogoUrl && typeof window.deleteOwnedStorageImage === 'function') {
      await window.deleteOwnedStorageImage(previousLogoUrl, targetStoreId);
    }
    // Deleting or replacing the hero must not leave the old object behind.
    const storedHeroMediaUrl = storeData.designSettings?.heroMediaUrl || '';
    if (previousHeroMediaUrl && previousHeroMediaUrl !== storedHeroMediaUrl && typeof window.deleteOwnedStorageImage === 'function') {
      await window.deleteOwnedStorageImage(previousHeroMediaUrl, targetStoreId);
    }
    if (heroMediaFile) {
      document.getElementById('store-hero-media-file').value = '';
      const heroUrlField = document.getElementById('store-hero-media-url');
      if (heroUrlField) heroUrlField.value = storedHeroMediaUrl;
    }

    // Update the store that initiated the save, even if the user switched
    // businesses while an image upload was in flight.
    Object.assign(targetStore, storeData);
    // FieldValue sentinels must not leak into the in-memory store document.
    targetStore.merchandising = hasMerchandisingCopy ? merchandisingCopy : null;

    // Stop loading first, then show success with original text
    stopLoading();
    showNotification('Configuración guardada exitosamente.', 'success');

    // Update store URL display
    if (currentStore?.id === targetStoreId) {
      window.markSettingsFormClean?.(submittedSnapshot);
      if (form.dataset.dirty !== 'true') {
        showSuccessButton(submitButton, '¡Guardado!', originalButtonText);
        addSuccessAnimation(form);
      }
      updateStoreUrl();
      updateStoreStatusWorkspace();
    }

  } catch (error) {
    console.error('Error saving store settings:', error);
    if (uploadedLogoUrl && typeof window.deleteOwnedStorageImage === 'function') {
      await window.deleteOwnedStorageImage(uploadedLogoUrl, targetStoreId);
    }
    if (uploadedHeroMediaUrl && typeof window.deleteOwnedStorageImage === 'function') {
      await window.deleteOwnedStorageImage(uploadedHeroMediaUrl, targetStoreId);
    }
    stopLoading();
    showNotification('Error al guardar la configuración. Intenta de nuevo.', 'error');
  } finally {
    delete form.dataset.settingsSaving;
    form.setAttribute('aria-busy', 'false');
  }
}

// Product functions — moved to dashboard-products.js

// Category functions — moved to dashboard-categories.js

// Deploy functions — moved to dashboard-deploy.js

// Update dashboard stats
function updateDashboardStats() {
  // BUG-024 FIX: Add null checks for stat elements
  const totalProductsEl = document.getElementById('total-products');
  const totalCategoriesEl = document.getElementById('total-categories');
  if (totalProductsEl) totalProductsEl.textContent = products.length;
  if (totalCategoriesEl) totalCategoriesEl.textContent = categories.length;

  // Update store views from current store data
  const storeViewsElement = document.getElementById('store-views');
  if (storeViewsElement && currentStore) {
    storeViewsElement.textContent = currentStore.views || 0;
  }

  // Update store creation status
  updateStoreStatusWorkspace();
  updateStoreCreationStatus();

  // Primeros pasos checklist (dashboard-init.js) tracks catalog/publication
  // state that this refresh path already observes.
  window.renderOnboardingChecklist?.();

  renderPendingOrdersAttention();
}

// "Pedidos por atender" (2026-11 growth sprint): with pending orders the
// overview's FIRST card is the oldest one, with one-tap WhatsApp/mailto to
// that customer and a link into the orders section. 29 historical pending
// orders and a November cohort at 100% pending made this the top merchant
// surface — money actively waiting must outrank catalog stats.
function renderPendingOrdersAttention() {
  const overview = document.getElementById('overview-section');
  if (!overview) return;
  const orderList = (typeof orders !== 'undefined' && Array.isArray(orders)) ? orders : [];
  const pending = orderList
    .filter(order => order && order.status === 'pending' && order.orderLifecycleStatus !== 'archived')
    .sort((a, b) => orderCreatedAtMillis(a) - orderCreatedAtMillis(b));
  let card = document.getElementById('pending-orders-attention');
  if (!pending.length) {
    if (card) card.remove();
    return;
  }
  const oldest = pending[0];
  const t = (key, fallback) => window.I18N?.t?.(key) || fallback;
  const ageHours = Math.max(1, Math.round((Date.now() - orderCreatedAtMillis(oldest)) / 3600000));
  // Same cleaning/validation contract as the orders module, inlined so the
  // card renders before the lazy orders feature loads.
  const phone = String(oldest.customerPhone || '').replace(/\D/g, '');
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(oldest.customerEmail || ''))
    ? String(oldest.customerEmail) : '';
  if (!card) {
    card = document.createElement('section');
    card.id = 'pending-orders-attention';
    card.className = 'pending-orders-attention';
    card.setAttribute('aria-live', 'polite');
    const header = overview.querySelector('.section-header');
    if (header && header.parentNode === overview) overview.insertBefore(card, header.nextSibling);
    else overview.insertBefore(card, overview.firstChild);
  }
  const orderLabel = oldest.orderNumber || `#${String(oldest.id || '').slice(0, 8)}`;
  card.innerHTML = [
    `<div class="pending-attention-head">`,
    `<i class="fas fa-clock" aria-hidden="true"></i>`,
    `<h3>${t('pending-attention-title', 'Pedidos por atender')}</h3>`,
    `<span class="pending-attention-count">${pending.length}</span>`,
    `</div>`,
    `<p class="pending-attention-detail">${t('pending-attention-oldest', 'El más antiguo espera desde hace')} ` +
      `<strong>${ageHours} h</strong> — <strong>${escapeHtml(orderLabel)}</strong>` +
      (oldest.customerName ? ` · ${escapeHtml(String(oldest.customerName).slice(0, 60))}` : '') + `</p>`,
    `<div class="pending-attention-actions">`,
    phone
      ? `<button type="button" class="btn btn-accent" data-cta-name="pending_attention_whatsapp" data-action="contactOrderCustomer" data-arg1="${escapeHtml(phone)}" data-arg2="${escapeHtml(orderLabel)}"><i class="fab fa-whatsapp" aria-hidden="true"></i> ${t('pending-attention-whatsapp', 'Responder por WhatsApp')}</button>`
      : '',
    email
      ? `<a class="btn btn-outline" data-cta-name="pending_attention_email" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(t('pending-attention-mail-subject', 'Tu pedido en ') + (currentStore?.name || ''))}"><i class="fas fa-envelope" aria-hidden="true"></i> ${t('pending-attention-email', 'Escribir correo')}</a>`
      : '',
    `<button type="button" class="btn btn-primary" data-cta-name="pending_attention_view_orders" data-action="navigateToSection" data-arg1="orders">${t('pending-attention-view', 'Ver pedidos')}</button>`,
    `</div>`
  ].join('');
}

function orderCreatedAtMillis(order) {
  const created = order?.createdAt;
  if (created?.toDate) return created.toDate().getTime();
  if (created?.toMillis) return created.toMillis();
  const parsed = Date.parse(created);
  return Number.isFinite(parsed) ? parsed : 0;
}
window.renderPendingOrdersAttention = renderPendingOrdersAttention;

// Update store creation status info
let storeCreationStatusSequence = 0;
async function updateStoreCreationStatus() {
  const sequence = ++storeCreationStatusSequence;
  if (!currentUser || typeof canCreateStore !== 'function') return;
  const userId = currentUser.uid;
  try {
    const permission = await canCreateStore(userId);
    if (sequence !== storeCreationStatusSequence || currentUser?.uid !== userId) return;
    const statusContainer = document.getElementById('store-creation-status');
    if (!statusContainer) return;
    const locale = String(document.documentElement.lang || 'es').slice(0, 2);
    const localizedCopy = {
      es: { title: 'Tus negocios', used: 'negocios activos', available: 'Puedes elegir tienda en línea o menú digital para cada espacio.', full: 'Has usado los 2 espacios. Archiva un negocio para liberar uno.', unlimited: 'Tu cuenta permite crear más negocios.', error: 'No pudimos consultar tus espacios. Vuelve a abrir Crear negocio para reintentar.' },
      en: { title: 'Your businesses', used: 'active businesses', available: 'Choose an online store or digital menu for each slot.', full: 'Both slots are in use. Archive a business to free one.', unlimited: 'Your account allows additional businesses.', error: 'We could not check your available slots. Reopen Create business to try again.' },
      pt: { title: 'Seus negócios', used: 'negócios ativos', available: 'Escolha uma loja online ou um cardápio digital para cada vaga.', full: 'As 2 vagas estão em uso. Arquive um negócio para liberar uma.', unlimited: 'Sua conta permite criar mais negócios.', error: 'Não foi possível consultar suas vagas. Abra Criar negócio para tentar novamente.' }
    };
    const copy = localizedCopy[locale] || localizedCopy.es;
    const unlimited = permission.reason === 'super_admin' || permission.reason === 'paid';
    const count = Math.max(0, Number(permission.activeStoreCount) || 0);
    const summary = permission.reason === 'error' ? copy.error
      : unlimited ? copy.unlimited : `${count} / 2 ${copy.used}. ${permission.canCreate ? copy.available : copy.full}`;
    statusContainer.innerHTML = `<div style="grid-column:1/-1;background:rgba(255,255,255,0.15);border-radius:12px;padding:16px"><strong>${copy.title}</strong><p style="margin:8px 0 0" role="status">${summary}</p></div>`;
  } catch (error) {
    console.error('Error updating store creation status:', error);
  }
}

const DASHBOARD_DIRTY_FORM_IDS = new Set([
  'product-form',
  'category-form',
  'business-creation-form',
  'create-order-form',
  'add-order-item-form',
  'coupon-form',
  'edit-order-form'
]);
const DASHBOARD_OPERATION_STATES = new Set(['idle', 'saving', 'saved', 'failed']);
const DASHBOARD_OPERATION_MODAL_IDS = new Set([
  'product-modal',
  'category-modal',
  'business-creation-modal',
  'create-order-modal',
  'coupon-modal'
]);
const AUTH_OWNED_MODAL_IDS = new Set([
  'register-modal',
  'terms-modal',
  'privacy-modal',
  'cookies-modal',
  'security-modal',
  'terms-acceptance-modal'
]);
let dashboardDiscardPromptOpen = false;

function resolveDashboardModal(modalOrId) {
  if (!modalOrId) return null;
  if (typeof modalOrId === 'string') {
    return document.getElementById(modalOrId.replace(/^#/, ''));
  }
  if (modalOrId.classList?.contains('modal')) return modalOrId;
  return modalOrId.closest?.('.modal') || null;
}

function createDashboardOperationKey(prefix = 'operation') {
  const uuid = window.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function prepareDashboardModalOperation(modalOrId, prefix) {
  const modal = resolveDashboardModal(modalOrId);
  const form = getDashboardModalForm(modal);
  if (!modal || !form) return '';
  const operationKey = createDashboardOperationKey(prefix);
  modal.dataset.operationKey = operationKey;
  form.dataset.operationKey = operationKey;
  return operationKey;
}

function getDashboardModalOperationKey(modalOrId, prefix) {
  const modal = resolveDashboardModal(modalOrId);
  const form = getDashboardModalForm(modal);
  if (!modal || !form) return createDashboardOperationKey(prefix);
  return form.dataset.operationKey || prepareDashboardModalOperation(modal, prefix);
}

function setDashboardFieldError(formOrField, fieldId, message) {
  const form = formOrField?.matches?.('form') ? formOrField : formOrField?.closest?.('form');
  const field = fieldId ? document.getElementById(fieldId) : formOrField;
  if (!field || (form && !form.contains(field))) return;
  const errorRegion = document.getElementById(`${field.id}-error`);
  field.setAttribute('aria-invalid', 'true');
  if (errorRegion) {
    errorRegion.textContent = message || 'Revisa este campo.';
    errorRegion.hidden = false;
  }
}

function clearDashboardFieldError(field) {
  if (!field?.id) return;
  field.removeAttribute('aria-invalid');
  const errorRegion = document.getElementById(`${field.id}-error`);
  if (errorRegion) {
    errorRegion.textContent = '';
    errorRegion.hidden = true;
  }
}

function clearDashboardFieldErrors(form) {
  form?.querySelectorAll('[aria-invalid="true"]').forEach(clearDashboardFieldError);
  form?.querySelectorAll('.field-error[id]').forEach(errorRegion => {
    errorRegion.textContent = '';
    errorRegion.hidden = true;
  });
}

function isDashboardModalOpen(modal) {
  return Boolean(modal) &&
    modal.classList.contains('show') &&
    !modal.classList.contains('hidden') &&
    modal.getAttribute('aria-hidden') !== 'true';
}

function getDashboardModalForm(modal) {
  return modal?.querySelector('form') || null;
}

function getDashboardModalSubmitButton(modal, form = getDashboardModalForm(modal)) {
  if (!form) return null;
  return form.querySelector('button[type="submit"]') ||
    (form.id ? document.querySelector(`button[type="submit"][form="${form.id}"]`) : null);
}

function setDashboardInlineMessage(form, state, message) {
  if (!form?.id) return;
  const statusRegion = document.getElementById(`${form.id}-status`);
  const errorRegion = document.getElementById(`${form.id}-error`);
  const activeRegion = state === 'failed' ? errorRegion : statusRegion;
  const inactiveRegion = state === 'failed' ? statusRegion : errorRegion;

  if (inactiveRegion) {
    inactiveRegion.textContent = '';
    inactiveRegion.hidden = true;
  }
  if (activeRegion) {
    activeRegion.textContent = message || '';
    activeRegion.hidden = !message;
  }
}

function setDashboardModalOperationState(modalOrId, state, options = {}) {
  const modal = resolveDashboardModal(modalOrId);
  if (!modal || !DASHBOARD_OPERATION_STATES.has(state)) return null;
  const form = getDashboardModalForm(modal);
  const submitButton = getDashboardModalSubmitButton(modal, form);

  modal.dataset.operationState = state;
  if (form) {
    form.dataset.operationState = state;
    form.setAttribute('aria-busy', state === 'saving' ? 'true' : 'false');
  }
  if (submitButton) {
    if (typeof submitButton.__dashboardDefaultHtml !== 'string') {
      submitButton.__dashboardDefaultHtml = submitButton.innerHTML;
      submitButton.__dashboardDefaultDisabled = submitButton.disabled;
    }
    submitButton.dataset.operationState = state;
    if (state === 'saving' || state === 'saved') {
      submitButton.disabled = true;
      submitButton.setAttribute('aria-disabled', 'true');
    } else {
      submitButton.disabled = Boolean(submitButton.__dashboardDefaultDisabled);
      submitButton.setAttribute('aria-disabled', submitButton.disabled ? 'true' : 'false');
      if (options.restoreButton !== false) submitButton.innerHTML = submitButton.__dashboardDefaultHtml;
    }
    if (options.buttonLabel) submitButton.textContent = options.buttonLabel;
  }

  setDashboardInlineMessage(form, state, options.message || '');
  return modal;
}

function markDashboardModalDirty(modalOrId) {
  const modal = resolveDashboardModal(modalOrId);
  const form = getDashboardModalForm(modal);
  if (!modal || !form || !DASHBOARD_DIRTY_FORM_IDS.has(form.id)) return;
  if (form.dataset.operationState === 'saving' || form.dataset.operationState === 'saved') return;
  modal.dataset.dirty = 'true';
  form.dataset.dirty = 'true';
}

function markDashboardModalClean(modalOrId) {
  const modal = resolveDashboardModal(modalOrId);
  const form = getDashboardModalForm(modal);
  if (!modal) return;
  modal.dataset.dirty = 'false';
  if (form) form.dataset.dirty = 'false';
}

function handleDashboardModalDirtyEvent(event) {
  const form = event.target?.closest?.('form');
  if (!form || !DASHBOARD_DIRTY_FORM_IDS.has(form.id)) return;
  clearDashboardFieldError(event.target);
  markDashboardModalDirty(form);
}

function confirmDashboardModalDiscard(modal) {
  if (dashboardDiscardPromptOpen) return false;
  const appConfirm = window.AppConfirm?.confirmSync || window.confirmActionSync;
  dashboardDiscardPromptOpen = true;
  try {
    if (typeof appConfirm === 'function') {
      return Boolean(appConfirm({
        title: '¿Descartar cambios?',
        message: 'Tienes cambios sin guardar. Si cierras ahora, se perderán.',
        confirmLabel: 'Descartar cambios',
        cancelLabel: 'Seguir editando',
        returnFocus: modal
      }));
    }
    return window.confirm('Tienes cambios sin guardar. ¿Quieres descartarlos y cerrar?');
  } finally {
    dashboardDiscardPromptOpen = false;
  }
}

function cleanupDashboardModal(modal) {
  const form = getDashboardModalForm(modal);
  if (modal.id === 'product-modal') {
    form?.reset();
    document.getElementById('image-preview')?.replaceChildren();
    const variantsPanel = document.getElementById('variants-panel');
    const variantGroups = document.getElementById('variant-groups-container');
    if (variantsPanel) variantsPanel.style.display = 'none';
    if (variantGroups) variantGroups.replaceChildren();
    currentEditingProductId = null;
  } else if (modal.id === 'category-modal') {
    form?.reset();
    currentEditingCategoryId = null;
  } else if (modal.id === 'business-creation-modal') {
    form?.reset();
  } else if (modal.id === 'create-order-modal') {
    form?.reset();
    window.currentOrderItems = [];
    window.updateOrderItemsList?.();
    window.updateOrderTotal?.();
  } else if (modal.id === 'add-order-item-modal' || modal.id === 'coupon-modal' || modal.id === 'edit-order-modal') {
    form?.reset();
  }
  clearDashboardFieldErrors(form);
  if (form) {
    delete form.dataset.operationKey;
    delete form.dataset.pendingUploadedImageUrl;
    delete form.dataset.pendingImageFingerprint;
    delete form.dataset.pendingOrderNumber;
  }
  delete modal.dataset.operationKey;
  if (DASHBOARD_OPERATION_MODAL_IDS.has(modal.id)) {
    setDashboardModalOperationState(modal, 'idle');
  }
  markDashboardModalClean(modal);
}

function requestCloseDashboardModal(modalOrId, options = {}) {
  const modal = resolveDashboardModal(modalOrId);
  if (!modal || !isDashboardModalOpen(modal)) return true;
  if (!options.force && modal.__dashboardCloseRequestPending) return false;
  if (!options.force) {
    modal.__dashboardCloseRequestPending = true;
    const releaseCloseRequest = () => { modal.__dashboardCloseRequestPending = false; };
    if (typeof window.queueMicrotask === 'function') window.queueMicrotask(releaseCloseRequest);
    else window.setTimeout(releaseCloseRequest, 0);
  }
  const activeModal = window.getActiveModal?.();
  if (!options.force && activeModal && activeModal !== modal) return false;
  if (!options.force && modal.dataset.operationState === 'saving') {
    setDashboardInlineMessage(getDashboardModalForm(modal), 'saving', 'Espera a que termine el guardado.');
    return false;
  }
  if (!options.force && modal.dataset.dirty === 'true' && !confirmDashboardModalDiscard(modal)) {
    return false;
  }

  if (typeof window.closeModal === 'function') {
    window.closeModal(modal);
  } else {
    modal.classList.add('hidden');
    modal.classList.remove('show');
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
    modal.setAttribute('inert', '');
  }
  cleanupDashboardModal(modal);
  return true;
}

function isDashboardOwnedModal(modal) {
  return Boolean(modal) &&
    !AUTH_OWNED_MODAL_IDS.has(modal.id) &&
    modal.id !== 'ai-assistant-modal' &&
    !modal.classList.contains('ai-modal') &&
    !modal.hasAttribute('data-ai-modal') &&
    !modal.hasAttribute('data-open');
}

function handleDashboardModalClick(event) {
  const closeControl = event.target?.closest?.('[data-modal-close], .close-modal');
  if (closeControl) {
    const modal = closeControl.closest('.modal');
    if (isDashboardOwnedModal(modal)) {
      event.preventDefault();
      requestCloseDashboardModal(modal, { reason: 'control' });
    }
    return;
  }

  const modal = event.target?.matches?.('.modal') ? event.target : null;
  if (isDashboardOwnedModal(modal)) {
    requestCloseDashboardModal(modal, { reason: 'backdrop' });
  }
}

window.requestCloseDashboardModal = requestCloseDashboardModal;
window.markDashboardModalDirty = markDashboardModalDirty;
window.markDashboardModalClean = markDashboardModalClean;
window.setDashboardModalOperationState = setDashboardModalOperationState;
window.prepareDashboardModalOperation = prepareDashboardModalOperation;
window.getDashboardModalOperationKey = getDashboardModalOperationKey;
window.setDashboardFieldError = setDashboardFieldError;
window.clearDashboardFieldErrors = clearDashboardFieldErrors;

// showNotification — provided by toast.js (loaded via <script defer>)

// Logout function
async function logout() {
  try {
    // Clean up real-time listeners
    cleanupRealTimeListeners();

    // Detach auth observer so the null-user callback doesn't race with the redirect
    if (authUnsubscribe) {
      try { authUnsubscribe(); } catch (_) { /* noop */ }
      authUnsubscribe = null;
    }

    // Clear local data
    products = [];
    categories = [];
    orders = [];
    allBusinesses = [];
    currentStore = null;
    currentUser = null;
    syncDashboardGlobals();
    currentEditingProductId = null;
    currentEditingCategoryId = null;

    // Sign out from Firebase
    await firebase.auth().signOut();
    showNotification('Sesión cerrada exitosamente.', 'success');

    // Redirect through the cross-origin logout relay: the marketing origin
    // still holds a live session that must be cleared, or its auth observer
    // would mint a fresh ticket and sign the merchant straight back in.
    setTimeout(() => {
      window.location.href = window.MiniTiendAIAppRouting?.marketingSignoutUrl?.()
        || window.MiniTiendAIAppRouting?.marketingHomeUrl?.()
        || '/index.html';
    }, 1000);
  } catch (error) {
    console.error('Error during logout:', error);
    showNotification('Error al cerrar sesión.', 'error');
  }
}

// Helper functions for editing
function getCurrentEditingCategoryId() {
  return currentEditingCategoryId;
}

// editCategory, deleteCategory — moved to dashboard-categories.js

// updateStoreUrl, showPaymentAccessModal, showDomainPurchaseModal, contactExpert — moved to dashboard-deploy.js

// DEAD CODE REMOVED: checkSubscriptionStatus() — PayPal infrastructure purged (free model)
// DEAD CODE REMOVED: window.debugStoreData() — ship-only console helper, zero callers

// DEAD CODE REMOVED: closeFloatingUpgrade(), showFloatingUpgradeCTA(),
// trackUserActivity(), initializeFloatingCTA() — platform is now 100% free
// No upgrade CTAs needed.
function closeFloatingUpgrade() {
  // No-op stub in case HTML still references it
  const floatingCta = document.getElementById('floating-upgrade-cta');
  if (floatingCta) floatingCta.style.display = 'none';
}

// Animation utilities + showLoadingButton + showSuccessButton — provided by utils.js

// Update guidance steps
function updateGuidanceSteps() {
  // BUG-024 FIX: Add null checks — these elements only exist in categories section
  const categoriesStep = document.getElementById('step-categories');
  const productsStep = document.getElementById('step-products');
  const deployStep = document.getElementById('step-deploy');

  if (categories.length > 0 && categoriesStep) {
    categoriesStep.classList.add('completed');
    categoriesStep.innerHTML = '<i class="fas fa-check"></i><span>1. Categorías creadas</span>';
  }

  if (products.length > 0 && productsStep) {
    productsStep.classList.add('completed');
    productsStep.innerHTML = '<i class="fas fa-check"></i><span>2. Productos agregados</span>';
  }

  // Hide guidance when both steps are completed
  if (categories.length > 0 && products.length > 0) {
    const guidance = document.getElementById('creation-guidance');
    if (guidance) {
      guidance.style.display = 'none';
    }
  }
}

// Realtime listener functions — moved to dashboard-realtime.js

// loadCategoriesManually — moved to dashboard-categories.js


// AI embed functions — moved to dashboard-ai-embed.js

// Show import modal - wrapper for import.js function
function showImportModal() {
  if (!window.DashboardFeatures?.invoke) {
    showNotification('Error: Función de importación no disponible. Por favor recarga la página.', 'error');
    return;
  }

  window.DashboardFeatures.invoke('import', 'openImportModal').catch((error) => {
    console.error('Could not load the import feature:', error);
    showNotification('No pudimos cargar la importación. Intenta de nuevo.', 'error');
  });
}

// showProductModal, editProduct, deleteProduct — exported by dashboard-products.js
// deployStore, showDomainPurchaseModal, showPaymentAccessModal, contactExpert — exported by dashboard-deploy.js
// copyStoreUrl — exported by dashboard-qr.js
window.showImportModal = showImportModal;
window.closeFloatingUpgrade = closeFloatingUpgrade;

// Open WhatsApp chat with prefilled message — used by inline upsell/inquiry CTAs
// kind: 'sales' | 'support' | 'general' (defaults to 'sales')
function openWhatsApp(kind, message) {
  const e164 = (window.MT_WHATSAPP && window.MT_WHATSAPP.e164) || '14242345402';
  const fallback = kind === 'support'
    ? 'Hola, necesito ayuda con mi tienda en MiniTienda AI.'
    : 'Hola, me interesa MiniTienda AI.';
  const text = (message && String(message).trim()) || fallback;
  const url = 'https://wa.me/' + e164 + '?text=' + encodeURIComponent(text);
  // Same funnel name as storefront widget clicks so WhatsApp intent is not
  // split across two event names in reports.
  try {
    window.trackLandingEvent?.('whatsapp_widget_click', {
      kind: 'whatsapp', channel: kind || 'general', placement: 'dashboard', source: 'dashboard_upsell'
    });
  } catch (_) { /* analytics optional */ }
  window.open(url, '_blank', 'noopener,noreferrer');
}
window.openWhatsApp = openWhatsApp;

// Dashboard CTA telemetry: every button and link becomes visible in GA4 after
// its first click. Events are consent-gated by trackLandingEvent; names prefer
// an explicit data-cta-name, then the element id, then the visible label.
document.addEventListener('click', (event) => {
  const control = event.target?.closest?.('button, [role="button"], a');
  if (!control) return;
  const activeSection = document.querySelector('.content-section.active');
  window.trackLandingEvent?.('dashboard_cta_click', {
    cta_name: control.dataset.ctaName || control.id || (control.textContent || '').trim().slice(0, 40),
    placement: control.dataset.placement || (activeSection ? (activeSection.id || '').replace('-section', '') : 'dashboard')
  });
});
// dismissTutorialPermanently — already global from dashboard-tutorial.js


// Verify all buttons have handlers (BUG-014: Fixed to use bubbling phase + guard flag)
function verifyAllButtons() {
  const buttonsToCheck = [
    { id: 'create-order-btn', func: 'showCreateOrderModal', name: 'Create Order' },
    { id: 'add-product-btn', func: 'showProductModal', name: 'Add Product' },
    { id: 'add-category-btn', func: 'showCategoryModal', name: 'Add Category' },
    { id: 'deploy-btn', func: 'deployStore', name: 'Deploy Store' },
    { id: 'copy-url-btn', func: 'copyStoreUrl', name: 'Copy URL' },
    { id: 'tutorial-btn', func: 'showTutorial', name: 'Tutorial' },
    { id: 'refresh-orders-btn', func: 'loadOrders', name: 'Refresh Orders' },
    // BUG-017: Export orders needs arguments, handled specially below
    { id: 'open-import-btn', func: 'ImportFeature.open', name: 'Import Products' }
  ];

  buttonsToCheck.forEach(({ id, func, name }) => {
    const btn = document.getElementById(id);
    if (btn && func && !btn.hasAttribute('data-fallback-added')) {
      btn.setAttribute('data-fallback-added', 'true');
      if (!btn.hasAttribute('onclick') && !btn.onclick) {
        btn.addEventListener('click', (e) => {
          if (!e.defaultPrevented) {
            if (func.includes('.')) {
              const parts = func.split('.');
              if (window[parts[0]] && typeof window[parts[0]][parts[1]] === 'function') {
                window[parts[0]][parts[1]]();
              }
            } else {
              if (typeof window[func] === 'function') {
                window[func]();
              }
            }
          }
        });
      }
    }
  });

  // The orders export button is wired through data-action delegation
  // (exportOrdersDashboard below); the old #export-orders-btn listener
  // targeted an id that never existed in the markup (BUG-017 residue).
}

// Export functions globally
window.verifyAllButtons = verifyAllButtons;

// data-action handlers (ui-audit 2026-10-17 Phase 1)
window.exportOrdersDashboard = function exportOrdersDashboard() {
  if (typeof exportOrdersToExcel === 'function') {
    exportOrdersToExcel(orders, currentStore?.name || 'Tienda');
  }
};
window.pickImportFile = function pickImportFile() {
  const input = document.getElementById('import-file-input');
  if (input) input.click();
};



// Initialize dashboard when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  function startDashboard() {
    initializeDashboard();
  }

  if (typeof firebase !== 'undefined' && firebase.apps && firebase.apps.length > 0) {
    startDashboard();
  } else if (typeof firebase !== 'undefined') {
    window.addEventListener('firebase-ready', startDashboard);
  } else {
    window.addEventListener('firebase-ready', startDashboard);
    setTimeout(() => {
      if (typeof firebase === 'undefined') {
        console.error('Firebase still not loaded after timeout');
        showNotification('Error: Firebase no está disponible. Por favor recarga la página.', 'error');
      }
    }, 5000);
  }
});

// DEAD CODE REMOVED (perf audit 2026-10-18): window.refreshDashboardData,
// window.manualLogout, window.testLogoutButton (called a DevTools-only
// getEventListeners global), window.testDashboard — ship-only debug helpers
// with zero callers. window.testTelegramNotification stays: the Settings
// "send test notification" button uses it.

// BUG-003/BUG-021: Duplicate visibilitychange and empty beforeunload removed by audit
// The visibilitychange handler inside setupPageVisibilityOptimization() is the canonical version.




// ============================================
// TELEGRAM NOTIFICATION TEST
// ============================================

async function testTelegramNotification() {
  const chatId = document.getElementById('store-telegram-chat-id')?.value?.trim();
  const targetStore = currentStore;
  const targetStoreId = targetStore?.id || '';

  if (!targetStoreId) {
    showNotification('Selecciona una tienda antes de probar Telegram.', 'error');
    return;
  }
  if (!chatId) {
    showNotification('Ingresa el Chat ID de Telegram primero.', 'error');
    return;
  }

  const btn = document.getElementById('test-telegram-btn');
  const originalText = btn?.innerHTML;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
  }

  try {
    // Bind the chat server-side (audit A3): /api/telegram-bind validates the
    // chat against the bot and is the only writer of stores.telegramChatId —
    // the browser can no longer persist arbitrary chat IDs directly.
    const bind = await window.StoreApi.authenticatedRequest('/api/telegram-bind', {
      body: {
        storeId: targetStoreId,
        chatId: chatId
      }
    });
    if (bind.status !== 'bound') {
      throw new Error(bind.message || 'No se pudo validar el Chat ID con Telegram.');
    }
    targetStore.telegramChatId = chatId;
    if (currentStore?.id === targetStoreId) syncDashboardGlobals();

    const result = await window.StoreApi.authenticatedRequest('/api/telegram-notify', {
      body: {
        storeId: targetStoreId,
        type: 'test',
        data: {
          storeName: targetStore.name || 'Mi Tienda'
        }
      }
    });

    if (result.status === 'success') {
      showNotification('¡Notificación de prueba enviada! Revisa tu Telegram.', 'success');
      if (btn) {
        btn.innerHTML = '<i class="fas fa-check"></i> ¡Enviado!';
        setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 3000);
      }
    } else if (result.status === 'skipped') {
      showNotification('El servicio de Telegram aún no está configurado en el servidor. Tu Chat ID quedó guardado.', 'warning');
      if (btn) { btn.innerHTML = originalText; btn.disabled = false; }
    } else {
      showNotification(`Error de Telegram: ${result.message || 'Error desconocido'}`, 'error');
      if (btn) { btn.innerHTML = originalText; btn.disabled = false; }
    }
  } catch (error) {
    console.error('Telegram test error:', error);
    showNotification(error.message || 'Error al enviar la notificación de prueba. Verifica tu Chat ID.', 'error');
    if (btn) { btn.innerHTML = originalText; btn.disabled = false; }
  }
}

window.testTelegramNotification = testTelegramNotification;

// ============================================
// COUPON MANAGEMENT (CRUD)
// ============================================

let coupons = [];

// Load coupons from Firestore subcollection
async function loadCoupons() {
  if (!currentStore) return;
  try {
    const snapshot = await firebase.firestore()
      .collection('stores')
      .doc(currentStore.id)
      .collection('coupons')
      .orderBy('createdAt', 'desc')
      // Newest 50; checkout validation is server-side by coupon code, so
      // older coupons stay redeemable even when not listed here.
      .limit(50)
      .get();

    coupons = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    renderCoupons();
  } catch (error) {
    console.error('Error loading coupons:', error);
    showNotification('Error al cargar cupones.', 'error');
  }
}

// Render coupons list in the dashboard
function renderCoupons() {
  const container = document.getElementById('coupons-list');
  if (!container) return;

  if (coupons.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 30px; color: var(--text-secondary);">
        <i class="fas fa-ticket-alt" style="font-size: 2.5rem; margin-bottom: 12px; opacity: 0.3;"></i>
        <p style="margin: 0;">No hay cupones creados aún.</p>
        <p style="margin: 4px 0 0; font-size: 0.85rem;">Crea tu primer cupón de descuento.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = coupons.map(coupon => {
    const discountLabel = coupon.discountType === 'percentage'
      ? `${coupon.discountValue}%`
      : `$${Number(coupon.discountValue).toFixed(2)}`;

    const statusText = coupon.active ? 'Activo' : 'Inactivo';

    let expiryText = '';
    if (coupon.expiresAt) {
      const expiryDate = coupon.expiresAt.toDate ? coupon.expiresAt.toDate() : new Date(coupon.expiresAt);
      const now = new Date();
      if (expiryDate < now) {
        expiryText = '<span style="color: #ef4444; font-size: 0.8rem;"><i class="fas fa-clock"></i> Expirado</span>';
      } else {
        expiryText = '<span style="font-size: 0.8rem; color: var(--text-secondary);"><i class="fas fa-clock"></i> Expira: ' + expiryDate.toLocaleDateString('es-MX') + '</span>';
      }
    }

    const usesText = coupon.maxUses
      ? `${coupon.usedCount || 0} / ${coupon.maxUses} usos`
      : `${coupon.usedCount || 0} usos`;

    const minOrderText = coupon.minOrderAmount
      ? `Min: $${Number(coupon.minOrderAmount).toFixed(2)}`
      : '';

    return `
      <div class="coupon-card" style="
        background: var(--bg-card, #fff);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: 12px;
        padding: 16px;
        margin-bottom: 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        flex-wrap: wrap;
      ">
        <div style="flex: 1; min-width: 200px;">
          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 6px;">
            <code style="
              background: var(--primary-color, #ff3131);
              color: #fff;
              padding: 4px 12px;
              border-radius: 6px;
              font-size: 0.95rem;
              font-weight: 600;
              letter-spacing: 1px;
            ">${escapeHtml(coupon.code)}</code>
            <span style="
              padding: 2px 10px;
              border-radius: 20px;
              font-size: 0.75rem;
              font-weight: 600;
              ${coupon.active
                ? 'background: #dcfce7; color: #16a34a;'
                : 'background: #fee2e2; color: #dc2626;'}
            ">${statusText}</span>
          </div>
          <div style="display: flex; align-items: center; gap: 16px; flex-wrap: wrap; font-size: 0.85rem; color: var(--text-secondary);">
            <span><i class="fas fa-tag"></i> ${discountLabel} descuento</span>
            ${minOrderText ? '<span><i class="fas fa-shopping-cart"></i> ' + minOrderText + '</span>' : ''}
            <span><i class="fas fa-chart-bar"></i> ${usesText}</span>
            ${expiryText}
          </div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button class="btn btn-outline btn-small" data-action="editCouponById" data-arg1="${coupon.id}" title="Editar">
            <i class="fas fa-edit"></i>
          </button>
          <button class="btn btn-outline btn-small" data-action="deleteCouponById" data-arg1="${coupon.id}" title="Eliminar" style="color: #ef4444; border-color: #ef4444;">
            <i class="fas fa-trash"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');
}

// Save coupon to Firestore subcollection
async function saveCoupon(couponData) {
  if (!currentStore) {
    showNotification('Selecciona un negocio primero.', 'error');
    return false;
  }

  try {
    const couponsRef = firebase.firestore()
      .collection('stores')
      .doc(currentStore.id)
      .collection('coupons');

    if (couponData.id) {
      // Update existing coupon
      const { id, ...updateData } = couponData;
      updateData.updatedAt = new Date();
      await couponsRef.doc(id).update(updateData);
      showNotification('Cupón actualizado exitosamente.', 'success');
    } else {
      // Create new coupon
      couponData.usedCount = 0;
      couponData.createdAt = new Date();
      couponData.updatedAt = new Date();
      await couponsRef.add(couponData);
      showNotification('Cupón creado exitosamente.', 'success');
    }

    await loadCoupons();
    return true;
  } catch (error) {
    console.error('Error saving coupon:', error);
    showNotification('Error al guardar el cupón.', 'error');
    return false;
  }
}

// Delete coupon from Firestore
async function deleteCoupon(couponId) {
  if (!currentStore) return;

  try {
    await firebase.firestore()
      .collection('stores')
      .doc(currentStore.id)
      .collection('coupons')
      .doc(couponId)
      .delete();

    showNotification('Cupón eliminado.', 'success');
    await loadCoupons();
  } catch (error) {
    console.error('Error deleting coupon:', error);
    showNotification('Error al eliminar el cupón.', 'error');
  }
}

// Show coupon modal (new or edit)
function showCouponModal(coupon) {
  const modal = document.getElementById('coupon-modal');
  const titleText = document.getElementById('coupon-modal-title-text');
  const form = document.getElementById('coupon-form');
  const editingId = document.getElementById('coupon-editing-id');

  if (!modal || !form) return;

  form.reset();
  document.getElementById('coupon-active').checked = true;
  editingId.value = '';

  if (coupon) {
    titleText.textContent = 'Editar Cupón';
    editingId.value = coupon.id;
    document.getElementById('coupon-code').value = coupon.code || '';
    document.getElementById('coupon-discount-type').value = coupon.discountType || 'percentage';
    document.getElementById('coupon-discount-value').value = coupon.discountValue || '';
    document.getElementById('coupon-min-order').value = coupon.minOrderAmount || '';
    document.getElementById('coupon-max-uses').value = coupon.maxUses || '';
    document.getElementById('coupon-active').checked = coupon.active !== false;

    if (coupon.expiresAt) {
      const d = coupon.expiresAt.toDate ? coupon.expiresAt.toDate() : new Date(coupon.expiresAt);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      document.getElementById('coupon-expiry').value = `${yyyy}-${mm}-${dd}`;
    }

    updateCouponValueHint();
  } else {
    titleText.textContent = 'Nuevo Cupón';
  }

  // Hint toggle for discount type
  const discountTypeSelect = document.getElementById('coupon-discount-type');
  discountTypeSelect.removeEventListener('change', updateCouponValueHint);
  discountTypeSelect.addEventListener('change', updateCouponValueHint);

  markDashboardModalClean(modal);
  window.openModal(modal, {
    initialFocus: '#coupon-code',
    onEscape: closeCouponModal
  });
}

function updateCouponValueHint() {
  const hint = document.getElementById('coupon-value-hint');
  const type = document.getElementById('coupon-discount-type').value;
  if (hint) {
    hint.textContent = type === 'percentage'
      ? 'Porcentaje de descuento (1-100)'
      : 'Monto fijo de descuento en pesos';
  }
}

function closeCouponModal(options = {}) {
  const modal = document.getElementById('coupon-modal');
  if (!modal) return;
  requestCloseDashboardModal(modal, { force: options.force === true, reason: 'coupon-close' });
}

// Handle coupon form submission
async function handleCouponFormSubmit(e) {
  e.preventDefault();

  const modal = document.getElementById('coupon-modal');
  if (modal?.dataset.operationState === 'saving' || modal?.dataset.operationState === 'saved') return;

  const code = document.getElementById('coupon-code').value.trim().toUpperCase();
  const discountType = document.getElementById('coupon-discount-type').value;
  const discountValue = parseFloat(document.getElementById('coupon-discount-value').value);
  const minOrder = document.getElementById('coupon-min-order').value;
  const expiry = document.getElementById('coupon-expiry').value;
  const maxUses = document.getElementById('coupon-max-uses').value;
  const active = document.getElementById('coupon-active').checked;
  const editingId = document.getElementById('coupon-editing-id').value;

  // The server looks coupons up by code after trim().toUpperCase().slice(0,30):
  // a code outside ^[A-Z0-9]{2,30}$ is impossible to redeem at checkout.
  if (!/^[A-Z0-9]{2,30}$/.test(code)) {
    showNotification('El código del cupón debe tener entre 2 y 30 caracteres (solo letras mayúsculas y números).', 'error');
    return;
  }

  if (!discountValue || discountValue <= 0) {
    showNotification('El valor del descuento debe ser mayor a 0.', 'error');
    return;
  }

  if (discountType === 'percentage' && discountValue > 100) {
    showNotification('El porcentaje de descuento no puede ser mayor a 100%.', 'error');
    return;
  }

  // Fail-closed numeric caps: a NaN maxUses/minOrderAmount stored here would
  // silently disable the server-side cap (the check never applies).
  let minOrderAmount = null;
  if (minOrder) {
    const parsedMinOrder = parseFloat(minOrder);
    if (!Number.isFinite(parsedMinOrder) || parsedMinOrder < 0) {
      showNotification('El monto mínimo del pedido debe ser un número válido mayor o igual a 0.', 'error');
      return;
    }
    minOrderAmount = parsedMinOrder;
  }

  let maxUsesValue = null;
  if (maxUses) {
    const parsedMaxUses = parseInt(maxUses, 10);
    if (!/^\d+$/.test(maxUses.trim()) || !Number.isInteger(parsedMaxUses)) {
      showNotification('El límite de usos debe ser un número entero mayor o igual a 0.', 'error');
      return;
    }
    maxUsesValue = parsedMaxUses;
  }

  const couponData = {
    code,
    discountType,
    discountValue,
    minOrderAmount,
    expiresAt: expiry ? new Date(expiry + 'T23:59:59') : null,
    maxUses: maxUsesValue,
    active
  };

  if (editingId) {
    couponData.id = editingId;
  }

  const submitBtn = document.getElementById('coupon-submit-btn');
  const originalText = submitBtn.innerHTML;
  setDashboardModalOperationState(modal, 'saving');
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...';

  try {
    const saved = await saveCoupon(couponData);
    setDashboardModalOperationState(modal, saved ? 'saved' : 'failed');
    if (saved) closeCouponModal({ force: true });
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = originalText;
  }
}

// Edit coupon by ID
function editCouponById(couponId) {
  const coupon = coupons.find(c => c.id === couponId);
  if (coupon) {
    showCouponModal(coupon);
  }
}

// Delete coupon by ID with confirmation
function deleteCouponById(couponId) {
  const coupon = coupons.find(c => c.id === couponId);
  const name = coupon ? coupon.code : couponId;
  if (confirm('¿Estás seguro de que deseas eliminar el cupón "' + name + '"?')) {
    deleteCoupon(couponId);
  }
}

// W5 (premium): ask the server for an AI coupon suggestion, show it as an
// editable preview and — only on the merchant's click — fill the existing
// form. Saving still goes through handleCouponFormSubmit, exactly like a
// manually typed coupon; the AI never saves anything by itself.
async function couponAiSuggest() {
  const store = typeof currentStore === 'object' ? currentStore : window.currentStore;
  if (!store?.id) {
    showNotification('Selecciona un negocio para generar cupones.', 'warning');
    return;
  }
  const button = document.getElementById('coupon-ai-btn');
  const preview = document.getElementById('coupon-ai-preview');
  if (button) button.disabled = true;
  if (preview) {
    preview.hidden = false;
    preview.textContent = 'Generando sugerencia…';
  }
  try {
    const result = await window.StoreApi.authenticatedRequest('/api/ai-coupon', {
      body: { storeId: store.id }
    });
    const suggestion = result?.suggestion;
    if (!suggestion?.code) throw new Error('invalid_suggestion');
    const label = suggestion.discountType === 'fixed'
      ? `$${Number(suggestion.discountValue).toFixed(2)} MXN`
      : `${Number(suggestion.discountValue)}%`;
    if (preview) {
      preview.innerHTML = '';
      const line = document.createElement('p');
      line.innerHTML = `<strong>${suggestion.code}</strong> — ${label}` +
        (suggestion.minOrder ? ` · pedido mínimo $${Number(suggestion.minOrder).toFixed(2)}` : '') +
        (suggestion.maxUses ? ` · máx. ${suggestion.maxUses} usos` : '');
      const motive = document.createElement('p');
      motive.className = 'coupon-ai-motive';
      motive.textContent = suggestion.motive || '';
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'btn btn-primary btn-small';
      apply.textContent = 'Usar esta sugerencia';
      apply.addEventListener('click', () => {
        document.getElementById('coupon-code').value = suggestion.code;
        document.getElementById('coupon-discount-type').value = suggestion.discountType;
        document.getElementById('coupon-discount-value').value = suggestion.discountValue;
        document.getElementById('coupon-min-order').value = suggestion.minOrder || '';
        document.getElementById('coupon-max-uses').value = suggestion.maxUses || '';
        document.getElementById('coupon-expiry').value = '';
        if (typeof updateCouponValueHint === 'function') updateCouponValueHint();
        if (preview) preview.hidden = true;
        document.getElementById('coupon-code')?.focus();
      });
      preview.append(line, motive, apply);
    }
    window.MiniTiendGrowth?.record('coupon_ai_suggestion_accepted_view', { store_id: store.id });
  } catch (error) {
    if (preview) preview.textContent = error?.code === 'premium_required'
      ? 'Generar cupones con IA es parte de MiniTiendAI Premium.'
      : (error?.message || 'No se pudo generar la sugerencia. Inténtalo de nuevo.');
    window.MiniTiendGrowth?.record('coupon_ai_suggestion_failed', {
      store_id: store?.id || '', code: String(error?.code || 'unknown').slice(0, 60)
    });
  } finally {
    if (button) button.disabled = false;
  }
}

// Export coupon functions globally
window.showCouponModal = showCouponModal;
window.closeCouponModal = closeCouponModal;
window.handleCouponFormSubmit = handleCouponFormSubmit;
window.editCouponById = editCouponById;
window.deleteCouponById = deleteCouponById;
window.loadCoupons = loadCoupons;
window.couponAiSuggest = couponAiSuggest;
