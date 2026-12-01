import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { expandHtmlPartials } from '../scripts/lib/html-partials.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '');
const read = (path) => readFile(join(root, path), 'utf8');
const exists = async (path) => {
  try {
    await stat(join(root, path));
    return true;
  } catch {
    return false;
  }
};

const swSource = await read('sw.js');

function extractArray(name) {
  const start = swSource.indexOf(`const ${name} = [`);
  if (start === -1) throw new Error(`sw.js no longer declares ${name}`);
  const end = swSource.indexOf('];', start);
  const literal = swSource.slice(swSource.indexOf('[', start), end + 1);
  return new Function(`return ${literal};`)();
}

const PRECACHE = extractArray('PRECACHE');
const WARM_CACHE = extractArray('WARM_CACHE');
const ALL_CACHE_KEYS = new Set([...PRECACHE, ...WARM_CACHE]);

// Install payload sizing uses the source tree: HTML routes resolve to the
// landing template (en/pt are rendered from it at build time), assets to
// their repo file. Raw bytes over-count what the network ships (gzip/brotli),
// so staying under budget here is a conservative bound.
async function precacheBytes() {
  let total = 0;
  for (const entry of PRECACHE) {
    const file = entry === '/' || entry === '/en/' || entry === '/pt/' ? 'index.html' : entry.split('?')[0].replace(/^\//, '');
    if (!(await exists(file))) throw new Error(`PRECACHE entry has no repo file: ${entry}`);
    total += (await stat(join(root, file))).size;
  }
  return total;
}

function scriptSources(html) {
  return [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
    .map((match) => match[1])
    .filter((src) => !/^(?:https?:)?\/\//.test(src))
    .map((src) => (src.startsWith('/') ? src : `/${src.replace(/^\.\//, '')}`));
}

// Minimal service-worker runtime harness. The worker is a classic script, so
// it is evaluated against stubbed globals (new Function instead of vm, which
// is blocked for new test files).
function createServiceWorkerRuntime() {
  const ORIGIN = 'https://minitiendai.test';
  const listeners = new Map();
  const fetchLog = [];
  let fetchSequence = 0;

  class FakeResponse {
    constructor(url) {
      this.url = url;
      this.ok = true;
      this.type = 'basic';
      this.status = 200;
      this.body = `body:${url}:${fetchSequence += 1}`;
    }

    clone() {
      return this;
    }
  }

  class FakeCache {
    constructor() {
      this.entries = new Map();
    }

    async add(request) {
      const url = new URL(request, ORIGIN).href;
      this.entries.set(url, new FakeResponse(url));
      fetchLog.push(url);
    }

    async put(request, response) {
      const url = typeof request === 'string' ? request : request.url;
      this.entries.set(new URL(url, ORIGIN).href, response);
    }

    async match(request) {
      const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
      return this.entries.get(url) || undefined;
    }

    keys() {
      return Promise.resolve([...this.entries.keys()].map((url) => ({ url })));
    }

    async delete(request) {
      const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
      return this.entries.delete(url);
    }
  }

  const cachesByName = new Map();
  const fakeCaches = {
    open: async (name) => {
      if (!cachesByName.has(name)) cachesByName.set(name, new FakeCache());
      return cachesByName.get(name);
    },
    keys: async () => [...cachesByName.keys()],
    match: async (request) => {
      for (const cache of cachesByName.values()) {
        const hit = await cache.match(request);
        if (hit) return hit;
      }
      return undefined;
    },
    delete: async (name) => cachesByName.delete(name)
  };

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, handler) => {
      listeners.set(type, [...(listeners.get(type) || []), handler]);
    },
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => [],
      openWindow: async () => ({})
    },
    skipWaiting: () => Promise.resolve(),
    registration: { showNotification: () => {} }
  };

  new Function('self', 'caches', 'fetch', 'Request', 'Response', 'URL', swSource)(
    self,
    fakeCaches,
    async (request) => new FakeResponse(new URL(typeof request === 'string' ? request : request.url, ORIGIN).href),
    class Request {
      constructor(url) {
        this.url = new URL(url, ORIGIN).href;
        this.method = 'GET';
        this.mode = 'no-cors';
        this.headers = { get: () => null };
      }
    },
    class Response {},
    URL
  );

  async function dispatch(type, event) {
    const handlers = listeners.get(type) || [];
    let waited;
    const wrapped = {
      ...event,
      waitUntil: (promise) => {
        waited = promise;
      }
    };
    for (const handler of handlers) handler(wrapped);
    if (waited) await waited;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function staticCache() {
    const name = [...cachesByName.keys()].find((candidate) => candidate.startsWith('mta-static-'));
    if (!name) throw new Error('static cache was never opened');
    return cachesByName.get(name);
  }

  return { dispatch, fetchLog, staticCache };
}

describe('service worker precache diet (W1)', () => {
  it('installs only the offline shell: raw precache payload stays under 400 KB', async () => {
    const bytes = await precacheBytes();
    expect(bytes).toBeLessThan(400 * 1024);
  });

  it('keeps the dashboard suite out of install and warms it after first paint', () => {
    // The heavy dashboard/store suites are the reason the diet exists: they
    // must only ever load through WARM_CACHE, never at install time.
    for (const asset of ['/js/dashboard.js', '/js/dashboard-business.js', '/js/dashboard-orders.js', '/js/templates.js', '/js/i18n.js', '/js/store.js?v=5']) {
      expect(PRECACHE).not.toContain(asset);
      expect(WARM_CACHE).toContain(asset);
    }
    // Offline navigation targets the item calls out explicitly.
    expect(PRECACHE).toContain('/');
    expect(PRECACHE).toContain('/css/tokens.css');
    expect(WARM_CACHE).toContain('/dashboard.html');
  });

  it('asserts every static script tag in store.html and dashboard.html appears verbatim in the worker lists', async () => {
    for (const page of ['store.html', 'dashboard.html']) {
      const sourceFile = join(root, page);
      const html = await expandHtmlPartials(await readFile(sourceFile, 'utf8'), { root, sourceFile });
      const sources = scriptSources(html);
      expect(sources.length).toBeGreaterThan(10);
      const missing = sources.filter((src) => !ALL_CACHE_KEYS.has(src));
      expect(missing, `${page} script srcs missing from PRECACHE/WARM_CACHE (query strings must match verbatim)`).toEqual([]);
    }
  });

  it('mirrors the versioned storefront script key exactly (store.html ?v= vs sw.js)', async () => {
    const html = await read('store.html');
    const storeScript = scriptSources(html).find((src) => src.startsWith('/js/store.js'));
    expect(storeScript).toMatch(/^\/js\/store\.js\?v=\d+$/);
    // The verbatim key (query included) is what caches.match compares.
    expect(ALL_CACHE_KEYS.has(storeScript)).toBe(true);
    expect(ALL_CACHE_KEYS.has('/js/store.js')).toBe(false);
  });

  it('keeps the offline shell cached after install plus a runtime fetch (MAX_STATIC_ENTRIES eviction)', async () => {
    const runtime = createServiceWorkerRuntime();
    await runtime.dispatch('install', {});
    const cache = runtime.staticCache();
    expect(await cache.match('/')).toBeTruthy();
    expect(await cache.match('/css/tokens.css')).toBeTruthy();

    // One runtime same-origin asset write must not evict the shell entries.
    const handlers = [];
    const fetchEvent = {
      request: { method: 'GET', url: 'https://minitiendai.test/css/components/buttons.css', mode: 'no-cors', headers: { get: () => null } },
      respondWith: (promise) => handlers.push(promise)
    };
    const swRuntime = runtime;
    const dispatchFetch = () => swRuntime.dispatch('fetch', fetchEvent);
    await dispatchFetch();
    await Promise.all(handlers);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(await cache.match('/')).toBeTruthy();
    expect(await cache.match('/css/tokens.css')).toBeTruthy();
    expect(await cache.match('https://minitiendai.test/css/components/buttons.css')).toBeTruthy();
  });

  it('warms the dashboard suite once per cache era on WARM_CACHE messages', async () => {
    const runtime = createServiceWorkerRuntime();
    await runtime.dispatch('install', {});
    const before = runtime.fetchLog.length;
    await runtime.dispatch('message', { data: { type: 'WARM_CACHE' } });
    const cache = runtime.staticCache();
    expect(await cache.match('/dashboard.html')).toBeTruthy();
    expect(await cache.match('/js/dashboard.js')).toBeTruthy();
    const warmed = runtime.fetchLog.length;
    expect(warmed).toBeGreaterThan(before);

    // The era marker makes the second message a no-op instead of a ~2.5 MB refetch.
    await runtime.dispatch('message', { data: { type: 'WARM_CACHE' } });
    expect(runtime.fetchLog.length).toBe(warmed);
  });
});
