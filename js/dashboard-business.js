// Dashboard Business Management Module — extracted from dashboard.js
// Manages business CRUD, multi-business switching, templates, and store creation
// Depends on globals: allBusinesses, currentStore, currentUser, products, categories (from dashboard.js)
// Depends on functions: showNotification, closeAllModals, showLoadingButton, updateDashboardStats,
//   updateStoreUrl, setupRealTimeListeners, renderProducts, renderCategories, populateCategorySelect,
//   loadOrders, canCreateStore (from auth.js)

// ============================================
// Store / Business — Block 1
// ============================================

function normalizeDashboardStoreDesign(store, context = {}) {
  if (window.StoreDesign && store) {
    return window.StoreDesign.applyStoreDesignFields(store, context);
  }
  return store;
}

const CREATION_METHOD_CONFIG = Object.freeze({
  ai: {
    cta: 'Continuar con IA',
    loading: 'Abriendo IA...',
    nameRequired: false,
    nameHelper: 'Opcional: la IA puede proponerlo si describes la tienda.',
    descriptionLabel: 'Descripción o idea para IA',
    descriptionHelper: 'Describe productos, estilo, ciudad o cliente ideal para generar una tienda completa.',
    descriptionPlaceholder: 'Ej. Boutique de ropa casual para mujeres jóvenes en Guadalajara',
    focusSelector: '#business-description'
  },
  template: {
    cta: 'Crear desde plantilla',
    loading: 'Creando desde plantilla...',
    nameRequired: true,
    nameHelper: 'Necesario para nombrar la tienda que se creará con la plantilla.',
    descriptionLabel: 'Descripción',
    descriptionHelper: 'Opcional: ajusta el texto inicial de la plantilla.',
    descriptionPlaceholder: 'Breve descripción del negocio...',
    focusSelector: '#template-selector .template-option'
  },
  import: {
    cta: 'Crear borrador e importar',
    loading: 'Creando borrador...',
    nameRequired: true,
    nameHelper: 'Necesario para crear el borrador antes de abrir el importador.',
    descriptionLabel: 'Descripción',
    descriptionHelper: 'Opcional: podrás editarla después de importar productos.',
    descriptionPlaceholder: 'Breve descripción del negocio...',
    focusSelector: '#business-name'
  },
  manual: {
    cta: 'Crear tienda vacía',
    loading: 'Creando tienda...',
    nameRequired: true,
    nameHelper: 'Necesario para crear tu tienda vacía.',
    descriptionLabel: 'Descripción',
    descriptionHelper: 'Opcional: podrás completarla después.',
    descriptionPlaceholder: 'Breve descripción del negocio...',
    focusSelector: '#business-name'
  }
});

function getCreationMethodConfig(method) {
  const base = CREATION_METHOD_CONFIG[method] || CREATION_METHOD_CONFIG.ai;
  const locale = typeof window.resolveLocale === 'function'
    ? window.resolveLocale()
    : String(window.I18N?.currentLanguage || document.documentElement.lang || 'es').split('-')[0];
  const localized = {
    en: {
      ai: ['Continue with AI', 'Opening AI…', 'Optional: AI can suggest a name when you describe your store.', 'Store description or idea', 'Describe products, style, city or ideal customers.', 'Example: casual clothing for young women in Guadalajara'],
      template: ['Create from template', 'Creating from template…', 'Enter the name of your new store.', 'Description', 'Optional: customize the template introduction.', 'Briefly describe your business…'],
      import: ['Create draft and import', 'Creating draft…', 'Enter a name to create a draft before importing.', 'Description', 'Optional: edit this after importing products.', 'Briefly describe your business…'],
      manual: ['Create empty store', 'Creating store…', 'Enter a name for your empty store.', 'Description', 'Optional: add this later.', 'Briefly describe your business…']
    },
    pt: {
      ai: ['Continuar com IA', 'Abrindo IA…', 'Opcional: a IA pode sugerir um nome quando você descrever a loja.', 'Descrição ou ideia para a loja', 'Descreva produtos, estilo, cidade ou clientes ideais.', 'Exemplo: roupas casuais para mulheres jovens em São Paulo'],
      template: ['Criar a partir de modelo', 'Criando a partir do modelo…', 'Digite o nome da sua nova loja.', 'Descrição', 'Opcional: personalize a apresentação do modelo.', 'Descreva brevemente seu negócio…'],
      import: ['Criar rascunho e importar', 'Criando rascunho…', 'Digite um nome para criar o rascunho antes de importar.', 'Descrição', 'Opcional: edite depois de importar os produtos.', 'Descreva brevemente seu negócio…'],
      manual: ['Criar loja vazia', 'Criando loja…', 'Digite um nome para sua loja vazia.', 'Descrição', 'Opcional: adicione depois.', 'Descreva brevemente seu negócio…']
    }
  }[locale]?.[method];
  if (!localized) return base;
  const [cta, loading, nameHelper, descriptionLabel, descriptionHelper, descriptionPlaceholder] = localized;
  return { ...base, cta, loading, nameHelper, descriptionLabel, descriptionHelper, descriptionPlaceholder };
}


const DESIGN_PRESET_DESCRIPTIONS = Object.freeze({
  '': 'Automático según industria',
  essentials: 'Claro, versátil y listo para vender.',
  boutique: 'Editorial para moda, belleza y marcas visuales.',
  catalog: 'Denso y fácil de escanear para muchos productos.',
  fresh: 'Comida, menús y productos frescos primero.',
  premium: 'Espacio, calma y sensación de lujo.',
  playful: 'Energía para regalos, juguetes y creadores.',
  tech: 'Contraste nítido para gadgets y especificaciones.',
  wellness: 'Calma, confianza y ritmo suave.'
});

const LAYOUT_FAMILY_LABELS = Object.freeze({
  market: 'Market',
  editorial: 'Editorial',
  menu: 'Menu',
  catalog: 'Catálogo',
  showcase: 'Showcase',
  balanced: 'Market',
  lively: 'Menu'
});

const FALLBACK_THEME_COLORS = Object.freeze({
  red: '#ff3131',
  modern: '#3b82f6',
  dark: '#047857',
  purple: '#8b5cf6',
  orange: '#f97316',
  pink: '#ec4899',
  cyan: '#0e7490',
  yellow: '#ca8a04',
  lime: '#65a30d',
  rose: '#f43f5e',
  indigo: '#6366f1'
});

const CREATION_SUCCESS_STORAGE_KEY = 'minitiendai:creation-success';

function isStoreStudioEnabled() {
  return window.MiniTiendaFeatureFlags?.isEnabled?.('storeStudioV3') === true && Boolean(window.StoreStudio);
}

function getCreationDraft() {
  if (!window.StoreStudio) return null;
  return window.StoreStudio.read(currentUser?.uid);
}

function persistCreationDraft(overrides = {}) {
  if (!isStoreStudioEnabled()) return null;
  const form = document.getElementById('business-creation-form');
  return window.StoreStudio.captureForm(form, overrides, currentUser?.uid);
}

function clearCreationDraft() {
  window.StoreStudio?.clear?.(currentUser?.uid);
}

function storeStudioText(key, fallback) {
  const translated = window.I18N?.t?.(key);
  return translated && translated !== key ? translated : fallback;
}

function escapeDashboardText(value) {
  if (typeof escapeHtml === 'function') {
    return escapeHtml(value);
  }
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getDesignRegistry() {
  return window.StoreDesign || window.MiniTiendAIStoreDesign || null;
}

function getDashboardThemeLabel(theme) {
  const registry = getDesignRegistry();
  const normalizedTheme = registry?.normalizeTheme ? registry.normalizeTheme(theme) : theme;
  const labels = {
    red: ['Red', 'Vermelho'], modern: ['Modern blue', 'Azul moderno'], dark: ['Emerald green', 'Verde esmeralda'],
    purple: ['Purple', 'Roxo'], orange: ['Orange', 'Laranja'], pink: ['Pink', 'Rosa'], cyan: ['Cyan', 'Ciano'],
    yellow: ['Yellow', 'Amarelo'], lime: ['Lime', 'Lima'], rose: ['Dark rose', 'Rosa escuro'], indigo: ['Indigo', 'Índigo']
  };
  const fallback = registry?.THEME_LABELS?.[normalizedTheme] || normalizedTheme || 'Rojo';
  const [en, pt] = labels[normalizedTheme] || [fallback, fallback];
  return businessGrowthText(fallback, en, pt);
}

function getDashboardPresetLabel(preset) {
  if (!preset) return businessGrowthText('Automático', 'Automatic', 'Automático');
  const registry = getDesignRegistry();
  const normalizedPreset = registry?.normalizeDesignPreset ? registry.normalizeDesignPreset(preset) : preset;
  const fallback = registry?.DESIGN_PRESET_LABELS?.[normalizedPreset] || normalizedPreset || 'Esencial';
  const labels = { essentials: ['Essentials', 'Essencial'], catalog: ['Catalog', 'Catálogo'] };
  const [en, pt] = labels[normalizedPreset] || [fallback, fallback];
  return businessGrowthText(fallback, en, pt);
}

function getDashboardPresetDescription(preset) {
  const descriptions = {
    '': ['Automatic for your industry', 'Automático para seu setor'],
    essentials: ['Clear, versatile and ready to sell.', 'Claro, versátil e pronto para vender.'],
    boutique: ['Editorial for fashion, beauty and visual brands.', 'Editorial para moda, beleza e marcas visuais.'],
    catalog: ['Easy to browse, even with a large catalog.', 'Fácil de explorar, mesmo com um catálogo grande.'],
    fresh: ['Food, menus and fresh products first.', 'Comida, cardápios e produtos frescos em destaque.'],
    premium: ['Space, calm and a luxurious feel.', 'Espaço, calma e uma sensação de luxo.'],
    playful: ['Energy for gifts, toys and creators.', 'Energia para presentes, brinquedos e criadores.'],
    tech: ['Crisp contrast for gadgets and specifications.', 'Contraste nítido para gadgets e especificações.'],
    wellness: ['Calm, confidence and a gentle rhythm.', 'Calma, confiança e um ritmo suave.'],
    abarrotes: ['Visible prices and a practical grid for groceries.', 'Preços visíveis e grade prática para mercearia.']
  };
  const [en, pt] = descriptions[preset] || descriptions[''];
  return businessGrowthText(DESIGN_PRESET_DESCRIPTIONS[preset] || DESIGN_PRESET_DESCRIPTIONS[''], en, pt);
}

function getBusinessCreationSubmitButton() {
  return document.getElementById('business-creation-submit') ||
    document.querySelector('button[form="business-creation-form"][type="submit"]') ||
    document.querySelector('#business-creation-form button[type="submit"]');
}

function getSelectedCreationMethod() {
  return document.querySelector('input[name="creation-method"]:checked')?.value || 'ai';
}

function getSelectedTemplateId() {
  return document.querySelector('.template-option.selected')?.getAttribute('data-template-id') || '';
}

function updateCreationSourceLocaleForMethod(method) {
  const sourceLocale = document.getElementById('business-source-locale');
  const helper = document.getElementById('business-source-helper');
  if (!sourceLocale) return;
  sourceLocale.disabled = false;
  sourceLocale.removeAttribute('aria-disabled');
  delete sourceLocale.dataset.templateLocaleLocked;
  if (helper) {
    delete helper.dataset.i18n;
    helper.textContent = method === 'template'
      ? businessGrowthText('La plantilla se creará en el idioma seleccionado.', 'The template will use the selected language.', 'O modelo será criado no idioma selecionado.')
      : businessGrowthText('Solo publicaremos este idioma hasta que revises traducciones reales.', 'Only this language is published until you review real translations.', 'Somente este idioma será publicado até você revisar traduções reais.');
  }
  persistCreationDraft({ sourceLocale: sourceLocale.value });
}

function updateChoiceCardState(selector) {
  document.querySelectorAll(selector).forEach(option => {
    const radio = option.querySelector('input[type="radio"]');
    const isSelected = Boolean(radio?.checked);
    option.classList.toggle('selected', isSelected);
  });
}

function updateBusinessTypeUI(type) {
  document.querySelectorAll('input[name="business-type"]').forEach(radio => {
    radio.checked = radio.value === type;
  });
  updateChoiceCardState('.business-type-option');
}

function updateTemplateSummary(template) {
  const summary = document.getElementById('selected-template-summary');
  if (!summary) return;

  if (!template) {
    summary.hidden = true;
    summary.innerHTML = '';
    return;
  }

  summary.hidden = false;
  summary.innerHTML = `
    <div class="template-selected-summary-icon"><i class="fas fa-check"></i></div>
    <div>
      <strong>${escapeDashboardText(template.name)}</strong>
      <span>${template.categories.length} ${businessGrowthText('categorías', 'categories', 'categorias')} · ${template.products.length} ${businessGrowthText('productos', 'products', 'produtos')} · ${escapeDashboardText(getDashboardThemeLabel(template.theme))} · ${escapeDashboardText(getDashboardPresetLabel(template.designPreset))}</span>
    </div>
  `;
}

function resetTemplateSelection() {
  document.querySelectorAll('.template-option.selected').forEach(option => {
    option.classList.remove('selected');
    option.setAttribute('aria-selected', 'false');
  });
  const useTemplateCheckbox = document.getElementById('use-template');
  if (useTemplateCheckbox) {
    useTemplateCheckbox.checked = false;
  }
  updateTemplateSummary(null);
  updateBusinessCreationSubmitState();
}

function selectTemplateOption(option) {
  if (!option) return;

  const templateSelector = document.getElementById('template-selector');
  if (templateSelector) {
    templateSelector.querySelectorAll('.template-option').forEach(templateOption => {
      templateOption.classList.remove('selected');
      templateOption.setAttribute('aria-selected', 'false');
    });
  }

  option.classList.add('selected');
  option.setAttribute('aria-selected', 'true');

  const useTemplateCheckbox = document.getElementById('use-template');
  if (useTemplateCheckbox) {
    useTemplateCheckbox.checked = true;
  }

  const selectedTemplateId = option.getAttribute('data-template-id');
  const templateData = typeof getTemplateById !== 'undefined' ? getTemplateById(selectedTemplateId, getCreationSourceLocale()) : null;
  updateTemplateSummary(templateData);
  updateBusinessCreationSubmitState();
  persistCreationDraft({ templateId: selectedTemplateId });
  updateStoreStudioReview();
  refreshStoreStudioPreviewFixture();
  sendStoreStudioPreview();
  window.markDashboardModalDirty?.('business-creation-modal');
}

function updateBusinessCreationSubmitState() {
  const method = getSelectedCreationMethod();
  const config = getCreationMethodConfig(method);
  const submitButton = getBusinessCreationSubmitButton();
  if (!submitButton) return;

  const operationState = document.getElementById('business-creation-form')?.dataset.operationState;
  if (operationState === 'saving' || operationState === 'saved') {
    submitButton.disabled = true;
    submitButton.setAttribute('aria-disabled', 'true');
    return;
  }

  submitButton.textContent = config.cta;
  const shouldDisable = (method === 'template' && !getSelectedTemplateId()) ||
    document.getElementById('business-creation-modal')?.dataset.planAvailability === 'limit_reached';
  submitButton.disabled = shouldDisable;
  submitButton.setAttribute('aria-disabled', shouldDisable ? 'true' : 'false');
}

function updateCreationBriefPreview() {
  const card = document.getElementById('creation-ai-brief-card');
  const title = document.getElementById('creation-ai-brief-title');
  const summary = document.getElementById('creation-ai-brief-summary');
  const score = document.getElementById('creation-ai-brief-score');
  if (!card || !title || !summary || !score) return;

  const type = document.querySelector('input[name="business-type"]:checked')?.value || 'store';
  const name = document.getElementById('business-name')?.value?.trim() || '';
  const description = document.getElementById('business-description')?.value?.trim() || '';
  const phone = document.getElementById('business-phone')?.value?.trim() || '';
  const industry = document.getElementById('business-industry')?.value || '';
  const hasUsefulBrief = description.length >= 35;
  const readiness = [name, hasUsefulBrief, phone || industry].filter(Boolean).length;
  const typeLabel = type === 'menu' ? 'menú digital' : 'tienda en línea';

  title.textContent = readiness >= 2
    ? `Brief listo para ${typeLabel}`
    : `Completa el brief para ${typeLabel}`;
  summary.textContent = hasUsefulBrief
    ? description.slice(0, 150)
    : (type === 'menu'
      ? 'Incluye cocina, platillos estrella, rango de precios, zona, horarios y estilo del restaurante.'
      : 'Incluye productos principales, rango de precios, estilo visual, ciudad, entrega y cliente ideal.');
  score.textContent = `${readiness}/3`;
  card.dataset.readiness = readiness >= 2 ? 'ready' : 'draft';
}

function updateBusinessCreationFields(method) {
  const config = getCreationMethodConfig(method);
  const nameInput = document.getElementById('business-name');
  const nameMarker = document.getElementById('business-name-required-marker');
  const nameHelper = document.getElementById('business-name-helper');
  const descriptionLabel = document.getElementById('business-description-label');
  const descriptionInput = document.getElementById('business-description');
  const descriptionHelper = document.getElementById('business-description-helper');

  if (nameInput) {
    nameInput.required = config.nameRequired;
    nameInput.setAttribute('aria-required', config.nameRequired ? 'true' : 'false');
  }
  if (nameMarker) {
    nameMarker.hidden = !config.nameRequired;
  }
  if (nameHelper) {
    nameHelper.textContent = config.nameHelper;
  }
  if (descriptionLabel) {
    descriptionLabel.textContent = config.descriptionLabel;
  }
  if (descriptionInput) {
    descriptionInput.placeholder = config.descriptionPlaceholder;
  }
  if (descriptionHelper) {
    descriptionHelper.textContent = config.descriptionHelper;
  }
  updateCreationBriefPreview();
}

function focusCreationMethodTarget(method) {
  const config = getCreationMethodConfig(method);
  window.setTimeout(() => {
    const target = document.querySelector(config.focusSelector);
    if (target && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }
  }, 80);
}

function selectCreationMethod(method, { focus = false } = {}) {
  document.querySelectorAll('input[name="creation-method"]').forEach(radio => {
    radio.checked = radio.value === method;
  });
  updateChoiceCardState('.creation-method-option');
  updateCreationMethodUI(method, { focus });
  persistCreationDraft({ creationMethod: method });
  updateStoreStudioReview();
  refreshStoreStudioPreviewFixture();
  sendStoreStudioPreview();
}

function selectBusinessType(type) {
  updateBusinessTypeUI(type);
  resetTemplateSelection();
  loadTemplatesForType(type);
  updateCreationBriefPreview();
  persistCreationDraft({ storeType: type, templateId: '' });
  updateStoreStudioPlanAvailability();
  updateStoreStudioReview();
  refreshStoreStudioPreviewFixture();
  sendStoreStudioPreview();
}

function handleChoiceKeydown(event, selector, onSelect) {
  const navigationKeys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    onSelect(event.currentTarget);
    return;
  }

  if (!navigationKeys.includes(event.key)) return;

  const options = Array.from(document.querySelectorAll(selector));
  if (options.length === 0) return;

  event.preventDefault();
  const currentIndex = Math.max(options.indexOf(event.currentTarget), 0);
  let nextIndex = currentIndex;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    nextIndex = (currentIndex + 1) % options.length;
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    nextIndex = (currentIndex - 1 + options.length) % options.length;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = options.length - 1;
  }

  const nextOption = options[nextIndex];
  onSelect(nextOption);
  nextOption.focus({ preventScroll: true });
}

function setupBusinessCreationControls() {
  ['business-name', 'business-description', 'business-phone', 'business-industry', 'business-source-locale'].forEach(id => {
    const field = document.getElementById(id);
    if (field && field.dataset.briefListener !== 'true') {
      field.dataset.briefListener = 'true';
      field.addEventListener('input', updateCreationBriefPreview);
      field.addEventListener('change', updateCreationBriefPreview);
      field.addEventListener('input', () => {
        persistCreationDraft();
        updateStoreStudioReview();
      });
      field.addEventListener('change', () => {
        persistCreationDraft();
        updateStoreStudioReview();
      });
    }
  });

  document.querySelectorAll('input[name="business-type"]').forEach(radio => {
    if (radio.dataset.typeListener === 'true') return;
    radio.dataset.typeListener = 'true';
    radio.addEventListener('change', () => {
      if (radio.checked) selectBusinessType(radio.value);
    });
  });

  document.querySelectorAll('input[name="creation-method"]').forEach(radio => {
    if (radio.dataset.methodListener === 'true') return;
    radio.dataset.methodListener = 'true';
    radio.addEventListener('change', () => {
      if (radio.checked) selectCreationMethod(radio.value, { focus: true });
    });
  });
}

function renderCreationDesignControls() {
  renderThemeSwatches();
  renderDesignPresetChoices();
  setupStoreStudioDesignControls();
}

// The feature-loader installs an async facade over StoreDesignThumbnails
// before the design script loads; its createMarkup resolves later, and
// interpolating that promise printed "[object Promise]" inside every design
// choice card (intermittent: once the feature loaded, later re-renders fixed
// the text). Sync callers must treat the facade as "no thumbnails yet".
function isStoreDesignThumbnailsReady() {
  const thumbnails = window.StoreDesignThumbnails;
  return Boolean(
    thumbnails &&
    !thumbnails.__dashboardFeatureAdapter &&
    typeof thumbnails.createMarkup === 'function'
  );
}

function renderStorefrontChoiceThumbnail(options) {
  if (!isStoreDesignThumbnailsReady()) return '';
  const markup = window.StoreDesignThumbnails.createMarkup(options);
  return typeof markup === 'string' ? markup : '';
}

// Loads the design feature and re-runs `rebuild` so choice-card grids that
// rendered without previews get their real thumbnails. Safe to call from a
// render function: the rebuild only fires when the ready check passes, so
// there is no render loop.
function ensureStoreChoiceThumbnails(rebuild) {
  if (isStoreDesignThumbnailsReady()) return Promise.resolve(true);
  const feature = window.DashboardFeatures?.load?.('design');
  if (!feature || typeof feature.then !== 'function') return Promise.resolve(false);
  return feature.then(() => {
    if (!isStoreDesignThumbnailsReady()) return false;
    if (typeof rebuild === 'function') rebuild();
    return true;
  }).catch(() => false);
}

function mountStorefrontChoiceThumbnails(container) {
  // Facade mount is async but correct: it loads the feature, then forwards to
  // the real lazy queue. Prefer it pre-load; use the real module once active.
  window.StoreDesignThumbnails?.mount?.(container);
  // Keep one native keyboard target per card and make its decorative preview
  // part of the same touch target in both creation and settings.
  container?.querySelectorAll('.store-design-choice-card').forEach(card => {
    if (card.dataset.choiceBound === 'true') return;
    card.dataset.choiceBound = 'true';
    card.addEventListener('click', event => {
      if (event.target.closest('button')) return;
      card.querySelector('.design-preset-choice, .store-layout-choice')?.click();
    });
  });
}

