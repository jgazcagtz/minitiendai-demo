import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Phase-1 guardrails (ui-audit 2026-10-17): pages that will be served under
 * the strict CSP (dashboard, storefronts, admin, offline, dashboard
 * partials) must carry zero inline event-handler attributes, and every
 * data-action must resolve to a real handler so delegation can never
 * silently no-op.
 */

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const STRICT_HTML_FILES = [
  'dashboard.html',
  'store.html',
  'admin-dashboard.html',
  'offline.html',
  'partials/dashboard/import-modal.html',
  'partials/dashboard/qr-modal.html'
];

const STRICT_JS_FILES = [
  'js/auth.js',
  'js/store.js',
  'js/store-enhancements.js',
  'js/cart.js',
  'js/dashboard.js',
  'js/dashboard-orders.js',
  'js/dashboard-products.js',
  'js/dashboard-categories.js',
  'js/dashboard-support.js',
  'js/dashboard-business.js',
  'js/admin-dashboard.js',
  'js/dashboard-store-lifecycle.js'
];

// Inline attribute form only — JS property assignments (el.onclick =) are
// CSP-safe and out of scope.
const INLINE_ATTR = /\son(click|submit|change|input|keydown|keyup|keypress|mouseover|mouseout|mouseenter|mouseleave|error|load|focus|blur|toggle)\s*=\s*["']/;
const JS_URL = /(?:href|src|action)\s*=\s*["']javascript:/i;

function jsSources() {
  const dir = join(root, 'js');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({ name, code: readFileSync(join(dir, name), 'utf8') }));
}

describe('inline handler ban on strict-CSP surfaces (Phase 1)', () => {
  for (const file of [...STRICT_HTML_FILES, ...STRICT_JS_FILES]) {
    it(`${file} has no inline on* attributes or javascript: URLs`, () => {
      const code = readFileSync(join(root, file), 'utf8');
      const attrMatch = code.match(INLINE_ATTR);
      expect(attrMatch, `inline handler ${attrMatch?.[0] ?? ''} in ${file}`).toBeNull();
      const urlMatch = code.match(JS_URL);
      expect(urlMatch, `javascript: URL ${urlMatch?.[0] ?? ''} in ${file}`).toBeNull();
    });
  }
});

describe('every data-action resolves to a handler (Phase 1)', () => {
  const sources = jsSources();
  const allJs = sources.map((entry) => entry.code).join('\n');

  const actionFiles = [...STRICT_HTML_FILES, ...STRICT_JS_FILES];
  const actions = new Set();
  const actionRe = /data-action="([^"$][^"]*)"/g; // skip ${…} interpolated builders
  for (const file of actionFiles) {
    const code = readFileSync(join(root, file), 'utf8');
    for (const match of code.matchAll(actionRe)) actions.add(match[1]);
  }

  it('found a non-trivial number of actions', () => {
    expect(actions.size).toBeGreaterThan(30);
  });

  const DISPATCHER_BUILTINS = new Set(['__stopPropagation', '']);

  for (const action of actions) {
    if (DISPATCHER_BUILTINS.has(action)) continue;
    // Handlers reach window as top-level classic declarations, explicit
    // window./root. assignments, loader adapter entries, or FEATURE
    // adapter paths in dashboard-feature-loader.js.
    const declared = new RegExp(
      `(function\\s+${action}\\s*\\(|window\\.${action}\\s*=|root\\.${action}\\s*=|['"]${action}['"]\\s*[,\\]])`
    ).test(allJs);
    it(`data-action="${action}" has a resolvable handler`, () => {
      expect(declared, `no handler found for data-action="${action}"`).toBe(true);
    });
  }

  it('dispatcher is loaded by every strict-CSP page that uses actions', () => {
    for (const page of ['dashboard.html', 'store.html', 'admin-dashboard.html']) {
      const html = readFileSync(join(root, page), 'utf8');
      expect(html).toContain('js/data-actions.js');
    }
  });
});
