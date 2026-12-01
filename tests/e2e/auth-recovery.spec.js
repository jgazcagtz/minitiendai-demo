import { test, expect } from '@playwright/test';

// These cases exercise the real modal/runtime and simulated provider outcomes.
// They never authenticate an account or write to Firebase.
async function stubGoogleProvider(page) {
  await page.route('**/firebase-app-compat.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.firebase = { apps: [], initializeApp() { this.apps.push({}); } };'
  }));
  await page.route('**/firebase-auth-compat.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `(() => {
      window.__googleAttempts = 0;
      window.__googleFailure = 'auth/popup-blocked';
      const auth = {
        currentUser: null,
        getRedirectResult: () => Promise.resolve(null),
        onAuthStateChanged(callback) {
          let active = true;
          Promise.resolve().then(() => { if (active) callback(null); });
          return () => { active = false; };
        },
        signInWithPopup: async () => {
          window.__googleAttempts += 1;
          throw Object.assign(new Error('Simulated Google result'), { code: window.__googleFailure });
        }
      };
      window.firebase.auth = () => auth;
      window.firebase.auth.GoogleAuthProvider = class { setCustomParameters() {} };
    })();`
  }));
}

async function exposure(locator) {
  return locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    let top = 0, left = 0, right = innerWidth, bottom = innerHeight;
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const bounds = ancestor.getBoundingClientRect();
      if (/hidden|auto|scroll|clip/.test(style.overflowY)) {
        top = Math.max(top, bounds.top + ancestor.clientTop);
        bottom = Math.min(bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight);
      }
      if (/hidden|auto|scroll|clip/.test(style.overflowX)) {
        left = Math.max(left, bounds.left + ancestor.clientLeft);
        right = Math.min(right, bounds.left + ancestor.clientLeft + ancestor.clientWidth);
      }
    }
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      fullyExposed: rect.width > 0 && rect.height > 0 && rect.top >= top - 1
        && rect.bottom <= bottom + 1 && rect.left >= left - 1 && rect.right <= right + 1,
      hit: hit === element || element.contains(hit)
    };
  });
}

const layouts = [
  { width: 1366, height: 768, locale: 'es', theme: 'light', motion: 'no-preference' },
  { width: 1280, height: 720, locale: 'en', theme: 'dark', motion: 'reduce' },
  { width: 1024, height: 640, locale: 'pt', theme: 'light', motion: 'no-preference' },
  { width: 390, height: 844, locale: 'es', theme: 'dark', motion: 'reduce' },
  { width: 320, height: 568, locale: 'pt', theme: 'light', motion: 'no-preference' },
  // Reflow equivalents of 1366x768 at 125% and 150% browser zoom.
  { width: 1093, height: 614, locale: 'en', theme: 'light', motion: 'no-preference' },
  { width: 911, height: 512, locale: 'es', theme: 'dark', motion: 'reduce' }
];

for (const layout of layouts) {
  test(`auth controls remain reachable at ${layout.width}x${layout.height} ${layout.locale}`, async ({ page }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.emulateMedia({ reducedMotion: layout.motion, colorScheme: layout.theme });
    await page.addInitScript(({ theme, locale }) => {
      localStorage.setItem('minitiendai-theme', theme);
      localStorage.setItem('minitiendai_language', locale);
    }, layout);
    await stubGoogleProvider(page);
    await page.goto(layout.locale === 'es' ? '/' : `/${layout.locale}/`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', layout.theme);
    // Below 900px the labeled login lives in the collapsible navigation
    // panel; open it the way a shopper does before continuing.
    if (layout.width <= 900) {
      const navToggle = page.locator('#landing-nav-toggle');
      if (await navToggle.isVisible()) {
        await navToggle.click();
        await expect(page.locator('#landing-navigation')).toHaveClass(/is-open/);
      }
    }
    // Value-first: the primary CTA opens the AI creator without an account;
    // the auth modal is reached through the login entry point.
    await page.locator('#login-btn').click();
    const dialog = page.locator('#register-modal');
    const panel = dialog.locator('.modal-content');
    await expect(dialog).toBeVisible();
    await page.locator('#show-register').click();
    await expect(page.locator('#register-form')).toBeVisible();

    for (const mode of ['register', 'login']) {
      const form = page.locator(`#${mode}-form`);
      const google = form.locator('.google-login-btn');
      await expect.poll(() => exposure(google)).toEqual({ fullyExposed: true, hit: true });
      await expect(form).toHaveCSS('overflow-y', 'visible');
      // Google can be exposed while the footer is still entering by 12px.
      // Measure settled flow, retaining the strict no-clipping requirement.
      await expect.poll(() => form.evaluate(element => element.scrollHeight - element.clientHeight))
        .toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      // Scroll the intended owner. Programmatic scrolling of a hidden-overflow
      // form would mask the original bug, so it is deliberately never used.
      await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
      const modeSwitch = page.locator(mode === 'register' ? '#show-login' : '#show-register');
      await expect.poll(() => exposure(modeSwitch)).toEqual({ fullyExposed: true, hit: true });
      if (mode === 'register') await modeSwitch.click();
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Below 900px the navigation panel collapses after its login button is
    // used; focus restoration then lands on the panel's visible toggle.
    const restoredFocus = layout.width <= 900
      ? page.locator('#landing-nav-toggle')
      : page.locator('#login-btn');
    await expect(restoredFocus).toBeFocused();
  });
}