function renderThemeSwatches() {
  const swatchGrid = document.getElementById('business-theme-swatches');
  const themeSelect = document.getElementById('business-theme');
  if (!swatchGrid || !themeSelect) return;
  Array.from(themeSelect.options || []).forEach(option => {
    option.textContent = option.value ? getDashboardThemeLabel(option.value) : getDashboardPresetDescription('');
  });

  const registry = getDesignRegistry();
  const themeIds = registry?.THEME_IDS || Object.keys(FALLBACK_THEME_COLORS);
  swatchGrid.innerHTML = themeIds.map(theme => {
    const themeVars = registry?.getThemeVars ? registry.getThemeVars(theme) : {};
    const color = themeVars?.['--primary-color'] || FALLBACK_THEME_COLORS[theme] || '#ff3131';
    return `
      <button type="button" class="theme-swatch" data-theme="${escapeDashboardText(theme)}" style="--swatch-color: ${escapeDashboardText(color)}" aria-pressed="false">
        <span class="theme-swatch-color"></span>
        <span>${escapeDashboardText(getDashboardThemeLabel(theme))}</span>
      </button>
    `;
  }).join('');

  swatchGrid.querySelectorAll('.theme-swatch').forEach(button => {
    button.addEventListener('click', () => {
      themeSelect.value = button.dataset.theme || 'red';
      updateThemeSwatchState();
      persistCreationDraft({ theme: themeSelect.value });
      updateStoreStudioReview();
      sendStoreStudioPreview();
      window.markDashboardModalDirty?.('business-creation-modal');
    });
  });

  if (!themeSelect.hasAttribute('data-swatch-listener')) {
    themeSelect.setAttribute('data-swatch-listener', 'true');
    themeSelect.addEventListener('change', () => {
      updateThemeSwatchState();
      persistCreationDraft({ theme: themeSelect.value });
      updateStoreStudioReview();
    });
  }
  updateThemeSwatchState();
}

function updateThemeSwatchState() {
  const themeSelect = document.getElementById('business-theme');
  if (!themeSelect) return;
  document.querySelectorAll('.theme-swatch').forEach(button => {
    const isSelected = button.dataset.theme === themeSelect.value;
    button.classList.toggle('selected', isSelected);
    button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  });
  updateStoreStudioDirectionState();
}

function renderDesignPresetChoices() {
  const presetGrid = document.getElementById('business-design-preset-cards');
  const presetSelect = document.getElementById('business-design-preset');
  if (!presetGrid || !presetSelect) return;
  Array.from(presetSelect.options || []).forEach(option => {
    option.textContent = getDashboardPresetLabel(option.value);
  });

  const registry = getDesignRegistry();
  const presetIds = ['', ...(registry?.DESIGN_PRESET_IDS || [
    'essentials',
    'boutique',
    'catalog',
    'fresh',
    'premium',
    'playful',
    'tech',
    'wellness'
  ])];

  presetGrid.innerHTML = presetIds.map(preset => {
    const label = getDashboardPresetLabel(preset);
    const thumbnail = preset
      ? renderStorefrontChoiceThumbnail({ preset, label })
      : `<div class="store-design-rendered-thumbnail is-auto" aria-hidden="true"><i class="fas fa-wand-magic-sparkles"></i><span>${escapeDashboardText(label)}</span></div>`;
    return `
      <div class="store-design-choice-card">
        ${thumbnail}
        <button type="button" class="design-preset-choice" data-preset="${escapeDashboardText(preset)}" aria-pressed="false">
          <strong>${escapeDashboardText(label)}</strong>
          <span>${escapeDashboardText(getDashboardPresetDescription(preset))}</span>
        </button>
      </div>
    `;
  }).join('');
  mountStorefrontChoiceThumbnails(presetGrid);

  presetGrid.querySelectorAll('.design-preset-choice').forEach(button => {
    button.addEventListener('click', () => {
      presetSelect.value = button.dataset.preset || '';
      updateDesignPresetChoiceState();
      persistCreationDraft({ designPreset: presetSelect.value });
      updateStoreStudioReview();
      sendStoreStudioPreview();
      window.markDashboardModalDirty?.('business-creation-modal');
    });
  });

  if (!presetSelect.hasAttribute('data-preset-choice-listener')) {
    presetSelect.setAttribute('data-preset-choice-listener', 'true');
    presetSelect.addEventListener('change', () => {
      updateDesignPresetChoiceState();
      persistCreationDraft({ designPreset: presetSelect.value });
      updateStoreStudioReview();
    });
  }
  updateDesignPresetChoiceState();
  // Pre-load, the facade rendered placeholders; once the real module is
  // active, rebuild so the cards show their storefront thumbnails.
  void ensureStoreChoiceThumbnails(() => renderDesignPresetChoices());
}

function updateDesignPresetChoiceState() {
  const presetSelect = document.getElementById('business-design-preset');
  const helper = document.getElementById('design-preset-helper');
  if (!presetSelect) return;

  document.querySelectorAll('#business-design-preset-cards .design-preset-choice').forEach(button => {
    const isSelected = (button.dataset.preset || '') === presetSelect.value;
    button.classList.toggle('selected', isSelected);
    button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
  });

  if (helper) {
    helper.textContent = getDashboardPresetDescription(presetSelect.value);
  }
  updateStoreStudioDirectionState();
}

function getStoreStudioStep() {
  const modal = document.getElementById('business-creation-modal');
  return Math.min(4, Math.max(1, Number(modal?.dataset.studioStep) || getCreationDraft()?.step || 1));
}

function getStoreStudioInitialFocusSelector(step) {
  const normalizedStep = Math.min(4, Math.max(1, Number(step) || 1));
  return {
    1: '#business-name',
    2: 'input[name="creation-method"]:checked',
    3: '#business-theme',
    4: '#store-studio-review-title'
  }[normalizedStep];
}

function updateStoreStudioPlanAvailability() {
  if (!currentUser?.uid || typeof canCreateStore !== 'function') return;

  const userId = currentUser.uid;
  const modal = document.getElementById('business-creation-modal');
  const requestId = String((Number(modal?.dataset.planCheck) || 0) + 1);
  if (modal) modal.dataset.planCheck = requestId;
  const retry = document.getElementById('business-plan-retry');
  if (retry) {
    retry.disabled = true;
    retry.onclick = () => updateStoreStudioPlanAvailability();
  }

  // Capacity is shared by both types. Use one snapshot to avoid contradictory
  // choices when another tab creates or archives a business during the check.
  Promise.resolve().then(() => canCreateStore(userId))
    .catch(() => ({ canCreate: false, reason: 'error' }))
    .then(permission => {
    if (modal?.dataset.planCheck !== requestId || currentUser?.uid !== userId) return;
    const results = ['store', 'menu'].map(type => [type, permission]);
    results.forEach(([type, permission]) => {
      const input = document.querySelector(`input[name="business-type"][value="${type}"]`);
      const option = input?.closest('.business-type-option');
      if (!input || !option) return;
      // A failed read is retryable, not evidence that the account is full.
      input.disabled = permission?.canCreate === false && permission.reason === 'limit_reached';
      option.classList.toggle('is-unavailable', input.disabled);
      option.setAttribute('aria-disabled', input.disabled ? 'true' : 'false');
      option.title = input.disabled ? storeStudioText('studio-plan-limit', permission?.message || '') : '';
    });

    const isFull = results.every(([, permission]) => permission?.reason === 'limit_reached');
    const hasError = results.some(([, permission]) => !permission?.canCreate && permission?.reason !== 'limit_reached');
    if (modal) modal.dataset.planAvailability = isFull ? 'limit_reached' : (hasError ? 'error' : 'available');
    const status = document.getElementById('business-plan-status');
    if (status) {
      status.textContent = isFull
        ? storeStudioText('studio-plan-limit', 'Ya tienes 2 negocios activos. Archiva uno para liberar un espacio.')
        : (hasError
          ? storeStudioText('studio-plan-unavailable', 'No pudimos verificar los espacios disponibles. Reintenta o continúa para volver a verificar.')
          : (permission?.reason === 'paid' || permission?.reason === 'super_admin'
            ? businessGrowthText('Tu cuenta permite crear más negocios.', 'Your account allows additional businesses.', 'Sua conta permite criar mais negócios.')
            : storeStudioText('studio-plan-any-two', 'Puedes tener hasta 2 negocios activos: dos tiendas, dos menús o uno de cada tipo.')));
    }
    if (retry) { retry.hidden = !hasError && !isFull; retry.disabled = false; }
    const next = document.getElementById('store-studio-next');
    if (next) next.disabled = isFull;
    updateBusinessCreationSubmitState();
  });
}

function validateStoreStudioStep(step) {
  const form = document.getElementById('business-creation-form');
  if (!form) return false;
  window.clearDashboardFieldErrors?.(form);
  if (document.getElementById('business-creation-modal')?.dataset.planAvailability === 'limit_reached') return false;

  if (step === 1) {
    const name = document.getElementById('business-name')?.value?.trim() || '';
    const description = document.getElementById('business-description')?.value?.trim() || '';
    if (!name && !description) {
      window.setDashboardFieldError?.(form, 'business-name', storeStudioText('studio-error-business-identity', 'Ingresa el nombre o una descripción del negocio.'));
      window.setDashboardFieldError?.(form, 'business-description', storeStudioText('studio-error-business-description', 'Ingresa una descripción o el nombre.'));
      document.getElementById('business-name')?.focus();
      return false;
    }
  }

  if (step === 2) {
    const method = getSelectedCreationMethod();
    const name = document.getElementById('business-name')?.value?.trim() || '';
    if (method !== 'ai' && !name) {
      window.setDashboardFieldError?.(form, 'business-name', storeStudioText('studio-error-name-required', 'Este método necesita un nombre de negocio.'));
      showStoreStudioStep(1, { focus: false });
      document.getElementById('business-name')?.focus();
      return false;
    }
    if (method === 'template' && !getSelectedTemplateId()) {
      showNotification(storeStudioText('studio-error-template', 'Selecciona una plantilla para continuar.'), 'error');
      focusCreationMethodTarget('template');
      return false;
    }
  }
  return true;
}

function updateStoreStudioProgress(step) {
  const modal = document.getElementById('business-creation-modal');
  const maxVisited = Math.max(Number(modal?.dataset.studioMaxStep) || 1, step);
  if (modal) modal.dataset.studioMaxStep = String(maxVisited);
  document.querySelectorAll('[data-studio-step-button]').forEach(button => {
    const buttonStep = Number(button.dataset.studioStepButton);
    const active = buttonStep === step;
    button.toggleAttribute('aria-current', active);
    if (active) button.setAttribute('aria-current', 'step');
    button.classList.toggle('is-complete', buttonStep < step || buttonStep < maxVisited);
    button.disabled = buttonStep > maxVisited;
  });
}

function showStoreStudioStep(step, { focus = true } = {}) {
  if (!isStoreStudioEnabled()) return;
  const modal = document.getElementById('business-creation-modal');
  const nextStep = Math.min(4, Math.max(1, Number(step) || 1));
  if (modal) modal.dataset.studioStep = String(nextStep);

  document.querySelectorAll('[data-studio-step]').forEach(panel => {
    panel.hidden = Number(panel.dataset.studioStep) !== nextStep;
  });

  if (nextStep === 2) updateCreationMethodUI(getSelectedCreationMethod());
  if (nextStep === 3) {
    const designPanel = document.getElementById('business-design-panel');
    if (designPanel) designPanel.open = true;
    bootstrapStoreStudioPreview();
  }
  if (nextStep === 4) updateStoreStudioReview();

  const back = document.getElementById('store-studio-back');
  const next = document.getElementById('store-studio-next');
  const submit = getBusinessCreationSubmitButton();
  if (back) back.hidden = nextStep === 1;
  if (next) next.hidden = nextStep === 4;
  if (submit) submit.hidden = nextStep !== 4;
  updateStoreStudioProgress(nextStep);
  persistCreationDraft({ step: nextStep });

  if (focus) {
    requestAnimationFrame(() => {
      const target = nextStep === 4
        ? document.getElementById('store-studio-review-title')
        : document.querySelector(`[data-studio-step="${nextStep}"]:not([hidden]) input:not([type="hidden"]):not(:disabled), [data-studio-step="${nextStep}"]:not([hidden]) select:not(:disabled), [data-studio-step="${nextStep}"]:not([hidden]) button:not(:disabled)`);
      target?.focus?.({ preventScroll: true });
    });
  }
}

function getSelectedStoreStudioTemplate() {
  if (getSelectedCreationMethod() !== 'template' || typeof getTemplateById === 'undefined') return null;
  return getTemplateById(getSelectedTemplateId(), getCreationSourceLocale()) || null;
}

function getStoreStudioEffectiveDesign(baseStore = {}) {
  const registry = getDesignRegistry();
  const template = getSelectedStoreStudioTemplate();
  const storeType = document.querySelector('input[name="business-type"]:checked')?.value || baseStore.storeType || 'store';
  const name = String(document.getElementById('business-name')?.value || baseStore.name || template?.name || '').trim().slice(0, 120);
  const description = String(document.getElementById('business-description')?.value || baseStore.description || template?.description || '').trim().slice(0, 2000);
  const industry = String(
    document.getElementById('business-industry')?.value ||
    baseStore.industry ||
    template?.industry ||
    (storeType === 'menu' ? 'Gastronomía' : 'Comercio')
  ).trim().slice(0, 120);
  const selectedTheme = document.getElementById('business-theme')?.value || '';
  const selectedPreset = document.getElementById('business-design-preset')?.value || '';
  const selectedLayout = document.getElementById('business-layout')?.value || '';
  const designSettings = {
    ...(template?.designSettings && typeof template.designSettings === 'object' ? template.designSettings : {}),
    ...(baseStore.designSettings && typeof baseStore.designSettings === 'object' ? baseStore.designSettings : {})
  };
  if (selectedLayout) designSettings.layoutId = selectedLayout;

  const seed = {
    ...baseStore,
    name,
    description,
    industry,
    storeType,
    theme: selectedTheme || baseStore.theme || template?.theme || '',
    designPreset: selectedPreset || baseStore.designPreset || template?.designPreset || '',
    designSettings
  };
  const context = {
    storeType,
    industry,
    name,
    description,
    keywords: baseStore.keywords
  };

  if (registry?.normalizeStoreDesign) return registry.normalizeStoreDesign(seed, context);
  return seed;
}

function updateStoreStudioReview() {
  if (!isStoreStudioEnabled()) return;
  const summary = document.getElementById('store-studio-review-summary');
  const counts = document.getElementById('store-studio-review-counts');
  if (!summary || !counts) return;

  const method = getSelectedCreationMethod();
  const type = document.querySelector('input[name="business-type"]:checked')?.value || 'store';
  const template = getSelectedStoreStudioTemplate();
  const effectiveDesign = getStoreStudioEffectiveDesign();
  const theme = effectiveDesign.theme || 'red';
  const preset = effectiveDesign.designPreset || 'essentials';
  const layout = effectiveDesign.designSettings?.layoutId || 'market';
  const locale = window.StoreStudio?.normalizeLocale(document.getElementById('business-source-locale')?.value);
  const methodLabels = {
    ai: storeStudioText('studio-method-ai', 'StoreCraft AI'),
    template: storeStudioText('studio-method-template', 'Plantilla'),
    import: storeStudioText('studio-method-import', 'CSV / Excel'),
    manual: storeStudioText('studio-method-manual', 'Manual')
  };
  const layoutLabels = { market: 'Market', editorial: 'Editorial', menu: 'Menu', catalog: 'Catalog', showcase: 'Showcase' };

  summary.innerHTML = [
    [storeStudioText('studio-review-business', 'Negocio'), document.getElementById('business-name')?.value?.trim() || storeStudioText('studio-review-ai-name', 'La IA propondrá el nombre')],
    [storeStudioText('studio-review-type', 'Tipo'), storeStudioText(type === 'menu' ? 'business-type-menu' : 'business-type-store', type === 'menu' ? 'Menú digital' : 'Tienda en línea')],
    [storeStudioText('studio-review-content', 'Contenido'), methodLabels[method] || method],
    [storeStudioText('studio-review-language', 'Idioma inicial'), String(locale || 'es').toUpperCase()],
    [storeStudioText('studio-review-design', 'Diseño'), `${layoutLabels[layout] || storeStudioText('studio-review-auto', 'Automático')} · ${getDashboardThemeLabel(theme)} · ${getDashboardPresetLabel(preset)}`],
    [storeStudioText('studio-review-whatsapp', 'WhatsApp'), document.getElementById('business-phone')?.value?.trim() || storeStudioText('studio-review-pending', 'Pendiente')]
  ].map(([term, value]) => `<div><dt>${escapeDashboardText(term)}</dt><dd>${escapeDashboardText(value)}</dd></div>`).join('');

  if (template) {
    counts.innerHTML = `<p><strong>${template.categories?.length || 0} ${escapeDashboardText(storeStudioText('studio-categories', 'categorías'))} · ${template.products?.length || 0} ${escapeDashboardText(storeStudioText('studio-products', 'productos'))}</strong> ${escapeDashboardText(storeStudioText('studio-from-template', 'se crearán desde'))} ${escapeDashboardText(template.name)}.</p>`;
  } else if (method === 'ai') {
    counts.innerHTML = `<p>${storeStudioText('studio-count-ai', '<strong>4–6 categorías · 12–18 productos</strong> es el objetivo de generación; la confirmación final mostrará los conteos realmente guardados.')}</p>`;
  } else {
    counts.innerHTML = `<p>${storeStudioText('studio-count-empty', '<strong>0 categorías · 0 productos</strong> al crear. Podrás agregar o importar el catálogo en el siguiente paso.')}</p>`;
  }
}

