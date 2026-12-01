import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '');

let appRoutingSource = '';

function read(relativePath) {
  return readFile(`${root}/${relativePath}`, 'utf8');
}

// The app-subdomain handoff only works when js/app-routing.js is loaded
// before every classic script that redirects after auth. These contracts
// keep script ordering from regressing silently.
describe('app-routing script ordering contracts', () => {
  it('dashboard.html loads app-routing.js before auth.js and dashboard.js', async () => {
    const html = await read('dashboard.html');
    const routing = html.indexOf('js/app-routing.js');
    const auth = html.indexOf('js/auth.js');
    const dashboard = html.indexOf('js/dashboard.js');
    expect(routing).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(routing);
    expect(dashboard).toBeGreaterThan(routing);
  });

  it('admin-dashboard.html loads app-routing.js before admin-dashboard.js', async () => {
    const html = await read('admin-dashboard.html');
    const routing = html.indexOf('js/app-routing.js');
    const admin = html.indexOf('js/admin-dashboard.js');
    expect(routing).toBeGreaterThan(-1);
    expect(admin).toBeGreaterThan(routing);
  });

  it('the landing auth runtime loads app-routing.js before auth.js', async () => {
    const source = await read('js/landing-runtime.js');
    const routing = source.indexOf("'/js/app-routing.js'");
    const auth = source.indexOf("'/js/auth.js'");
    expect(routing).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(routing);
  });

  it('app-routing.js is an IIFE exposing the routing surface and no bare globals', async () => {
    const source = await read('js/app-routing.js');
    expect(source).toMatch(/\(function \(\) \{/);
    expect(source).toContain('window.MiniTiendAIAppRouting');
    for (const member of [
      'isMarketingHost',
      'isAppHost',
      'dashboardUrl',
      'adminDashboardUrl',
      'marketingHomeUrl',
      'marketingSignoutUrl',
      'consumeSignoutRelay',
      'goToDashboard',
      'bridgeFromMarketingDashboard',
      'consumeHandoff',
      'redeemSessionTicket'
    ]) {
      expect(source).toContain(member);
    }
  });

  it('post-auth redirects go through the routing helpers, not inline hops', async () => {
    const auth = await read('js/auth.js');
    // The only remaining relative assignment is the deliberate same-origin
    // fallback inside routeToDashboard.
    const hops = auth.match(/window\.location\.href = '\/(?:dashboard|index|admin-dashboard)\.html';/g) || [];
    expect(hops.filter((hop) => hop.includes('dashboard.html')).length).toBe(1);
    expect(hops.filter((hop) => hop.includes('index.html')).length).toBe(0);
    expect(hops.filter((hop) => hop.includes('admin-dashboard.html')).length).toBe(0);
    expect(auth).toContain('function routeToDashboard()');
    expect(auth).toContain('function routeToMarketingHome()');
    expect(auth).toContain("marketingHomeUrl?.() || '/index.html'");
  });

  it('logout redirects route through the cross-origin signout relay', async () => {
    const dashboard = await read('js/dashboard.js');
    const admin = await read('js/admin-dashboard.js');
    expect(dashboard).toContain('marketingSignoutUrl?.()');
    expect(admin).toContain('marketingSignoutUrl?.()');
    const routing = await read('js/app-routing.js');
    expect(routing).toContain("'/?signout=1'");
    expect(routing).toContain("'https://minitiendai.com/?signout=1'");
    // The marketing auth observer consumes the relay before routing a
    // signed-in visitor, closing the logout -> auto-bridge -> sign-in loop.
    const auth = await read('js/auth.js');
    expect(auth).toContain('consumeSignoutRelay?.()');
    expect(auth.indexOf('consumeSignoutRelay?.()')).toBeLessThan(auth.indexOf('handleAuthenticatedUser(user)'));
  });
});

// Behavioral coverage for the relay itself: param stripping at load, the
// one-shot consume, and the signout URL per origin. app-routing.js is a
// classic-script IIFE, so it runs verbatim in a bare window sandbox.
describe('signout relay behavior', () => {
  const { runInNewContext } = vm;

  function loadAppRouting(url) {
    const parsed = new URL(url);
    const sandboxWindow = {
      location: {
        hostname: parsed.hostname,
        search: parsed.search,
        pathname: parsed.pathname,
        hash: parsed.hash
      },
      history: {
        replaceState(state, title, nextUrl) {
          sandboxWindow.__replacedUrl = nextUrl;
        }
      }
    };
    sandboxWindow.window = sandboxWindow;
    const context = { window: sandboxWindow, URLSearchParams };
    context.globalThis = context;
    runInNewContext(appRoutingSource, context);
    return sandboxWindow;
  }

  beforeAll(async () => {
    appRoutingSource = await read('js/app-routing.js');
  });

  it('strips ?signout=1 at load and consumes the relay exactly once', () => {
    const win = loadAppRouting('https://minitiendai.com/?signout=1&utm_source=x');
    expect(win.__replacedUrl).toBe('/?utm_source=x');
    expect(win.MiniTiendAIAppRouting.consumeSignoutRelay()).toBe(true);
    expect(win.MiniTiendAIAppRouting.consumeSignoutRelay()).toBe(false);
  });

  it('a plain landing URL never arms the relay', () => {
    const win = loadAppRouting('https://minitiendai.com/');
    expect(win.__replacedUrl).toBeUndefined();
    expect(win.MiniTiendAIAppRouting.consumeSignoutRelay()).toBe(false);
  });

  it('marketingSignoutUrl keeps each origin class on its own hop', () => {
    expect(loadAppRouting('https://app.minitiendai.com/dashboard.html').MiniTiendAIAppRouting.marketingSignoutUrl())
      .toBe('https://minitiendai.com/?signout=1');
    expect(loadAppRouting('https://www.minitiendai.com/dashboard.html').MiniTiendAIAppRouting.marketingSignoutUrl())
      .toBe('/?signout=1');
    expect(loadAppRouting('http://localhost:3000/dashboard.html').MiniTiendAIAppRouting.marketingSignoutUrl())
      .toBe('/index.html');
    expect(loadAppRouting('https://ministoreai-git-main-jorges-projects-d707efc3.vercel.app/dashboard.html').MiniTiendAIAppRouting.marketingSignoutUrl())
      .toBe('/index.html');
  });
});
