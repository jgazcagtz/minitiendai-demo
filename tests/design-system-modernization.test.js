import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEME_IDS, THEME_VARS } from '../api/lib/store-design.js';
import { renderStoreThemeCss } from '../scripts/lib/render-store-theme-css.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)
    .map((value) => parseInt(value, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(first, second) {
  const [bright, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (bright + 0.05) / (dark + 0.05);
}

describe('semantic design tokens', () => {
  it('keeps every primary action solid and gradient endpoint at WCAG AA', () => {
    for (const theme of THEME_IDS) {
      const tokens = THEME_VARS[theme];
      const onPrimary = tokens['--on-primary'];
      const endpoints = tokens['--primary-gradient'].match(/#[0-9a-f]{6}/gi);

      expect(onPrimary, `${theme} is missing --on-primary`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(endpoints, `${theme} gradient endpoints`).toHaveLength(2);
      expect(contrast(onPrimary, tokens['--primary-color']), `${theme} solid`).toBeGreaterThanOrEqual(4.5);
      for (const endpoint of endpoints) {
        expect(contrast(onPrimary, endpoint), `${theme}: ${onPrimary} on ${endpoint}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('generates production palette CSS from the StoreDesign registry with legacy aliases', () => {
    const css = renderStoreThemeCss(globalThis.StoreDesign);
    for (const theme of THEME_IDS) {
      expect(css).toContain(`.theme-${theme}`);
      expect(css).toContain(`data-store-theme="${theme}"`);
    }
    expect(css).toContain('.theme-default');
    expect(css).toContain('.theme-blue');
    expect(css).toContain('.theme-green');
  });

  it('provides semantic surface, content, control, state, and motion aliases', () => {
    const tokens = read('css/tokens.css');
    for (const token of [
      '--surface-canvas',
      '--surface-default',
      '--content-strong',
      '--content-default',
      '--control-background',
      '--control-focus',
      '--state-success-surface',
      '--state-danger-content',
      '--motion-standard'
    ]) {
      expect(tokens).toContain(token);
    }
  });
});

describe('versioned component gallery', () => {
  it('covers the authoritative primitives and all palette fixtures', () => {
    const gallery = read('design-system.html');
    const runtime = read('js/design-system-gallery.js');
    for (const primitive of ['btn-primary', 'btn-secondary', 'form-group', 'card-grid', 'modal-content', 'fixture-live']) {
      expect(gallery).toContain(primitive);
    }
    expect(runtime).toContain('design.THEME_IDS');
    expect(gallery).toContain('forced-colors.css');
  });
});