function updateStoreStudioDirectionState() {
  const layout = document.getElementById('business-layout')?.value || '';
  const theme = document.getElementById('business-theme')?.value || '';
  const preset = document.getElementById('business-design-preset')?.value || '';
  document.querySelectorAll('#store-studio-directions .store-studio-direction').forEach(button => {
    const selected = button.dataset.layout === layout && button.dataset.themeValue === theme && button.dataset.preset === preset;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

function renderStoreStudioDirections() {
  const container = document.getElementById('store-studio-directions');
  if (!container || !window.StoreStudio) return;
  const industry = document.getElementById('business-industry')?.value || '';
  const storeType = document.querySelector('input[name="business-type"]:checked')?.value || 'store';
  const directions = window.StoreStudio.getSurpriseDirections(industry, storeType);
  container.innerHTML = directions.map(direction => `
    <button type="button" class="store-studio-direction" data-direction-id="${escapeDashboardText(direction.id)}"
      data-layout="${escapeDashboardText(direction.layoutId)}" data-theme-value="${escapeDashboardText(direction.theme)}"
      data-preset="${escapeDashboardText(direction.designPreset)}" aria-pressed="false">
      <strong>${escapeDashboardText(storeStudioText(`studio-layout-${direction.layoutId}`, direction.label))}</strong>
      <span>${escapeDashboardText(storeStudioText(`studio-direction-${direction.layoutId}-description`, direction.description))}</span>
      <small>${escapeDashboardText(direction.layoutId)} · ${escapeDashboardText(getDashboardThemeLabel(direction.theme))}</small>
    </button>
  `).join('');

  container.querySelectorAll('.store-studio-direction').forEach(button => {
    button.addEventListener('click', () => {
      const layout = document.getElementById('business-layout');
      const theme = document.getElementById('business-theme');
      const preset = document.getElementById('business-design-preset');
      if (layout) layout.value = button.dataset.layout || '';
      if (theme) theme.value = button.dataset.themeValue || '';
      if (preset) preset.value = button.dataset.preset || '';
      updateThemeSwatchState();
      updateDesignPresetChoiceState();
      persistCreationDraft({
        layoutId: layout?.value || '',
        theme: theme?.value || '',
        designPreset: preset?.value || ''
      });
      updateStoreStudioReview();
      sendStoreStudioPreview();
      window.markDashboardModalDirty?.('business-creation-modal');
    });
  });
  updateStoreStudioDirectionState();
}

const STORE_STUDIO_PREVIEW_MESSAGE = 'minitiendai:design-preview';
const STORE_STUDIO_PREVIEW_READY_MESSAGE = 'minitiendai:design-preview-ready';
// v4: same versioned bridge as js/store-design-thumbnails.js — the receiver
// (js/store-design-preview.js) only accepts matching versions. Store Studio
// sends presentation fields only, so the optional v4 catalog is never used
// here (designVersion is separately pinned by the design registry).
const STORE_STUDIO_PREVIEW_VERSION = 4;

function postStoreDesignPreview(frame, store) {
  if (!frame?.contentWindow || frame.src === 'about:blank') return;
  try {
    if (new URL(frame.src, window.location.href).origin !== window.location.origin) return;
  } catch (_) {
    return;
  }
  frame.contentWindow.postMessage({
    type: STORE_STUDIO_PREVIEW_MESSAGE,
    version: STORE_STUDIO_PREVIEW_VERSION,
    payload: { store }
  }, window.location.origin);
}

function bindStoreDesignPreviewMessages() {
  if (window.__storeDesignPreviewMessageBound === true) return;
  window.__storeDesignPreviewMessageBound = true;
  window.addEventListener('message', event => {
    if (event.origin !== window.location.origin) return;
    if (event.data?.type !== STORE_STUDIO_PREVIEW_READY_MESSAGE || event.data?.version !== STORE_STUDIO_PREVIEW_VERSION) return;
    const studioFrame = document.getElementById('store-studio-preview');
    const settingsFrame = document.getElementById('storefront-preview-frame');
    if (event.source === studioFrame?.contentWindow) {
      studioFrame.dataset.previewReady = 'true';
      sendStoreStudioPreview();
    } else if (event.source === settingsFrame?.contentWindow) {
      settingsFrame.dataset.previewReady = 'true';
      sendStoreSettingsPreview();
    }
  });
}

function getStoreStudioPreviewStore() {
  const registry = getDesignRegistry();
  const effectiveDesign = getStoreStudioEffectiveDesign();
  const theme = effectiveDesign.theme || '';
  const designPreset = effectiveDesign.designPreset || '';
  const designSettings = effectiveDesign.designSettings && typeof effectiveDesign.designSettings === 'object'
    ? effectiveDesign.designSettings
    : {};
  const name = String(effectiveDesign.name || '').trim().slice(0, 120);
  const description = String(effectiveDesign.description || '').trim().slice(0, 2000);
  const industry = String(effectiveDesign.industry || '').trim().slice(0, 120);
  // Empty fields must replace the previous preview, too.
  const store = {
    name: name || storeStudioText('studio-preview-fallback-name', 'Mi tienda'),
    description,
    industry
  };

  // Only the receiver's enumerated presentation fields cross the iframe boundary.
  if ((registry?.THEME_IDS || []).includes(theme)) store.theme = theme;
  if ((registry?.DESIGN_PRESET_IDS || []).includes(designPreset)) store.designPreset = designPreset;
  if ((window.StoreStudio?.LAYOUT_IDS || []).includes(designSettings.layoutId)) {
    store.designSettings = designSettings;
  }
  return store;
}

function getStoreStudioPreviewFixture() {
  const locale = window.StoreStudio?.normalizeLocale?.(document.getElementById('business-source-locale')?.value) || 'es';
  const fixtureCopy = {
    es: { category: 'Destacados', products: ['Favorito de la casa', 'Edición especial', 'Nuevo lanzamiento'] },
    en: { category: 'Featured', products: ['House favorite', 'Special edition', 'New arrival'] },
    pt: { category: 'Destaques', products: ['Favorito da casa', 'Edição especial', 'Novidade'] }
  }[locale];
  const patch = getStoreStudioPreviewStore();
  const template = getSelectedStoreStudioTemplate();
  const previewCategories = Array.isArray(template?.categories) && template.categories.length > 0
    ? template.categories.map(category => ({
        name: String(category?.name || fixtureCopy.category).slice(0, 120),
        description: String(category?.description || '').slice(0, 500),
        defaultLocale: locale
      }))
    : [{ name: fixtureCopy.category, defaultLocale: locale }];
  const previewProducts = Array.isArray(template?.products) && template.products.length > 0
    ? template.products.map(product => ({
        name: String(product?.name || '').slice(0, 160),
        description: String(product?.description || '').slice(0, 1000),
        price: Number(product?.price) || 0,
        categoryIndex: Number.isInteger(product?.categoryIndex) ? product.categoryIndex : 0,
        defaultLocale: locale,
        available: true
      }))
    : fixtureCopy.products.map((name, index) => ({
        name,
        description: '',
        price: [249, 399, 549][index],
        categoryIndex: 0,
        defaultLocale: locale,
        available: true
      }));
  return {
    store: {
      name: patch.name || storeStudioText('studio-preview-fallback-name', 'Mi tienda'),
      description: patch.description || storeStudioText('studio-preview-fallback-description', 'Una vista previa de tu nueva experiencia.'),
      industry: patch.industry || 'Comercio',
      theme: patch.theme || 'red',
      designPreset: patch.designPreset || 'essentials',
      designSettings: patch.designSettings || {},
      designVersion: STORE_STUDIO_PREVIEW_VERSION,
      defaultLocale: locale,
      enabledLocales: [locale],
      currency: window.StoreFormat?.normalizeCurrency?.(getStoreStudioDraftCurrency()) || 'MXN'
    },
    categories: previewCategories,
    products: previewProducts
  };
}

function getStoreStudioDraftCurrency() {
  const uid = window.currentUser?.uid;
  try {
    return window.StoreStudio?.read?.(uid)?.currency || '';
  } catch (_) {
    return '';
  }
}

function sendStoreStudioPreview() {
  if (!isStoreStudioEnabled()) return;
  postStoreDesignPreview(document.getElementById('store-studio-preview'), getStoreStudioPreviewStore());
}

function bootstrapStoreStudioPreview() {
  if (!isStoreStudioEnabled()) return;
  const frame = document.getElementById('store-studio-preview');
  if (!frame || frame.dataset.previewBootstrapped === 'true') {
    sendStoreStudioPreview();
    return;
  }
  frame.dataset.previewBootstrapped = 'true';
  try {
    window.sessionStorage.setItem('aiGeneratedStore', JSON.stringify(getStoreStudioPreviewFixture()));
  } catch (_) {
    // The validated postMessage receiver can still render the presentation patch.
  }
  frame.src = frame.dataset.previewSrc || '/store.html?demo=ai-generated&preview=1';
}

function refreshStoreStudioPreviewFixture() {
  const frame = document.getElementById('store-studio-preview');
  if (!frame || frame.dataset.previewBootstrapped !== 'true') return;
  frame.dataset.previewBootstrapped = 'false';
  frame.dataset.previewReady = 'false';
  frame.src = 'about:blank';
  bootstrapStoreStudioPreview();
}

function resizeStoreStudioPreview() {
  const frame = document.getElementById('store-studio-preview-frame');
  if (!frame) return;
  const availableWidth = frame.clientWidth;
  if (!availableWidth) return;
  const isDesktop = frame.classList.contains('is-desktop');
  const viewportWidth = isDesktop ? 1280 : 390;
  const scale = Math.min(1, availableWidth / viewportWidth);
  const displayHeight = isDesktop
    ? 850 * scale
    : Math.max(260, Math.min(600, (window.visualViewport?.height || window.innerHeight) * 0.62));
  frame.style.setProperty('--studio-preview-width', `${viewportWidth}px`);
  frame.style.setProperty('--studio-preview-scale', String(scale));
  frame.style.setProperty('--studio-preview-height', `${Math.round(displayHeight)}px`);
  frame.style.setProperty('--studio-preview-content-height', `${Math.round(displayHeight / scale)}px`);
}

function setupStoreStudioDesignControls() {
  if (!isStoreStudioEnabled()) return;
  const layout = document.getElementById('business-layout');
  const surprise = document.getElementById('store-studio-surprise-btn');
  if (layout && layout.dataset.studioBound !== 'true') {
    layout.dataset.studioBound = 'true';
    layout.addEventListener('change', () => {
      updateStoreStudioDirectionState();
      persistCreationDraft({ layoutId: layout.value });
      updateStoreStudioReview();
      sendStoreStudioPreview();
    });
  }
  if (surprise && surprise.dataset.studioBound !== 'true') {
    surprise.dataset.studioBound = 'true';
    surprise.addEventListener('click', renderStoreStudioDirections);
  }

  ['business-name', 'business-description', 'business-industry', 'business-theme', 'business-design-preset'].forEach(id => {
    const field = document.getElementById(id);
    if (!field || field.dataset.studioPreviewBound === 'true') return;
    field.dataset.studioPreviewBound = 'true';
    field.addEventListener('input', sendStoreStudioPreview);
    field.addEventListener('change', sendStoreStudioPreview);
  });

  const sourceLocale = document.getElementById('business-source-locale');
  if (sourceLocale && sourceLocale.dataset.studioPreviewBound !== 'true') {
    sourceLocale.dataset.studioPreviewBound = 'true';
    sourceLocale.addEventListener('change', async () => {
      const selectedId = getSelectedTemplateId();
      if (getSelectedCreationMethod() === 'template') {
        const type = document.querySelector('input[name="business-type"]:checked')?.value || 'store';
        await loadTemplatesForType(type);
        const selected = Array.from(document.querySelectorAll('.template-option')).find(option => option.dataset.templateId === selectedId);
        if (selected) selectTemplateOption(selected);
      }
      refreshStoreStudioPreviewFixture();
    });
  }

  document.querySelectorAll('[data-preview-viewport]').forEach(button => {
    if (button.dataset.studioPreviewBound === 'true') return;
    button.dataset.studioPreviewBound = 'true';
    button.addEventListener('click', () => {
      const viewport = button.dataset.previewViewport === 'desktop' ? 'desktop' : 'mobile';
      document.getElementById('store-studio-preview-frame')?.classList.toggle('is-mobile', viewport === 'mobile');
      document.getElementById('store-studio-preview-frame')?.classList.toggle('is-desktop', viewport === 'desktop');
      document.querySelectorAll('[data-preview-viewport]').forEach(candidate => {
        candidate.setAttribute('aria-pressed', candidate === button ? 'true' : 'false');
      });
      resizeStoreStudioPreview();
    });
  });

  const previewFrame = document.getElementById('store-studio-preview-frame');
  if (previewFrame && previewFrame.dataset.resizeBound !== 'true') {
    previewFrame.dataset.resizeBound = 'true';
    if (typeof ResizeObserver === 'function') new ResizeObserver(resizeStoreStudioPreview).observe(previewFrame);
    window.addEventListener('resize', resizeStoreStudioPreview, { passive: true });
    window.visualViewport?.addEventListener('resize', resizeStoreStudioPreview, { passive: true });
  }
  resizeStoreStudioPreview();

  bindStoreDesignPreviewMessages();
}

function setupStoreStudioNavigation() {
  if (!isStoreStudioEnabled()) return;
  const modal = document.getElementById('business-creation-modal');
  if (!modal || modal.dataset.studioNavigationBound === 'true') return;
  modal.dataset.studioNavigationBound = 'true';
  const next = document.getElementById('store-studio-next');
  const back = document.getElementById('store-studio-back');
  next?.addEventListener('click', () => {
    const step = getStoreStudioStep();
    if (validateStoreStudioStep(step)) showStoreStudioStep(step + 1);
  });
  back?.addEventListener('click', () => showStoreStudioStep(getStoreStudioStep() - 1));
  document.querySelectorAll('[data-studio-step-button]').forEach(button => {
    button.addEventListener('click', () => {
      const target = Number(button.dataset.studioStepButton);
      if (!button.disabled) showStoreStudioStep(target);
    });
  });
}

function getSettingsFieldNode(selector) {
  const element = document.querySelector(selector);
  if (!element) return null;
  return element.closest('.form-group, .ai-form-panel') || element;
}

const STORE_SETTINGS_PANEL_COPY = Object.freeze({
  identity: ['Identidad', 'Nombre, logo, tipo y descripción pública.'],
  design: ['Diseño', 'Tema, composición visual, industria y palabras clave.'],
  delivery: ['Entrega', 'Dirección, horarios, envío y recolección.'],
  payments: ['Pagos', 'Enlaces de PayPal y Mercado Pago.'],
  marketing: ['Marketing y SEO', 'Metadatos, biografía social y perfiles públicos.'],
  integrations: ['Integraciones', 'WhatsApp, correo y alertas de Telegram.'],
  assistant: ['Asistente IA', 'Chat con IA para tus clientes: nombre, tono y notas.'],
  notifications: ['Notificaciones push', 'Avisos en este dispositivo con cada pedido nuevo.'],
  danger: ['Zona de riesgo', 'Archivo, restauración y eliminación permanente.']
});

function getSettingsPanelCopy(key, part) {
  const translationKey = `settings-${key}-${part === 0 ? 'title' : 'description'}`;
  const translated = window.I18N?.t?.(translationKey);
  if (translated && translated !== translationKey) return translated;
  return STORE_SETTINGS_PANEL_COPY[key]?.[part] || '';
}

function createSettingsPanel(id, title, description, open = false, key = '') {
  const panel = document.createElement('details');
  panel.className = 'settings-panel';
  panel.id = id;
  if (key) panel.dataset.settingsPanel = key;
  panel.open = open;
  panel.innerHTML = `
    <summary>
      <span>
        <strong>${escapeDashboardText(title)}</strong>
        <small>${escapeDashboardText(description)}</small>
      </span>
      <i class="fas fa-chevron-down" aria-hidden="true"></i>
    </summary>
    <div class="settings-panel-body"></div>
  `;
  return panel;
}

// One-line assistant usage summary for the settings panel (owner-only data).
function renderAssistantUsageNote(usage) {
  const note = document.getElementById('assistant-usage-note');
  if (!note) return;
  const messages = Number(usage?.messages);
  if (!Number.isFinite(messages) || messages <= 0) {
    note.hidden = true;
    note.textContent = '';
    return;
  }
  const locale = String(window.I18N?.currentLanguage || document.documentElement.lang || 'es').slice(0, 2);
  const formatCount = (value) => value.toLocaleString(locale === 'en' ? 'en-US' : (locale === 'pt' ? 'pt-BR' : 'es-MX'));
  const t = (key, replacements) => String(window.I18N?.t?.(key) || '')
    .replace('{count}', formatCount(replacements.count));
  note.hidden = false;
  let text = t(messages === 1 ? 'assistant-usage-one' : 'assistant-usage-many', { count: messages });

  const today = new Date().toISOString().slice(0, 10);
  const dailyCount = Number(usage?.dailyCount);
  if (usage?.dailyDate === today && Number.isFinite(dailyCount) && dailyCount > 0) {
    text += ' ' + t('assistant-usage-today', { count: dailyCount });
  }
  // The storefront flags the store once the per-store daily cap rejects a
  // customer (api/chatbot.js) — surface it next to the usage numbers.
  const quotaAt = usage?.quotaNotifiedAt;
  const quotaMs = quotaAt?.toDate ? Number(quotaAt.toDate()) : Date.parse(quotaAt);
  if (Number.isFinite(quotaMs) && Date.now() - quotaMs < 20 * 60 * 60 * 1000) {
    text += ' ' + (window.I18N?.t?.('assistant-quota-warning') || '');
  }
  note.textContent = text;
}

function getSettingsFormSnapshot(form) {
  if (!form) return '[]';
  const fields = Array.from(form.querySelectorAll('input, select, textarea'))
    .filter(field => !['button', 'submit', 'reset'].includes(field.type))
    .map(field => {
      const key = field.id || field.name || field.type;
      if (field.type === 'checkbox' || field.type === 'radio') return [key, field.checked];
      if (field.type === 'file') {
        return [key, Array.from(field.files || []).map(file => `${file.name}:${file.size}:${file.lastModified}`)];
      }
      return [key, field.value];
    });
  return JSON.stringify(fields);
}

function markSettingsFormDirty() {
  const form = document.getElementById('store-form');
  const saveBar = document.getElementById('settings-save-bar');
  const status = document.getElementById('settings-save-status');
  if (!form || !saveBar) return;
  const isDirty = !form.dataset.settingsBaseline || getSettingsFormSnapshot(form) !== form.dataset.settingsBaseline;
  form.dataset.dirty = isDirty ? 'true' : 'false';
  saveBar.hidden = !isDirty;
  if (status) {
    const key = 'settings-unsaved';
    const translated = window.I18N?.t?.(key);
    status.textContent = isDirty
      ? (translated && translated !== key ? translated : 'Tienes cambios sin guardar.')
      : '';
  }
}

function markSettingsFormClean(savedSnapshot) {
  const form = document.getElementById('store-form');
  const saveBar = document.getElementById('settings-save-bar');
  const status = document.getElementById('settings-save-status');
  if (!form || !saveBar) return;
  form.dataset.settingsBaseline = savedSnapshot || getSettingsFormSnapshot(form);
  form.dataset.dirty = 'false';
  saveBar.hidden = true;
  if (status) status.textContent = '';
  if (savedSnapshot) markSettingsFormDirty();
}

function updateSettingsPanelLocale() {
  document.querySelectorAll('[data-settings-panel]').forEach(panel => {
    const key = panel.dataset.settingsPanel;
    const title = panel.querySelector('summary strong');
    const description = panel.querySelector('summary small');
    if (title) title.textContent = getSettingsPanelCopy(key, 0);
    if (description) description.textContent = getSettingsPanelCopy(key, 1);
  });

  document.querySelectorAll('[data-settings-target]').forEach(button => {
    const panel = document.getElementById(button.dataset.settingsTarget);
    const key = panel?.dataset.settingsPanel;
    if (key) button.textContent = getSettingsPanelCopy(key, 0);
  });
}

function createSettingsPanelNavigation(panelDefinitions) {
  const nav = document.createElement('nav');
  nav.className = 'settings-panel-nav';
  nav.id = 'settings-panel-nav';
  nav.setAttribute('aria-label', 'Secciones de configuración');
  nav.innerHTML = panelDefinitions.map(definition => `
    <button type="button" data-settings-target="${definition.id}" aria-controls="${definition.id}">
      ${escapeDashboardText(getSettingsPanelCopy(definition.key, 0))}
    </button>
  `).join('');
  nav.querySelector('[data-settings-target]')?.setAttribute('aria-current', 'true');

  nav.addEventListener('click', event => {
    const button = event.target.closest('[data-settings-target]');
    if (!button) return;
    const target = document.getElementById(button.dataset.settingsTarget);
    if (!target) return;
    document.querySelectorAll('.settings-panel').forEach(panel => {
      panel.open = panel === target;
    });
    nav.querySelectorAll('[data-settings-target]').forEach(item => {
      if (item === button) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.querySelector('summary')?.focus({ preventScroll: true });
  });

  return nav;
}

function enhanceStoreSettingsPanels() {
  const form = document.getElementById('store-form');
  if (!form || form.dataset.panelsReady === 'true') return;

  const submitButton = form.querySelector('button[type="submit"]');
  const panels = [
    {
      id: 'settings-panel-general',
      key: 'identity',
      open: true,
      selectors: ['#store-name', '#store-logo-file', '#store-type', '#store-description']
    },
    {
      id: 'settings-panel-brand',
      key: 'design',
      selectors: ['#store-theme', '#store-design-preset', '#store-industry', '#store-keywords']
    },
    {
      id: 'settings-panel-merchandising',
      key: 'delivery',
      selectors: [
        '#store-address', '#store-hours', '#shipping-enabled', '#shipping-options-container',
        // Generated storefront copy lives beside the operational facts it
        // frames; merchants edit it here after AI generation or at any time.
        '#store-merch-headline', '#store-merch-subheadline', '#store-merch-announcement',
        '#store-merch-badges', '#store-merch-featured'
      ]
    },
    {
      id: 'settings-panel-sales',
      key: 'payments',
      selectors: ['#store-currency', '#store-paypal-me', '#store-mercadopago-link']
    },
    {
      id: 'settings-panel-seo',
      key: 'marketing',
      selectors: [
        '#store-seo-panel',
        '#store-instagram',
        '#store-facebook',
        '#store-tiktok',
        '#store-twitter',
        '#store-youtube',
        '#store-linkedin'
      ]
    },
    {
      id: 'settings-panel-integrations',
      key: 'integrations',
      selectors: [
        '#store-email',
        '#store-phone',
        '#store-telegram-bot-token',
        '#store-telegram-chat-id',
        '#test-telegram-btn'
      ]
    },
    {
      id: 'settings-panel-assistant',
      key: 'assistant',
      selectors: ['#store-assistant-panel']
    }
  ];

  panels.forEach(definition => {
    const panel = createSettingsPanel(
      definition.id,
      getSettingsPanelCopy(definition.key, 0),
      getSettingsPanelCopy(definition.key, 1),
      definition.open,
      definition.key
    );
    const body = panel.querySelector('.settings-panel-body');
    definition.selectors.forEach(selector => {
      const node = getSettingsFieldNode(selector);
      if (node && body && !body.contains(node)) {
        body.appendChild(node);
      }
    });
    if (body && body.children.length > 0) {
      form.insertBefore(panel, submitButton || null);
    }
  });

  const lifecycleCard = document.getElementById('store-lifecycle-card');
  const dangerPanel = createSettingsPanel(
    'settings-panel-danger',
    getSettingsPanelCopy('danger', 0),
    getSettingsPanelCopy('danger', 1),
    false,
    'danger'
  );
  dangerPanel.classList.add('settings-panel-danger');
  if (lifecycleCard) dangerPanel.querySelector('.settings-panel-body')?.appendChild(lifecycleCard);
  form.insertAdjacentElement('afterend', dangerPanel);

  const navigationDefinitions = panels.concat([{ id: 'settings-panel-danger', key: 'danger' }]);
  form.insertAdjacentElement('beforebegin', createSettingsPanelNavigation(navigationDefinitions));

  const saveBar = document.createElement('div');
  saveBar.id = 'settings-save-bar';
  saveBar.className = 'settings-save-bar';
  saveBar.hidden = true;
  saveBar.innerHTML = '<span id="settings-save-status" role="status" aria-live="polite"></span>';
  if (submitButton) {
    submitButton.setAttribute('data-i18n', 'settings-save');
    saveBar.appendChild(submitButton);
    form.appendChild(saveBar);
  }

  form.addEventListener('input', markSettingsFormDirty);
  form.addEventListener('change', markSettingsFormDirty);

  form.querySelectorAll(':scope > h3, :scope > .info-box').forEach(node => node.remove());
  form.dataset.panelsReady = 'true';
  form.dataset.dirty = 'false';
}

function renderStoreSettingsDesignControls() {
  const themeSelect = document.getElementById('store-theme');
  const presetSelect = document.getElementById('store-design-preset');
  if (!themeSelect || !presetSelect) return;

  let controls = document.getElementById('store-design-visual-controls');
  if (!controls) {
    controls = document.createElement('div');
    controls.id = 'store-design-visual-controls';
    controls.className = 'store-design-visual-controls';
    controls.innerHTML = `
      <div>
        <h4>Color del tema</h4>
        <div id="store-settings-theme-swatches" class="theme-swatch-grid" aria-label="Colores de tienda"></div>
      </div>
      <div>
        <h4>Familia visual</h4>
        <div id="store-settings-preset-cards" class="design-preset-choice-grid" aria-label="Diseños de tienda"></div>
      </div>
      <div>
        <h4>${businessGrowthText('Nuevo look', 'New look', 'Novo visual')}</h4>
        <p class="field-helper">${businessGrowthText('Direcciones según tu giro: cambian colores, preset y composición en un paso.', 'Directions for your line of business: they swap colors, preset and composition in one step.', 'Direções para o seu ramo: trocam cores, predefinição e composição em um passo.')}</p>
        <div id="store-settings-new-look" class="store-new-look-grid" aria-label="${businessGrowthText('Direcciones de diseño', 'Design directions', 'Direções de design')}"></div>
        <button type="button" class="btn btn-outline btn-sm" id="store-new-look-undo" hidden>${businessGrowthText('Deshacer', 'Undo', 'Desfazer')}</button>
      </div>
      <div>
        <h4>Composición</h4>
        <div id="store-settings-layout-cards" class="store-layout-choice-grid" aria-label="Composiciones de tienda"></div>
        <label class="sr-only" for="store-layout">Composición</label>
        <select id="store-layout" class="store-layout-select">
          <option value="market">Market</option>
          <option value="editorial">Editorial</option>
          <option value="menu">Menu</option>
          <option value="catalog">Catalog</option>
          <option value="showcase">Showcase</option>
        </select>
      </div>
      <div class="design-v2-control-grid">
        <label>Portada<select id="store-hero-style"><option value="centered">Centrada</option><option value="split">Dividida</option><option value="compact">Compacta</option></select></label>
        <label>Tarjetas<select id="store-card-style"><option value="soft">Suaves</option><option value="bordered">Con borde</option><option value="image-led">Imagen protagonista</option></select></label>
        <label>Densidad<select id="store-density"><option value="comfortable">Cómoda</option><option value="compact">Compacta</option></select></label>
        <label>Tipografía<select id="store-font-pairing"><option value="modern">Moderna</option><option value="editorial">Editorial</option><option value="friendly">Amigable</option></select></label>
        <label>Radio<select id="store-radius"><option value="square">Recto</option><option value="soft">Suave</option><option value="rounded">Redondeado</option><option value="pill">Píldora</option></select></label>
        <label>Proporción de imagen<select id="store-image-ratio"><option value="square">Cuadrada</option><option value="portrait">Vertical</option><option value="landscape">Horizontal</option><option value="wide">Panorámica</option></select></label>
        <label>Punto focal<select id="store-hero-focal-point"><option value="center">Centro</option><option value="top">Arriba</option><option value="bottom">Abajo</option><option value="left">Izquierda</option><option value="right">Derecha</option><option value="top-left">Arriba izquierda</option><option value="top-right">Arriba derecha</option><option value="bottom-left">Abajo izquierda</option><option value="bottom-right">Abajo derecha</option></select></label>
      </div>
      <div class="design-v3-media-controls">
        <label class="store-accent-control"><span><input type="checkbox" id="store-accent-enabled"> Usar acento personalizado</span><input type="color" id="store-accent-color" value="#c81e1e" aria-label="Color de acento" disabled></label>
        <label>Imagen de portada (HTTPS)<input type="url" id="store-hero-media-url" inputmode="url" maxlength="2000" placeholder="https://…"></label>
        <div class="store-hero-upload" id="store-hero-upload">
          <input type="file" id="store-hero-media-file" accept="image/jpeg,image/png,image/gif,image/webp" hidden aria-hidden="true" tabindex="-1">
          <span class="store-hero-thumb" id="store-hero-thumb" hidden><img id="store-hero-thumb-img" alt="" aria-hidden="true"></span>
          <div class="store-hero-upload-actions">
            <button type="button" class="btn btn-outline btn-sm" id="store-hero-upload-btn">${businessGrowthText('Subir imagen', 'Upload image', 'Enviar imagem')}</button>
            <button type="button" class="btn btn-outline btn-sm" id="store-hero-media-remove" hidden>${businessGrowthText('Quitar', 'Remove', 'Remover')}</button>
          </div>
          <small class="field-helper">${businessGrowthText('JPG, PNG, GIF o WebP. Se sube al guardar los cambios.', 'JPG, PNG, GIF or WebP. Uploaded when you save.', 'JPG, PNG, GIF ou WebP. Enviada ao salvar.')}</small>
        </div>
        <label class="store-reviews-toggle"><input type="checkbox" id="store-reviews-enabled" checked> Permitir reseñas de productos</label>
        <button type="button" class="btn btn-outline" id="store-reset-layout-defaults"><i class="fas fa-rotate-left" aria-hidden="true"></i> Restablecer valores de la composición</button>
      </div>
      <div class="store-section-controls" id="store-section-controls" aria-label="Orden y visibilidad de secciones"></div>
      <div class="store-translation-actions">
        <button type="button" class="btn btn-outline" id="generate-store-translation"><i class="fas fa-language"></i> ${businessGrowthText('Traducir catálogo', 'Translate catalog', 'Traduzir catálogo')}</button>
        <span id="store-translation-status" aria-live="polite"></span>
      </div>
      <div class="storefront-real-preview" id="storefront-real-preview" aria-live="polite">
        <div class="storefront-preview-toolbar" role="group" aria-label="Controles de vista previa">
          <button type="button" data-preview-size="desktop" aria-pressed="true"><i class="fas fa-desktop"></i> Escritorio</button>
          <button type="button" data-preview-size="mobile" aria-pressed="false"><i class="fas fa-mobile-alt"></i> Móvil</button>
          <button type="button" data-preview-theme="light" aria-pressed="true">Claro</button>
          <button type="button" data-preview-theme="dark" aria-pressed="false">Oscuro</button>
          <button type="button" data-preview-locale="es" aria-pressed="true">ES</button>
          <button type="button" data-preview-locale="en" aria-pressed="false">EN</button>
          <button type="button" data-preview-locale="pt" aria-pressed="false">PT</button>
        </div>
        <div class="storefront-preview-frame-wrap"><iframe id="storefront-preview-frame" title="Vista previa real de la tienda" loading="lazy" sandbox="allow-scripts allow-same-origin"></iframe></div>
      </div>
      <div class="storefront-mini-preview" id="storefront-mini-preview" aria-live="polite" hidden>
        <div class="mini-preview-browser">
          <span></span><span></span><span></span>
        </div>
        <div class="mini-preview-hero">
          <strong id="mini-preview-name">Mi tienda</strong>
          <p id="mini-preview-description">Catálogo listo para vender</p>
        </div>
        <div class="mini-preview-products">
          <span></span><span></span><span></span>
        </div>
      </div>
    `;
    const anchor = themeSelect.closest('.form-group') || themeSelect;
    anchor.insertAdjacentElement('beforebegin', controls);
  }

  const registry = getDesignRegistry();
  const themeIds = registry?.THEME_IDS || Object.keys(FALLBACK_THEME_COLORS);
  const swatches = document.getElementById('store-settings-theme-swatches');
  if (swatches && swatches.dataset.ready !== 'true') {
    swatches.innerHTML = themeIds.map(theme => {
      const themeVars = registry?.getThemeVars ? registry.getThemeVars(theme) : {};
      const color = themeVars?.['--primary-color'] || FALLBACK_THEME_COLORS[theme] || '#ff3131';
      return `
        <button type="button" class="theme-swatch" data-settings-theme="${escapeDashboardText(theme)}" style="--swatch-color: ${escapeDashboardText(color)}" aria-pressed="false">
          <span class="theme-swatch-color"></span>
          <span>${escapeDashboardText(getDashboardThemeLabel(theme))}</span>
        </button>
      `;
    }).join('');
    swatches.querySelectorAll('[data-settings-theme]').forEach(button => {
      button.addEventListener('click', () => {
        themeSelect.value = button.dataset.settingsTheme || 'red';
        updateStoreSettingsDesignState();
        markSettingsFormDirty();
      });
    });
    swatches.dataset.ready = 'true';
  }

  const presetIds = registry?.DESIGN_PRESET_IDS || [
    'essentials',
    'boutique',
    'catalog',
    'fresh',
    'premium',
    'playful',
    'tech',
    'wellness'
  ];
  const presetCards = document.getElementById('store-settings-preset-cards');
  if (presetCards && presetCards.dataset.ready !== 'true') {
    presetCards.innerHTML = presetIds.map(preset => {
      const family = registry?.getLayoutFamily ? registry.getLayoutFamily(preset) : 'balanced';
      const label = getDashboardPresetLabel(preset);
      return `
        <div class="store-design-choice-card">
          ${renderStorefrontChoiceThumbnail({ preset, layoutId: family, label })}
          <button type="button" class="design-preset-choice" data-settings-preset="${escapeDashboardText(preset)}" aria-pressed="false">
            <strong>${escapeDashboardText(label)}</strong>
            <span>${escapeDashboardText(getDashboardPresetDescription(preset))}</span>
            <small>${escapeDashboardText(LAYOUT_FAMILY_LABELS[family] || family)}</small>
          </button>
        </div>
      `;
    }).join('');
    presetCards.querySelectorAll('[data-settings-preset]').forEach(button => {
      button.addEventListener('click', () => {
        presetSelect.value = button.dataset.settingsPreset || 'essentials';
        updateStoreSettingsDesignState();
        markSettingsFormDirty();
      });
    });
    mountStorefrontChoiceThumbnails(presetCards);
    presetCards.dataset.ready = 'true';
  }

  const layoutIds = registry?.LAYOUT_IDS || ['market', 'editorial', 'menu', 'catalog', 'showcase'];
  const layoutCards = document.getElementById('store-settings-layout-cards');
  const layoutSelect = document.getElementById('store-layout');
  if (layoutCards && layoutCards.dataset.ready !== 'true') {
    layoutCards.innerHTML = layoutIds.map(layoutId => {
      const label = LAYOUT_FAMILY_LABELS[layoutId] || layoutId;
      return `
        <div class="store-design-choice-card">
          ${renderStorefrontChoiceThumbnail({ layoutId, label })}
          <button type="button" class="store-layout-choice" data-settings-layout="${escapeDashboardText(layoutId)}" aria-pressed="false">
            <strong>${escapeDashboardText(label)}</strong>
          </button>
        </div>
      `;
    }).join('');
    layoutCards.querySelectorAll('[data-settings-layout]').forEach(button => {
      button.addEventListener('click', () => {
        if (layoutSelect) layoutSelect.value = button.dataset.settingsLayout || 'market';
        updateStoreSettingsDesignState();
        markSettingsFormDirty();
      });
    });
    mountStorefrontChoiceThumbnails(layoutCards);
    layoutCards.dataset.ready = 'true';
  }

  if (!themeSelect.hasAttribute('data-settings-visual-listener')) {
    themeSelect.setAttribute('data-settings-visual-listener', 'true');
    themeSelect.addEventListener('change', updateStoreSettingsDesignState);
  }
  if (!presetSelect.hasAttribute('data-settings-visual-listener')) {
    presetSelect.setAttribute('data-settings-visual-listener', 'true');
    presetSelect.addEventListener('change', updateStoreSettingsDesignState);
  }
  if (layoutSelect && !layoutSelect.hasAttribute('data-settings-visual-listener')) {
    layoutSelect.setAttribute('data-settings-visual-listener', 'true');
    layoutSelect.addEventListener('change', updateStoreSettingsDesignState);
  }
  ['store-name', 'store-description'].forEach(id => {
    const field = document.getElementById(id);
    if (field && !field.hasAttribute('data-settings-preview-listener')) {
      field.setAttribute('data-settings-preview-listener', 'true');
      field.addEventListener('input', updateStoreSettingsDesignState);
    }
  });

  const normalizedSettings = registry?.normalizeDesignSettings
    ? registry.normalizeDesignSettings(currentStore?.designSettings, presetSelect.value)
    : (currentStore?.designSettings || {});
  const settingFields = {
    'store-layout': normalizedSettings.layoutId || 'market',
    'store-hero-style': normalizedSettings.heroStyle || 'centered',
    'store-card-style': normalizedSettings.cardStyle || 'soft',
    'store-density': normalizedSettings.density || 'comfortable',
    'store-font-pairing': normalizedSettings.fontPairing || 'modern',
    'store-radius': normalizedSettings.radius || 'rounded',
    'store-image-ratio': normalizedSettings.imageRatio || 'square',
    'store-hero-focal-point': normalizedSettings.heroFocalPoint || 'center',
    'store-hero-media-url': normalizedSettings.heroMediaUrl || ''
  };
  Object.entries(settingFields).forEach(([id, value]) => {
    const field = document.getElementById(id);
    if (!field) return;
    field.value = value;
    if (!field.dataset.designListener) {
      field.dataset.designListener = 'true';
      field.addEventListener('change', updateStoreSettingsDesignState);
      if (field.tagName === 'INPUT') field.addEventListener('input', updateStoreSettingsDesignState);
    }
  });
  const accentEnabled = document.getElementById('store-accent-enabled');
  const accentColor = document.getElementById('store-accent-color');
  if (accentEnabled && accentColor) {
    accentEnabled.checked = Boolean(normalizedSettings.accentColor);
    accentColor.value = normalizedSettings.accentColor || registry?.getThemeVars?.(themeSelect.value)?.['--primary-color'] || '#c81e1e';
    accentColor.disabled = !accentEnabled.checked;
    if (!accentEnabled.dataset.designListener) {
      accentEnabled.dataset.designListener = 'true';
      accentEnabled.addEventListener('change', () => {
        accentColor.disabled = !accentEnabled.checked;
        updateStoreSettingsDesignState();
      });
      accentColor.addEventListener('input', updateStoreSettingsDesignState);
    }
  }
  const reviewsEnabled = document.getElementById('store-reviews-enabled');
  if (reviewsEnabled) {
    reviewsEnabled.checked = normalizedSettings.reviewsEnabled !== false;
    if (!reviewsEnabled.dataset.designListener) {
      reviewsEnabled.dataset.designListener = 'true';
      reviewsEnabled.addEventListener('change', updateStoreSettingsDesignState);
    }
  }
  const resetDefaults = document.getElementById('store-reset-layout-defaults');
  if (resetDefaults && !resetDefaults.dataset.designListener) {
    resetDefaults.dataset.designListener = 'true';
    resetDefaults.addEventListener('click', resetStoreLayoutDefaults);
  }
  wireStoreHeroUploadControls();
  const heroFileInput = document.getElementById('store-hero-media-file');
  if (heroFileInput) heroFileInput.value = '';
  paintStoreHeroThumb(normalizedSettings.heroMediaUrl || '');
  renderStoreNewLookRow();
  renderStoreSectionControls(normalizedSettings);
  setupStorefrontPreviewControls();
  setupStoreTranslationAction();
  updateStoreSettingsDesignState();
  // Same facade contract as the creation modal: rebuild the choice-card grids
  // once the real thumbnail module replaces the async feature-loader facade.
  void ensureStoreChoiceThumbnails(() => {
    ['store-settings-preset-cards', 'store-settings-layout-cards'].forEach(id => {
      const grid = document.getElementById(id);
      if (grid) grid.dataset.ready = 'false';
    });
    renderStoreSettingsDesignControls();
  });
}

function paintStoreHeroThumb(mediaUrl, { pending = false } = {}) {
  const thumb = document.getElementById('store-hero-thumb');
  const thumbImg = document.getElementById('store-hero-thumb-img');
  const removeBtn = document.getElementById('store-hero-media-remove');
  if (thumbImg) thumbImg.src = mediaUrl || '';
  if (thumb) thumb.hidden = !mediaUrl;
  if (removeBtn) removeBtn.hidden = !mediaUrl && !pending;
}

// The hero upload mirrors the logo flow: the file is staged locally here and
// uploaded by saveStoreSettings only after the whole form validates, so an
// invalid save can never leave an orphaned Storage object.
function wireStoreHeroUploadControls() {
  const fileInput = document.getElementById('store-hero-media-file');
  const uploadBtn = document.getElementById('store-hero-upload-btn');
  const removeBtn = document.getElementById('store-hero-media-remove');
  const urlInput = document.getElementById('store-hero-media-url');
  if (!fileInput || fileInput.dataset.heroWired === 'true') return;
  fileInput.dataset.heroWired = 'true';

  uploadBtn?.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      paintStoreHeroThumb(urlInput ? window.StoreDesign?.normalizeHeroMediaUrl?.(urlInput.value.trim()) || '' : '');
      return;
    }
    // Same mime/size contract as uploadImage (dashboard.js) so a rejected
    // file surfaces here instead of failing later at save time.
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      showNotification('Tipo de archivo no permitido. Usa JPG, PNG, GIF o WebP.', 'error');
      fileInput.value = '';
      paintStoreHeroThumb('');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      showNotification('La imagen original es demasiado grande. Máximo 20 MB.', 'error');
      fileInput.value = '';
      paintStoreHeroThumb('');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => paintStoreHeroThumb(String(reader.result || ''), { pending: true });
    reader.onerror = () => paintStoreHeroThumb('');
    reader.readAsDataURL(file);
  });

  removeBtn?.addEventListener('click', () => {
    fileInput.value = '';
    if (urlInput) urlInput.value = '';
    paintStoreHeroThumb('');
    updateStoreSettingsDesignState();
    markSettingsFormDirty();
  });
}

// ── Assistant persona completion: emoji avatar + quick questions + test chat ──

const ASSISTANT_AVATAR_CHOICES = Object.freeze([
  '💬', '🤖', '🌮', '🍕', '☕', '🍰', '🛍️', '👕', '💄', '🌿',
  '🔧', '📚', '🐾', '🎁', '🥑', '🍜', '🍎', '🧁', '💐', '🔑',
  '⚽', '🎵', '⭐', '❤️'
]);
const ASSISTANT_QUICK_INPUT_IDS = Object.freeze([
  'assistant-quick-1', 'assistant-quick-2', 'assistant-quick-3', 'assistant-quick-4'
]);

// Mirrors sanitizeAssistantAvatar in api/lib/storefront-dto.js so what the
// merchant picks is byte-identical to what the public DTO ships.
function sanitizeAssistantAvatarValue(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 8) return '';
  const tokens = Array.from(trimmed);
  if (tokens.length > 3) return '';
  const isEmojiToken = token => (
    /\p{Extended_Pictographic}/u.test(token) ||
    token === '\uFE0F' || token === '\u200D' ||
    (token >= '\u{1F3FB}' && token <= '\u{1F3FF}')
  );
  if (!tokens.every(isEmojiToken)) return '';
  return tokens.join('');
}

function collectAssistantQuickQuestions() {
  return ASSISTANT_QUICK_INPUT_IDS
    .map(id => String(document.getElementById(id)?.value || '').replace(/\s+/g, ' ').trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 4);
}

function populateAssistantPersonaControls(assistantConfig) {
  const avatarInput = document.getElementById('assistant-avatar');
  const picker = document.getElementById('assistant-avatar-picker');
  if (avatarInput) avatarInput.value = sanitizeAssistantAvatarValue(assistantConfig.avatar);
  if (picker && picker.dataset.personaWired !== 'true') {
    picker.dataset.personaWired = 'true';
    picker.innerHTML = [
      ...ASSISTANT_AVATAR_CHOICES.map(emoji => `
        <button type="button" class="assistant-avatar-choice" data-avatar="${escapeDashboardText(emoji)}" aria-pressed="false" aria-label="${escapeDashboardText(emoji)}">${escapeDashboardText(emoji)}</button>
      `),
      `<button type="button" class="assistant-avatar-choice assistant-avatar-clear" data-avatar="" aria-pressed="false" aria-label="${escapeDashboardText(businessGrowthText('Sin emoji', 'No emoji', 'Sem emoji'))}"><i class="fas fa-times" aria-hidden="true"></i></button>`
    ].join('');
    picker.addEventListener('click', event => {
      const choice = event.target.closest('[data-avatar]');
      if (!choice) return;
      avatarInput.value = sanitizeAssistantAvatarValue(choice.dataset.avatar);
      paintAssistantAvatarState();
      markSettingsFormDirty();
    });
  }
  ASSISTANT_QUICK_INPUT_IDS.forEach((id, index) => {
    const field = document.getElementById(id);
    if (!field) return;
    field.value = Array.isArray(assistantConfig.quickQuestions) ? (assistantConfig.quickQuestions[index] || '') : '';
    if (field.dataset.personaWired !== 'true') {
      field.dataset.personaWired = 'true';
      field.addEventListener('input', markSettingsFormDirty);
    }
  });
  paintAssistantAvatarState();
}

function paintAssistantAvatarState() {
  const current = document.getElementById('assistant-avatar')?.value || '';
  document.querySelectorAll('.assistant-avatar-choice').forEach(button => {
    const selected = (button.dataset.avatar || '') === current;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
}

// Sandbox demo: replays greeting + quick questions from the unsaved form,
// entirely local — no /api/chatbot call exists on this path.
function wireAssistantTestChat() {
  const button = document.getElementById('assistant-test-chat-btn');
  const panel = document.getElementById('assistant-test-chat');
  if (!button || !panel || button.dataset.personaWired === 'true') return;
  button.dataset.personaWired = 'true';

  const transcript = panel.querySelector('#assistant-test-transcript');
  const quickRow = panel.querySelector('#assistant-test-quick');
  const defaultGreeting = businessGrowthText(
    '¡Hola! ¿En qué te ayudo hoy?',
    'Hi! How can I help you today?',
    'Olá! Como posso ajudar hoje?'
  );

  const addBubble = (role, text) => {
    const bubble = document.createElement('div');
    bubble.className = `assistant-test-bubble assistant-test-bubble-${role}`;
    bubble.textContent = text;
    transcript?.appendChild(bubble);
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  };

  button.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) return;
    if (transcript) transcript.innerHTML = '';
    if (quickRow) quickRow.innerHTML = '';

    const name = String(document.getElementById('assistant-name')?.value || '').trim().slice(0, 40);
    const avatar = sanitizeAssistantAvatarValue(document.getElementById('assistant-avatar')?.value);
    const greeting = String(document.getElementById('assistant-greeting')?.value || '').trim().slice(0, 200) || defaultGreeting;
    addBubble('assistant', `${avatar || '🤖'} ${greeting}`.trim());

    const questions = collectAssistantQuickQuestions();
    questions.forEach(question => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'assistant-test-chip';
      chip.textContent = question;
      chip.addEventListener('click', () => {
        addBubble('user', question);
        addBubble('assistant', businessGrowthText(
          'En tu tienda publicada, aquí respondería la IA con tu catálogo y notas.',
          'On your published store, the AI would answer here with your catalog and notes.',
          'Na sua loja publicada, a IA responderia aqui com seu catálogo e notas.'
        ));
      });
      quickRow?.appendChild(chip);
    });
  });
}

