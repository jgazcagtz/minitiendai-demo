import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const importSource = readFileSync(join(repoRoot, 'js', 'import.js'), 'utf8');
const importValidationSource = readFileSync(join(repoRoot, 'js', 'import-validation.js'), 'utf8');

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = String(tagName).toUpperCase();
    this.attributes = {};
    this.children = [];
    this.className = '';
    this.disabled = false;
    this.innerHTMLWrites = [];
    this.parentNode = null;
    this.style = {};
    this._textContent = '';
    this.classList = {
      add: (...names) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        names.forEach(name => classes.add(name));
        this.className = [...classes].join(' ');
      },
      remove: (...names) => {
        const removed = new Set(names);
        this.className = this.className
          .split(/\s+/)
          .filter(name => name && !removed.has(name))
          .join(' ');
      }
    };
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...children) {
    this.children.forEach(child => { child.parentNode = null; });
    this.children = [];
    this._textContent = '';
    children.forEach(child => this.appendChild(child));
  }

  querySelector(selector) {
    return findElements(this, element => matchesSelector(element, selector))[0] || null;
  }

  querySelectorAll(selector) {
    return findElements(this, element => matchesSelector(element, selector));
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  hasAttribute(name) {
    return Object.hasOwn(this.attributes, name);
  }

  addEventListener() {}

  set textContent(value) {
    this.children = [];
    this._textContent = String(value);
  }

  get textContent() {
    return this._textContent + this.children.map(child => child.textContent).join('');
  }

  set innerHTML(value) {
    this.innerHTMLWrites.push(String(value));
    this.children = [];
    this._textContent = '';
  }

  get innerHTML() {
    return this.innerHTMLWrites.at(-1) || '';
  }
}

function matchesSelector(element, selector) {
  if (selector.startsWith('.')) {
    return element.className.split(/\s+/).includes(selector.slice(1));
  }
  return false;
}

function findElements(root, predicate) {
  const matches = predicate(root) ? [root] : [];
  return root.children.reduce((all, child) => all.concat(findElements(child, predicate)), matches);
}

function createDocument() {
  const elements = {
    'confirm-categories-count': new FakeElement('span'),
    'confirm-import-btn': new FakeElement('button'),
    'confirm-products-count': new FakeElement('span'),
    'finish-import-btn': new FakeElement('button'),
    'import-loading': new FakeElement('div'),
    'import-preview-container': new FakeElement('div'),
    'import-progress-bar': new FakeElement('div'),
    'import-progress-text': new FakeElement('div'),
    'import-validation-container': new FakeElement('div')
  };
  const steps = [1, 2, 3, 4, 5].map(step => {
    const element = new FakeElement('section');
    element.step = step;
    return element;
  });
  const previousButton = new FakeElement('button');
  const nextButton = new FakeElement('button');

  return {
    body: new FakeElement('body'),
    createElement: tagName => new FakeElement(tagName),
    getElementById: id => elements[id] || null,
    querySelector(selector) {
      const match = selector.match(/^\.import-step\[data-step="(\d+)"\]$/);
      return match ? steps.find(step => step.step === Number(match[1])) || null : null;
    },
    querySelectorAll(selector) {
      if (selector === '.import-step') return steps;
      if (selector === '.import-prev-step') return [previousButton];
      if (selector === '.import-next-step') return [nextButton];
      return [];
    },
    elements,
    steps
  };
}

function createFirestore({ existingCategories = [], onBatchCommit, onRefSet } = {}) {
  const batches = [];
  const refs = [];
  let randomId = 0;
  const db = {
    batch() {
      const operations = [];
      return {
        set(ref, data) {
          operations.push({ data, ref });
        },
        async commit() {
          batches.push(operations);
          if (onBatchCommit) return onBatchCommit(operations, batches.length);
        }
      };
    },
    collection(collectionName) {
      return {
        doc(requestedId) {
          const ref = {
            collectionName,
            id: requestedId || `random-${++randomId}`,
            set: vi.fn(async data => onRefSet?.(ref, data))
          };
          refs.push(ref);
          return ref;
        },
        where() {
          return {
            async get() {
              return {
                docs: existingCategories.map(category => ({
                  data: () => ({ name: category.name }),
                  id: category.id
                }))
              };
            }
          };
        }
      };
    }
  };
  return { batches, db, refs };
}

function loadImportModule({ firestore } = {}) {
  const document = createDocument();
  const notifications = vi.fn();
  const context = vm.createContext({
    URL,
    alert: vi.fn(),
    console,
    currentStore: { id: 'store-1' },
    currentUser: { uid: 'user-1' },
    document,
    firebase: {
      firestore: Object.assign(() => firestore?.db, {
        FieldValue: { serverTimestamp: () => 'server-time' }
      })
    },
    setTimeout: vi.fn(),
    showNotification: notifications,
    window: {}
  });
  vm.runInContext(importValidationSource, context, { filename: 'import-validation.js' });
  vm.runInContext(importSource, context, { filename: 'import.js' });
  return { context, document, notifications };
}

