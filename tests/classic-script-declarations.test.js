import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertNoClassicScriptDeclarationCollisions,
  collectClassicScriptDeclarations,
  findAdjacentClassicScriptRuns,
  findClassicScriptDeclarationCollisions
} from '../scripts/lib/classic-script-declarations.mjs';
import { expandHtmlPartials } from '../scripts/lib/html-partials.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '');

describe('classic script declaration collision guard', () => {
  it('detects cross-file function, class, var, and destructuring collisions', () => {
    const sources = [
      {
        sourcePath: 'first.js',
        source: 'function closeAllModals() {}\nclass StoreState {}\nvar shared = 1;\nconst { token } = source;'
      },
      {
        sourcePath: 'second.js',
        source: 'function closeAllModals() {}\nclass StoreState {}\nvar shared = 2;\nlet token = "next";'
      }
    ];

    expect(findClassicScriptDeclarationCollisions(sources).map(item => item.name)).toEqual([
      'closeAllModals',
      'shared',
      'StoreState',
      'token'
    ]);
  });

  it('ignores declarations confined to different nested function scopes', () => {
    const sources = [
      { sourcePath: 'first.js', source: 'function first() { const local = 1; function helper() {} }' },
      { sourcePath: 'second.js', source: 'function second() { const local = 2; function helper() {} }' }
    ];

    expect(findClassicScriptDeclarationCollisions(sources)).toEqual([]);
  });

  it('reports the HTML surface, run, files, name, and source locations', () => {
    expect(() => assertNoClassicScriptDeclarationCollisions({
      htmlFile: 'dashboard.html',
      runIndex: 3,
      sources: [
        { sourcePath: 'js/modal-helpers.js', source: '\nfunction closeAllModals() {}' },
        { sourcePath: 'js/dashboard.js', source: '\n\nfunction closeAllModals() {}' }
      ]
    })).toThrowError(/dashboard\.html run 3[\s\S]*js\/modal-helpers\.js:2:10[\s\S]*js\/dashboard\.js:3:10/);
  });

  it('keeps module, async, external, and non-adjacent scripts outside classic runs', () => {
    const html = `
      <script src="first.js"></script>
      <!-- comments do not split a run -->
      <script src="second.js"></script>
      <script type="module" src="module.js"></script>
      <script src="third.js"></script><div></div><script src="fourth.js"></script>
      <script async src="async.js"></script>
      <script src="https://example.test/external.js"></script>`;

    expect(findAdjacentClassicScriptRuns(html).map(run => run.map(item => item.src))).toEqual([
      ['first.js', 'second.js']
    ]);
  });

  it('keeps every current dashboard adjacent classic run collision-free', async () => {
    const sourceFile = fileURLToPath(new URL('../dashboard.html', import.meta.url));
    const dashboard = await expandHtmlPartials(await readFile(sourceFile, 'utf8'), { root, sourceFile });
    const runs = findAdjacentClassicScriptRuns(dashboard);

    for (let runIndex = 0; runIndex < runs.length; runIndex += 1) {
      const sources = await Promise.all(runs[runIndex].map(async ({ src }) => {
        const sourcePath = src.replace(/^\//, '').split('?')[0];
        return {
          sourcePath,
          source: await readFile(new URL(`../${sourcePath}`, import.meta.url), 'utf8')
        };
      }));
      expect(() => assertNoClassicScriptDeclarationCollisions({
        htmlFile: 'dashboard.html',
        runIndex: runIndex + 1,
        sources
      })).not.toThrow();
    }
  }, 20_000);

  it('locates top-level bindings precisely for actionable diagnostics', () => {
    expect(collectClassicScriptDeclarations({
      sourcePath: 'fixture.js',
      source: 'const [first, ...rest] = values;\nif (ready) { var hoisted = true; }'
    })).toMatchObject([
      { name: 'first', kind: 'const', sourcePath: 'fixture.js', line: 1 },
      { name: 'rest', kind: 'const', sourcePath: 'fixture.js', line: 1 },
      { name: 'hoisted', kind: 'var', sourcePath: 'fixture.js', line: 2 }
    ]);
  });
});