// Post-creation re-style: industry directions rendered beside the current
// design. Applying a direction only sets the three top-level selects — the
// existing save path persists theme/designPreset/layoutId in one normalized
// patch, and every other designSettings field keeps its current form value.
let storeNewLookUndoState = null;

function getStoreNewLookDesign() {
  return {
    theme: document.getElementById('store-theme')?.value || '',
    designPreset: document.getElementById('store-design-preset')?.value || '',
    layoutId: document.getElementById('store-layout')?.value || ''
  };
}

function applyStoreDesignSelections(design) {
  const themeSelect = document.getElementById('store-theme');
  const presetSelect = document.getElementById('store-design-preset');
  const layoutSelect = document.getElementById('store-layout');
  if (themeSelect && design.theme) themeSelect.value = design.theme;
  if (presetSelect && design.designPreset) presetSelect.value = design.designPreset;
  if (layoutSelect && design.layoutId) layoutSelect.value = design.layoutId;
  updateStoreSettingsDesignState();
  markSettingsFormDirty();
}

function renderStoreNewLookRow() {
  const container = document.getElementById('store-settings-new-look');
  if (!container || !window.StoreStudio) return;
  const registry = getDesignRegistry();
  const industry = currentStore?.industry || '';
  const storeType = currentStore?.storeType === 'menu' ? 'menu' : 'store';
  const directions = window.StoreStudio.getSurpriseDirections(industry, storeType);
  const current = getStoreNewLookDesign();
  const currentLayout = registry?.getLayoutFamily
    ? registry.getLayoutFamily(current.designPreset || 'essentials', { storeType })
    : 'market';
  const currentLabel = businessGrowthText('Diseño actual', 'Current design', 'Visual atual');
  const applyLabel = businessGrowthText('Aplicar', 'Apply', 'Aplicar');
  const previewConfig = design => ({
    preset: design.designPreset || undefined,
    layoutId: design.layoutId || undefined,
    theme: design.theme || undefined,
    label: design.label || ''
  });

  const currentCard = `
    <div class="store-design-choice-card store-new-look-current">
      ${renderStorefrontChoiceThumbnail(previewConfig({ ...current, layoutId: current.layoutId || currentLayout, label: currentLabel }))}
      <button type="button" class="store-layout-choice" disabled aria-pressed="true">
        <strong>${escapeDashboardText(currentLabel)}</strong>
        <span>${escapeDashboardText(`${getDashboardThemeLabel(current.theme)} · ${getDashboardPresetLabel(current.designPreset)}`)}</span>
      </button>
    </div>`;

  container.innerHTML = currentCard + directions.map(direction => `
    <div class="store-design-choice-card">
      ${renderStorefrontChoiceThumbnail(previewConfig(direction))}
      <button type="button" class="store-layout-choice store-new-look-apply" data-direction-id="${escapeDashboardText(direction.id)}" aria-pressed="false">
        <strong>${escapeDashboardText(direction.label)}</strong>
        <span>${escapeDashboardText(direction.description)}</span>
      </button>
    </div>`).join('');
  mountStorefrontChoiceThumbnails(container);
  window.StoreDesignThumbnails?.mount?.(container);

  container.querySelectorAll('.store-new-look-apply').forEach(button => {
    button.addEventListener('click', () => {
      const direction = directions.find(item => item.id === button.dataset.directionId);
      if (!direction) return;
      const message = businessGrowthText(
        'Esto cambia colores, preset y composición de tu tienda. Los demás ajustes se conservan. ¿Aplicar esta dirección?',
        'This changes your store colors, preset and composition. Other settings are kept. Apply this direction?',
        'Isso muda as cores, a predefinição e a composição da sua loja. As demais configurações são mantidas. Aplicar esta direção?'
      );
      const appConfirm = window.AppConfirm?.confirmSync;
      const confirmed = typeof appConfirm === 'function'
        ? Boolean(appConfirm({
            title: direction.label,
            message,
            confirmLabel: applyLabel,
            cancelLabel: businessGrowthText('Cancelar', 'Cancel', 'Cancelar')
          }))
        : window.confirm(message);
      if (!confirmed) return;
      storeNewLookUndoState = getStoreNewLookDesign();
      applyStoreDesignSelections({ theme: direction.theme, designPreset: direction.designPreset, layoutId: direction.layoutId });
      const undo = document.getElementById('store-new-look-undo');
      if (undo) undo.hidden = false;
    });
  });

  const undo = document.getElementById('store-new-look-undo');
  if (undo && !undo.dataset.newLookWired) {
    undo.dataset.newLookWired = 'true';
    undo.addEventListener('click', () => {
      if (!storeNewLookUndoState) return;
      applyStoreDesignSelections(storeNewLookUndoState);
      storeNewLookUndoState = null;
      undo.hidden = true;
    });
  }
}

