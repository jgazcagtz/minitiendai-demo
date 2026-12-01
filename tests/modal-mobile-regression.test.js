import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { expandHtmlPartials } from '../scripts/lib/html-partials.mjs';

const readRepoFile = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

class FakeClassList {
  constructor(...names) { this.names = new Set(names); }
  add(...names) { names.forEach(name => this.names.add(name)); }
  remove(...names) { names.forEach(name => this.names.delete(name)); }
  contains(name) { return this.names.has(name); }
  toggle(name, force) {
    const next = force === undefined ? !this.contains(name) : force;
    if (next) this.add(name);
    else this.remove(name);
    return next;
  }
}

class FakeElement {
  constructor(tagName, options = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = options.id || '';
    this.classList = new FakeClassList(...(options.classes || []));
    this.attributesMap = new Map();
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this.inert = false;
    this.disabled = false;
    this.focusable = Boolean(options.focusable);
    this.offsetParent = {};
    this.ownerDocument = null;
    this.onclick = null;
  }

  get attributes() {
    return Array.from(this.attributesMap, ([name, value]) => ({ name, value }));
  }

  append(...children) {
    children.forEach(child => {
      child.parentElement = this;
      child.ownerDocument = this.ownerDocument;
      this.children.push(child);
    });
  }

  setAttribute(name, value) {
    this.attributesMap.set(name, String(value));
    if (name === 'id') this.id = String(value);
  }

  getAttribute(name) { return this.attributesMap.get(name) ?? null; }
  hasAttribute(name) { return this.attributesMap.has(name); }
  removeAttribute(name) { this.attributesMap.delete(name); }

  contains(target) {
    return target === this || this.children.some(child => child.contains(target));
  }

  closest(selector) {
    let current = this;
    while (current) {
      if (selector === '[inert]' && current.hasAttribute('inert')) return current;
      current = current.parentElement;
    }
    return null;
  }

  descendants() {
    return this.children.flatMap(child => [child, ...child.descendants()]);
  }

  querySelectorAll(selector) {
    const descendants = this.descendants();
    if (selector === '.close-modal:not(button)') return [];
    if (selector.startsWith('a[href], button:not')) {
      return descendants.filter(element => element.focusable);
    }
    return [];
  }

  querySelector(selector) {
    const descendants = this.descendants();
    if (selector.startsWith('#')) return descendants.find(element => element.id === selector.slice(1)) || null;
    if (selector === '[data-modal-title], h1, h2, h3') {
      return descendants.find(element => ['H1', 'H2', 'H3'].includes(element.tagName)) || null;
    }
    if (selector.includes('.close-modal')) {
      return descendants.find(element => element.classList.contains('close-modal')) || null;
    }
    return null;
  }

  focus() { this.ownerDocument.activeElement = this; }
  click() { this.onclick?.(); }
  getClientRects() { return [1]; }
}

function createModalRuntime({ deferFocus = false } = {}) {
  const listeners = new Map();
  const scheduled = [];
  const schedule = callback => deferFocus ? scheduled.push(callback) : callback();
  const document = {
    readyState: 'loading',
    activeElement: null,
    createElement: (tagName) => new FakeElement(tagName),
    getElementById(id) { return this.documentElement.descendants().find(element => element.id === id) || null; },
    querySelectorAll() { return []; },
    addEventListener(type, callback) { listeners.set(type, callback); }
  };
  const html = new FakeElement('html');
  const body = new FakeElement('body');
  html.ownerDocument = document;
  body.ownerDocument = document;
  html.append(body);
  html.lang = 'es';
  document.documentElement = html;
  document.body = body;

  const main = new FakeElement('main');
  const trigger = new FakeElement('button', { id: 'trigger', focusable: true });
  const modal = new FakeElement('div', { id: 'auth-modal', classes: ['modal', 'hidden'] });
  const heading = new FakeElement('h2', { id: 'auth-title' });
  const close = new FakeElement('button', { classes: ['close-modal'], focusable: true });
  const email = new FakeElement('input', { id: 'email', focusable: true });
  main.ownerDocument = document;
  trigger.ownerDocument = document;
  modal.ownerDocument = document;
  heading.ownerDocument = document;
  close.ownerDocument = document;
  email.ownerDocument = document;
  main.append(trigger);
  modal.append(heading, close, email);
  body.append(main, modal);
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('inert', '');
  modal.inert = true;
  document.activeElement = trigger;

  const window = {};
  const context = vm.createContext({
    console,
    document,
    requestAnimationFrame: schedule,
    setTimeout: schedule,
    window
  });
  vm.runInContext(readRepoFile('js/modal-helpers.js'), context);
  close.onclick = () => window.closeModal(modal);
  return { close, document, email, listeners, main, modal, trigger, window,
    flushFocus: () => { while (scheduled.length) scheduled.shift()(); } };
}

