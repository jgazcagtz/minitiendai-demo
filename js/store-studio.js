// Store Studio v3 — durable creation draft and deterministic design directions.
// Loaded before dashboard.js/dashboard-business.js and intentionally exposed as
// one small global so quick AI, guided AI and the modal share the same intent.
//
// Drafts survive refresh and tab close/reopen (localStorage), are scoped per
// account, versioned and bounded: a generated package or guided progress is
// trimmed before persisting so storage never grows without limit. Sign-out
// clears the signing-out account's draft so a shared device never leaks it.
(function initializeStoreStudio(global) {
  'use strict';

  const DRAFT_VERSION = 2;
  const LEGACY_DRAFT_VERSION = 1;
  const DRAFT_PREFIX = 'minitiendai:creation-draft:v2:';
  const LEGACY_DRAFT_PREFIX = 'minitiendai:creation-draft:v1:';
  const FIRST_RUN_PREFIX = 'minitiendai:creation-first-run:v1:';
  const PACKAGE_KEY = 'generatedPackage';
  // Hard ceiling for the persisted draft (generated packages included). Older
  // revisions of heavy fields are dropped first; the brief itself always fits.
  const MAX_DRAFT_BYTES = 393216; // 384 KiB
  const MAX_PACKAGE_PRODUCTS = 30;
  const MAX_WIZARD_HISTORY = 30;
  const SUPPORTED_LOCALES = Object.freeze(['es', 'en', 'pt']);
  const STORE_TYPES = Object.freeze(['store', 'menu']);
  const CREATION_METHODS = Object.freeze(['ai', 'template', 'import', 'manual']);
  const LAYOUT_IDS = Object.freeze(['market', 'editorial', 'menu', 'catalog', 'showcase']);

  function storageArea() {
    // localStorage keeps drafts across refresh and tab close; the in-memory
    // fallback keeps the flow usable when storage is blocked (private mode).
    try {
      const probe = '__minitiendai_probe__';
      global.localStorage.setItem(probe, probe);
      global.localStorage.removeItem(probe);
      return global.localStorage;
    } catch (_) {
      return null;
    }
  }

  function normalizeLocale(value) {
    const locale = String(value || '').trim().toLowerCase().split('-')[0];
    return SUPPORTED_LOCALES.includes(locale) ? locale : 'es';
  }

  function normalizeStoreType(value) {
    return value === 'menu' ? 'menu' : 'store';
  }

  function normalizeMethod(value) {
    return CREATION_METHODS.includes(value) ? value : 'ai';
  }

  function cleanText(value, maxLength = 1200) {
    return Array.from(String(value || ''))
      .map(character => {
        const code = character.charCodeAt(0);
        return code <= 31 || code === 127 ? ' ' : character;
      })
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength);
  }

  function createOperationKey() {
    return `studio-${global.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
  }

  function initializedFirebaseUid() {
    if (!Array.isArray(global.firebase?.apps) || global.firebase.apps.length === 0) return '';
    try {
      return global.firebase.auth?.().currentUser?.uid || '';
    } catch (_) {
      // Locale and draft events can fire before Firebase finishes booting.
      return '';
    }
  }

  function currentUid(explicitUid) {
    return cleanText(explicitUid || global.currentUser?.uid || initializedFirebaseUid(), 160);
  }

  function draftKey(uid) {
    const resolved = currentUid(uid);
    return resolved ? `${DRAFT_PREFIX}${resolved}` : '';
  }

  function legacyDraftKey(uid) {
    const resolved = currentUid(uid);
    return resolved ? `${LEGACY_DRAFT_PREFIX}${resolved}` : '';
  }

  function boundPackage(value) {
    if (!value || typeof value !== 'object') return null;
    const bound = JSON.parse(JSON.stringify(value));
    if (Array.isArray(bound.products) && bound.products.length > MAX_PACKAGE_PRODUCTS) {
      bound.products = bound.products.slice(0, MAX_PACKAGE_PRODUCTS);
    }
    if (bound.products) {
      bound.products = bound.products.map(product => ({
        ...product,
        name: cleanText(product?.name, 120),
        description: cleanText(product?.description, 500),
        imageSearchQuery: cleanText(product?.imageSearchQuery, 160)
      }));
    }
    if (bound.categories) {
      bound.categories = bound.categories.map(category => ({
        ...category,
        name: cleanText(category?.name, 80),
        description: cleanText(category?.description, 200)
      }));
    }
    if (bound.store && typeof bound.store === 'object') {
      bound.store = { ...bound.store };
      bound.store.name = cleanText(bound.store.name, 100);
      bound.store.description = cleanText(bound.store.description, 500);
      if (bound.store.keywords?.length > 20) bound.store.keywords = bound.store.keywords.slice(0, 20);
    }
    return bound;
  }

  function boundWizard(value) {
    if (!value || typeof value !== 'object') return null;
    const wizard = { ...value };
    if (Array.isArray(wizard.conversationHistory)) {
      wizard.conversationHistory = wizard.conversationHistory.slice(-MAX_WIZARD_HISTORY).map(entry => ({
        role: entry?.role === 'assistant' ? 'assistant' : 'user',
        content: cleanText(entry?.content, 5000)
      }));
    }
    // Guided progress keeps its generated package in the same bounded slot as
    // quick mode so recovery has exactly one representation to restore.
    if (wizard.storeData) wizard.storeData = boundPackage(wizard.storeData);
    return wizard;
  }

  function normalizeDraftCurrency(value) {
    const token = String(value || '').trim().toUpperCase();
    const supported = Array.isArray(global.StoreFormat?.STORE_CURRENCIES) ? global.StoreFormat.STORE_CURRENCIES : ['MXN'];
    return supported.includes(token) ? token : '';
  }

  function defaultDraft(seed = {}) {
    const sourceLocale = normalizeLocale(seed.sourceLocale || global.document?.documentElement?.lang || 'es');
    return {
      version: DRAFT_VERSION,
      step: Math.min(4, Math.max(1, Number(seed.step) || 1)),
      storeType: normalizeStoreType(seed.storeType),
      creationMethod: normalizeMethod(seed.creationMethod),
      sourceLocale,
      currency: normalizeDraftCurrency(seed.currency),
      businessName: cleanText(seed.businessName, 100),
      businessDescription: cleanText(seed.businessDescription, 1200),
      whatsappNumber: cleanText(seed.whatsappNumber, 40),
      industry: cleanText(seed.industry, 100),
      templateId: cleanText(seed.templateId, 100),
      theme: cleanText(seed.theme, 40),
      designPreset: cleanText(seed.designPreset, 60),
      layoutId: LAYOUT_IDS.includes(seed.layoutId) ? seed.layoutId : '',
      operationKey: cleanText(seed.operationKey, 160) || createOperationKey(),
      wizard: boundWizard(seed.wizard),
      [PACKAGE_KEY]: boundPackage(seed[PACKAGE_KEY]),
      savedAt: Number(seed.savedAt) || Date.now(),
      updatedAt: Number(seed.updatedAt) || Date.now()
    };
  }

  function readStorage(key, area) {
    try {
      return JSON.parse(area?.getItem(key) || 'null');
    } catch (_) {
      return null;
    }
  }

  function read(uid) {
    const key = draftKey(uid);
    if (!key) return defaultDraft();
    const area = storageArea();
    const stored = readStorage(key, area);
    if (stored?.version === DRAFT_VERSION) return defaultDraft(stored);
    // One-time migration from the v1 session draft of the same account.
    const legacyKey = legacyDraftKey(uid);
    const legacy = readStorage(legacyKey, area) || readStorage(legacyKey, global.sessionStorage || null);
    if (legacy?.version === LEGACY_DRAFT_VERSION) {
      const migrated = defaultDraft({
        ...legacy,
        version: DRAFT_VERSION,
        wizard: legacy.wizard
          ? { ...legacy.wizard, storeData: boundPackage(legacy.wizard.storeData || legacy[PACKAGE_KEY] || null) }
          : null
      });
      try {
        area?.setItem(key, JSON.stringify(migrated));
        global.sessionStorage?.removeItem(legacyKey);
      } catch (_) { /* keep the in-memory migration */ }
      return migrated;
    }
    return defaultDraft();
  }

  function shrinkDraftToFit(draft) {
    try {
      if (JSON.stringify(draft).length <= MAX_DRAFT_BYTES) return draft;
    } catch (_) {
      return draft;
    }
    // Drop the heaviest recovery payloads first; the brief and design choices
    // survive so the merchant never restarts from a blank form.
    const shrunk = { ...draft };
    if (shrunk.wizard) {
      const wizard = { ...shrunk.wizard };
      delete wizard.storeData;
      wizard.conversationHistory = (wizard.conversationHistory || []).slice(-6);
      shrunk.wizard = wizard;
    }
    try {
      if (JSON.stringify(shrunk).length <= MAX_DRAFT_BYTES) return shrunk;
    } catch (_) { /* fall through */ }
    delete shrunk[PACKAGE_KEY];
    return shrunk;
  }

  function write(patch, uid) {
    const key = draftKey(uid);
    // Re-read the freshest draft so a newer edit from another tab is merged,
    // never silently overwritten by a stale base.
    const current = read(uid);
    const next = shrinkDraftToFit(defaultDraft({
      ...current,
      ...(patch || {}),
      savedAt: current.savedAt,
      updatedAt: Date.now()
    }));
    if (!key) return next;
    try {
      storageArea()?.setItem(key, JSON.stringify(next));
    } catch (_) {
      // The flow remains usable when private-mode storage is unavailable.
    }
    global.dispatchEvent?.(new CustomEvent('store-studio-draft-changed', { detail: next }));
    return next;
  }

  function clear(uid) {
    const key = draftKey(uid);
    if (!key) return;
    try {
      storageArea()?.removeItem(key);
      global.sessionStorage?.removeItem(legacyDraftKey(uid));
    } catch (_) { /* storage unavailable */ }
  }

  function captureForm(form, overrides = {}, uid) {
    if (!form) return write(overrides, uid);
    const checked = name => form.querySelector(`input[name="${name}"]:checked`)?.value || '';
    const value = id => form.querySelector(`#${id}`)?.value || '';
    return write({
      storeType: checked('business-type'),
      creationMethod: checked('creation-method'),
      sourceLocale: value('business-source-locale'),
      businessName: value('business-name'),
      businessDescription: value('business-description'),
      whatsappNumber: value('business-phone'),
      industry: value('business-industry'),
      templateId: form.querySelector('.template-option.selected')?.getAttribute('data-template-id') || '',
      theme: value('business-theme'),
      designPreset: value('business-design-preset'),
      layoutId: value('business-layout'),
      ...overrides
    }, uid);
  }

  function restoreForm(form, draft) {
    if (!form || !draft) return;
    const setValue = (id, value) => {
      const field = form.querySelector(`#${id}`);
      if (field) field.value = value || '';
    };
    form.querySelectorAll('input[name="business-type"]').forEach(field => {
      field.checked = field.value === draft.storeType;
    });
    form.querySelectorAll('input[name="creation-method"]').forEach(field => {
      field.checked = field.value === draft.creationMethod;
    });
    setValue('business-source-locale', draft.sourceLocale);
    setValue('business-name', draft.businessName);
    setValue('business-description', draft.businessDescription);
    setValue('business-phone', draft.whatsappNumber);
    setValue('business-industry', draft.industry);
    setValue('business-theme', draft.theme);
    setValue('business-design-preset', draft.designPreset);
    setValue('business-layout', draft.layoutId);
  }

  function firstRunKey(uid) {
    const resolved = currentUid(uid);
    return resolved ? `${FIRST_RUN_PREFIX}${resolved}` : '';
  }

  function claimFirstRun(uid) {
    const key = firstRunKey(uid);
    if (!key) return false;
    try {
      if (global.sessionStorage.getItem(key) === 'opened') return false;
      global.sessionStorage.setItem(key, 'opened');
      return true;
    } catch (_) {
      if (global.__miniTiendaFirstRunOpened) return false;
      global.__miniTiendaFirstRunOpened = true;
      return true;
    }
  }

  function saveGeneratedPackage(packageData, uid) {
    return write({ [PACKAGE_KEY]: boundPackage(packageData) }, uid);
  }

  function readGeneratedPackage(uid) {
    return read(uid)[PACKAGE_KEY] || null;
  }

  function clearGeneratedPackage(uid) {
    return write({ [PACKAGE_KEY]: null }, uid);
  }

  const DIRECTION_SETS = Object.freeze({
    food: Object.freeze([
      { id: 'fresh-menu', label: 'Menú fresco', description: 'Categorías rápidas y productos fáciles de pedir.', layoutId: 'menu', theme: 'cyan', designPreset: 'fresh' },
      { id: 'chef-showcase', label: 'Firma del chef', description: 'Historia visual, confianza y platillos protagonistas.', layoutId: 'showcase', theme: 'orange', designPreset: 'premium' },
      { id: 'street-market', label: 'Mercado vibrante', description: 'Ofertas y favoritos con mucha energía.', layoutId: 'market', theme: 'yellow', designPreset: 'playful' }
    ]),
    style: Object.freeze([
      { id: 'editorial-brand', label: 'Editorial de marca', description: 'Imagen protagonista y catálogo asimétrico.', layoutId: 'editorial', theme: 'pink', designPreset: 'boutique' },
      { id: 'quiet-luxury', label: 'Lujo sereno', description: 'Espacio, confianza y producto premium.', layoutId: 'showcase', theme: 'rose', designPreset: 'premium' },
      { id: 'creator-market', label: 'Marca creadora', description: 'Colecciones claras con una voz más expresiva.', layoutId: 'market', theme: 'purple', designPreset: 'playful' }
    ]),
    tech: Object.freeze([
      { id: 'spec-catalog', label: 'Catálogo técnico', description: 'Búsqueda y especificaciones primero.', layoutId: 'catalog', theme: 'indigo', designPreset: 'tech' },
      { id: 'clean-market', label: 'Tecnología clara', description: 'Beneficios rápidos y compra sin fricción.', layoutId: 'market', theme: 'modern', designPreset: 'essentials' },
      { id: 'future-showcase', label: 'Lanzamiento premium', description: 'Narrativa visual para productos estrella.', layoutId: 'showcase', theme: 'dark', designPreset: 'premium' }
    ]),
    general: Object.freeze([
      { id: 'balanced-market', label: 'Mercado equilibrado', description: 'Versátil, directo y listo para vender.', layoutId: 'market', theme: 'red', designPreset: 'essentials' },
      { id: 'story-editorial', label: 'Historia editorial', description: 'Más personalidad y una jerarquía visual marcada.', layoutId: 'editorial', theme: 'purple', designPreset: 'boutique' },
      { id: 'trust-showcase', label: 'Showcase de confianza', description: 'Marca, beneficios y favoritos en primer plano.', layoutId: 'showcase', theme: 'dark', designPreset: 'premium' }
    ])
  });

  function directionGroup(industry, storeType) {
    const haystack = cleanText(industry, 100).toLowerCase();
    if (storeType === 'menu' || /gastr|restaur|caf|comida|food|menu/.test(haystack)) return 'food';
    if (/moda|belle|fashion|beaut|joy|arte|regalo/.test(haystack)) return 'style';
    if (/tecn|electr|gadget|software|tech/.test(haystack)) return 'tech';
    return 'general';
  }

  function getSurpriseDirections(industry, storeType) {
    return DIRECTION_SETS[directionGroup(industry, normalizeStoreType(storeType))].map(direction => ({ ...direction }));
  }

  global.StoreStudio = Object.freeze({
    DRAFT_VERSION,
    LAYOUT_IDS,
    SUPPORTED_LOCALES,
    defaultDraft,
    normalizeLocale,
    read,
    write,
    clear,
    captureForm,
    restoreForm,
    claimFirstRun,
    saveGeneratedPackage,
    readGeneratedPackage,
    clearGeneratedPackage,
    getSurpriseDirections
  });
})(window);