function updateStoreSettingsDesignState() {
  const themeSelect = document.getElementById('store-theme');
  const presetSelect = document.getElementById('store-design-preset');
  if (!themeSelect || !presetSelect) return;

  document.querySelectorAll('[data-settings-theme]').forEach(button => {
    const selected = button.dataset.settingsTheme === themeSelect.value;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });

  document.querySelectorAll('[data-settings-preset]').forEach(button => {
    const selected = button.dataset.settingsPreset === presetSelect.value;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });

  const layoutSelect = document.getElementById('store-layout');
  document.querySelectorAll('[data-settings-layout]').forEach(button => {
    const selected = button.dataset.settingsLayout === layoutSelect?.value;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });

  const registry = getDesignRegistry();
  const themeVars = registry?.getThemeVars ? registry.getThemeVars(themeSelect.value) : {};
  const preview = document.getElementById('storefront-mini-preview');
  if (preview) {
    const accentEnabled = document.getElementById('store-accent-enabled')?.checked === true;
    const accentColor = registry?.normalizeAccentColor?.(document.getElementById('store-accent-color')?.value) || '';
    preview.style.setProperty('--preview-primary', (accentEnabled && accentColor) || themeVars?.['--primary-color'] || FALLBACK_THEME_COLORS[themeSelect.value] || '#ff3131');
    preview.dataset.layout = layoutSelect?.value || (registry?.getLayoutFamily ? registry.getLayoutFamily(presetSelect.value) : 'market');
  }

  const name = document.getElementById('mini-preview-name');
  const description = document.getElementById('mini-preview-description');
  if (name) name.textContent = document.getElementById('store-name')?.value || currentStore?.name || 'Mi tienda';
  if (description) description.textContent = document.getElementById('store-description')?.value || currentStore?.description || 'Catálogo listo para vender';
  const heroMedia = document.getElementById('store-hero-media-url');
  if (heroMedia) {
    const rawUrl = heroMedia.value.trim();
    const validUrl = !rawUrl || Boolean(registry?.normalizeHeroMediaUrl?.(rawUrl));
    heroMedia.setCustomValidity(validUrl ? '' : 'Usa una URL HTTPS válida.');
    // A staged file keeps its local preview; otherwise the thumb tracks the URL field.
    if (!document.getElementById('store-hero-media-file')?.files?.length) {
      paintStoreHeroThumb(validUrl ? (registry?.normalizeHeroMediaUrl?.(rawUrl) || '') : '');
    }
  }
  sendStoreSettingsPreview();
}

function collectStoreSettingsDesignSettings() {
  const registry = getDesignRegistry();
  const preset = document.getElementById('store-design-preset')?.value || 'essentials';
  const accentEnabled = document.getElementById('store-accent-enabled')?.checked === true;
  const source = {
    layoutId: document.getElementById('store-layout')?.value || 'market',
    heroStyle: document.getElementById('store-hero-style')?.value || 'centered',
    cardStyle: document.getElementById('store-card-style')?.value || 'soft',
    density: document.getElementById('store-density')?.value || 'comfortable',
    fontPairing: document.getElementById('store-font-pairing')?.value || 'modern',
    radius: document.getElementById('store-radius')?.value || 'rounded',
    imageRatio: document.getElementById('store-image-ratio')?.value || 'square',
    accentColor: accentEnabled ? (document.getElementById('store-accent-color')?.value || '') : '',
    heroMediaUrl: document.getElementById('store-hero-media-url')?.value?.trim() || '',
    heroFocalPoint: document.getElementById('store-hero-focal-point')?.value || 'center',
    reviewsEnabled: document.getElementById('store-reviews-enabled')?.checked !== false,
    ...(document.getElementById('store-section-controls')?.getDesignSettings?.() || {})
  };
  return registry?.normalizeDesignSettings
    ? registry.normalizeDesignSettings(source, preset, currentStore || {})
    : source;
}

function getStoreSettingsPreviewStore() {
  const registry = getDesignRegistry();
  const theme = document.getElementById('store-theme')?.value || '';
  const designPreset = document.getElementById('store-design-preset')?.value || '';
  const patch = {
    name: String(document.getElementById('store-name')?.value || currentStore?.name || '').trim().slice(0, 120),
    description: String(document.getElementById('store-description')?.value || currentStore?.description || '').trim().slice(0, 2000),
    industry: String(document.getElementById('store-industry')?.value || currentStore?.industry || '').trim().slice(0, 120),
    designSettings: collectStoreSettingsDesignSettings()
  };
  if ((registry?.THEME_IDS || []).includes(theme)) patch.theme = theme;
  if ((registry?.DESIGN_PRESET_IDS || []).includes(designPreset)) patch.designPreset = designPreset;
  return patch;
}

function sendStoreSettingsPreview() {
  const frame = document.getElementById('storefront-preview-frame');
  postStoreDesignPreview(frame, getStoreSettingsPreviewStore());
}

function resetStoreLayoutDefaults() {
  const registry = getDesignRegistry();
  if (!registry?.normalizeDesignSettings) return;
  const layoutId = document.getElementById('store-layout')?.value || registry.DEFAULT_LAYOUT || 'market';
  const preset = document.getElementById('store-design-preset')?.value || registry.DEFAULT_PRESET || 'essentials';
  const defaults = registry.normalizeDesignSettings({
    layoutId,
    sectionOrder: registry.LAYOUT_SECTION_ORDERS?.[layoutId],
    hiddenSections: [],
    reviewsEnabled: true
  }, preset, currentStore || {});
  const fields = {
    'store-hero-style': defaults.heroStyle,
    'store-card-style': defaults.cardStyle,
    'store-density': defaults.density,
    'store-font-pairing': defaults.fontPairing,
    'store-radius': defaults.radius,
    'store-image-ratio': defaults.imageRatio,
    'store-hero-focal-point': defaults.heroFocalPoint,
    'store-hero-media-url': ''
  };
  Object.entries(fields).forEach(([id, value]) => {
    const field = document.getElementById(id);
    if (field) field.value = value || '';
  });
  const accentEnabled = document.getElementById('store-accent-enabled');
  const accentColor = document.getElementById('store-accent-color');
  if (accentEnabled) accentEnabled.checked = false;
  if (accentColor) accentColor.disabled = true;
  const reviewsEnabled = document.getElementById('store-reviews-enabled');
  if (reviewsEnabled) reviewsEnabled.checked = true;
  renderStoreSectionControls(defaults);
  updateStoreSettingsDesignState();
  markSettingsFormDirty();
}

function renderStoreSectionControls(settings = {}) {
  const container = document.getElementById('store-section-controls');
  if (!container) return;
  const registry = getDesignRegistry();
  const labels = {
    announcement: 'Anuncio', hero: 'Portada', categories: 'Categorías', featured: 'Destacados',
    catalog: 'Catálogo', trust: 'Confianza', testimonials: 'Testimonios', footer: 'Pie de página'
  };
  const allReorderable = registry?.SECTION_KEYS || ['announcement', 'hero', 'categories', 'featured', 'catalog', 'trust', 'testimonials', 'footer'];
  const hasTestimonials = Array.isArray(currentStore?.testimonials) && currentStore.testimonials.some(item => (
    typeof item === 'string' ? item.trim() : String(item?.quote || '').trim()
  ));
  // Existing testimonial content remains configurable. New stores do not yet
  // have a testimonial editor, so do not advertise a section they cannot fill.
  const reorderable = allReorderable.filter(key => key !== 'testimonials' || hasTestimonials);
  const normalizeKey = key => registry?.normalizeSectionKey?.(key) || key;
  const requestedOrder = (settings.sectionOrder || reorderable).map(normalizeKey);
  container.sectionOrder = requestedOrder.filter((key, index) => reorderable.includes(key) && requestedOrder.indexOf(key) === index);
  reorderable.forEach(key => {
    if (!container.sectionOrder.includes(key)) container.sectionOrder.push(key);
  });
  container.hiddenSections = new Set((settings.hiddenSections || []).map(normalizeKey).filter(key => (
    reorderable.includes(key) && !['catalog', 'footer'].includes(key)
  )));
  container.paintSections = () => {
    const order = container.sectionOrder;
    const hidden = container.hiddenSections;
    const sectionRows = order.map((key, index) => `
      <div class="store-section-row" data-section-key="${key}">
        <label for="store-section-visible-${key}"><input id="store-section-visible-${key}" type="checkbox" data-section-visibility ${hidden.has(key) ? '' : 'checked'} ${key === 'catalog' || key === 'footer' ? 'disabled' : ''}> ${labels[key] || key}</label>
        <span>
          <button type="button" data-move="up" ${index === 0 ? 'disabled' : ''} aria-label="Subir ${labels[key] || key}"><i class="fas fa-arrow-up"></i></button>
          <button type="button" data-move="down" ${index === order.length - 1 ? 'disabled' : ''} aria-label="Bajar ${labels[key] || key}"><i class="fas fa-arrow-down"></i></button>
        </span>
      </div>
    `).join('');
    container.innerHTML = `<h4>Orden y visibilidad de secciones</h4><p class="field-helper">Catálogo y pie de página siempre permanecen visibles.</p>${sectionRows}`;
  };
  if (container.dataset.ready !== 'true') {
    container.addEventListener('click', event => {
      const button = event.target.closest('[data-move]');
      const row = event.target.closest('[data-section-key]');
      if (!button || !row) return;
      const order = container.sectionOrder || [];
      const index = order.indexOf(row.dataset.sectionKey);
      const nextIndex = button.dataset.move === 'up' ? index - 1 : index + 1;
      if (index < 0 || nextIndex < 0 || nextIndex >= order.length) return;
      [order[index], order[nextIndex]] = [order[nextIndex], order[index]];
      container.paintSections?.();
      updateStoreSettingsDesignState();
      markSettingsFormDirty();
    });
    container.addEventListener('change', event => {
      const row = event.target.closest('[data-section-key]');
      if (!row || !event.target.matches('[data-section-visibility]')) return;
      if (event.target.checked) container.hiddenSections.delete(row.dataset.sectionKey);
      else container.hiddenSections.add(row.dataset.sectionKey);
      updateStoreSettingsDesignState();
      markSettingsFormDirty();
    });
    container.getDesignSettings = () => ({
      sectionOrder: [...(container.sectionOrder || [])],
      hiddenSections: [...(container.hiddenSections || [])],
      reviewsEnabled: document.getElementById('store-reviews-enabled')?.checked !== false
    });
    container.dataset.ready = 'true';
  }
  container.paintSections();
}

function setupStorefrontPreviewControls() {
  const preview = document.getElementById('storefront-real-preview');
  const wrap = preview?.querySelector('.storefront-preview-frame-wrap');
  const frame = document.getElementById('storefront-preview-frame');
  if (!preview || !wrap || !frame) return;
  bindStoreDesignPreviewMessages();

  // The selected preview presentation (light/dark, locale, viewport) belongs
  // to the merchant's editing session, not to one iframe document. Locale
  // switches reload the frame; re-applying the stored presentation on every
  // load (and on store switches) keeps the preview stable while unsaved form
  // settings travel through the validated postMessage patch.
  const applyStoredPreviewTheme = () => {
    const theme = preview.dataset.previewTheme;
    if (!theme || !frame.contentDocument) return;
    frame.contentDocument.documentElement.setAttribute('data-theme', theme);
    frame.contentDocument.body?.classList.toggle('dark-mode', theme === 'dark');
  };
  const previewUrlForStore = storeId => {
    const locale = preview.dataset.previewLocale;
    return `store.html?id=${encodeURIComponent(storeId)}&preview=1${locale ? `&lang=${locale}` : ''}`;
  };

  if (currentStore?.id && frame.dataset.storeId !== currentStore.id) {
    frame.dataset.storeId = currentStore.id;
    frame.dataset.previewReady = 'false';
    frame.src = previewUrlForStore(currentStore.id);
  }
  if (preview.dataset.controlsReady === 'true') {
    applyStoredPreviewTheme();
    return;
  }
  frame.addEventListener('load', () => {
    sendStoreSettingsPreview();
    applyStoredPreviewTheme();
    // The storefront may settle its own theme after its scripts run; the
    // merchant's explicit choice wins once more, bounded.
    setTimeout(applyStoredPreviewTheme, 400);
  });
  preview.addEventListener('click', event => {
    const button = event.target.closest('button[data-preview-size], button[data-preview-theme], button[data-preview-locale]');
    if (!button) return;
    const groupAttribute = button.hasAttribute('data-preview-size') ? 'data-preview-size'
      : button.hasAttribute('data-preview-theme') ? 'data-preview-theme' : 'data-preview-locale';
    preview.querySelectorAll(`button[${groupAttribute}]`).forEach(item => item.setAttribute('aria-pressed', item === button ? 'true' : 'false'));
    if (button.dataset.previewSize) wrap.dataset.size = button.dataset.previewSize;
    if (button.dataset.previewTheme) {
      preview.dataset.previewTheme = button.dataset.previewTheme;
      applyStoredPreviewTheme();
    }
    if (button.dataset.previewLocale && currentStore?.id) {
      preview.dataset.previewLocale = button.dataset.previewLocale;
      frame.dataset.previewReady = 'false';
      frame.src = previewUrlForStore(currentStore.id);
    }
  });
  preview.dataset.controlsReady = 'true';
}

function businessGrowthText(es, en, pt) {
  const locale = typeof window.resolveLocale === 'function'
    ? window.resolveLocale()
    : String(window.I18N?.currentLanguage || document.documentElement.lang || 'es').toLowerCase().split('-')[0];
  return locale === 'en' ? en : locale === 'pt' ? pt : es;
}

function getCreationSourceLocale() {
  const locale = document.getElementById('business-source-locale')?.value || getCreationDraft()?.sourceLocale ||
    window.I18N?.currentLanguage || document.documentElement.lang;
  return window.StoreStudio?.normalizeLocale?.(locale) || (['en', 'pt'].includes(locale) ? locale : 'es');
}

async function openStoreTranslationPanel(storeId) {
  if (!storeId || !window.StoreApi) return;
  document.getElementById('store-translation-review-panel')?.remove();
  const business = resolveCreationBusiness(storeId);
  const sourceLocale = ['es', 'en', 'pt'].includes(business.defaultLocale) ? business.defaultLocale : 'es';
  const panel = document.createElement('section');
  panel.id = 'store-translation-review-panel';
  panel.className = 'ai-form-panel';
  panel.setAttribute('aria-label', businessGrowthText('Traducir catálogo', 'Translate catalog', 'Traduzir catálogo'));
  panel.setAttribute('tabindex', '-1');
  const title = document.createElement('h3');
  title.textContent = businessGrowthText('Traduce y revisa antes de publicar', 'Translate and review before publishing', 'Traduza e revise antes de publicar');
  const intro = document.createElement('p');
  intro.textContent = businessGrowthText(
    'Las traducciones se guardan como borrador. Puedes continuar más tarde sin perder el progreso.',
    'Translations are saved as drafts. You can continue later without losing progress.',
    'As traduções são salvas como rascunho. Você pode continuar depois sem perder o progresso.'
  );
  const label = document.createElement('label');
  label.textContent = businessGrowthText('Idioma del catálogo', 'Catalog language', 'Idioma do catálogo');
  const select = document.createElement('select');
  select.id = 'store-translation-target';
  label.htmlFor = select.id;
  const names = { es: 'Español', en: 'English', pt: 'Português' };
  ['es', 'en', 'pt'].filter(locale => locale !== sourceLocale).forEach(locale => {
    const option = document.createElement('option');
    option.value = locale;
    option.textContent = names[locale];
    select.appendChild(option);
  });
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const translate = document.createElement('button');
  translate.type = 'button';
  translate.className = 'btn btn-outline';
  translate.textContent = businessGrowthText('Traducir / continuar', 'Translate / continue', 'Traduzir / continuar');
  const review = document.createElement('div');
  review.style.cssText = 'max-height:360px;overflow:auto;overflow-wrap:anywhere;margin:12px 0;';
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn btn-outline';
  next.textContent = businessGrowthText('Ver siguientes traducciones', 'Review next translations', 'Ver próximas traduções');
  next.hidden = true;
  const consentLabel = document.createElement('label');
  const consent = document.createElement('input');
  consent.type = 'checkbox';
  consentLabel.append(consent, document.createTextNode(businessGrowthText(' Revisé todas las traducciones y quiero habilitar este idioma.', ' I reviewed every translation and want to enable this language.', ' Revisei todas as traduções e quero habilitar este idioma.')));
  const activate = document.createElement('button');
  activate.type = 'button';
  activate.className = 'btn btn-primary';
  activate.textContent = businessGrowthText('Habilitar idioma revisado', 'Enable reviewed language', 'Habilitar idioma revisado');
  activate.disabled = true;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-outline';
  close.textContent = businessGrowthText('Cerrar', 'Close', 'Fechar');
  close.addEventListener('click', () => panel.remove());
  panel.append(title, intro, label, select, translate, status, review, next, consentLabel, activate, close);
  const settingsPanel = document.getElementById('store-translation-status')?.closest?.('.settings-panel');
  if (settingsPanel) settingsPanel.open = true;
  const host = settingsPanel?.querySelector('.settings-panel-body') || document.getElementById('store-section') || document.querySelector('main') || document.body;
  host.appendChild(panel);
  panel.focus();
  let nextOffset = null;
  let reviewHash = null;
  let progress = null;
  let busy = false;
  const request = (action, extra = {}) => window.StoreApi.authenticatedRequest('/api/stores/translate', { body: { storeId, targetLocale: select.value, action, ...extra } });
  function setBusy(value) {
    busy = value;
    select.disabled = value;
    translate.disabled = value || progress?.readyForReview === true;
    next.disabled = value;
    activate.disabled = value || !consent.checked || !progress?.readyForReview || nextOffset !== null;
  }
  function showProgress(data) {
    progress = data;
    status.textContent = businessGrowthText(
      `${data.completed} de ${data.total} elementos traducidos. ${data.readyForReview ? 'Revisa el contenido para habilitar el idioma.' : 'Continúa para completar el catálogo.'}`,
      `${data.completed} of ${data.total} items translated. ${data.readyForReview ? 'Review the content to enable the language.' : 'Continue to complete your catalog.'}`,
      `${data.completed} de ${data.total} itens traduzidos. ${data.readyForReview ? 'Revise o conteúdo para habilitar o idioma.' : 'Continue para completar o catálogo.'}`
    );
  }
  function flatten(value) {
    return Object.values(value || {}).flatMap(item => typeof item === 'object' && item !== null ? flatten(item) : item ? [String(item)] : []);
  }
  async function loadReview(offset = 0) {
    const data = await request('status', { reviewOffset: offset });
    if (offset > 0 && reviewHash !== data.reviewHash) {
      await loadReview(0);
      return;
    }
    reviewHash = data.reviewHash;
    showProgress(data);
    if (offset === 0) { review.replaceChildren(); consent.checked = false; }
    for (const item of data.review || []) {
      const article = document.createElement('article');
      const original = document.createElement('p');
      original.textContent = flatten(item.original).join(' · ');
      const translated = document.createElement('p');
      translated.textContent = item.current ? flatten(item.translation).join(' · ') : businessGrowthText('Traducción pendiente', 'Translation pending', 'Tradução pendente');
      article.append(original, translated);
      article.style.cssText = 'border-bottom:1px solid var(--border-color,#ddd);padding:8px 0;';
      review.appendChild(article);
    }
    nextOffset = data.nextReviewOffset;
    next.hidden = nextOffset === null;
    consent.disabled = !data.readyForReview || nextOffset !== null;
  }
  async function run(task) {
    if (busy) return;
    setBusy(true);
    try { await task(); }
    catch (error) {
      console.warn('Catalog translation action failed:', error.message);
      status.textContent = error.code === 'translation_activation_too_large'
        ? businessGrowthText('La activación admite hasta 400 elementos entre tienda, categorías y productos. Tus borradores siguen guardados.', 'Activation supports up to 400 entries across the store, categories and products. Your drafts remain saved.', 'A ativação aceita até 400 itens entre loja, categorias e produtos. Seus rascunhos continuam salvos.')
        : businessGrowthText('No pudimos terminar. El progreso guardado se conserva; espera un momento y vuelve a intentar.', 'We could not finish. Saved progress is retained; wait a moment and try again.', 'Não foi possível concluir. O progresso salvo foi mantido; aguarde um momento e tente novamente.');
      consent.checked = false;
    }
    finally { setBusy(false); }
  }
  translate.addEventListener('click', () => run(async () => { showProgress(await request('translate')); await loadReview(); }));
  next.addEventListener('click', () => run(() => loadReview(nextOffset)));
  select.addEventListener('change', () => run(() => loadReview()));
  consent.addEventListener('change', () => setBusy(false));
  activate.addEventListener('click', () => run(async () => {
    await request('activate', { reviewed: consent.checked, reviewHash });
    business.enabledLocales = [...new Set([...(business.enabledLocales || [sourceLocale]), select.value])];
    if (currentStore?.id === storeId) currentStore.enabledLocales = business.enabledLocales;
    status.textContent = businessGrowthText('Idioma habilitado. Abre la vista previa para comprobarlo.', 'Language enabled. Open the preview to check it.', 'Idioma habilitado. Abra a prévia para conferir.');
    consent.checked = false;
  }));
  await run(() => loadReview());
}

function setupStoreTranslationAction() {
  const button = document.getElementById('generate-store-translation');
  if (!button) return;
  button.textContent = businessGrowthText('Traducir catálogo', 'Translate catalog', 'Traduzir catálogo');
  if (button.dataset.ready === 'true') return;
  button.addEventListener('click', () => { void openStoreTranslationPanel(currentStore?.id); });
  button.dataset.ready = 'true';
}

