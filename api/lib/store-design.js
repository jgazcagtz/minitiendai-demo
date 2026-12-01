import '../../js/store-design-registry.js';

const designRegistry = globalThis.MiniTiendAIStoreDesign;

export const DESIGN_VERSION = designRegistry.DESIGN_VERSION;
export const DEFAULT_THEME = designRegistry.DEFAULT_THEME;
export const DEFAULT_PRESET = designRegistry.DEFAULT_PRESET;
export const DEFAULT_LAYOUT = designRegistry.DEFAULT_LAYOUT;
export const THEME_IDS = designRegistry.THEME_IDS;
export const THEME_VARS = designRegistry.THEME_VARS;
export const DESIGN_PRESET_IDS = designRegistry.DESIGN_PRESET_IDS;
export const LAYOUT_IDS = designRegistry.LAYOUT_IDS;
export const LAYOUT_BY_PRESET = designRegistry.LAYOUT_BY_PRESET;
export const LAYOUT_FAMILY_IDS = designRegistry.LAYOUT_FAMILY_IDS;
export const LAYOUT_FAMILY_BY_PRESET = designRegistry.LAYOUT_FAMILY_BY_PRESET;
export const DESIGN_SETTING_OPTIONS = designRegistry.DESIGN_SETTING_OPTIONS;
export const SECTION_KEYS = designRegistry.SECTION_KEYS;
export const MERCHANDISING_LIMITS = designRegistry.MERCHANDISING_LIMITS;
export const STORE_TEXT_LIMITS = designRegistry.STORE_TEXT_LIMITS;
export const DESIGN_PRESET_LABELS_BY_LOCALE = designRegistry.DESIGN_PRESET_LABELS_BY_LOCALE;
export const THEME_LABELS_BY_LOCALE = designRegistry.THEME_LABELS_BY_LOCALE;

export function normalizeTheme(theme, context = {}) {
  return designRegistry.normalizeTheme(theme, context);
}

export function normalizeDesignPreset(preset, context = {}) {
  return designRegistry.normalizeDesignPreset(preset, context);
}

export function normalizeStoreDesign(store, context = {}) {
  return designRegistry.normalizeStoreDesign(store, context);
}

export function applyStoreDesignFields(target, context = {}) {
  return designRegistry.applyStoreDesignFields(target, context);
}

export function inferDesignPreset(context = {}) {
  return designRegistry.inferDesignPreset(context);
}

export function inferTheme(context = {}) {
  return designRegistry.inferTheme(context);
}

export function getLayoutFamily(preset, context = {}) {
  return designRegistry.getLayoutFamily(preset, context);
}

export function normalizeLayoutId(layoutId, preset, context = {}) {
  return designRegistry.normalizeLayoutId(layoutId, preset, context);
}

export function normalizeDesignSettings(settings, preset, context = {}) {
  return designRegistry.normalizeDesignSettings(settings, preset, context);
}

export function getThemeLabel(theme, locale = 'es') {
  return designRegistry.getThemeLabel(theme, locale);
}

export function getDesignPresetLabel(preset, locale = 'es') {
  return designRegistry.getDesignPresetLabel(preset, locale);
}
