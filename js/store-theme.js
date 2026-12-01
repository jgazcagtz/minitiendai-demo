// Store Theme Module - applies color themes and design presets.
// Depends on: store-design-registry.js

function applyTheme(theme) {
  const root = document.documentElement;
  const body = document.body;
  const design = window.StoreDesign || window.MiniTiendAIStoreDesign;
  const normalizedTheme = design ? design.normalizeTheme(theme) : (theme || 'red');
  const selectedTheme = design ? design.getThemeVars(normalizedTheme) : {};

  if (body && design) {
    body.classList.remove(
      ...design.THEME_IDS.map((id) => `theme-${id}`),
      'theme-blue',
      'theme-green',
      'theme-default'
    );
    body.classList.add(`theme-${normalizedTheme}`);
  }

  root.setAttribute('data-store-theme', normalizedTheme);

  Object.entries(selectedTheme).forEach(([property, value]) => {
    root.style.setProperty(property, value);
  });

  return normalizedTheme;
}

function mixHex(color, target, amount) {
  const from = color.match(/[0-9a-f]{2}/gi)?.map(value => parseInt(value, 16));
  const to = target.match(/[0-9a-f]{2}/gi)?.map(value => parseInt(value, 16));
  if (!from || !to) return color;
  return `#${from.map((channel, index) => Math.round(channel + (to[index] - channel) * amount).toString(16).padStart(2, '0')).join('')}`;
}

function colorLuminance(color) {
  const channels = color.match(/[0-9a-f]{2}/gi)?.map(value => parseInt(value, 16) / 255) || [0, 0, 0];
  return channels
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
}

function colorContrast(first, second) {
  const values = [colorLuminance(first), colorLuminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function readableAccentOnLight(accent) {
  let candidate = accent;
  for (let step = 0; step < 8 && colorContrast(candidate, '#ffffff') < 4.5; step += 1) {
    candidate = mixHex(candidate, '#000000', 0.14);
  }
  return candidate;
}

function applyAccentColor(accentColor) {
  const root = document.documentElement;
  root.style.removeProperty('--store-accent');
  root.style.removeProperty('--store-accent-contrast');
  if (!accentColor) return;

  const dark = mixHex(accentColor, '#000000', 0.26);
  const light = mixHex(accentColor, '#ffffff', 0.28);
  const foreground = colorContrast(accentColor, '#ffffff') >= colorContrast(accentColor, '#000000')
    ? '#ffffff'
    : '#000000';
  const muted = foreground === '#ffffff' ? '#f8fafc' : '#334155';
  const values = {
    '--store-accent': accentColor,
    '--store-accent-contrast': foreground,
    '--primary-color': accentColor,
    '--primary-dark': dark,
    '--primary-light': light,
    '--primary-text': foreground,
    '--on-primary': foreground,
    '--primary-text-on-light': readableAccentOnLight(accentColor),
    '--store-hero-bg-start': accentColor,
    '--store-hero-bg-end': dark,
    '--store-hero-text': foreground,
    '--store-hero-muted': muted,
    '--gradient': `linear-gradient(135deg, ${accentColor} 0%, ${dark} 100%)`,
    '--primary-gradient': `linear-gradient(135deg, ${accentColor} 0%, ${dark} 100%)`,
    '--primary-color-light': `color-mix(in srgb, ${accentColor} 12%, transparent)`
  };
  Object.entries(values).forEach(([property, value]) => root.style.setProperty(property, value));
}

function applyStoreSectionLayout(settings = {}) {
  const order = Array.isArray(settings.sectionOrder) ? settings.sectionOrder : [];
  const sectionNodes = {
    announcement: document.getElementById('announcement-section') || document.querySelector('.store-announcement'),
    hero: document.querySelector('.store-header'),
    categories: document.getElementById('categories-section'),
    featured: document.getElementById('featured-section'),
    catalog: document.getElementById('catalog-section') || document.querySelector('.products-section'),
    trust: document.getElementById('trust-section'),
    testimonials: document.getElementById('testimonials-section'),
    footer: document.querySelector('.store-footer')
  };
  order.forEach((key, index) => {
    const node = sectionNodes[key];
    if (node) node.style.order = String(index * 10);
  });
}

function applyStoreDesign(storeData) {
  const design = window.StoreDesign || window.MiniTiendAIStoreDesign;
  if (!design) {
    applyTheme(storeData && storeData.theme);
    return storeData;
  }

  const normalized = design.applyStoreDesignFields(storeData || {});
  const root = document.documentElement;
  const body = document.body;
  const settings = normalized.designSettings || {};
  const layoutId = settings.layoutId || (design.getLayoutFamily
    ? design.getLayoutFamily(normalized.designPreset, normalized)
    : 'market');

  applyTheme(normalized.theme);
  applyAccentColor(settings.accentColor);

  if (body) {
    body.classList.remove(
      ...design.DESIGN_PRESET_IDS.map((id) => `design-${id}`),
      ...((design.LAYOUT_IDS || design.LAYOUT_FAMILY_IDS || []).map((id) => `layout-${id}`)),
      'layout-balanced',
      'layout-lively'
    );
    body.classList.add(`design-${normalized.designPreset}`);
    body.classList.add(`layout-${layoutId}`);
  }

  root.setAttribute('data-store-design', normalized.designPreset);
  root.setAttribute('data-store-layout', layoutId);
  root.setAttribute('data-store-design-version', String(normalized.designVersion));
  for (const key of ['heroStyle', 'cardStyle', 'density', 'fontPairing', 'radius', 'imageRatio', 'heroFocalPoint']) {
    const attribute = `data-store-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
    if (settings[key]) root.setAttribute(attribute, settings[key]);
    else root.removeAttribute(attribute);
  }
  if (body) {
    body.dataset.hiddenSections = Array.isArray(settings.hiddenSections) ? settings.hiddenSections.join(' ') : '';
    body.dataset.reviewsEnabled = settings.reviewsEnabled === false ? 'false' : 'true';
  }
  applyStoreSectionLayout(settings);

  return normalized;
}

window.applyTheme = applyTheme;
window.applyStoreDesign = applyStoreDesign;
window.applyStoreSectionLayout = applyStoreSectionLayout;