function getCreationSuccessCopy(method) {
  const titles = {
    ai: businessGrowthText('Tienda creada con IA', 'Store created with AI', 'Loja criada com IA'),
    template: businessGrowthText('Plantilla lista', 'Template ready', 'Modelo pronto'),
    manual: businessGrowthText('Tienda vacía creada', 'Empty store created', 'Loja vazia criada'),
    import: businessGrowthText('Borrador creado', 'Draft created', 'Rascunho criado')
  };
  const actions = [
    { action: 'preview', label: businessGrowthText('Ver borrador', 'Preview draft', 'Ver rascunho'), icon: 'fa-external-link-alt' },
    { action: 'publish-checklist', label: businessGrowthText('Antes de publicar', 'Before publishing', 'Antes de publicar'), icon: 'fa-clipboard-check' },
    { action: method === 'import' || method === 'manual' ? 'import' : 'products', label: businessGrowthText(method === 'import' || method === 'manual' ? 'Importar productos' : 'Editar productos', method === 'import' || method === 'manual' ? 'Import products' : 'Edit products', method === 'import' || method === 'manual' ? 'Importar produtos' : 'Editar produtos'), icon: 'fa-box' },
    { action: 'translate', label: businessGrowthText('Traducir catálogo', 'Translate catalog', 'Traduzir catálogo'), icon: 'fa-language' },
    { action: 'design', label: businessGrowthText('Personalizar diseño', 'Customize design', 'Personalizar design'), icon: 'fa-palette' }
  ];
  return {
    title: titles[method] || titles.manual,
    message: businessGrowthText('Revisa productos, precios, existencias y datos del negocio antes de publicar.', 'Review products, prices, stock and business details before publishing.', 'Revise produtos, preços, estoque e dados do negócio antes de publicar.'),
    actions
  };
}

function resolveCreationBusiness(businessId) {
  const localStores = Array.isArray(allBusinesses) ? allBusinesses : [];
  return localStores.find(store => store.id === businessId) ||
    (currentStore?.id === businessId ? currentStore : null) ||
    currentStore ||
    {};
}

function getCreationReadinessItems(method, businessId, creationResult = {}) {
  const business = resolveCreationBusiness(businessId);
  const storeProducts = Array.isArray(products) ? products.filter(product => !businessId || !product.storeId || product.storeId === businessId) : [];
  const storeCategories = Array.isArray(categories) ? categories.filter(category => !businessId || !category.storeId || category.storeId === businessId) : [];
  const authoritativeProductCount = Number.isInteger(creationResult.productCount) ? creationResult.productCount : storeProducts.length;
  const authoritativeCategoryCount = Number.isInteger(creationResult.categoryCount) ? creationResult.categoryCount : storeCategories.length;
  const productsWithPhotos = storeProducts.filter(product => product.imageUrl || product.image || product.photoUrl).length;
  const hasSellableProduct = storeProducts.some(product => product.available !== false && product.active !== false && (typeof product.stock !== 'number' || product.stock > 0));
  const hasOrderChannel = window.MiniTiendAIStoreCapabilities?.resolve?.(business)?.hasOrderChannel === true
    || window.hasVerifiedPublicationPaymentChannel?.(business) === true;
  const published = window.MiniTiendAIStorePublication?.isStorePublished?.(business) === true;
  return [
    { required: true, done: Boolean(business.name?.trim() && business.description?.trim()), label: businessGrowthText('Nombre y descripción de la tienda', 'Store name and description', 'Nome e descrição da loja') },
    { required: true, done: hasSellableProduct, label: businessGrowthText('Al menos un producto disponible con existencias', 'At least one available product in stock', 'Pelo menos um produto disponível em estoque') },
    { required: true, done: hasOrderChannel, label: businessGrowthText('WhatsApp, enlace de pago válido o pago integrado habilitado', 'Valid WhatsApp, payment link or enabled integrated payments', 'WhatsApp, link de pagamento válido ou pagamento integrado habilitado') },
    { required: false, done: authoritativeProductCount >= 3, label: businessGrowthText('Agrega al menos 3 productos antes de compartir', 'Add at least 3 products before sharing', 'Adicione pelo menos 3 produtos antes de compartilhar') },
    { required: false, done: authoritativeCategoryCount > 0, label: businessGrowthText('Organiza tus productos en categorías', 'Organize products into categories', 'Organize os produtos em categorias') },
    { required: false, done: storeProducts.length > 0 && productsWithPhotos / storeProducts.length >= 0.7, label: businessGrowthText('Revisa las fotos y reemplaza los ejemplos', 'Review photos and replace the examples', 'Revise as fotos e substitua os exemplos') },
    { required: false, done: Boolean(business.phone), label: businessGrowthText('Agrega WhatsApp para recibir pedidos', 'Add WhatsApp to receive orders', 'Adicione WhatsApp para receber pedidos') },
    { required: false, done: published, label: businessGrowthText('Publica cuando termines de revisar el borrador', 'Publish when you finish reviewing the draft', 'Publique quando terminar de revisar o rascunho') }
  ];
}

function renderCreationReadinessList(method, businessId, creationResult = {}) {
  const items = getCreationReadinessItems(method, businessId, creationResult);
  return `
    <ul class="creation-readiness-list" style="list-style:none; padding:0; margin:10px 0 0; display:grid; gap:6px;">
      ${items.map(item => `
        <li style="display:flex; align-items:center; gap:8px; font-size:.85rem; color:var(--text-secondary,#4b5563);">
          <i class="fas ${item.done ? 'fa-check-circle' : 'fa-exclamation-circle'}" style="color:${item.done ? '#10b981' : '#f59e0b'};"></i>
          <span>${escapeDashboardText(item.label)} <small>(${item.required ? businessGrowthText('Requerido', 'Required', 'Obrigatório') : businessGrowthText('Recomendado', 'Recommended', 'Recomendado')})</small></span>
        </li>
      `).join('')}
    </ul>
  `;
}

async function runCreationSuccessAction(action, businessId) {
  switch (action) {
    case 'preview':
      if (businessId) viewBusinessStore(businessId);
      break;
    case 'products':
      if (typeof showSection === 'function') showSection('products');
      break;
    case 'design':
      if (typeof showSection === 'function') showSection('store');
      break;
    case 'publish-checklist':
      if (typeof showSection === 'function') showSection('deploy');
      break;
    case 'translate':
      if (typeof showSection === 'function') showSection('store');
      await openStoreTranslationPanel(businessId);
      break;
    case 'add-product':
      if (typeof showSection === 'function') showSection('products');
      window.setTimeout(() => {
        if (typeof showProductModal === 'function') {
          showProductModal();
        }
      }, 120);
      break;
    case 'import':
      if (typeof showSection === 'function') showSection('import');
      window.setTimeout(() => {
        if (typeof openImportModal === 'function') {
          openImportModal();
        } else if (typeof ImportFeature !== 'undefined' && ImportFeature.open) {
          ImportFeature.open();
        }
      }, 120);
      break;
  }
}

function showCreationSuccessPanel(method, businessId, businessName = '', creationResult = {}) {
  const copy = getCreationSuccessCopy(method);
  document.querySelectorAll('.creation-success-panel').forEach(panel => panel.remove());

  const panel = document.createElement('div');
  panel.className = 'creation-success-panel';
  panel.setAttribute('role', 'status');
  panel.setAttribute('aria-live', 'polite');
  panel.innerHTML = `
    <button type="button" class="creation-success-close" aria-label="${businessGrowthText('Cerrar', 'Close', 'Fechar')}">&times;</button>
    <div class="creation-success-icon"><i class="fas fa-check"></i></div>
    <div class="creation-success-content">
      <strong>${escapeDashboardText(copy.title)}</strong>
      <span>${escapeDashboardText(businessName || businessGrowthText('Tu negocio', 'Your business', 'Seu negócio'))} · ${escapeDashboardText(copy.message)}</span>
      ${renderCreationReadinessList(method, businessId, creationResult)}
      <div class="creation-success-actions">
        ${copy.actions.map(action => `
          <button type="button" class="btn btn-small ${action.action === 'preview' ? 'btn-primary' : 'btn-outline'}" data-success-action="${escapeDashboardText(action.action)}">
            <i class="fas ${escapeDashboardText(action.icon)}"></i> ${escapeDashboardText(action.label)}
          </button>
        `).join('')}
      </div>
    </div>
  `;

  document.body.appendChild(panel);
  if (typeof window.refreshVerifiedPublishReadiness === 'function') {
    void window.refreshVerifiedPublishReadiness(resolveCreationBusiness(businessId)).then(() => {
      if (!panel.isConnected) return;
      const list = panel.querySelector('.creation-readiness-list');
      if (list) list.outerHTML = renderCreationReadinessList(method, businessId, creationResult);
    });
  }
  panel.querySelector('.creation-success-close')?.addEventListener('click', () => panel.remove());
  panel.querySelectorAll('[data-success-action]').forEach(button => {
    button.addEventListener('click', async () => {
      await runCreationSuccessAction(button.getAttribute('data-success-action'), businessId);
      panel.remove();
    });
  });

  window.setTimeout(() => {
    panel.classList.add('visible');
  }, 20);
}

function rememberCreationSuccess(method, businessId, businessName, creationResult = {}) {
  try {
    window.sessionStorage.setItem(CREATION_SUCCESS_STORAGE_KEY, JSON.stringify({
      method,
      businessId,
      businessName,
      categoryCount: Number.isInteger(creationResult.categoryCount) ? creationResult.categoryCount : undefined,
      productCount: Number.isInteger(creationResult.productCount) ? creationResult.productCount : undefined
    }));
  } catch (error) {
    console.warn('Could not persist creation success state:', error);
  }
}

function consumeCreationSuccess() {
  try {
    const rawValue = window.sessionStorage.getItem(CREATION_SUCCESS_STORAGE_KEY);
    if (!rawValue) return null;
    window.sessionStorage.removeItem(CREATION_SUCCESS_STORAGE_KEY);
    return JSON.parse(rawValue);
  } catch (error) {
    console.warn('Could not read creation success state:', error);
    return null;
  }
}

// Load all businesses for the user
async function loadAllBusinesses(options = {}) {
  try {
    const storesSnapshot = await firebase.firestore()
      .collection('stores')
      .where('userId', '==', currentUser.uid)
      .get();
    const pendingCreationSuccess = consumeCreationSuccess();

    allBusinesses = storesSnapshot.docs.map(doc => normalizeDashboardStoreDesign({
      id: doc.id,
      ...doc.data()
    }));
    // Render business cards
    renderBusinessCards();

    // Update business switcher
    updateBusinessSwitcher();

    // If no businesses, show creation modal
    if (allBusinesses.length === 0) {
      cleanupRealTimeListeners();
      currentStore = null;
      products = [];
      categories = [];
      orders = [];
      if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
      const selectedContent = document.getElementById('selected-business-content');
      const cardsGrid = document.getElementById('business-cards-grid');
      if (selectedContent) selectedContent.style.display = 'none';
      if (cardsGrid) cardsGrid.style.display = 'grid';
      if (typeof window.refreshStoreLifecycleUi === 'function') window.refreshStoreLifecycleUi(null);
      if (!isStoreStudioEnabled() && options.showCreationPrompt !== false) {
        setTimeout(() => {
          showBusinessCreationModal();
        }, 1000);
      }
    } else {
      const pendingBusiness = pendingCreationSuccess?.businessId
        ? allBusinesses.find(business => business.id === pendingCreationSuccess.businessId)
        : null;
      // Load the pending or first business by default
      if (pendingBusiness) {
        await selectBusiness(pendingBusiness.id);
        window.setTimeout(() => {
          showCreationSuccessPanel(
            pendingCreationSuccess.method || 'ai',
            pendingBusiness.id,
            pendingCreationSuccess.businessName || pendingBusiness.name,
            pendingCreationSuccess
          );
        }, 500);
      } else {
        const preferredBusiness = options.preferredBusinessId
          ? allBusinesses.find(business => business.id === options.preferredBusinessId)
          : null;
        const refreshedCurrent = currentStore
          ? allBusinesses.find(business => business.id === currentStore.id)
          : null;
        const activeBusiness = allBusinesses.find(business => (
          window.MiniTiendAIStoreLifecycle?.isStoreActive(business) !== false
        ));
        const nextBusiness = preferredBusiness || refreshedCurrent || activeBusiness || allBusinesses[0];
        if (nextBusiness && (options.refreshSelection === true || currentStore !== nextBusiness)) {
          await selectBusiness(nextBusiness.id, { notify: options.notifySelection !== false });
        }
      }
    }
  } catch (error) {
    console.error('Error loading businesses:', error);
    showNotification('Error al cargar los negocios.', 'error');
  }
}

// Load store data (for backward compatibility)
async function loadStoreData() {
  await loadAllBusinesses();
}

// Duplicate active-name guard, client side of api/lib/store-limits.js: trim +
// case-folded comparison against the owner's non-archived businesses. Same
// key logic, so what the dashboard rejects locally is what the API rejects
// on the server (and vice versa).
function findActiveBusinessNameConflict(name) {
  const targetKey = String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!targetKey) return null;
  return (allBusinesses || []).find(business => (
    business &&
    window.MiniTiendAIStoreLifecycle?.isStoreActive?.(business) !== false &&
    String(business.name ?? business.storeName ?? '').trim().replace(/\s+/g, ' ').toLowerCase() === targetKey
  )) || null;
}

async function createBusinessViaApi(source, store, categories = [], products = [], operationKey = '') {
  if (!window.StoreApi) {
    throw new Error('Actualiza la página para usar el creador seguro.');
  }
  // Fail fast with the exact server copy instead of a failed round-trip.
  const nameConflict = findActiveBusinessNameConflict(store?.name);
  if (nameConflict) {
    throw Object.assign(
      new Error(`Ya tienes otro negocio activo llamado "${String(store?.name || '').trim()}". Usa un nombre diferente para no confundir tus pedidos.`),
      { code: 'store_name_already_used' }
    );
  }
  const creationModal = document.getElementById('business-creation-modal');
  const isCreationModalOpen = creationModal?.classList.contains('show') &&
    !creationModal.classList.contains('hidden');
  const modalOperationKey = !operationKey && isCreationModalOpen
    ? window.getDashboardModalOperationKey?.(creationModal, 'business')
    : '';
  return window.StoreApi.createStore({
    source,
    store: {
      ...store,
      defaultLocale: store.defaultLocale || 'es',
      enabledLocales: store.enabledLocales || [store.defaultLocale || 'es']
    },
    categories,
    products,
    idempotencyKey: operationKey || modalOperationKey || `${source}-${crypto.randomUUID()}`
  });
}

function applyStoreStudioCreationPreferences(store) {
  if (!store || !isStoreStudioEnabled()) return store;
  const draft = persistCreationDraft() || getCreationDraft();
  const sourceLocale = window.StoreStudio.normalizeLocale(draft?.sourceLocale);
  const effectiveDesign = getStoreStudioEffectiveDesign(store);
  store.defaultLocale = sourceLocale;
  store.enabledLocales = [sourceLocale];
  store.theme = effectiveDesign.theme;
  store.designPreset = effectiveDesign.designPreset;
  store.designSettings = effectiveDesign.designSettings;
  store.designVersion = effectiveDesign.designVersion;
  return store;
}

// Show unified store creation modal - integrates all creation methods
function showStoreCreationModal() {
  // Use the enhanced business creation modal instead
  showBusinessCreationModal();
}