describe('shared modal lifecycle regressions', () => {
  it('focuses the requested field when switching the form inside an open dialog', () => {
    const runtime = createModalRuntime({ deferFocus: true });
    runtime.window.openModal(runtime.modal, { initialFocus: '#email' });
    runtime.flushFocus();
    runtime.close.focus();
    runtime.window.openModal(runtime.modal, { initialFocus: '#email' });
    runtime.flushFocus();
    expect(runtime.document.activeElement).toBe(runtime.email);
  });

  it('uses only the latest focus request when a dialog changes before the frame runs', () => {
    const runtime = createModalRuntime({ deferFocus: true });
    runtime.window.openModal(runtime.modal, { initialFocus: runtime.close });
    runtime.window.openModal(runtime.modal, { initialFocus: '#email' });
    runtime.flushFocus();
    expect(runtime.document.activeElement).toBe(runtime.email);
  });

  it('does not move focus after the buyer has selected another dialog control', () => {
    const runtime = createModalRuntime({ deferFocus: true });
    runtime.window.openModal(runtime.modal, { initialFocus: '#email' });
    runtime.close.focus();
    runtime.flushFocus();
    expect(runtime.document.activeElement).toBe(runtime.close);
  });

  it('does not run delayed initial focus after the dialog has closed', () => {
    const runtime = createModalRuntime({ deferFocus: true });
    runtime.window.openModal(runtime.modal, { initialFocus: '#email' });
    runtime.window.closeModal(runtime.modal, { restoreFocus: false });
    runtime.flushFocus();
    expect(runtime.document.activeElement).toBe(runtime.trigger);
  });

  it('inerts the page, traps Tab, closes with Escape, and restores trigger focus', () => {
    const runtime = createModalRuntime();
    runtime.window.openModal(runtime.modal, { initialFocus: '#email' });

    expect(runtime.document.activeElement).toBe(runtime.email);
    expect(runtime.main.hasAttribute('inert')).toBe(true);
    expect(runtime.modal.hasAttribute('inert')).toBe(false);
    expect(runtime.document.body.classList.contains('modal-open')).toBe(true);

    let prevented = false;
    runtime.listeners.get('keydown')({
      key: 'Tab',
      shiftKey: false,
      preventDefault() { prevented = true; }
    });
    expect(prevented).toBe(true);
    expect(runtime.document.activeElement).toBe(runtime.close);

    runtime.listeners.get('keydown')({
      key: 'Escape',
      preventDefault() { prevented = true; }
    });
    expect(runtime.modal.classList.contains('hidden')).toBe(true);
    expect(runtime.modal.getAttribute('aria-hidden')).toBe('true');
    expect(runtime.main.hasAttribute('inert')).toBe(false);
    expect(runtime.document.activeElement).toBe(runtime.trigger);
    expect(runtime.document.body.classList.contains('modal-open')).toBe(false);
  });

  it('keeps the compatibility adapters and adopts legacy dialog openings', () => {
    const source = readRepoFile('js/modal-helpers.js');
    expect(source).toContain('window.ModalHelpers = {');
    expect(source).toContain('window.openModal = openModal');
    expect(source).toContain('window.closeModal = closeModal');
    expect(source).toContain('new MutationObserver');
    expect(source).toContain('_adoptLegacyDialog(dialog)');
    expect(source).toContain('setTimeout(runOnce, 100)');
  });
});

