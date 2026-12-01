const LEGACY_SELECTORS = Object.freeze({
  red: ['.theme-default'],
  modern: ['.theme-blue'],
  dark: ['.theme-green']
});

/**
 * Render the authoritative storefront palette stylesheet from StoreDesign.
 * Source CSS remains a development fallback; production bundles use this output.
 */
export function renderStoreThemeCss(design) {
  if (!design?.THEME_IDS || typeof design.getThemeVars !== 'function') {
    throw new TypeError('A valid StoreDesign registry is required');
  }

  const blocks = design.THEME_IDS.map((theme) => {
    const selectors = [`.theme-${theme}`, `:root[data-store-theme="${theme}"]`, ...(LEGACY_SELECTORS[theme] || [])];
    const declarations = Object.entries(design.getThemeVars(theme))
      .map(([property, value]) => `  ${property}: ${value};`)
      .join('\n');
    return `${selectors.join(',\n')} {\n${declarations}\n}`;
  });

  return [
    '/* Generated from js/store-design-registry.js. Do not hand-edit the production copy. */',
    ...blocks,
    ''
  ].join('\n\n');
}