// Create store manually
async function createStoreManually(storeType = 'store') {
  try {
    const permission = await canCreateStore(currentUser.uid, storeType);
    if (!permission.canCreate) {
      showNotification(permission.message || 'No puedes crear más tiendas.', 'error');
      return;
    }

    const defaultName = storeType === 'menu' ? 'Mi Menú Digital' : 'Mi Tienda';
    const defaultDescription = storeType === 'menu'
      ? 'Menú digital para restaurante'
      : 'Descripción de mi tienda';
    const defaultIndustry = storeType === 'menu' ? 'Gastronomía' : 'Comercio';

    const defaultStore = {
      userId: currentUser.uid,
      name: defaultName,
      description: defaultDescription,
      email: currentUser.email,
      phone: '',
      address: '',
      theme: 'red',
      designPreset: '',
      industry: defaultIndustry,
      keywords: '',
      hours: '',
      instagram: '',
      facebook: '',
      tiktok: '',
      twitter: '',
      youtube: '',
      linkedin: '',
      storeType: storeType,
      isAIGenerated: false,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    normalizeDashboardStoreDesign(defaultStore, {
      storeType,
      industry: defaultIndustry,
      name: defaultName,
      description: defaultDescription
    });

    const creation = await createBusinessViaApi('manual', defaultStore);
    const docRef = { id: creation.storeId };

    currentStore = { id: docRef.id, ...defaultStore };
    if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
    populateStoreForm();
    updateDashboardStats();
    updateStoreUrl();
    showNotification('Tienda creada exitosamente', 'success');
    showCreationSuccessPanel('manual', docRef.id, defaultName);
  } catch (error) {
    console.error('Error creating store manually:', error);
    showNotification(
      error?.code === 'store_name_already_used' && error.message ? error.message : 'Error al crear la tienda.',
      'error'
    );
  }
}

function buildStoreCraftAIContext(storeType = 'store', storeName = '', phone = '', storeDescription = '', operationKey = '') {
  const draftOverrides = operationKey ? { step: 4, operationKey } : { step: 4 };
  const draft = isStoreStudioEnabled() ? (persistCreationDraft(draftOverrides) || getCreationDraft()) : null;
  const effectiveDesign = isStoreStudioEnabled()
    ? getStoreStudioEffectiveDesign({
        storeType,
        name: storeName,
        description: storeDescription,
        industry: draft?.industry || ''
      })
    : null;
  return {
    storeType,
    storeName,
    storeDescription,
    whatsappNumber: phone,
    sourceLocale: draft?.sourceLocale || 'es',
    industry: draft?.industry || '',
    // Store Studio resolves Auto before generation so the reviewed preview and
    // the server-enforced AI result share one exact visual contract.
    theme: effectiveDesign?.theme || draft?.theme || '',
    designPreset: effectiveDesign?.designPreset || draft?.designPreset || '',
    layoutId: effectiveDesign?.designSettings?.layoutId || draft?.layoutId || '',
    operationKey: operationKey || draft?.operationKey || ''
  };
}

function openStoreCraftAIForBusiness(storeType = 'store', storeName = '', phone = '', storeDescription = '', preparedContext = null) {
  // The business modal resets synchronously when it closes. Accepting a
  // pre-close snapshot keeps Store Studio choices intact across that boundary.
  const context = preparedContext
    ? { ...preparedContext }
    : buildStoreCraftAIContext(storeType, storeName, phone, storeDescription);

  if (typeof StoreCraftAI !== 'undefined' && typeof StoreCraftAI.open === 'function') {
    StoreCraftAI.open(context);
    return;
  }

  const params = new URLSearchParams({
    type: storeType,
    name: storeName,
    phone,
    description: storeDescription
  });
  window.location.href = `dashboard.html?${params.toString()}#ai-assistant`;
}

// Create store with AI — 100% free, no usage limits
async function createStoreWithAI(storeType = 'store') {
  openStoreCraftAIForBusiness(storeType);
}

// Currency select options mirror the server's GENERATION_CURRENCIES list; the
// current value wins even when a legacy store holds a code outside it.
function populateStoreCurrencySelect(value) {
  const select = document.getElementById('store-currency');
  if (!select) return;
  const current = window.StoreFormat?.normalizeCurrency?.(value) || 'MXN';
  const codes = [...(Array.isArray(window.StoreFormat?.STORE_CURRENCIES) ? window.StoreFormat.STORE_CURRENCIES : ['MXN'])];
  if (!codes.includes(current)) codes.unshift(current);
  select.innerHTML = '';
  codes.forEach(code => {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = `${code} — ${currencySelectLabel(code)}`;
    option.selected = code === current;
    select.appendChild(option);
  });
}

function currencySelectLabel(code) {
  const labels = {
    MXN: 'Peso mexicano', USD: 'Dólar estadounidense', EUR: 'Euro', CAD: 'Dólar canadiense',
    GBP: 'Libra esterlina', CHF: 'Franco suizo', PLN: 'Es złoty polaco',
    BRL: 'Real brasileño', ARS: 'Peso argentino', CLP: 'Peso chileno',
    COP: 'Peso colombiano', PEN: 'Sol peruano', UYU: 'Peso uruguayo',
    BOB: 'Boliviano', PYG: 'Guaraní paraguayo', GTQ: 'Quetzal guatemalteco',
    DOP: 'Peso dominicano', CRC: 'Colón costarricense'
  };
  return labels[code] || code;
}

// Populate store form
function populateStoreForm() {
  if (!currentStore) {
    return;
  }

  const form = document.getElementById('store-form');
  if (!form) {
    return;
  }

  // Realtime snapshots and section navigation must not replace a merchant's
  // current draft. Selecting another business still loads its own settings.
  if (form.dataset.settingsStoreId === currentStore.id &&
      (form.dataset.dirty === 'true' || form.dataset.settingsSaving === 'true')) return;
  form.dataset.settingsStoreId = currentStore.id;

  try {
    const normalizedDesign = normalizeDashboardStoreDesign(currentStore);
    form.querySelector('#store-name').value = currentStore.name || '';
    form.querySelector('#store-description').value = currentStore.description || '';
    form.querySelector('#store-email').value = currentStore.email || '';
    form.querySelector('#store-phone').value = currentStore.phone || '';
    form.querySelector('#store-address').value = currentStore.address || '';
    form.querySelector('#store-theme').value = normalizedDesign.theme || 'red';
    const designPresetField = form.querySelector('#store-design-preset');
    if (designPresetField) {
      designPresetField.value = normalizedDesign.designPreset || 'essentials';
    }
    form.querySelector('#store-industry').value = currentStore.industry || 'Comercio';

    // Handle store type (business type)
    const storeTypeField = form.querySelector('#store-type');
    if (storeTypeField) {
      storeTypeField.value = currentStore.storeType || 'store';
      storeTypeField.disabled = true;
      storeTypeField.setAttribute('aria-disabled', 'true');
    }

    // Handle keywords array or string
    const keywords = currentStore.keywords;
    if (Array.isArray(keywords)) {
      form.querySelector('#store-keywords').value = keywords.join(', ');
    } else {
      form.querySelector('#store-keywords').value = keywords || '';
    }

    const seo = currentStore.seo || {};
    const seoTitle = form.querySelector('#store-seo-title');
    const seoDescription = form.querySelector('#store-seo-description');
    const seoSlogan = form.querySelector('#store-seo-slogan');
    const seoSocialBio = form.querySelector('#store-seo-social-bio');
    const seoWhatsapp = form.querySelector('#store-seo-whatsapp');
    if (seoTitle) seoTitle.value = seo.metaTitle || seo.seoTitle || seo.title || '';
    if (seoDescription) seoDescription.value = seo.metaDescription || seo.description || '';
    if (seoSlogan) seoSlogan.value = seo.slogan || seo.storeSlogan || '';
    if (seoSocialBio) seoSocialBio.value = seo.socialBio || seo.instagramBio || '';
    if (seoWhatsapp) seoWhatsapp.value = seo.whatsappWelcome || seo.marketingCopy || '';

    // Handle business hours field
    form.querySelector('#store-hours').value = currentStore.businessHours || currentStore.hours || '';

    // Handle storefront merchandising copy (AI-generated or merchant-edited)
    const merchandising = currentStore.merchandising || {};
    const merchField = (id, value) => {
      const field = form.querySelector(id);
      if (field) field.value = value || '';
    };
    merchField('#store-merch-headline', merchandising.heroHeadline);
    merchField('#store-merch-subheadline', merchandising.heroSubheadline);
    merchField('#store-merch-announcement', merchandising.announcement);
    merchField('#store-merch-badges', Array.isArray(merchandising.trustBadges) ? merchandising.trustBadges.join('\n') : '');
    merchField('#store-merch-featured', Array.isArray(merchandising.featuredProductNames) ? merchandising.featuredProductNames.join(', ') : '');

    // Handle social media fields (both direct and nested)
    const socialMedia = currentStore.socialMedia || {};
    form.querySelector('#store-instagram').value = currentStore.instagram || socialMedia.instagram || '';
    form.querySelector('#store-facebook').value = currentStore.facebook || socialMedia.facebook || '';
    form.querySelector('#store-tiktok').value = currentStore.tiktok || socialMedia.tiktok || '';
    form.querySelector('#store-twitter').value = currentStore.twitter || socialMedia.twitter || '';
    form.querySelector('#store-youtube').value = currentStore.youtube || socialMedia.youtube || '';
    form.querySelector('#store-linkedin').value = currentStore.linkedin || socialMedia.linkedin || '';

    // Handle Payment Links
    populateStoreCurrencySelect(currentStore.currency);
    form.querySelector('#store-paypal-me').value = currentStore.paypalMeLink || '';
    form.querySelector('#store-mercadopago-link').value = currentStore.mercadoPagoLink || '';

    // Handle Telegram Notification Settings (bot token is server-side only)
    const telegramChatInput = form.querySelector('#store-telegram-chat-id');
    if (telegramChatInput) telegramChatInput.value = currentStore.telegramChatId || '';

    // Handle personalized AI assistant settings (absent config = enabled defaults)
    const assistantConfig = (currentStore.assistant && typeof currentStore.assistant === 'object') ? currentStore.assistant : {};
    const assistantEnabledInput = form.querySelector('#assistant-enabled');
    const assistantNameInput = form.querySelector('#assistant-name');
    const assistantToneInput = form.querySelector('#assistant-tone');
    const assistantGreetingInput = form.querySelector('#assistant-greeting');
    const assistantInstructionsInput = form.querySelector('#assistant-instructions');
    if (assistantEnabledInput) assistantEnabledInput.checked = assistantConfig.enabled !== false;
    if (assistantNameInput) assistantNameInput.value = assistantConfig.name || '';
    if (assistantToneInput) assistantToneInput.value = ['friendly', 'professional', 'fun', 'formal'].includes(assistantConfig.tone) ? assistantConfig.tone : 'friendly';
    if (assistantGreetingInput) assistantGreetingInput.value = assistantConfig.greeting || '';
    if (assistantInstructionsInput) assistantInstructionsInput.value = assistantConfig.instructions || '';
    populateAssistantPersonaControls(assistantConfig);
    renderAssistantUsageNote(currentStore.assistantUsage);
    wireAssistantDraftButton(currentStore);
    wireAssistantTestChat();

    // One-click AI persona draft: fills the form for merchant review; the
    // merchant still saves through the normal settings flow.
    function wireAssistantDraftButton(store) {
      const button = form.querySelector('#assistant-draft-btn');
      if (!button || button.dataset.wired === 'true') return;
      button.dataset.wired = 'true';
      button.addEventListener('click', async () => {
        if (button.dataset.busy === 'true' || !store?.id) return;
        button.dataset.busy = 'true';
        button.disabled = true;
        try {
          const token = await window.getDashboardIdToken?.();
          const resp = await fetch('/api/assistant-draft', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: JSON.stringify({ storeId: store.id, language: window.I18N?.getLocale?.() === 'en' || window.I18N?.getLocale?.() === 'pt' ? window.I18N.getLocale() : 'es' })
          });
          const data = await resp.json();
          if (!resp.ok || !data?.ok || !data.assistant) {
            throw new Error(data?.error?.message || 'No se pudo generar la sugerencia.');
          }
          const draft = data.assistant;
          if (draft.name) form.querySelector('#assistant-name').value = draft.name;
          if (draft.tone) form.querySelector('#assistant-tone').value = draft.tone;
          if (draft.greeting) form.querySelector('#assistant-greeting').value = draft.greeting;
          if (draft.instructions) form.querySelector('#assistant-instructions').value = draft.instructions;
          window.markSettingsFormDirty?.();
          window.showNotification?.('Sugerencia lista: revísala y guarda tus cambios.', 'success');
        } catch (error) {
          window.showNotification?.(error.message || 'No se pudo generar la sugerencia.', 'error');
        } finally {
          button.dataset.busy = 'false';
          button.disabled = false;
        }
      });
    }

    // Handle Shipping Settings
    const shipping = currentStore.shipping || {};
    const shippingEnabledCb = document.getElementById('shipping-enabled');
    const shippingOptionsDiv = document.getElementById('shipping-options-container');
    const shippingFlatRate = document.getElementById('shipping-flat-rate');
    const shippingFreeThreshold = document.getElementById('shipping-free-threshold');
    const shippingPickupCb = document.getElementById('shipping-pickup-enabled');
    const shippingPickupAddress = document.getElementById('shipping-pickup-address');
    const pickupAddrGroup = document.getElementById('pickup-address-group');

    if (shippingEnabledCb) shippingEnabledCb.checked = !!shipping.enabled;
    if (shippingOptionsDiv) shippingOptionsDiv.style.display = shipping.enabled ? 'block' : 'none';
    if (shippingFlatRate) shippingFlatRate.value = shipping.flatRate || '';
    if (shippingFreeThreshold) shippingFreeThreshold.value = shipping.freeShippingThreshold || '';
    if (shippingPickupCb) shippingPickupCb.checked = !!shipping.pickupEnabled;
    if (shippingPickupAddress) shippingPickupAddress.value = shipping.pickupAddress || '';
    if (pickupAddrGroup) pickupAddrGroup.style.display = shipping.pickupEnabled ? 'block' : 'none';

    const returnPolicyDaysInput = document.getElementById('return-policy-days');
    if (returnPolicyDaysInput) returnPolicyDaysInput.value = (typeof currentStore.returnPolicyDays === 'number' && currentStore.returnPolicyDays >= 0) ? String(currentStore.returnPolicyDays) : '';

    // Always reset logo state when switching businesses.
    const preview = document.getElementById('store-logo-preview');
    const logoFile = document.getElementById('store-logo-file');
    if (logoFile) logoFile.value = '';
    const heroMediaFile = document.getElementById('store-hero-media-file');
    if (heroMediaFile) heroMediaFile.value = '';
    storeNewLookUndoState = null;
    const newLookUndo = document.getElementById('store-new-look-undo');
    if (newLookUndo) newLookUndo.hidden = true;
    if (preview) {
      if (currentStore.logoUrl || currentStore.logo) {
        preview.innerHTML = `<img src="${escapeHtml(currentStore.logoUrl || currentStore.logo)}" style="max-width: 150px; max-height: 150px; object-fit: contain; border-radius: 8px; border: 1px solid #ddd;">`;
      } else {
        preview.innerHTML = '';
      }
    }
    enhanceStoreSettingsPanels();
    renderStoreSettingsDesignControls();
    updateStoreSettingsDesignState();
    markSettingsFormClean();
  } catch (error) {
    console.error('Error populating store form:', error);
  }
}

// ============================================
// Business Manager Functions — Block 2
// ============================================

// Render business cards
async function renderBusinessCards() {
  const grid = document.getElementById('business-cards-grid');
  if (!grid) return;

  if (allBusinesses.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <i class="fas fa-briefcase" style="font-size: 3rem; color: #cbd5e0; margin-bottom: 16px;"></i>
        <h3 data-i18n="business-empty-title">No tienes negocios aún</h3>
        <p data-i18n="business-empty-description">Crea tu primer negocio para comenzar</p>
        <button class="btn btn-primary" data-action="showBusinessCreationModal">
          <i class="fas fa-plus"></i> <span data-i18n="business-create">Crear negocio</span>
        </button>
      </div>
    `;
    return;
  }

  // Load stats for each business
  const businessCards = await Promise.all(allBusinesses.map(async (business) => {
    const stats = await getBusinessStats(business.id);
    return { business, stats };
  }));

  grid.innerHTML = businessCards.map(({ business, stats }) => {
    const storeType = business.storeType || 'store';
    const typeLabel = storeType === 'menu' ? 'Menú Digital' : 'Tienda en Línea';
    const typeIcon = storeType === 'menu' ? 'fa-utensils' : 'fa-store';
    const lifecycleStatus = window.MiniTiendAIStoreLifecycle?.getStoreLifecycleStatus(business) || 'active';
    const unavailable = lifecycleStatus !== 'active';
    const lifecycleLabel = lifecycleStatus === 'deleting' ? 'Eliminando' : 'Archivado';

    return `
      <div class="business-card ${unavailable ? 'is-archived' : ''}" data-business-id="${business.id}" data-action="selectBusiness" data-arg1="${business.id}">
        <div class="business-card-header">
          <div class="business-card-icon ${storeType}">
            <i class="fas ${typeIcon}"></i>
          </div>
          <div class="business-card-info">
            <h3>${escapeHtml(business.name || 'Sin nombre')}</h3>
            <div class="business-card-type">
              <i class="fas ${typeIcon}"></i>
              <span data-i18n="${storeType === 'menu' ? 'business-type-menu' : 'business-type-store'}">${typeLabel}</span>
              ${unavailable ? `<span class="business-lifecycle-pill">${lifecycleLabel}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="business-card-stats">
          <div class="business-card-stat">
            <div class="business-card-stat-value">${stats.products}</div>
            <div class="business-card-stat-label" data-i18n="dashboard-products">Productos</div>
          </div>
          <div class="business-card-stat">
            <div class="business-card-stat-value">${stats.categories}</div>
            <div class="business-card-stat-label" data-i18n="dashboard-categories">Categorías</div>
          </div>
          <div class="business-card-stat">
            <div class="business-card-stat-value">${stats.orders}</div>
            <div class="business-card-stat-label" data-i18n="dashboard-orders">Pedidos</div>
          </div>
        </div>
        <div class="business-card-actions">
          <button class="btn btn-primary" data-action="selectBusiness" data-arg1="${business.id}">
            <i class="fas fa-edit"></i> <span data-i18n="business-manage">Gestionar</span>
          </button>
          <button class="btn btn-outline" data-action="viewBusinessStore" data-arg1="${business.id}" ${unavailable ? 'disabled aria-disabled="true" title="Restaura el negocio para verlo"' : ''}>
            <i class="fas fa-external-link-alt"></i> <span data-i18n="business-view">Ver</span>
          </button>
        </div>
      </div>
    `;
  }).join('');
  window.I18N?.updateAll?.();
}

// Get business stats
async function getBusinessStats(businessId) {
  try {
    // Orders require ownerId filter for rule compliance. Products + categories
    // are publicly readable, so storeId alone is fine for those. Only the
    // counts are consumed, so use aggregate queries — the old document reads
    // pulled every order of the store on each business switch.
    const ownerId = currentUser && currentUser.uid;
    const ordersQuery = ownerId
      ? firebase.firestore().collection('orders')
          .where('ownerId', '==', ownerId)
          .where('storeId', '==', businessId)
          .count()
          .get()
          .then(snapshot => ({ size: snapshot.data().count }))
      : Promise.resolve({ size: 0 });

    const [productsSnapshot, categoriesSnapshot, ordersSnapshot] = await Promise.all([
      firebase.firestore().collection('products').where('storeId', '==', businessId).count().get().then(s => ({ size: s.data().count })),
      firebase.firestore().collection('categories').where('storeId', '==', businessId).count().get().then(s => ({ size: s.data().count })),
      ordersQuery
    ]);

    return {
      products: productsSnapshot.size,
      categories: categoriesSnapshot.size,
      orders: ordersSnapshot.size
    };
  } catch (error) {
    console.error('Error getting business stats:', error);
    return { products: 0, categories: 0, orders: 0 };
  }
}

