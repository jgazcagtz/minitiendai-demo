// Storefront i18n parity (audit W6-4d): the existing i18n-parity test covers
// the dashboard dictionary (js/i18n.js) only. js/store-i18n.js builds pt as
// Object.assign({}, UI.en, {overrides}) — so the failure modes differ from a
// literal dict: an en/es key drift silently ships mixed-language screens, and
// a TYPO'D pt override key is never read (t() falls back to es) so pt quietly
// regresses to Spanish. Pure source parsing — no vm, no DOM.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/store-i18n.js', import.meta.url), 'utf8');

// String-aware brace walk (same technique as tests/i18n-parity.test.js):
// values contain braces ({items}, *Total:* {total}) and escaped apostrophes.
function walkFromBrace(objectStart) {
  let depth = 0;
  let inString = false;
  for (let i = objectStart; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") { inString = true; continue; }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(objectStart, i + 1);
    }
  }
  throw new Error(`unbalanced object block starting at offset ${objectStart}`);
}

function walkObjectBlock(startMarker) {
  const markerIndex = source.indexOf(startMarker);
  expect(markerIndex, `block starting at "${startMarker}" not found`).toBeGreaterThan(-1);
  return walkFromBrace(source.indexOf('{', markerIndex));
}

function topLevelKeys(block) {
  // Only top-level `key: 'value'` entries: depth-1 scanning of the block body.
  const keys = new Set();
  let depth = 0;
  let inString = false;
  let token = '';
  const pairs = [];
  for (let i = 0; i < block.length; i += 1) {
    const ch = block[i];
    if (inString) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") { inString = true; continue; }
    if (ch === '{') { depth += 1; continue; }
    if (ch === '}') { depth -= 1; continue; }
    if (depth === 1 && ch === ':') {
      // The token accumulated since the last , or { at depth 1 is the key.
      const key = token.trim();
      if (/^[A-Za-z0-9_]+$/.test(key)) pairs.push(key);
      token = '';
      continue;
    }
    if (depth === 1 && ch === ',') { token = ''; continue; }
    if (depth === 1) token += ch;
  }
  pairs.forEach((key) => keys.add(key));
  return keys;
}

function firstLevelEntries(block) {
  // key -> raw value source for depth-1 string entries.
  const entries = new Map();
  let depth = 0;
  let inString = false;
  let token = '';
  let key = null;
  let value = '';
  for (let i = 0; i < block.length; i += 1) {
    const ch = block[i];
    if (inString) {
      value += ch;
      if (ch === '\\') { i += 1; value += block[i] ?? ''; continue; }
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") { inString = true; value += ch; continue; }
    if (ch === '{' || ch === '[') {
      depth += 1;
      if (depth > 1 && key) value += ch;
      continue;
    }
    if (ch === '}' || ch === ']') {
      depth -= 1;
      if (key && depth >= 1) value += ch;
      if (depth === 0 && key) {
        entries.set(key, value.trim());
        key = null;
        value = '';
      }
      continue;
    }
    if (depth === 1 && ch === ':' && key === null) {
      key = token.trim();
      token = '';
      value = '';
      continue;
    }
    if (depth === 1 && ch === ',') {
      if (key) {
        entries.set(key, value.trim());
        key = null;
        value = '';
      }
      token = '';
      continue;
    }
    if (key !== null) value += ch;
    else if (depth <= 1) token += ch;
  }
  return entries;
}

function placeholders(valueSource) {
  return (valueSource.match(/\{(\w+)\}/g) || []).sort().join(',');
}

const esBlock = walkObjectBlock('    es: {');
const enBlock = walkObjectBlock('    en: {');
// pt overrides: the override object is the argument AFTER "Object.assign({},
// UI.en," — anchor the walk past that prefix so the empty {} argument and the
// UI.en reference are never mistaken for the block.
const ptMarker = 'UI.pt = Object.assign({}, UI.en,';
const ptMarkerIndex = source.indexOf(ptMarker);
expect(ptMarkerIndex, 'UI.pt Object.assign construction not found').toBeGreaterThan(-1);
const ptOverrides = walkFromBrace(source.indexOf('{', ptMarkerIndex + ptMarker.length));

const esKeys = topLevelKeys(esBlock);
const enKeys = topLevelKeys(enBlock);
const ptKeys = topLevelKeys(ptOverrides);

describe('storefront store-i18n UI dictionary parity', () => {
  // Extraction sanity: a broken brace-walk must fail loudly, never pass
  // vacuously on empty key sets.
  it('extracts real dictionaries (guards the guards)', () => {
    expect(esKeys.size).toBeGreaterThan(50);
    expect(enKeys.size).toBeGreaterThan(50);
    expect(ptKeys.size).toBeGreaterThan(20);
    expect(esKeys).toContain('cart');
    expect(ptKeys).toContain('search');
  });

  it('es and en expose the exact same key set (pt is en + overrides by construction)', () => {
    const esOnly = [...esKeys].filter((key) => !enKeys.has(key));
    const enOnly = [...enKeys].filter((key) => !esKeys.has(key));
    expect(esOnly, `keys only in es: ${esOnly.join(', ')}`).toEqual([]);
    expect(enOnly, `keys only in en: ${enOnly.join(', ')}`).toEqual([]);
  });

  it('every pt override targets a real UI key (typos would silently fall back to Spanish)', () => {
    const stray = [...ptKeys].filter((key) => !esKeys.has(key));
    expect(stray, `pt override keys with no es/en counterpart: ${stray.join(', ')}`).toEqual([]);
  });

  it('pt actually overrides the storefront critical surface (not an empty delta)', () => {
    const critical = ['cart', 'checkout', 'confirmOrder', 'orderViaWhatsapp', 'search', 'add', 'buyNow', 'soldOut'];
    for (const key of critical) {
      expect(ptKeys, `pt override missing for critical key "${key}"`).toContain(key);
    }
  });

  it('interpolation placeholders stay identical across es/en/pt for shared keys', () => {
    const esEntries = firstLevelEntries(esBlock);
    const enEntries = firstLevelEntries(enBlock);
    const ptEntries = firstLevelEntries(ptOverrides);
    for (const [key, esValue] of esEntries) {
      const expected = placeholders(esValue);
      const enValue = enEntries.get(key);
      if (enValue === undefined) continue;
      expect(placeholders(enValue), `placeholder drift on "${key}" (es vs en)`).toBe(expected);
      const ptValue = ptEntries.get(key);
      if (ptValue === undefined) continue;
      expect(placeholders(ptValue), `placeholder drift on "${key}" (es vs pt)`).toBe(expected);
    }
  });

  it('supported locales and html lang mapping stay coherent', () => {
    expect(source).toContain("const SUPPORTED_LOCALES = ['es', 'en', 'pt']");
    expect(source).toContain("const HTML_LANG = { es: 'es-MX', en: 'en', pt: 'pt-BR' }");
  });
});
