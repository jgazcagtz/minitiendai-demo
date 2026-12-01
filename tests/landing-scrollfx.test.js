// landing-scrollfx unit coverage (audit W6-4e): the motion layer is only
// exercised under reduced-motion in e2e, i.e. the bail path. These tests pin
// the ACTIVE path's contract with a hand-rolled DOM stub: prerequisite bails
// leave the document untouched, a successful init adds sfx-live, the rAF loop
// stops when clean and pauses on hidden, reveals fire once per element, and
// teardown restores the static landing. Plain new Function evaluation — no vm.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const source = readFileSync(join(repoRoot, 'js/landing-scrollfx.js'), 'utf8');

class FakeClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.forEach((name) => this.set.add(name)); }
  remove(...names) { names.forEach((name) => this.set.delete(name)); }
  contains(name) { return this.set.has(name); }
  toggle(name, force) {
    const target = force === undefined ? !this.set.has(name) : force;
    if (target) this.set.add(name); else this.set.delete(name);
    return target;
  }
}

function makeEl(tag = 'div') {
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    attributes: new Map(),
    classList: new FakeClassList(),
    style: { setProperty() {} },
    parentNode: null,
    dataset: {},
    textContent: '',
    innerHTML: '',
    listeners: {},
    className: '',
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; },
    removeAttribute(name) { this.attributes.delete(name); },
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) { this.children = this.children.filter((entry) => entry !== child); return child; },
    insertBefore(child) { this.children.push(child); child.parentNode = this; return child; },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    removeEventListener() {},
    closest(selector) { return doc.querySelector(selector); },
    matches() { return false; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { top: 10, bottom: 110, height: 100, left: 0, right: 100, width: 100 }; }
  };
  registry.add(el);
  // className writes must land in classList (the source marks created
  // elements via `el.className = '…'` while assertions read classList).
  let classNameValue = '';
  Object.defineProperty(el, 'className', {
    get() { return classNameValue; },
    set(value) {
      classNameValue = String(value);
      String(value).split(/\s+/).filter(Boolean).forEach((name) => el.classList.add(name));
    }
  });
  return el;
}

let registry;
let doc;
let rafQueue;
let cancelled;
let windowListeners;
let timeouts;
let lastObserver;

function buildWorld({ reducedMotion = false, hasIO = true, hasRAF = true, landingBody = true } = {}) {
  registry = new Set();
  rafQueue = [];
  cancelled = 0;
  windowListeners = {};
  timeouts = { cleared: 0, timer: 0 };

  const htmlEl = makeEl('html');
  const body = makeEl('body');
  if (landingBody) body.classList.add('landing-page');

  const anchors = {};
  for (const selector of ['.header', '.hero', '#demo', '.creation-steps-grid', '.features', '#free', '#faq', '.cta-section', '.content-discovery', '.footer']) {
    anchors[selector] = makeEl('section');
  }
  anchors['#free'].parentNode = body;
  const header = anchors['.header'];

  doc = {
    documentElement: htmlEl,
    body,
    hidden: false,
    listeners: {},
    createElement: (tag) => makeEl(tag),
    createDocumentFragment: () => makeEl('fragment'),
    createTextNode: (text) => ({ text, nodeType: 3 }),
    querySelector: (selector) => {
      if (selector === '.header') return header;
      return anchors[selector] || null;
    },
    querySelectorAll: (selector) => {
      if (selector === '[data-sfx]') {
        return [...registry].filter((el) => el.attributes.has('data-sfx'));
      }
      if (selector === '.features .feature-card') {
        // Give revealGroup something real to mark: two feature cards.
        const cards = [makeEl('article'), makeEl('article')];
        return cards;
      }
      return [];
    },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    removeEventListener(type) { delete this.listeners[type]; }
  };

  const mediaHandlers = [];
  const matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedMotion : true,
    addEventListener(_type, handler) { mediaHandlers.push({ query, handler }); },
    removeEventListener() {}
  });

  const root = {
    document: doc,
    location: { pathname: '/' },
    innerHeight: 800,
    scrollY: 100,
    scrollTo: () => {},
    matchMedia,
    addEventListener(type, handler) { (windowListeners[type] ||= []).push(handler); },
    removeEventListener(type) { delete windowListeners[type]; },
    setTimeout: () => { timeouts.timer += 1; return timeouts.timer; },
    clearTimeout: () => { timeouts.cleared += 1; },
    requestAnimationFrame: hasRAF ? (cb) => { rafQueue.push(cb); return rafQueue.length; } : undefined,
    cancelAnimationFrame: () => { cancelled += 1; },
    IntersectionObserver: hasIO
      ? class {
          constructor(callback, options) {
            this.callback = callback;
            this.options = options;
            this.observed = [];
            this.disconnected = false;
            lastObserver = this;
          }
          observe(el) { this.observed.push(el); }
          unobserve(el) { this.observed = this.observed.filter((entry) => entry !== el); }
          disconnect() { this.observed = []; this.disconnected = true; }
        }
      : undefined
  };

  return { root, htmlEl, body, anchors, mediaHandlers };
}

