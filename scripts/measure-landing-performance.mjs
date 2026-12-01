/* global window, document, performance, PerformanceObserver, MutationObserver, requestAnimationFrame */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';

const port = 43129;
const configuredUrl = process.env.MINITIEND_AI_PERF_URL;
const baseUrl = configuredUrl || `http://127.0.0.1:${port}`;
const args = new Map();
const flagNames = new Set(['warm', 'reduced-motion', 'interactions']);
const valueNames = new Set(['profile', 'runs', 'locale', 'report']);
for (const argument of process.argv.slice(2)) {
  const match = /^--([a-z-]+)(?:=(.*))?$/.exec(argument);
  if (!match) throw new Error(`Use --name=value for options: ${argument}`);
  const [, name, value] = match;
  if (flagNames.has(name) && value === undefined) args.set(name, true);
  else if (valueNames.has(name) && value) args.set(name, value);
  else throw new Error(`Invalid option ${argument}. Flags: --warm --reduced-motion --interactions. Values: --profile=mobile|laptop|constrained --runs=1–10 --locale=es|en|pt --report=path.`);
}
const profiles = Object.freeze({
  mobile: { viewport: { width: 390, height: 844 }, cpuRate: 1 },
  laptop: { viewport: { width: 1366, height: 768 }, cpuRate: 1 },
  constrained: {
    viewport: { width: 390, height: 844 }, cpuRate: 4,
    network: { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 }
  }
});
const profileName = args.get('profile') || 'mobile';
const profile = profiles[profileName];
if (!profile) throw new Error('Use --profile=mobile, laptop, or constrained.');
const runCount = Number(args.get('runs') || 3);
if (!Number.isInteger(runCount) || runCount < 1 || runCount > 10) throw new Error('--runs must be 1–10.');
const selectedLocale = args.get('locale');
if (selectedLocale && !['es', 'en', 'pt'].includes(selectedLocale)) throw new Error('--locale must be es, en, or pt.');
const reducedMotion = args.has('reduced-motion') ? 'reduce' : 'no-preference';
const routes = Object.freeze([
  { locale: 'es', browserLocale: 'es-MX', path: '/' },
  { locale: 'en', browserLocale: 'en-US', path: '/en/' },
  { locale: 'pt', browserLocale: 'pt-BR', path: '/pt/' }
].filter(route => !selectedLocale || route.locale === selectedLocale));
const limits = Object.freeze({ lcp: 2500, cls: 0.1, tbt: 200 });

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Measure the browser's click-to-render interval, excluding Node/CDP polling time.
// This opens the signed-out dialog only; it never submits credentials or contacts a user.
async function measureAuthOpen(page) {
  await page.evaluate(() => {
    window.__authOpenProbe = null;
    const trigger = document.getElementById('login-btn');
    trigger.addEventListener('click', () => {
      const start = performance.now();
      const assets = [...document.querySelectorAll('script[data-landing-lazy-src]')];
      const assetsAtClick = {
        loaded: assets.filter(asset => asset.dataset.loaded === 'true').length,
        pending: assets.filter(asset => asset.dataset.loaded !== 'true').length,
        authModuleLoaded: assets.some(asset => asset.dataset.landingLazySrc === '/js/auth.js' && asset.dataset.loaded === 'true')
      };
      const modal = document.getElementById('register-modal');
      const observer = new MutationObserver(() => {
        if (!modal.classList.contains('show')) return;
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const responseMs = Math.round(performance.now() - start);
          const panel = modal.querySelector('.modal-content');
          const animations = [...modal.getAnimations(), ...panel.getAnimations()];
          Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
            requestAnimationFrame(() => {
              window.__authOpenProbe = { responseMs, settledMs: Math.round(performance.now() - start), assetsAtClick };
            });
          });
        }));
      });
      observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
    }, { once: true, capture: true });
  });
  await page.locator('#login-btn').click();
  await page.waitForFunction(() => window.__authOpenProbe !== null, null, { timeout: 30_000 });
  const duration = await page.evaluate(() => window.__authOpenProbe);
  await page.locator('#register-modal .close-modal').click();
  await page.locator('#register-modal').waitFor({ state: 'hidden' });
  return duration;
}