test('value-first: the AI creator opens without an account and keeps signup for the generate step', async ({ page }) => {
  await page.goto('/');
  await page.locator('#ai-create-store-btn').click();
  const ai = page.locator('#ai-assistant-modal');
  // First click lazily loads the whole AI runtime; allow for the network.
  await expect(ai).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#register-modal')).toBeHidden();
  await expect(page.locator('#ai-prompt-input')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ai).toBeHidden();
});

test('Google failures stay actionable and distinguish configuration errors', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubGoogleProvider(page);
  await page.goto('/en/');
  await page.locator('#login-btn').click();
  await expect(page.locator('#register-modal')).toBeVisible();
  await page.locator('#show-register').click();
  await expect(page.locator('#register-form')).toBeVisible();
  const google = page.locator('#register-form .google-login-btn');
  await google.click();
  await expect(google).toHaveAttribute('data-google-auth-state', 'retryable');
  await expect(google).toBeEnabled();
  await expect(google).toHaveText('Try Google again');
  await expect(page.locator('#register-google-feedback')).toContainText('Allow pop-ups');
  await page.evaluate(() => { window.__googleFailure = 'auth/network-request-failed'; });
  await google.click();
  await expect(page.locator('#register-google-feedback')).toContainText('Connection error');
  await expect(google).toHaveAttribute('data-google-auth-state', 'retryable');
  await page.evaluate(() => { window.__googleFailure = 'auth/unauthorized-domain'; });
  await google.click();
  await expect(google).toHaveAttribute('data-google-auth-state', 'unavailable');
  await expect(page.locator('#register-google-feedback')).toContainText('Contact support');
  expect(await page.evaluate(() => window.__googleAttempts)).toBe(3);
});

test('a timed-out auth asset exposes retry and reload without duplicate scripts', async ({ page }) => {
  await stubGoogleProvider(page);
  await page.clock.install();
  let heldRoute;
  await page.route('**/js/firebase-auth.js', route => { heldRoute = route; });
  await page.goto('/en/', { waitUntil: 'domcontentloaded' });
  await page.locator('#login-btn').click();
  await expect.poll(() => Boolean(heldRoute)).toBe(true);
  await page.clock.fastForward(12001);
  await expect(page.locator('#landing-runtime-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#landing-runtime-status [data-runtime-reload]')).toBeVisible();
  await expect(page.locator('#landing-runtime-status [data-runtime-reload]')).toHaveText('Reload page');
  await expect(page.locator('#register-modal')).toBeHidden();
  await page.locator('#landing-runtime-status [data-runtime-retry]').click();
  await heldRoute.continue();
  await expect(page.locator('#register-modal')).toBeVisible();
  await expect(page.locator('script[data-landing-lazy-src="/js/firebase-auth.js"]')).toHaveCount(1);
  await expect(page.locator('#landing-runtime-status')).toBeHidden();
});