// Update business switcher
function updateBusinessSwitcher() {
  const businessList = document.getElementById('business-list');
  const currentBusinessName = document.getElementById('current-business-name');

  if (!businessList) return;

  if (allBusinesses.length === 0) {
    businessList.innerHTML = `
      <div style="padding: 20px; text-align: center; color: var(--text-light);">
        <p data-i18n="business-empty-short">No tienes negocios</p>
        <button class="btn btn-primary btn-small" data-action="showBusinessCreationModal">
          <span data-i18n="business-create">Crear negocio</span>
        </button>
      </div>
    `;
    if (currentBusinessName) {
      currentBusinessName.textContent = 'Sin negocios';
    }
    window.I18N?.updateAll?.();
    return;
  }

  businessList.innerHTML = allBusinesses.map(business => {
    const storeType = business.storeType || 'store';
    const typeLabel = storeType === 'menu' ? 'Menú Digital' : 'Tienda en Línea';
    const typeIcon = storeType === 'menu' ? 'fa-utensils' : 'fa-store';
    const isActive = currentStore && currentStore.id === business.id;
    const lifecycleStatus = window.MiniTiendAIStoreLifecycle?.getStoreLifecycleStatus(business) || 'active';
    const unavailable = lifecycleStatus !== 'active';
    const lifecycleLabel = lifecycleStatus === 'deleting' ? 'Eliminando' : 'Archivado';

    return `
      <div class="business-item ${isActive ? 'active' : ''}" data-business-id="${business.id}" role="listitem">
        <button type="button" class="business-item-select" data-business-select data-business-id="${business.id}"
          aria-pressed="${isActive ? 'true' : 'false'}">
          <span class="business-item-icon ${storeType}">
            <i class="fas ${typeIcon}" aria-hidden="true"></i>
          </span>
          <span class="business-item-info">
            <span class="business-item-name">${escapeHtml(business.name || 'Sin nombre')}</span>
            <span class="business-item-type"><span data-i18n="${storeType === 'menu' ? 'business-type-menu' : 'business-type-store'}">${typeLabel}</span>${unavailable ? ` · <span>${lifecycleLabel}</span>` : ''}</span>
          </span>
        </button>
        <div class="business-item-actions">
          <button type="button" class="view-store-btn" data-business-id="${business.id}"
            aria-label="${unavailable ? 'Restaura el negocio para verlo' : `Ver tienda ${escapeHtml(business.name || 'Sin nombre')}`}"
            title="${unavailable ? 'Restaura el negocio para verlo' : 'Ver tienda'}" ${unavailable ? 'disabled aria-disabled="true"' : ''}>
            <i class="fas fa-external-link-alt" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');

  if (currentStore && currentBusinessName) {
    currentBusinessName.textContent = currentStore.name || 'Seleccionar Negocio';
  }
  window.I18N?.updateAll?.();
}

// Select business
async function selectBusiness(businessId, options = {}) {
  const business = allBusinesses.find(b => b.id === businessId);
  if (!business) {
    showNotification('Negocio no encontrado.', 'error');
    return;
  }

  currentStore = business;
  if (typeof window.syncDashboardGlobals === 'function') window.syncDashboardGlobals();
  window.resetProductCatalogState?.();

  // Update UI
  updateBusinessSwitcher();
  document.getElementById('selected-business-content').style.display = 'block';
  document.getElementById('business-cards-grid').style.display = 'none';

  // Reload data for selected business
  await loadBusinessData();

  if (options.notify !== false) {
    showNotification(`Negocio "${escapeHtml(business.name)}" seleccionado.`, 'success');
  }
}

// Load business data (BUG-011: Removed redundant manual loads — real-time listeners handle initial data)
async function loadBusinessData() {
  if (!currentStore) return;

  // Setup real-time listeners for the selected business
  // These listeners will handle initial data loading AND ongoing updates
  setupRealTimeListeners();

  // Populate forms
  populateStoreForm();
  updateStoreUrl();
  updateDashboardStats();
  if (typeof window.refreshStoreLifecycleUi === 'function') window.refreshStoreLifecycleUi(currentStore);
}

// Show unified business creation modal with all creation methods
function showBusinessCreationModal() {
  const modal = document.getElementById('business-creation-modal');
  if (!modal) return;
  const studioEnabled = isStoreStudioEnabled();

  // Legacy keeps its original reset behavior. Store Studio restores the
  // signed-in user's session draft so close/refresh/AI handoff are lossless.
  const form = document.getElementById('business-creation-form');
  if (form) {
    form.reset();
    const draft = studioEnabled ? getCreationDraft() : null;
    if (draft) window.StoreStudio.restoreForm(form, draft);
    const storeRadio = document.getElementById(`business-type-${draft?.storeType || 'store'}`);
    if (storeRadio) storeRadio.checked = true;
    const aiRadio = form.querySelector(`input[name="creation-method"][value="${draft?.creationMethod || 'ai'}"]`);
    if (aiRadio) aiRadio.checked = true;
    const designPanel = document.getElementById('business-design-panel');
    if (designPanel) {
      designPanel.open = studioEnabled;
    }
  }

  setupBusinessCreationControls();
  renderCreationDesignControls();
  const draft = studioEnabled ? getCreationDraft() : null;
  const storeType = draft?.storeType || 'store';
  const method = draft?.creationMethod || 'ai';
  const templateLoad = loadTemplatesForType(storeType);
  updateBusinessTypeUI(storeType);
  selectCreationMethod(method);
  resetTemplateSelection();
  if (studioEnabled && draft?.templateId) {
    Promise.resolve(templateLoad).then(() => {
      const template = Array.from(document.querySelectorAll('.template-option'))
        .find(option => option.getAttribute('data-template-id') === draft.templateId);
      if (template) selectTemplateOption(template);
    });
  }
  window.clearDashboardFieldErrors?.(form);
  window.prepareDashboardModalOperation?.(modal, 'business');
  if (studioEnabled && draft?.operationKey) {
    form.dataset.operationKey = draft.operationKey;
    modal.dataset.operationKey = draft.operationKey;
  }
  window.setDashboardModalOperationState?.(modal, 'idle');
  window.markDashboardModalClean?.(modal);
  modal.dataset.storeStudioActive = studioEnabled ? 'true' : 'false';
  const progress = document.getElementById('store-studio-progress');
  const next = document.getElementById('store-studio-next');
  const back = document.getElementById('store-studio-back');
  const review = document.getElementById('store-studio-review');
  if (progress) progress.hidden = !studioEnabled;
  if (next) next.hidden = !studioEnabled;
  if (back) back.hidden = true;
  if (review && !studioEnabled) review.hidden = true;
  if (studioEnabled) {
    setupStoreStudioNavigation();
    showStoreStudioStep(draft?.step || 1, { focus: false });
  } else {
    document.querySelectorAll('[data-studio-step]').forEach(panel => {
      if (panel.id !== 'store-studio-review') panel.hidden = false;
    });
    const submit = getBusinessCreationSubmitButton();
    if (submit) submit.hidden = false;
  }
  updateStoreStudioPlanAvailability();
  window.openModal(modal, {
    // The plan availability check can disable and replace the selected store
    // type while openModal's scheduled focus is pending. Focus a stable field
    // for each Studio step instead of an asynchronously mutable plan control.
    initialFocus: studioEnabled
      ? getStoreStudioInitialFocusSelector(draft?.step)
      : CREATION_METHOD_CONFIG.ai.focusSelector,
    onEscape: () => window.requestCloseDashboardModal?.(modal, { reason: 'escape' })
  });
}

// Update UI based on selected creation method
function updateCreationMethodUI(method, { focus = false } = {}) {
  // Hide all method-specific sections
  const templateGroup = document.getElementById('template-selection-group');
  const aiPromptGroup = document.getElementById('ai-prompt-group');
  const importGroup = document.getElementById('import-group');
  const manualGroup = document.getElementById('manual-creation-group');

  if (templateGroup) templateGroup.style.display = 'none';
  if (aiPromptGroup) aiPromptGroup.style.display = 'none';
  if (importGroup) importGroup.style.display = 'none';
  if (manualGroup) manualGroup.style.display = 'none';

  // Show relevant section
  switch (method) {
    case 'ai':
      if (aiPromptGroup) aiPromptGroup.style.display = 'block';
      break;
    case 'template':
      if (templateGroup) templateGroup.style.display = 'block';
      break;
    case 'import':
      if (importGroup) importGroup.style.display = 'block';
      break;
    case 'manual':
      if (manualGroup) manualGroup.style.display = 'block';
      break;
  }

  updateBusinessCreationFields(method);
  updateCreationSourceLocaleForMethod(method);
  updateBusinessCreationSubmitState();
  if (focus) {
    focusCreationMethodTarget(method);
  }
}

// Load templates for business type
async function loadTemplatesForType(type) {
  const templateSelector = document.getElementById('template-selector');

  if (!templateSelector) return;
  updateTemplateSummary(null);
  window.__dashboardTemplateType = type;

  if (!window.DashboardFeatures?.isLoaded('templates')) {
    templateSelector.innerHTML = '<p style="color: #718096; padding: 20px; text-align: center;">Cargando plantillas...</p>';
    updateBusinessCreationSubmitState();
    try {
      const state = window.DashboardFeatures?.getState('templates');
      if (state?.status === 'failed') {
        await window.DashboardFeatures.retry('templates');
      } else {
        await window.DashboardFeatures?.load('templates', { container: templateSelector });
      }
    } catch (error) {
      console.error('Could not load store templates:', error);
      return;
    }
  }

  const templates = window.getTemplatesByType?.(type, getCreationSourceLocale());

  if (!templates || templates.length === 0) {
    templateSelector.innerHTML = '<p style="color: #718096; padding: 20px; text-align: center;">No hay plantillas disponibles para este tipo.</p>';
    updateBusinessCreationSubmitState();
    return;
  }

  // Render templates
  templateSelector.innerHTML = templates.map(template => {
    const iconMap = {
      grocery: 'fa-basket-shopping',
      'fashion-women': 'fa-tshirt',
      'tech-store': 'fa-laptop',
      'beauty-store': 'fa-palette',
      'home-decor': 'fa-home',
      'sports-store': 'fa-dumbbell',
      'toys-store': 'fa-gift',
      'art-supplies': 'fa-paint-brush',
      'health-store': 'fa-heart',
      'books-store': 'fa-book',
      'gifts-store': 'fa-gift',
      'mexican-restaurant': 'fa-utensils',
      'italian-restaurant': 'fa-pizza-slice',
      'cafe': 'fa-coffee',
      'sushi-restaurant': 'fa-fish',
      'bbq-restaurant': 'fa-fire',
      'vegetarian-restaurant': 'fa-leaf',
      'seafood-restaurant': 'fa-water',
      'fast-food': 'fa-hamburger',
      'breakfast-restaurant': 'fa-egg',
      'dessert-shop': 'fa-birthday-cake'
    };

    const icon = iconMap[template.id] || 'fa-store';
    const categoryCount = template.categories?.length || 0;
    const productCount = template.products?.length || 0;

    return `
      <div class="template-option" data-template-id="${escapeDashboardText(template.id)}" role="option" aria-selected="false" tabindex="0">
        <div class="template-option-icon">
          <i class="fas ${escapeDashboardText(icon)}"></i>
        </div>
        <div class="template-option-content">
          <h4>${escapeDashboardText(template.name)}</h4>
          <p>${escapeDashboardText(template.description)}</p>
          <div class="template-option-stats">
            <span><i class="fas fa-tags"></i> ${categoryCount} ${businessGrowthText('categorías', 'categories', 'categorias')}</span>
            <span><i class="fas fa-box"></i> ${productCount} ${businessGrowthText('productos', 'products', 'produtos')}</span>
          </div>
          <div class="template-option-design">
            <span>${escapeDashboardText(getDashboardThemeLabel(template.theme))}</span>
            <span>${escapeDashboardText(getDashboardPresetLabel(template.designPreset))}</span>
          </div>
        </div>
        <div class="template-option-check">
          <i class="fas fa-check"></i>
        </div>
      </div>
      `;
  }).join('');

  // Add click listeners to template options
  templateSelector.querySelectorAll('.template-option').forEach(option => {
    option.addEventListener('click', () => {
      selectTemplateOption(option);
    });
    option.addEventListener('keydown', event => {
      handleChoiceKeydown(event, '.template-option', selectedOption => {
        selectTemplateOption(selectedOption);
      });
    });
  });
  updateBusinessCreationSubmitState();
}

// Handle unified business creation form
async function handleBusinessCreation(e) {
  e.preventDefault();

  const form = e.target;
  if (isStoreStudioEnabled()) {
    persistCreationDraft({ step: 4 });
    if (!validateStoreStudioStep(1) || !validateStoreStudioStep(2)) return;
  }
  const modal = form.closest('.modal');
  const operationStates = [form.dataset.operationState, modal?.dataset.operationState];
  if (operationStates.some(state => state === 'saving' || state === 'saved')) return;

  const operationKey = form.dataset.operationKey ||
    window.getDashboardModalOperationKey?.(modal, 'business') ||
    `business-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
  form.dataset.operationKey = operationKey;
  if (modal) modal.dataset.operationKey = operationKey;

  const setAttemptState = (state, options = {}) => {
    if (typeof window.setDashboardModalOperationState === 'function') {
      window.setDashboardModalOperationState(modal, state, options);
    } else {
      form.dataset.operationState = state;
      if (modal) modal.dataset.operationState = state;
    }
    updateBusinessCreationSubmitState();
  };

  setAttemptState('saving', {
    message: 'Validando los datos del negocio...'
  });

  window.clearDashboardFieldErrors?.(form);
  if (!form.checkValidity()) {
    form.querySelectorAll(':invalid').forEach(field => {
      window.setDashboardFieldError?.(form, field.id, field.validationMessage || 'Revisa este campo.');
    });
    setAttemptState('failed', {
      message: 'Revisa los campos marcados antes de continuar.'
    });
    form.reportValidity();
    return;
  }
  const formData = new FormData(form);

  // Read the selected intent even when the last plan check disabled a radio.
  // The fresh permission check below and the server remain authoritative.
  const businessType = form.querySelector('input[name="business-type"]:checked')?.value || 'store';
  const creationMethod = formData.get('creation-method');
  const businessName = formData.get('business-name')?.trim();
  let businessDescription = formData.get('business-description')?.trim() || '';
  const businessPhone = formData.get('business-phone')?.trim() || '';
  let businessIndustry = formData.get('business-industry')?.trim() || '';
  let businessTheme = formData.get('business-theme') || '';
  let businessDesignPreset = formData.get('business-design-preset') || '';

  if (!creationMethod) {
    setAttemptState('failed', {
      message: 'Selecciona un método de creación.'
    });
    showNotification('Por favor selecciona un método de creación.', 'error');
    return;
  }

  if (creationMethod === 'ai' && !businessName && !businessDescription) {
    window.setDashboardFieldError?.(form, 'business-name', 'Ingresa el nombre o una descripción.');
    window.setDashboardFieldError?.(form, 'business-description', 'Ingresa una descripción o el nombre.');
    setAttemptState('failed', {
      message: 'Escribe el nombre o una descripción para comenzar con IA.'
    });
    showNotification('Escribe el nombre o una descripción para comenzar con IA.', 'error');
    focusCreationMethodTarget('ai');
    return;
  }

  if (creationMethod !== 'ai' && !businessName) {
    window.setDashboardFieldError?.(form, 'business-name', 'Ingresa el nombre del negocio.');
    setAttemptState('failed', {
      message: 'Ingresa el nombre del negocio.'
    });
    showNotification('Por favor ingresa el nombre del negocio.', 'error');
    document.getElementById('business-name')?.focus();
    return;
  }

  if (creationMethod === 'template' && !getSelectedTemplateId()) {
    setAttemptState('failed', {
      message: 'Selecciona una plantilla para continuar.'
    });
    showNotification('Por favor selecciona una plantilla.', 'error');
    focusCreationMethodTarget('template');
    return;
  }

  // Check if user can create this type of business
  let permission;
  try {
    permission = await canCreateStore(currentUser.uid, businessType);
  } catch (error) {
    console.error('Error checking business creation permission:', error);
    setAttemptState('failed', {
      message: 'No pudimos verificar si puedes crear este negocio. Inténtalo de nuevo.'
    });
    showNotification('No pudimos verificar el permiso para crear el negocio.', 'error');
    return;
  }
  if (!permission?.canCreate) {
    const permissionMessage = permission?.message || 'No puedes crear más negocios de este tipo.';
    setAttemptState('failed', {
      message: permissionMessage
    });
    showNotification(permissionMessage, 'error');
    return;
  }

  // Handle different creation methods
  switch (creationMethod) {
    case 'ai': {
      const aiContext = buildStoreCraftAIContext(
        businessType,
        businessName,
        businessPhone,
        businessDescription,
        operationKey
      );
      window.markDashboardModalClean?.('business-creation-modal');
      if (window.requestCloseDashboardModal) {
        window.requestCloseDashboardModal('business-creation-modal', { force: true, reason: 'ai-handoff' });
      } else {
        window.closeModal?.('business-creation-modal');
      }
      openStoreCraftAIForBusiness(businessType, businessName, businessPhone, businessDescription, aiContext);
      return;
    }

    case 'import':
      // Create store first, then open import modal
      await createStoreForImport(businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey);
      return;

    case 'template':
      // Handle template creation
      await handleTemplateCreation(form, businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey);
      return;

    case 'manual':
    default:
      // Handle manual creation
      await handleManualCreation(businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey);
      return;
  }
}

// Create store for import flow
async function createStoreForImport(storeType, name, description, phone, industry, theme, designPreset, operationKey) {
  const submitButton = getBusinessCreationSubmitButton();
  const modal = document.getElementById('business-creation-modal');
  window.setDashboardModalOperationState?.(modal, 'saving', {
    message: 'Creando tu tienda para importar productos...'
  });
  const stopLoading = showLoadingButton(submitButton, getCreationMethodConfig('import').loading);
  let persistenceCommitted = false;
  let createdStoreId = '';

  try {
    const defaultIndustry = storeType === 'menu' ? 'Gastronomía' : 'Comercio';

    const businessData = {
      userId: currentUser.uid,
      name: name,
      description: description,
      email: currentUser.email,
      phone: phone,
      address: '',
      theme: theme,
      designPreset: designPreset,
      industry: industry || defaultIndustry,
      keywords: '',
      hours: '',
      storeType: storeType,
      isAIGenerated: false,
      isTemplateBased: false,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    applyStoreStudioCreationPreferences(businessData);
    normalizeDashboardStoreDesign(businessData, {
      storeType,
      industry: businessData.industry,
      name,
      description
    });

    const creation = await createBusinessViaApi('import', businessData, [], [], operationKey);
    const docRef = { id: creation.storeId };
    createdStoreId = docRef.id;
    persistenceCommitted = true;
    // The committed operation must never become the next business draft,
    // even if refreshing or selecting the new business fails below.
    clearCreationDraft();
    window.setDashboardModalOperationState?.(modal, 'saved', {
      message: 'Tienda creada. Preparando la importación...',
      buttonLabel: '¡Tienda creada!'
    });
    window.markDashboardModalClean?.(modal);

    // Reload businesses and select new store
    await loadAllBusinesses();
    selectBusiness(docRef.id);

    stopLoading();
    window.setDashboardModalOperationState?.(modal, 'saved', {
      message: 'Tienda creada. Preparando la importación...',
      buttonLabel: '¡Tienda creada!'
    });
    window.requestCloseDashboardModal?.(modal, { force: true, reason: 'saved' });
    clearCreationDraft();
    showCreationSuccessPanel('import', docRef.id, name, creation);

    // Open import modal
    setTimeout(() => {
      if (typeof openImportModal === 'function') {
        openImportModal();
      } else if (typeof ImportFeature !== 'undefined' && ImportFeature.open) {
        ImportFeature.open();
      } else {
        showNotification('Tienda creada. Usa el botón "Importar Productos" para agregar tus productos.', 'success');
      }
    }, 500);

  } catch (error) {
    console.error('Error creating store for import:', error);
    stopLoading();
    if (persistenceCommitted) {
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'La tienda se creó, pero no pudimos actualizar esta vista.',
        buttonLabel: '¡Tienda creada!'
      });
      window.markDashboardModalClean?.(modal);
      window.requestCloseDashboardModal?.(modal, { force: true, reason: 'post-save-ui-failure' });
      showNotification('La tienda se creó. Actualiza la lista de negocios para verla.', 'warning');
      if (createdStoreId) showCreationSuccessPanel('import', createdStoreId, name);
    } else {
      window.setDashboardModalOperationState?.(modal, 'failed', {
        message: 'No pudimos crear la tienda. Revisa los datos e inténtalo de nuevo.'
      });
      showNotification('Error al crear la tienda. Inténtalo de nuevo.', 'error');
    }
  }
}

// Handle template creation
async function handleTemplateCreation(form, businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey) {
  const selectedTemplateId = document.querySelector('.template-option.selected')?.getAttribute('data-template-id');

  if (!selectedTemplateId) {
    const modal = document.getElementById('business-creation-modal');
    window.setDashboardModalOperationState?.(modal, 'failed', {
      message: 'Selecciona una plantilla para continuar.'
    });
    updateBusinessCreationSubmitState();
    showNotification('Por favor selecciona una plantilla.', 'error');
    return;
  }

  const submitButton = getBusinessCreationSubmitButton();
  const modal = document.getElementById('business-creation-modal');
  window.setDashboardModalOperationState?.(modal, 'saving', {
    message: 'Creando el negocio con la plantilla seleccionada...'
  });
  const stopLoading = showLoadingButton(submitButton, getCreationMethodConfig('template').loading);
  let persistenceCommitted = false;
  let createdStoreId = '';

  try {
    const defaultIndustry = businessType === 'menu' ? 'Gastronomía' : 'Comercio';

    // Get template data
    let templateData = null;
    if (typeof getTemplateById !== 'undefined') {
      templateData = getTemplateById(selectedTemplateId, getCreationSourceLocale());
      if (templateData) {
        if (templateData.theme && !businessTheme) businessTheme = templateData.theme;
        if (templateData.designPreset && !businessDesignPreset) businessDesignPreset = templateData.designPreset;
        if (templateData.industry && !businessIndustry) businessIndustry = templateData.industry;
        if (!businessDescription && templateData.description) {
          businessDescription = templateData.description;
        }
      }
    }

    const businessData = {
      userId: currentUser.uid,
      name: businessName,
      description: businessDescription,
      email: currentUser.email,
      phone: businessPhone,
      address: '',
      theme: businessTheme,
      designPreset: businessDesignPreset,
      industry: businessIndustry || defaultIndustry,
      keywords: '',
      hours: '',
      storeType: businessType,
      isAIGenerated: false,
      isTemplateBased: true,
      templateId: templateData ? templateData.id : null,
      merchandising: templateData?.merchandising || null,
      defaultLocale: templateData?.defaultLocale || getCreationSourceLocale(),
      enabledLocales: [templateData?.defaultLocale || getCreationSourceLocale()],
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    applyStoreStudioCreationPreferences(businessData);
    normalizeDashboardStoreDesign(businessData, {
      storeType: businessType,
      industry: businessData.industry,
      name: businessName,
      description: businessDescription,
      keywords: businessData.keywords
    });

    const creation = await createBusinessViaApi(
      'template',
      businessData,
      templateData?.categories || [],
      templateData?.products || [],
      operationKey
    );
    const docRef = { id: creation.storeId };
    createdStoreId = docRef.id;
    persistenceCommitted = true;
    // The committed operation must never become the next business draft,
    // even if refreshing or selecting the new business fails below.
    clearCreationDraft();
    window.setDashboardModalOperationState?.(modal, 'saved', {
      message: 'Negocio creado. Actualizando el dashboard...',
      buttonLabel: '¡Negocio creado!'
    });
    window.markDashboardModalClean?.(modal);

    await loadAllBusinesses();
    selectBusiness(docRef.id);

    stopLoading();
    window.setDashboardModalOperationState?.(modal, 'saved', {
      message: 'Negocio creado. Actualizando el dashboard...',
      buttonLabel: '¡Negocio creado!'
    });
    window.requestCloseDashboardModal?.(modal, { force: true, reason: 'saved' });
    showNotification('Negocio creado exitosamente con plantilla.', 'success');
    clearCreationDraft();
    showCreationSuccessPanel('template', docRef.id, businessName, creation);
  } catch (error) {
    console.error('Error creating business with template:', error);
    stopLoading();
    if (persistenceCommitted) {
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'El negocio se creó, pero no pudimos actualizar esta vista.',
        buttonLabel: '¡Negocio creado!'
      });
      window.markDashboardModalClean?.(modal);
      window.requestCloseDashboardModal?.(modal, { force: true, reason: 'post-save-ui-failure' });
      showNotification('El negocio se creó. Actualiza la lista de negocios para verlo.', 'warning');
      if (createdStoreId) showCreationSuccessPanel('template', createdStoreId, businessName);
    } else if (error?.code === 'store_name_already_used' && error.message) {
      // The duplicate-name rejection (local or from /api/stores/create)
      // carries ready-to-show copy; generic failures keep the old message.
      window.setDashboardModalOperationState?.(modal, 'failed', { message: error.message });
      showNotification(error.message, 'error');
    } else {
      window.setDashboardModalOperationState?.(modal, 'failed', {
        message: 'No pudimos crear el negocio. Revisa los datos e inténtalo de nuevo.'
      });
      showNotification('Error al crear el negocio. Inténtalo de nuevo.', 'error');
    }
  }
}

// Handle manual creation
async function handleManualCreation(businessType, businessName, businessDescription, businessPhone, businessIndustry, businessTheme, businessDesignPreset, operationKey) {
  const submitButton = getBusinessCreationSubmitButton();
  const modal = document.getElementById('business-creation-modal');
  window.setDashboardModalOperationState?.(modal, 'saving', {
    message: 'Creando el negocio...'
  });
  const stopLoading = showLoadingButton(submitButton, getCreationMethodConfig('manual').loading);
  let persistenceCommitted = false;
  let createdStoreId = '';

  try {
    const defaultIndustry = businessType === 'menu' ? 'Gastronomía' : 'Comercio';

    const businessData = {
      userId: currentUser.uid,
      name: businessName,
      description: businessDescription,
      email: currentUser.email,
      phone: businessPhone,
      address: '',
      theme: businessTheme,
      designPreset: businessDesignPreset,
      industry: businessIndustry || defaultIndustry,
      keywords: '',
      hours: '',
      storeType: businessType,
      isAIGenerated: false,
      isTemplateBased: false,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    applyStoreStudioCreationPreferences(businessData);
    normalizeDashboardStoreDesign(businessData, {
      storeType: businessType,
      industry: businessData.industry,
      name: businessName,
      description: businessDescription,
      keywords: businessData.keywords
    });

    const creation = await createBusinessViaApi('manual', businessData, [], [], operationKey);
    const docRef = { id: creation.storeId };
    createdStoreId = docRef.id;
    persistenceCommitted = true;
    // The committed operation must never become the next business draft,
    // even if refreshing or selecting the new business fails below.
    clearCreationDraft();
    window.setDashboardModalOperationState?.(modal, 'saved', {
      message: 'Negocio creado. Actualizando el dashboard...',
      buttonLabel: '¡Negocio creado!'
    });
    window.markDashboardModalClean?.(modal);

    await loadAllBusinesses();
    selectBusiness(docRef.id);

    stopLoading();
    window.setDashboardModalOperationState?.(modal, 'saved', {
      message: 'Negocio creado. Actualizando el dashboard...',
      buttonLabel: '¡Negocio creado!'
    });
    window.requestCloseDashboardModal?.(modal, { force: true, reason: 'saved' });
    showNotification('Negocio creado exitosamente. Ahora puedes agregar productos y categorías.', 'success');
    clearCreationDraft();
    showCreationSuccessPanel('manual', docRef.id, businessName, creation);
  } catch (error) {
    console.error('Error creating business manually:', error);
    stopLoading();
    if (persistenceCommitted) {
      window.setDashboardModalOperationState?.(modal, 'saved', {
        message: 'El negocio se creó, pero no pudimos actualizar esta vista.',
        buttonLabel: '¡Negocio creado!'
      });
      window.markDashboardModalClean?.(modal);
      window.requestCloseDashboardModal?.(modal, { force: true, reason: 'post-save-ui-failure' });
      showNotification('El negocio se creó. Actualiza la lista de negocios para verlo.', 'warning');
      if (createdStoreId) showCreationSuccessPanel('manual', createdStoreId, businessName);
    } else if (error?.code === 'store_name_already_used' && error.message) {
      // The duplicate-name rejection (local or from /api/stores/create)
      // carries ready-to-show copy; generic failures keep the old message.
      window.setDashboardModalOperationState?.(modal, 'failed', { message: error.message });
      showNotification(error.message, 'error');
    } else {
      window.setDashboardModalOperationState?.(modal, 'failed', {
        message: 'No pudimos crear el negocio. Revisa los datos e inténtalo de nuevo.'
      });
      showNotification('Error al crear el negocio. Inténtalo de nuevo.', 'error');
    }
  }
}

// View business store
function viewBusinessStore(businessId) {
  const business = allBusinesses.find(candidate => candidate.id === businessId);
  if (business && window.MiniTiendAIStoreLifecycle?.isStoreActive(business) === false) {
    showNotification('Restaura el negocio antes de abrir su tienda pública.', 'warning');
    return;
  }
  const isPublished = window.MiniTiendAIStorePublication?.isStorePublished?.(business) === true;
  const previewSuffix = isPublished ? '' : '&preview=1';
  const storeUrl = window.MiniTiendaStoreUrl?.publicStoreUrl?.(
    business || { id: businessId },
    { preview: !isPublished }
  ) || `${window.location.origin}/store.html?id=${encodeURIComponent(businessId)}${previewSuffix}`;
  window.open(storeUrl, '_blank', 'noopener,noreferrer');
}

// Business switcher toggle
function toggleBusinessSwitcher() {
  const switcher = document.getElementById('business-switcher');
  const button = document.getElementById('business-switcher-btn');
  if (switcher) {
    switcher.classList.toggle('active');
    const isOpen = switcher.classList.contains('active');
    if (button) button.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (isOpen) {
      requestAnimationFrame(() => {
        const selected = switcher.querySelector('[data-business-select][aria-pressed="true"]');
        const first = switcher.querySelector('[data-business-select]');
        (selected || first)?.focus();
      });
    }
  }
}

// Close business switcher
function closeBusinessSwitcher() {
  const switcher = document.getElementById('business-switcher');
  const button = document.getElementById('business-switcher-btn');
  if (switcher) {
    switcher.classList.remove('active');
    if (button) button.setAttribute('aria-expanded', 'false');
  }
}

// Make functions globally available
window.showBusinessCreationModal = showBusinessCreationModal;
window.selectBusiness = selectBusiness;
window.viewBusinessStore = viewBusinessStore;
window.toggleBusinessSwitcher = toggleBusinessSwitcher;
window.showCreationSuccessPanel = showCreationSuccessPanel;
window.rememberCreationSuccess = rememberCreationSuccess;
window.loadAllBusinesses = loadAllBusinesses;
window.renderBusinessCards = renderBusinessCards;
window.updateBusinessSwitcher = updateBusinessSwitcher;
window.markSettingsFormDirty = markSettingsFormDirty;
window.markSettingsFormClean = markSettingsFormClean;
window.getSettingsFormSnapshot = getSettingsFormSnapshot;
window.getStoreSettingsDesignSettings = collectStoreSettingsDesignSettings;
window.sanitizeAssistantAvatarValue = sanitizeAssistantAvatarValue;
window.collectAssistantQuickQuestions = collectAssistantQuickQuestions;
window.loadTemplatesForType = loadTemplatesForType;

window.addEventListener('languageChanged', updateSettingsPanelLocale);
window.addEventListener('languageChanged', () => {
  updateCreationSourceLocaleForMethod(getSelectedCreationMethod());
});

async function applyGrowthStarterIntent(intent = {}) {
  const method = ['ai', 'template', 'import', 'manual'].includes(intent.method) ? intent.method : 'ai';
  const locale = ['es', 'en', 'pt'].includes(intent.locale) ? intent.locale : 'es';
  const storeType = intent.storeType === 'menu' ? 'menu' : 'store';
  if (method === 'template') {
    await window.DashboardFeatures?.load('templates');
    const template = window.getTemplateById?.(intent.templateId, locale);
    if (!template || !(window.getTemplatesByType?.(storeType, locale) || []).some(item => item.id === template.id)) return false;
  }
  window.StoreStudio?.write?.({ step: 1, sourceLocale: locale, storeType, creationMethod: method, templateId: method === 'template' ? intent.templateId : '' }, currentUser?.uid);
  showBusinessCreationModal();
  const source = document.getElementById('business-source-locale');
  if (source) source.value = locale;
  selectBusinessType(storeType);
  selectCreationMethod(method);
  persistCreationDraft({ sourceLocale: locale, storeType, creationMethod: method, templateId: method === 'template' ? intent.templateId : '' });
  await loadTemplatesForType(storeType);
  if (method === 'template') {
    const selected = Array.from(document.querySelectorAll('.template-option')).find(option => option.dataset.templateId === intent.templateId);
    if (selected) selectTemplateOption(selected);
  }
  updateCreationBriefPreview();
  updateStoreStudioReview();
  return true;
}

window.applyGrowthStarterIntent = applyGrowthStarterIntent;
window.openStoreTranslationPanel = openStoreTranslationPanel;
