// Dashboard i18n locale parity: es/en/pt dictionaries must expose identical
// key sets. The 2026-11-11 audit found ai-example-*-prompt keys shipping
// pt-only, which made I18N.updateAll() inject the raw key as visible copy
// after a language switch. Pure source parsing — no vm, no DOM.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../js/i18n.js', import.meta.url), 'utf8');

// String-aware brace walk: values may contain braces ({done} de {total}) and
// escaped apostrophes (Women\'s) — both must not break the block extraction.
function localeBlock(locale) {
  const marker = `    ${locale}: {`;
  const markerIndex = source.indexOf(marker);
  expect(markerIndex, `locale block ${locale} not found`).toBeGreaterThan(-1);
  let depth = 0;
  let inString = false;
  let blockStart = -1;
  let end = -1;
  for (let i = markerIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === "'") inString = false;
      continue;
    }
    if (ch === "'") { inString = true; continue; }
    if (ch === '{') {
      depth += 1;
      if (blockStart === -1) blockStart = i;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  expect(end, `locale block ${locale} is not balanced`).toBeGreaterThan(-1);
  return source.slice(blockStart, end);
}

function localeKeys(locale) {
  const block = localeBlock(locale);
  const keys = new Set();
  for (const match of block.matchAll(/^ +'([a-zA-Z0-9_-]+)':/gm)) keys.add(match[1]);
  return keys;
}

describe('dashboard i18n locale parity', () => {
  const es = localeKeys('es');
  const en = localeKeys('en');
  const pt = localeKeys('pt');

  it('es/en/pt expose identical key sets', () => {
    expect(es.size).toBeGreaterThan(300);
    const onlyIn = (from, to, fromLabel, toLabel) => [...from].filter((key) => !to.has(key)).map((key) => `${fromLabel} only: ${key}`);
    const problems = [
      ...onlyIn(es, en, 'es', 'en'),
      ...onlyIn(en, es, 'en', 'es'),
      ...onlyIn(es, pt, 'es', 'pt'),
      ...onlyIn(pt, es, 'pt', 'es')
    ];
    expect(problems).toEqual([]);
  });

  it('keeps the AI example prompt keys in every locale (pt-only drift shipped once)', () => {
    // 2026-11 growth sprint: the four example industries follow production's
    // top verticals — fashion / restaurant / grocery / beauty.
    for (const key of ['ai-example-fashion-prompt', 'ai-example-restaurant-prompt', 'ai-example-grocery-prompt', 'ai-example-beauty-prompt']) {
      expect(es.has(key), `es missing ${key}`).toBe(true);
      expect(en.has(key), `en missing ${key}`).toBe(true);
      expect(pt.has(key), `pt missing ${key}`).toBe(true);
    }
  });

  it('wires the core modal labels in dashboard.html to real keys', () => {
    const dashboard = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
    const wiredKeys = [...dashboard.matchAll(/data-i18n(?:-placeholder)?="([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]);
    const allKeys = new Set([...es, ...en, ...pt]);
    const unknown = [...new Set(wiredKeys)].filter((key) => !allKeys.has(key));
    expect(unknown).toEqual([]);
    // The P2 wiring shipped with this test: product + create-order modals.
    for (const key of ['products-modal-title-add', 'products-modal-save', 'orders-modal-title', 'orders-modal-payment-cash']) {
      expect(wiredKeys).toContain(key);
    }
  });
});
