import { readFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

const includePattern = /<!--\s*@include\s+["']([^"']+)["']\s*-->/g;

/** Expand build-only HTML partials while keeping the emitted page unchanged. */
export async function expandHtmlPartials(html, { root, sourceFile, depth = 0 }) {
  if (depth > 10) throw new Error(`HTML include depth exceeded in ${sourceFile}`);
  const matches = [...html.matchAll(includePattern)];
  let output = html;

  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const match = matches[index];
    const candidate = resolve(dirname(sourceFile), match[1]);
    if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
      throw new Error(`HTML include escapes the project root: ${match[1]}`);
    }
    const partial = await readFile(candidate, 'utf8');
    const expanded = await expandHtmlPartials(partial, { root, sourceFile: candidate, depth: depth + 1 });
    output = `${output.slice(0, match.index)}${expanded}${output.slice(match.index + match[0].length)}`;
  }

  return output;
}
