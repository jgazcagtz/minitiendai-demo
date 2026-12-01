import { parse } from 'espree';

function isLocalClassicScript(tag, src) {
  return !/^(?:https?:)?\/\//.test(src) &&
    !/\btype=["']module["']/i.test(tag) &&
    !/\basync\b/i.test(tag);
}

function onlyWhitespaceOrComments(value) {
  return value.replace(/<!--[\s\S]*?-->/g, '').trim() === '';
}

export function findAdjacentClassicScriptRuns(html) {
  const scriptPattern = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/gi;
  const scripts = [];
  let match;
  while ((match = scriptPattern.exec(html))) {
    scripts.push({
      tag: match[0],
      src: match[1],
      start: match.index,
      end: scriptPattern.lastIndex
    });
  }

  const runs = [];
  let current = [];
  for (const script of scripts) {
    const local = isLocalClassicScript(script.tag, script.src);
    const execution = /\bdefer\b/i.test(script.tag) ? 'defer' : 'sync';
    const previous = current.at(-1);
    const contiguous = previous && onlyWhitespaceOrComments(html.slice(previous.end, script.start));
    const sameExecution = previous && previous.execution === execution;
    if (!local || !contiguous || !sameExecution) {
      if (current.length > 1) runs.push(current);
      current = [];
    }
    if (local) current.push({ ...script, execution });
  }
  if (current.length > 1) runs.push(current);
  return runs;
}

function addPatternBindings(pattern, add) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    add(pattern.name, pattern);
    return;
  }
  if (pattern.type === 'RestElement') {
    addPatternBindings(pattern.argument, add);
    return;
  }
  if (pattern.type === 'AssignmentPattern') {
    addPatternBindings(pattern.left, add);
    return;
  }
  if (pattern.type === 'ArrayPattern') {
    pattern.elements.forEach(element => addPatternBindings(element, add));
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    pattern.properties.forEach(property => {
      if (property.type === 'RestElement') addPatternBindings(property.argument, add);
      else addPatternBindings(property.value, add);
    });
  }
}

function collectDeclarationsFromNode(node, add, directProgramChild = false) {
  if (!node || typeof node !== 'object') return;

  if (node.type === 'FunctionDeclaration') {
    if (node.id) add(node.id.name, node.id, 'function');
    return;
  }
  if (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') return;

  if (node.type === 'ClassDeclaration') {
    if (directProgramChild && node.id) add(node.id.name, node.id, 'class');
    return;
  }
  if (node.type === 'ClassExpression') return;

  if (node.type === 'VariableDeclaration') {
    if (directProgramChild || node.kind === 'var') {
      node.declarations.forEach(declaration => {
        addPatternBindings(declaration.id, (name, identifier) => add(name, identifier, node.kind));
      });
    }
    return;
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range' || key === 'tokens' || key === 'comments') continue;
    if (Array.isArray(value)) {
      value.forEach(child => collectDeclarationsFromNode(child, add, false));
    } else if (value && typeof value === 'object') {
      collectDeclarationsFromNode(value, add, false);
    }
  }
}

export function collectClassicScriptDeclarations({ source, sourcePath }) {
  let program;
  try {
    program = parse(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      loc: true
    });
  } catch (error) {
    const location = error.lineNumber ? `:${error.lineNumber}:${error.column || 1}` : '';
    const wrapped = new SyntaxError(`Could not parse classic script ${sourcePath}${location}: ${error.message}`);
    wrapped.cause = error;
    wrapped.code = 'classic_script_parse_failed';
    throw wrapped;
  }

  const declarations = [];
  const add = (name, identifier, kind = 'declaration') => {
    declarations.push({
      name,
      kind,
      sourcePath,
      line: identifier.loc?.start.line || 1,
      column: (identifier.loc?.start.column || 0) + 1
    });
  };
  program.body.forEach(node => collectDeclarationsFromNode(node, add, true));
  return declarations;
}

export function findClassicScriptDeclarationCollisions(sources) {
  const byName = new Map();
  sources.forEach(source => {
    collectClassicScriptDeclarations(source).forEach(declaration => {
      const declarations = byName.get(declaration.name) || [];
      declarations.push(declaration);
      byName.set(declaration.name, declarations);
    });
  });

  return [...byName.entries()]
    .map(([name, declarations]) => ({ name, declarations }))
    .filter(collision => new Set(collision.declarations.map(item => item.sourcePath)).size > 1)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function assertNoClassicScriptDeclarationCollisions({ htmlFile, runIndex, sources }) {
  const collisions = findClassicScriptDeclarationCollisions(sources);
  if (collisions.length === 0) return;

  const runFiles = sources.map(source => source.sourcePath).join(', ');
  const details = collisions.map(({ name, declarations }) => {
    const locations = declarations
      .map(item => `${item.sourcePath}:${item.line}:${item.column} (${item.kind})`)
      .join(', ');
    return `  - ${name}: ${locations}`;
  }).join('\n');
  const error = new Error(
    `[classic-script-collision] ${htmlFile} run ${runIndex} redeclares top-level names across adjacent classic scripts.\n` +
    `Run files: ${runFiles}\n${details}\n` +
    'Concatenation changes classic-script hoisting semantics. Rename or namespace the declarations before bundling.'
  );
  error.code = 'classic_script_declaration_collision';
  error.collisions = collisions;
  throw error;
}