describe('mobile fixed-surface regressions', () => {
  it('keeps the dashboard More dialog bounded, scrollable, and focus managed', () => {
    const html = readRepoFile('dashboard.html');
    const js = readRepoFile('js/dashboard.js');
    const css = readRepoFile('css/dashboard/mobile-nav.css');

    expect(html).toContain('aria-labelledby="mobile-section-switcher-title"');
    expect(html).toContain('aria-hidden="true" tabindex="-1" inert');
    expect(js).toContain('window.engageFocusTrap(switcher');
    expect(js).toContain('onEscape: closeMobileSectionSwitcher');
    expect(js).toContain("switcher.setAttribute('aria-hidden', 'true')");
    expect(css).toContain('max-height: min(80dvh');
    expect(css).toContain('overflow-y: auto');
    expect(css).toContain('height: 44px');
    expect(css).toMatch(/\.mt-wa-widget,[\s\S]*display: none !important/);
  });

  it('keeps all five storefront nav items visible and stacks cart and chat above it', () => {
    const mobileCss = readRepoFile('css/store/mobile.css');
    const cartCss = readRepoFile('css/store/cart.css');
    const chatbotCss = readRepoFile('css/store/chatbot.css');

    expect(mobileCss).toContain('flex: 1 1 20%');
    expect(mobileCss).toContain('min-width: 0');
    expect(cartCss).not.toContain('transform: translateY(60px)');
    expect(cartCss).toContain('var(--store-mobile-nav-height, 64px)');
    expect(chatbotCss).toContain('var(--store-mobile-cart-height, 64px)');
    expect(chatbotCss).toContain('env(safe-area-inset-bottom, 0px)');
  });

  it('ships only the required landing dialogs and keeps legal links lightweight', () => {
    const html = readRepoFile('index.html');
    const auth = readRepoFile('js/auth.js');
    expect(html).not.toContain('<span class="close-modal"');
    expect(html).toContain('id="hero-login-link"');
    expect(html).toContain('data-auth-action="login"');
    expect(auth).toContain('restoreFocus: resolveAuthModalTrigger(trigger, modal)');
    expect(auth).toContain('!modal?.contains(candidate)');
    expect(auth).toContain('showRegisterModal(event.currentTarget)');
    expect(auth).toContain('showLoginModal(event.currentTarget)');
    for (const titleId of ['storecraft-modal-title', 'auth-modal-title']) {
      expect(html).toContain(`aria-labelledby="${titleId}"`);
    }
    for (const removedId of [
      'terms-modal',
      'privacy-modal',
      'cookies-modal',
      'security-modal',
      'support-modal',
      'lead-capture-modal'
    ]) {
      expect(html).not.toContain(`id="${removedId}"`);
    }
    expect(html).toContain('href="/terms.html" target="_blank" rel="noopener"');
    expect(html).toContain('href="/privacy.html" target="_blank" rel="noopener"');
  });

  it('routes lazy dashboard dialogs through shared modal helpers', () => {
    const importJs = readRepoFile('js/import.js');
    const qrJs = readRepoFile('js/dashboard-qr.js');

    expect(importJs).toContain("window.openModal(modal, {");
    expect(importJs).toContain("initialFocus: '.close-modal'");
    expect(importJs).toContain('window.closeModal(modal)');
    expect(qrJs).toContain("initialFocus: '.close-modal'");
  });

  it('expands dashboard modal partials with every module-consumed id', async () => {
    const dashboard = readRepoFile('dashboard.html');
    const importPartial = readRepoFile('partials/dashboard/import-modal.html');
    const qrPartial = readRepoFile('partials/dashboard/qr-modal.html');
    const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '');
    const sourceFile = fileURLToPath(new URL('../dashboard.html', import.meta.url));
    const expanded = await expandHtmlPartials(dashboard, { root, sourceFile });
    const moduleSources = [readRepoFile('js/import.js'), readRepoFile('js/dashboard-qr.js')];
    const consumedIds = new Set(moduleSources.flatMap(source => (
      [...source.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1])
    )));
    const nonStaticIds = new Set([
      'open-import-btn', // legacy adapter; current trigger is open-import-modal-btn
      'qr-canvas' // created by QRCode.toCanvas after the modal opens
    ]);

    expect(dashboard).toContain('<!-- @include "partials/dashboard/import-modal.html" -->');
    expect(dashboard).toContain('<!-- @include "partials/dashboard/qr-modal.html" -->');
    expect(importPartial).toContain('id="import-modal"');
    expect(qrPartial).toContain('id="qr-code-modal"');
    expect(expanded).not.toContain('<!-- @include');
    expect(expanded.match(/id="import-modal"/g)).toHaveLength(1);
    expect(expanded.match(/id="qr-code-modal"/g)).toHaveLength(1);
    consumedIds.forEach(id => {
      if (!nonStaticIds.has(id)) expect(expanded).toContain(`id="${id}"`);
    });
  });
});