function runScrollFx(root) {
  // The source constructs `new IntersectionObserver(...)` as a BARE global
  // (window is the global scope in the browser) — expose the fake on
  // globalThis for the duration of the evaluation.
  const previousIO = globalThis.IntersectionObserver;
  if (root.IntersectionObserver) globalThis.IntersectionObserver = root.IntersectionObserver;
  // Debug surface: the source swallows init errors into teardown; rethrow so
  // a stub gap fails loudly instead of looking like an intentional bail.
  const probedSource = source.replace(
    /catch \(_\) \{(\s*)teardown\(\);/,
    'catch (probeError) { throw probeError;$1teardown();'
  );
  try {
    new Function('window', probedSource)(root);
  } finally {
    if (previousIO === undefined) delete globalThis.IntersectionObserver;
    else globalThis.IntersectionObserver = previousIO;
  }
}

function flushFrame() {
  expect(rafQueue.length, 'a frame must be pending before flushing').toBeGreaterThan(0);
  const frame = rafQueue.shift();
  frame();
}

function dispatch(map, type, event = {}) {
  (map[type] || []).forEach((handler) => handler(event));
}

describe('landing scrollfx lifecycle', () => {
  let world;
  beforeEach(() => {
    world = buildWorld();
  });

  it('bails without touching the document when the page is not the landing', () => {
    world = buildWorld({ landingBody: false });
    runScrollFx(world.root);
    expect(world.htmlEl.classList.contains('sfx-live')).toBe(false);
    expect(windowListeners.scroll).toBeUndefined();
  });

  it('bails under reduced motion (the only path e2e exercises)', () => {
    world = buildWorld({ reducedMotion: true });
    runScrollFx(world.root);
    expect(world.htmlEl.classList.contains('sfx-live')).toBe(false);
    expect(rafQueue).toHaveLength(0);
  });

  it('bails cleanly when a required browser API is missing (no-JS rendering intact)', () => {
    world = buildWorld({ hasIO: false });
    runScrollFx(world.root);
    expect(world.htmlEl.classList.contains('sfx-live')).toBe(false);
    // Nothing was created: the header gained no progress bar.
    expect(world.anchors['.header'].children).toHaveLength(0);
  });

  it('bails when a landing anchor section is missing', () => {
    world = buildWorld();
    delete world.anchors['#faq'];
    runScrollFx(world.root);
    expect(world.htmlEl.classList.contains('sfx-live')).toBe(false);
    expect(world.anchors['.header'].children).toHaveLength(0);
  });

  it('initializes: sfx-live class, progress bar, reveal observer, scroll listener', () => {
    runScrollFx(world.root);
    expect(world.htmlEl.classList.contains('sfx-live')).toBe(true);
    expect(world.anchors['.header'].children).toHaveLength(1); // sfx-progress
    expect(world.anchors['.header'].children[0].classList.contains('sfx-progress')).toBe(true);
    expect(windowListeners.scroll).toHaveLength(1);
    // init() kicks the loop exactly once.
    expect(rafQueue).toHaveLength(1);
  });

  it('rAF loop stops once clean (no busy loop) and restarts on scroll', () => {
    runScrollFx(world.root);
    flushFrame(); // initial tick: update() runs, dirty cleared, loop stops
    expect(rafQueue).toHaveLength(0);

    dispatch(windowListeners, 'scroll');
    expect(rafQueue).toHaveLength(1);
    flushFrame();
    expect(rafQueue).toHaveLength(0);
  });

  it('pauses the loop while the document is hidden and resumes on return', () => {
    runScrollFx(world.root);
    flushFrame();
    doc.hidden = true;
    dispatch(doc.listeners, 'visibilitychange');
    // Hidden with a pending frame: the tick drops out without re-queueing.
    dispatch(windowListeners, 'scroll'); // sets dirty, starts loop
    flushFrame();
    expect(rafQueue).toHaveLength(0);

    doc.hidden = false;
    dispatch(doc.listeners, 'visibilitychange'); // onScroll → loop again
    expect(rafQueue).toHaveLength(1);
  });

  it('reveals each [data-sfx] element exactly once on intersect', () => {
    runScrollFx(world.root);
    expect(lastObserver, 'reveal observer must exist after init').toBeTruthy();
    expect(lastObserver.observed.length).toBeGreaterThan(0);
    const target = lastObserver.observed[0];
    lastObserver.callback([{ isIntersecting: true, target }]);
    expect(target.classList.contains('sfx-in')).toBe(true);
    expect(lastObserver.observed).not.toContain(target);
    // Non-intersecting entries stay observed.
    const other = lastObserver.observed[0];
    lastObserver.callback([{ isIntersecting: false, target: other }]);
    expect(lastObserver.observed).toContain(other);
  });

  it('teardown (reduced-motion switch) restores the static landing', () => {
    runScrollFx(world.root);
    flushFrame();
    const motionHandler = world.mediaHandlers.find(({ query }) => query.includes('prefers-reduced-motion'));
    expect(motionHandler, 'motion change listener registered').toBeTruthy();
    motionHandler.handler({ matches: true });
    expect(world.htmlEl.classList.contains('sfx-live')).toBe(false);
    expect(world.htmlEl.classList.contains('sfx-static')).toBe(true);
    expect(world.anchors['.header'].children).toHaveLength(0); // progress bar removed
    expect(windowListeners.scroll).toBeUndefined();
    expect(cancelled).toBeGreaterThan(0); // pending frame cancelled if any
    expect(lastObserver.disconnected).toBe(true);
  });
});