function setPreview(context, rows) {
  context.previewRows = rows;
  vm.runInContext(`
    importState.currentStep = 4;
    importState.importPreview = previewRows;
    importState.validationResults = { errors: [], warnings: [], validRows: previewRows };
    importState.importExecution = null;
  `, context);
}

function readExecution(context) {
  return vm.runInContext(`({
    completed: importState.importExecution?.completedProductIds.size || 0,
    failedCategories: importState.importExecution?.failedCategories.size || 0,
    failedProducts: importState.importExecution?.failedProducts.size || 0,
    previewLength: importState.importPreview?.length || 0,
    status: importState.importExecution?.status || 'missing',
    step: importState.currentStep
  })`, context);
}

describe('deterministic import identities', () => {
  it('reuses IDs across retries while preserving deliberate duplicate rows', () => {
    const { context } = loadImportModule();
    const rows = [
      { name: 'Café', price: '10', category: 'Bebidas' },
      { name: 'Café', price: '10', category: 'Bebidas' },
      { name: 'Té', price: '8', category: 'Bebidas' }
    ];

    const first = context.buildImportIdentityPlan(rows, 'store-1');
    const retry = context.buildImportIdentityPlan(rows, 'store-1');

    expect(retry.products.map(product => product.id)).toEqual(first.products.map(product => product.id));
    expect(first.products[0].id).not.toBe(first.products[1].id);
    expect(first.products[0].duplicateIndex).toBe(0);
    expect(first.products[1].duplicateIndex).toBe(1);
    expect(first.products.every(product => /^import-product-[a-f0-9]{16}-\d{4}$/.test(product.id))).toBe(true);
    expect(first.categories[0].id).toMatch(/^import-category-[a-f0-9]{16}$/);
  });
});

describe('safe import preview', () => {
  it('renders spreadsheet values and validation messages only as text', () => {
    const { context, document } = loadImportModule();
    const maliciousName = '<img src=x onerror=alert(1)>';
    const maliciousCategory = '<svg onload=alert(2)>';
    const validation = {
      errors: ['<script>alert(3)</script>'],
      warnings: ['<img src=x onerror=alert(4)>'],
      validRows: [{ name: maliciousName, category: maliciousCategory, price: '9.99', available: 'sí' }]
    };

    context.displayDataPreview(validation.validRows, validation);

    const preview = document.elements['import-preview-container'];
    expect(preview.textContent).toContain(maliciousName);
    expect(preview.textContent).toContain(maliciousCategory);
    expect(preview.textContent).toContain(validation.errors[0]);
    expect(findElements(preview, element => element.tagName === 'SCRIPT')).toHaveLength(0);
    expect(findElements(preview, element => element.tagName === 'IMG')).toHaveLength(0);
    expect(preview.innerHTMLWrites).toHaveLength(0);
  });
});

describe('retryable Firebase import execution', () => {
  beforeEach(() => vi.clearAllMocks());

  it('stops before product writes when required category creation fails', async () => {
    let categoryAttempts = 0;
    const firestore = createFirestore({
      onBatchCommit(operations) {
        if (operations[0]?.ref.collectionName === 'categories' && ++categoryAttempts === 1) {
          throw new Error('category unavailable');
        }
      }
    });
    const { context, document } = loadImportModule({ firestore });
    setPreview(context, [
      { name: 'Café', price: '10', category: 'Bebidas' },
      { name: 'Té', price: '8', category: 'Bebidas' }
    ]);

    await context.confirmImport();

    expect(firestore.batches).toHaveLength(1);
    expect(firestore.batches[0].every(operation => operation.ref.collectionName === 'categories')).toBe(true);
    expect(firestore.refs.filter(ref => ref.collectionName === 'products')).toHaveLength(0);
    expect(readExecution(context)).toEqual({
      completed: 0,
      failedCategories: 1,
      failedProducts: 0,
      previewLength: 2,
      status: 'failed',
      step: 4
    });
    expect(document.elements['confirm-import-btn'].textContent).toBe('Reintentar pendientes (2)');

    const failedCategoryId = firestore.batches[0][0].ref.id;
    await context.confirmImport();

    expect(firestore.batches).toHaveLength(3);
    expect(firestore.batches[1][0].ref.id).toBe(failedCategoryId);
    expect(firestore.batches[2].every(operation => operation.ref.collectionName === 'products')).toBe(true);
    expect(readExecution(context)).toEqual({
      completed: 2,
      failedCategories: 0,
      failedProducts: 0,
      previewLength: 2,
      status: 'complete',
      step: 5
    });
  });

  it('retries only failed products and completes without duplicate refs', async () => {
    let fallbackWrite = 0;
    const firestore = createFirestore({
      onBatchCommit(operations, attempt) {
        if (operations[0]?.ref.collectionName === 'products' && attempt === 1) {
          throw new Error('batch interrupted');
        }
      },
      onRefSet() {
        fallbackWrite++;
        if (fallbackWrite === 2) throw new Error('row interrupted');
      }
    });
    const { context, document } = loadImportModule({ firestore });
    setPreview(context, [
      { name: 'Café', price: '10' },
      { name: 'Té', price: '8' }
    ]);

    await context.confirmImport();
    const firstAttemptIds = firestore.batches[0].map(operation => operation.ref.id);
    expect(readExecution(context)).toEqual({
      completed: 1,
      failedCategories: 0,
      failedProducts: 1,
      previewLength: 2,
      status: 'failed',
      step: 4
    });
    expect(document.elements['confirm-import-btn'].textContent).toBe('Reintentar pendientes (1)');

    await context.confirmImport();

    expect(firestore.batches).toHaveLength(2);
    expect(firestore.batches[1]).toHaveLength(1);
    expect(firestore.batches[1][0].ref.id).toBe(firstAttemptIds[1]);
    expect(firestore.batches[1][0].ref.id).not.toBe(firstAttemptIds[0]);
    expect(readExecution(context)).toEqual({
      completed: 2,
      failedCategories: 0,
      failedProducts: 0,
      previewLength: 2,
      status: 'complete',
      step: 5
    });
  });
});