async function waitForServer(url, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The local server is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Landing performance server did not start at ${url}`);
}

async function stopServer(server) {
  if (!server || server.exitCode !== null) return;
  server.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => server.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 2000))
  ]);
}

let server = null;
let browser = null;

try {
  if (!configuredUrl) {
    server = spawn(process.execPath, ['scripts/serve-dist.mjs', String(port)], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    server.stdout.on('data', chunk => process.stdout.write(chunk));
    server.stderr.on('data', chunk => process.stderr.write(chunk));
  }

  await waitForServer(baseUrl);
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  const report = {};
  for (const route of routes) {
    const runs = [];
    for (let run = 1; run <= runCount; run += 1) {
      const context = await browser.newContext({
        viewport: profile.viewport,
        locale: route.browserLocale,
        colorScheme: 'light',
        reducedMotion,
        serviceWorkers: 'block'
      });
      await context.addInitScript(() => {
        window.__landingLabMetrics = { cls: 0, lcp: 0, lcpElement: '', lcpUrl: '', longTasks: [] };
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (entry.startTime >= window.__landingLabMetrics.lcp) {
              window.__landingLabMetrics.lcp = entry.startTime;
              window.__landingLabMetrics.lcpElement = entry.element
                ? `${entry.element.tagName.toLowerCase()}${entry.element.id ? `#${entry.element.id}` : ''}`
                : '';
              window.__landingLabMetrics.lcpUrl = entry.url || '';
            }
          }
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.__landingLabMetrics.cls += entry.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            window.__landingLabMetrics.longTasks.push({ start: entry.startTime, duration: entry.duration });
          }
        }).observe({ type: 'longtask', buffered: true });
      });

      const page = await context.newPage();
      if (profile.cpuRate > 1 || profile.network) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
        if (profile.network) {
          await cdp.send('Network.enable');
          await cdp.send('Network.emulateNetworkConditions', profile.network);
        }
      }
      if (args.has('warm')) await page.goto(`${baseUrl}${route.path}`, { waitUntil: 'networkidle' });
      const response = await page.goto(`${baseUrl}${route.path}`, { waitUntil: args.has('interactions') ? 'domcontentloaded' : 'networkidle' });
      // Request access promptly, and record asset state because idle prewarming
      // may already have started before the automation dispatches its click.
      const firstAuthOpen = args.has('interactions') ? await measureAuthOpen(page) : undefined;
      const readyAuthOpen = args.has('interactions') ? await measureAuthOpen(page) : undefined;
      if (args.has('interactions')) await page.waitForTimeout(1000);
      else await page.waitForFunction(() => {
        const paint = performance.getEntriesByName('first-contentful-paint')[0];
        return paint && performance.now() >= paint.startTime + 5000;
      });
      const metrics = await page.evaluate(interactions => {
        const observedAt = performance.now();
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0;
        const blockingEnd = interactions ? observedAt : fcp + 5000;
        return {
        ...window.__landingLabMetrics,
        // Keep the existing budget field, but use an explicit repeatable window.
        // This is lab long-task blocking, not Lighthouse's FCP-to-TTI TBT.
        tbt: window.__landingLabMetrics.longTasks.reduce((sum, task) => sum
          + Math.max(0, Math.min(task.start + task.duration, blockingEnd) - task.start - 50), 0),
        observation: { observedAt: Math.round(observedAt), blockingStart: 0, blockingEnd: Math.round(blockingEnd) },
        pageHeight: document.documentElement.scrollHeight,
        paints: performance.getEntriesByType('paint').map(entry => ({ name: entry.name, time: Math.round(entry.startTime) })),
        navigation: performance.getEntriesByType('navigation').map(entry => ({
          ttfb: Math.round(entry.responseStart), domReady: Math.round(entry.domContentLoadedEventEnd),
          load: Math.round(entry.loadEventEnd)
        }))[0],
        resources: performance.getEntriesByType('resource')
          .filter(entry => ['link', 'script', 'css'].includes(entry.initiatorType))
          .map(entry => ({ url: entry.name, start: Math.round(entry.startTime), end: Math.round(entry.responseEnd), transferBytes: entry.transferSize }))
        };
      }, args.has('interactions'));
      runs.push({
        run,
        lcp: Math.round(metrics.lcp),
        lcpElement: metrics.lcpElement,
        lcpUrl: metrics.lcpUrl,
        cls: Number(metrics.cls.toFixed(4)),
        tbt: Math.round(metrics.tbt),
        pageHeight: metrics.pageHeight,
        paints: metrics.paints,
        navigation: metrics.navigation,
        observation: metrics.observation,
        longTasks: metrics.longTasks,
        documentCacheControl: response?.headers()['cache-control'] || '',
        resources: metrics.resources,
        ...(args.has('interactions') ? { firstAuthOpen, readyAuthOpen } : {})
      });
      await context.close();
    }

    report[route.locale] = {
      conditions: {
        profile: profileName, viewport: profile.viewport, reducedMotion,
        cpuRate: profile.cpuRate, network: profile.network || 'unthrottled',
        navigation: args.has('warm') ? 'repeat navigation; caching follows response policy' : 'fresh browser context',
        mode: args.has('interactions') ? 'auth-interaction (navigation metrics diagnostic only)' : 'navigation',
        blockingMetric: args.has('interactions')
          ? 'Long-task excess over 50ms, navigation start to observation; diagnostic only'
          : 'Long-task excess over 50ms, navigation start to FCP + 5s; not Lighthouse TBT',
        ...(args.has('interactions') ? { authTiming: 'click-handler to first frame / settled animation; excludes input queue delay, not field INP' } : {})
      },
      runs,
      median: {
        lcp: median(runs.map(item => item.lcp)),
        cls: median(runs.map(item => item.cls)),
        tbt: median(runs.map(item => item.tbt)),
        pageHeight: median(runs.map(item => item.pageHeight)),
        ...(args.has('interactions') ? {
          firstAuthResponse: median(runs.map(item => item.firstAuthOpen.responseMs)),
          firstAuthSettled: median(runs.map(item => item.firstAuthOpen.settledMs)),
          repeatAuthResponse: median(runs.map(item => item.readyAuthOpen.responseMs)),
          repeatAuthSettled: median(runs.map(item => item.readyAuthOpen.settledMs))
        } : {})
      }
    };
  }

  console.log(JSON.stringify(report, null, 2));
  if (args.get('report')) {
    const reportPath = resolve(String(args.get('report')));
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  const failures = Object.entries(report).flatMap(([locale, result]) => {
    const messages = [];
    // Early interaction ends LCP observation; do not misreport it as a faster navigation.
    if (args.has('interactions')) {
      if (result.median.repeatAuthResponse > 200) messages.push(`${locale} repeat auth first response ${result.median.repeatAuthResponse}ms > 200ms`);
      return messages;
    }
    if (result.median.lcp <= 0) messages.push(`${locale} did not produce an LCP measurement`);
    if (result.median.lcp > limits.lcp) messages.push(`${locale} median LCP ${result.median.lcp}ms > ${limits.lcp}ms`);
    if (result.median.cls > limits.cls) messages.push(`${locale} median CLS ${result.median.cls} > ${limits.cls}`);
    if (result.median.tbt > limits.tbt) messages.push(`${locale} median lab long-task blocking ${result.median.tbt}ms > ${limits.tbt}ms`);
    if (result.median.pageHeight > 8000) messages.push(`${locale} median height ${result.median.pageHeight}px > 8000px`);
    return messages;
  });

  if (failures.length > 0) {
    throw new Error(`Landing performance targets failed:\n${failures.join('\n')}`);
  }
} finally {
  if (browser) await browser.close();
  await stopServer(server);
}
