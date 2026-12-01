import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), 'utf8');

function createElement(tagName, elementsById) {
  const listeners = {};
  const element = {
    tagName: tagName.toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    className: '',
    parentNode: null,
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      if (child.id) elementsById.set(child.id, child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((candidate) => candidate !== child);
      child.parentNode = null;
    },
    setAttribute(name, value) {
      this[name] = String(value);
      if (name === 'id') elementsById.set(String(value), this);
    },
    addEventListener(name, listener) {
      listeners[name] = listener;
    },
    classList: {
      add(name) {
        if (!element.className.split(/\s+/).includes(name)) {
          element.className = `${element.className} ${name}`.trim();
        }
      }
    }
  };

  Object.defineProperty(element, 'firstElementChild', {
    get: () => element.children[0] || null
  });
  return element;
}

function loadToastRuntime() {
  const elementsById = new Map();
  const head = createElement('head', elementsById);
  const body = createElement('body', elementsById);
  const documentElement = createElement('html', elementsById);
  const document = {
    head,
    body,
    documentElement,
    createElement: (tagName) => createElement(tagName, elementsById),
    getElementById: (id) => elementsById.get(id) || null
  };
  const window = {};
  const timers = new Map();
  let nextTimer = 0;
  const context = vm.createContext({
    clearTimeout: vi.fn(id => timers.delete(id)),
    document,
    Object,
    setTimeout: vi.fn((callback, delay) => {
      const id = ++nextTimer;
      timers.set(id, { callback, delay });
      return id;
    }),
    String,
    window
  });

  vm.runInContext(read('js/toast.js'), context, { filename: 'js/toast.js' });
  return {
    body, head, window, context, timers,
    runTimers(delay) {
      for (const [id, timer] of [...timers]) {
        if (timer.delay !== delay) continue;
        timers.delete(id);
        timer.callback();
      }
    }
  };
}

describe('admin state style ownership', () => {
  const html = read('admin-dashboard.html');
  const css = read('css/admin-dashboard.css');

  it('loads owned styles and keeps initial/loading states free of inline declarations', () => {
    expect(html).toContain('href="css/admin-dashboard.css"');
    expect(html).toContain('href="css/components/toast.css" id="mt-toast-styles"');

    const loadingMarkup = html.slice(
      html.indexOf('<div id="initial-loading"'),
      html.indexOf('<div class="dashboard-container">')
    );
    expect(loadingMarkup).toContain('class="admin-initial-loading"');
    expect(loadingMarkup).toContain('admin-initial-loading__spinner');
    expect(loadingMarkup).not.toContain('style=');

    expect(html.match(/class="admin-table-state"/g)).toHaveLength(6);
    expect(html.match(/class="search-box toolbar-search"/g)).toHaveLength(6);
    expect(css).toContain('.admin-dashboard-page .admin-initial-loading');
    expect(css).toContain('.admin-dashboard-page .admin-table-state');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('preserves state IDs used by the existing admin scripts', () => {
    for (const id of [
      'initial-loading',
      'leads-badge',
      'support-badge',
      'users-table-body',
      'stores-table-body',
      'orders-table-body',
      'payments-table-body',
      'leads-table-body',
      'support-table-body'
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
  });
});

describe('shared toast style ownership', () => {
  const source = read('js/toast.js');
  const css = read('css/components/toast.css');

  it('uses the external component stylesheet and semantic type modifiers', () => {
    expect(source).toContain("var STYLESHEET_HREF = '/css/components/toast.css'");
    expect(source).toContain("node.className = 'mt-toast mt-toast--' + typeKey");
    expect(source).not.toContain("document.createElement('style')");
    expect(source).not.toMatch(/\.style(?:\.|\[|\s*=)/);

    for (const type of ['success', 'error', 'warning', 'info']) {
      expect(css).toContain(`.mt-toast--${type}`);
    }
    expect(css).toContain('var(--safe-area-inset-top');
    expect(css).toContain('@media (forced-colors: active)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('keeps the public API, roles, and fallback type behavior intact at runtime', () => {
    const { body, head, window } = loadToastRuntime();
    expect(typeof window.toast).toBe('function');
    expect(typeof window.showNotification).toBe('function');
    expect(head.children).toHaveLength(1);
    expect(head.children[0]).toMatchObject({
      id: 'mt-toast-styles',
      rel: 'stylesheet',
      href: '/css/components/toast.css'
    });

    window.toast('Guardado', { type: 'success', duration: 10000 });
    const container = body.children[0];
    const successToast = container.children[0];
    expect(successToast.className).toBe('mt-toast mt-toast--success');
    expect(successToast.role).toBe('status');
    expect(successToast.style).toEqual({});

    window.toast('Falló', { type: 'not-a-real-type', duration: 10000 });
    const fallbackToast = container.children[1];
    expect(fallbackToast.className).toBe('mt-toast mt-toast--info');
    expect(fallbackToast.role).toBe('status');
  });

  it('handles a synchronous notification burst without freezing and retains the newest four', () => {
    const { body, context, timers } = loadToastRuntime();
    // A VM deadline makes a recurrence of the former eviction loop fail promptly
    // instead of hanging the entire test worker.
    vm.runInContext(`for (let i = 0; i < 20; i++) {
      window.showNotification('Attempt ' + i, i % 2 ? 'error' : 'info');
    }`, context, { timeout: 1000 });
    const container = body.children[0];
    expect(container.children).toHaveLength(4);
    expect(container.children.map(node => node.children[1].children[0].textContent)).toEqual([
      'Attempt 16', 'Attempt 17', 'Attempt 18', 'Attempt 19'
    ]);
    expect(timers.size).toBe(4);
  });

  it('can evict an already-closing toast while preserving normal dismissal animation', () => {
    const { body, window, context, timers, runTimers } = loadToastRuntime();
    const handles = Array.from({ length: 4 }, (_, index) => window.toast(`Message ${index}`));
    const container = body.children[0];
    const oldest = container.firstElementChild;
    handles[0].dismiss();
    expect(container.children).toHaveLength(4);
    expect(oldest.dataset.closing).toBe('1');
    vm.runInContext("window.toast('Newest')", context, { timeout: 1000 });
    expect(container.children).toHaveLength(4);
    expect(oldest.parentNode).toBeNull();
    expect(timers.size).toBe(4);
    const remaining = container.firstElementChild;
    handles[1].dismiss();
    expect(remaining.parentNode).toBe(container);
    expect(remaining.dataset.closing).toBe('1');
    runTimers(220);
    expect(remaining.parentNode).toBeNull();
    expect(container.children).toHaveLength(3);
  });
});
