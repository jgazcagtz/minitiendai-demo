import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The settings design editor emits data-store-* attributes that the
// storefront theme layer consumes. design-v2.css and design-v3.css coexist in
// the store.html cascade; if a file is dropped from that cascade, or an
// option is added to the registry without matching CSS, this contract fails
// instead of the merchant's storefront silently losing its styling.

// Options without a dedicated selector are the CSS baseline: the base rules
// already style them and no [data-store-*] override exists by design.
const BASELINE_PAIRS = new Set([
  'fontPairing=modern',
  'cardStyle=soft',
  'density=comfortable'
]);

// Settings-editor field id → registry key → emitted data attribute
// (dashboard-business.js, store-design-visual-controls markup).
const EDITOR_ATTRIBUTES = [
  ['store-hero-style', 'heroStyle', 'hero-style'],
  ['store-card-style', 'cardStyle', 'card-style'],
  ['store-density', 'density', 'density'],
  ['store-font-pairing', 'fontPairing', 'font-pairing'],
  ['store-radius', 'radius', 'radius'],
  ['store-image-ratio', 'imageRatio', 'image-ratio'],
  ['store-hero-focal-point', 'heroFocalPoint', 'hero-focal-point']
];

// The registry is a static first-party literal; parse the option tables
// instead of executing the module so the contract stays declarative.
function parseRegistryOptions(registrySource) {
  const options = {};
  for (const [, registryKey] of EDITOR_ATTRIBUTES) {
    const match = registrySource.match(new RegExp(`${registryKey}:\\s*Object\\.freeze\\(\\[([^\\]]*)\\]`));
    if (!match) throw new Error(`DESIGN_SETTING_OPTIONS.${registryKey} not found in store-design-registry.js`);
    options[registryKey] = [...match[1].matchAll(/'([^']+)'/g)].map(matched => matched[1]);
  }
  return options;
}

function storefrontCss() {
  const storeHtml = readFileSync(new URL('../store.html', import.meta.url), 'utf8');
  const hrefs = [...storeHtml.matchAll(/href="(css\/store\/[^"]+\.css[^"]*)"/g)].map(match => match[1].split('?')[0]);
  expect(hrefs.length).toBeGreaterThan(0);
  return hrefs
    .map(href => readFileSync(new URL(`../${href}`, import.meta.url), 'utf8'))
    .join('\n');
}

describe('settings design attribute contract', () => {
  const options = parseRegistryOptions(readFileSync(new URL('../js/store-design-registry.js', import.meta.url), 'utf8'));
  const css = storefrontCss();
  const dashboardSource = readFileSync(new URL('../js/dashboard-business.js', import.meta.url), 'utf8');

  it('the settings editor still emits every contracted field', () => {
    for (const [fieldId] of EDITOR_ATTRIBUTES) {
      expect(dashboardSource, `settings editor field #${fieldId}`).toContain(`id="${fieldId}"`);
    }
  });

  it('every emitted attribute has at least one rule in the storefront cascade', () => {
    for (const [, , attribute] of EDITOR_ATTRIBUTES) {
      expect(css, `attribute data-store-${attribute}`).toContain(`data-store-${attribute}`);
    }
  });

  it('every registry option value is styled or an intentional baseline', () => {
    const missing = [];
    for (const [, registryKey, attribute] of EDITOR_ATTRIBUTES) {
      for (const value of options[registryKey]) {
        if (BASELINE_PAIRS.has(`${registryKey}=${value}`)) continue;
        const selector = `data-store-${attribute}='${value}'`;
        if (!css.includes(selector)) missing.push(selector);
      }
    }
    expect(missing, 'registry options without a storefront CSS rule').toEqual([]);
  });
});