describe('bulk import validation (2026-11 audit: prices, duplicates, size)', () => {
  it('rejects non-numeric, empty, negative and thousand-separated prices', () => {
    const { context } = loadImportModule();
    const result = context.validateImportData([
      { name: 'A', price: '10abc' },
      { name: 'B', price: '' },
      { name: 'C', price: '-5' },
      { name: 'D', price: '1,000' }
    ]);

    expect(result.validRows).toEqual([]);
    expect(result.errors).toEqual([
      'Fila 2: El precio debe ser un número mayor o igual a 0 (sin texto ni separadores de miles; usa punto o coma decimal)',
      'Fila 3: El precio es requerido',
      'Fila 4: El precio debe ser un número mayor o igual a 0 (sin texto ni separadores de miles; usa punto o coma decimal)',
      'Fila 5: El precio debe ser un número mayor o igual a 0 (sin texto ni separadores de miles; usa punto o coma decimal)'
    ]);
  });

  it('accepts numeric 0 and comma decimals, and keeps them consistent at write time', () => {
    const { context } = loadImportModule();
    const result = context.validateImportData([
      { name: 'Free', price: 0 },
      { name: 'Comma', price: '10,5' }
    ]);

    expect(result.errors).toEqual([]);
    expect(result.validRows).toHaveLength(2);

    const written = context.buildImportedProductData({ name: 'Comma', price: '10,5' }, {
      storeId: 'store-1', categoryId: null, available: true, userId: 'user-1', timestamp: () => 'server-time'
    });
    expect(written.price).toBe(10.5);
  });

  it('rejects duplicated product names inside one file, keeping the first occurrence', () => {
    const { context } = loadImportModule();
    const result = context.validateImportData([
      { name: 'Café', price: '10' },
      { name: 'café', price: '12' },
      { name: 'Té', price: '8' }
    ]);

    expect(result.validRows.map(row => row.name)).toEqual(['Café', 'Té']);
    expect(result.errors).toEqual([
      'Fila 3: Nombre duplicado en el archivo: "café". Se mantiene la primera aparición (fila 2) y esta fila se omite.'
    ]);
  });

  it('caps import size with a clear error and warns on large files', () => {
    const { context } = loadImportModule();
    const tooMany = Array.from({ length: 1001 }, (_, index) => ({ name: `P${index}`, price: '1' }));
    const capped = context.validateImportData(tooMany);
    expect(capped.validRows).toEqual([]);
    expect(capped.errors).toHaveLength(1);
    expect(capped.errors[0]).toContain('1001 filas');
    expect(capped.errors[0]).toContain('1000');

    const large = context.validateImportData(tooMany.slice(0, 501));
    expect(large.errors).toEqual([]);
    expect(large.warnings.some(warning => warning.includes('501 filas'))).toBe(true);
  });

  it('warns when an entire catalog imports at price 0 (TractomotoGT pattern)', () => {
    const { context } = loadImportModule();
    const rows = Array.from({ length: 12 }, (_, index) => ({ name: `P${index}`, price: '0' }));
    const result = context.validateImportData(rows);

    expect(result.errors).toEqual([]);
    expect(result.validRows).toHaveLength(12);
    expect(result.warnings).toEqual([
      'Todas las filas tienen precio 0. Verifica que la columna de precio esté mapeada correctamente antes de confirmar la importación.'
    ]);
  });
});
