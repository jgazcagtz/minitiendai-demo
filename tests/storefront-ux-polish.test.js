import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Static contract tests for the storefront responsiveness + AI agent UX
// sprint (2026-10-31). They pin the audited fixes the same way
// modal-mobile-regression.test.js pins modal behavior: source-level
// contracts that fail when a later change silently reverts one.

const readRepoFile = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const storeChatbot = readRepoFile('js/store-chatbot.js');
const storeI18n = readRepoFile('js/store-i18n.js');
const storeEnhancements = readRepoFile('js/store-enhancements.js');
const storeJs = readRepoFile('js/store.js');
const cartJs = readRepoFile('js/cart.js');
const cartCheckout = readRepoFile('js/cart-checkout.js');
const productSheet = readRepoFile('js/store-product-sheet.js');
const mobileCss = readRepoFile('css/store/mobile.css');
const chatbotCss = readRepoFile('css/store/chatbot.css');
const modalsCss = readRepoFile('css/store/modals.css');
const productsCss = readRepoFile('css/store/products.css');
const cartCss = readRepoFile('css/store/cart.css');

describe('touch targets are 44px minimum', () => {
  it('keeps category buttons at the control minimum on small screens', () => {
    const smallScreenBlock = mobileCss.split('@media (max-width: 480px)')[1] || '';
    const categoryRule = /\.category-btn\s*\{[^}]*\}/.exec(smallScreenBlock)?.[0] || '';
    expect(categoryRule).toContain('min-height: var(--control-min-size, 44px)');
    expect(categoryRule).not.toContain('min-height: 40px');
  });

  it('sizes chat quick replies and bot action buttons at the control minimum', () => {
    const quick = /\.chatbot-quick button\s*\{[^}]*\}/.exec(chatbotCss)?.[0] || '';
    expect(quick).toContain('min-height: var(--control-min-size, 44px)');
    const actions = /\.chatbot-action-btn\s*\{[^}]*\}/.exec(chatbotCss)?.[0] || '';
    expect(actions).toContain('min-height: var(--control-min-size, 44px)');
  });

  it('sizes quick-view quantity buttons at the control minimum', () => {
    const qty = /\.quantity-selector button\s*\{[^}]*\}/.exec(modalsCss)?.[0] || '';
    expect(qty).toContain('width: var(--control-min-size, 44px)');
    expect(qty).toContain('height: var(--control-min-size, 44px)');
  });
});

describe('chatbot cap/429 UX copy', () => {
  it('ships a daily-limit message distinct from connectionError in every locale', () => {
    for (const locale of ['es', 'en', 'pt']) {
      const block = storeI18n.split(`    ${locale}: {`)[1]?.split('\n    }')[0]
        || storeI18n.split('UI.pt = Object.assign')[1];
      const source = locale === 'pt' ? storeI18n.split('UI.pt = Object.assign')[1] : block;
      const daily = /chatDailyLimit: '([^']+)'/u.exec(source)?.[1];
      const connection = /connectionError: '([^']+)'/u.exec(source)?.[1];
      expect(daily, `${locale} chatDailyLimit`).toBeTruthy();
      expect(connection, `${locale} connectionError`).toBeTruthy();
      expect(daily).not.toBe(connection);
    }
  });

  it('maps 429 + assistant_daily_limit to the daily-limit copy and never auto-retries a 429', () => {
    expect(storeChatbot).toContain("error.code === 'assistant_daily_limit'");
    expect(storeChatbot).toContain('chatDailyLimit');
    expect(storeChatbot).toContain('retryAfter');
    // The stream→JSON retry must be skipped for quota answers.
    expect(storeChatbot).toContain('if (resp.status === 429)');
    expect(storeChatbot).toMatch(/if \(error\?\.status === 429\) throw error;/);
  });

  it('locks the input for the Retry-After window', () => {
    expect(storeChatbot).toContain('setRateLimitLock');
    expect(storeChatbot).toMatch(/input\.disabled = true/);
  });
});

describe('Back button closes overlays before leaving the store', () => {
  it('runs a popstate coordinator that closes tracked overlays', () => {
    expect(storeEnhancements).toContain('MiniTiendaOverlayHistory');
    expect(storeEnhancements).toContain("window.addEventListener('popstate'");
    expect(storeEnhancements).toContain('closeOverlayById');
  });

  it('wires the product sheet, cart modal and checkout dialogs to the history stack', () => {
    expect(productSheet).toContain("MiniTiendaOverlayHistory.push('product-sheet'");
    expect(productSheet).toContain("MiniTiendaOverlayHistory?.pop('product-sheet')");
    expect(cartJs).toContain("MiniTiendaOverlayHistory?.push('cart')");
    expect(cartJs).toContain("MiniTiendaOverlayHistory?.pop('cart')");
    expect(cartCheckout).toContain("MiniTiendaOverlayHistory?.push('checkout')");
    expect(cartCheckout).toContain("MiniTiendaOverlayHistory?.pop('checkout')");
  });

  it('syncs product deep links to ?product=slug and strips them on the base entry', () => {
    expect(productSheet).toContain("url.searchParams.set('product', slug)");
    expect(storeEnhancements).toContain("params.delete('product')");
    expect(storeJs).toContain("url.searchParams.set('product', slug)");
  });
});

describe('product grid columns after the container-query fix', () => {
  it('makes the catalog section the container, not the grid itself', () => {
    const gridRule = /\.products-grid\s*\{[^}]*\}/.exec(productsCss)?.[0] || '';
    expect(productsCss).toMatch(/\.products-section\s*\{[^}]*container-type:\s*inline-size[^}]*\}/);
    // A container can never match its own queries — containment on the grid
    // left every column query dead.
    expect(gridRule).not.toContain('container-type');
  });

  it('still resolves 1/2/3 columns from the container width', () => {
    expect(productsCss).toContain('@container (max-width: 400px)');
    expect(productsCss).toContain('@container (min-width: 400px) and (max-width: 700px)');
    expect(productsCss).toContain('@container (min-width: 700px)');
  });
});

describe('lazy CSS cannot revert mobile modal sizing', () => {
  it('scopes the runtime-appended cart.css desktop modal box to wide screens', () => {
    const scoped = productsCss && /@media \(min-width: 769px\)\s*\{[^@]*\.modal-content\s*\{[^}]*max-height: 85vh[^}]*\}/.test(cartCss);
    expect(scoped).toBe(true);
    const unscopedBase = /\.modal-content\s*\{(?![^}]*max-height)[^}]*\}/.exec(cartCss)?.[0];
    expect(unscopedBase ?? '').not.toContain('85vh');
  });

  it('contains overscroll inside the cart list', () => {
    expect(/\.cart-items\s*\{[^}]*\}/.exec(cartCss)?.[0]).toContain('overscroll-behavior: contain');
  });
});

describe('storefront UX polish regressions', () => {
  it('keeps the rendered skeleton cards instead of swapping in a spinner', () => {
    expect(storeJs).toContain("if (document.getElementById('loading-state')) return;");
    expect(storeJs).not.toContain('Cargando productos...');
  });

  it('removes the UA-sniffing mobile style injection (CSS media queries own it)', () => {
    expect(storeJs).not.toContain('mobile-device');
    expect(storeJs).not.toContain('setupMobileOptimizations');
    expect(storeJs).not.toContain('Opera Mini');
  });

  it('uses a ratio-driven product image box on the base card', () => {
    const image = /\.product-image\s*\{[^}]*\}/.exec(productsCss)?.[0] || '';
    expect(image).toContain('aspect-ratio');
    expect(image).toContain('height: auto');
  });

  it('aligns the chat input limit with the server (2000) and shows a counter', () => {
    expect(storeChatbot).toContain('MAX_INPUT_LENGTH = 2000');
    expect(storeChatbot).toContain('chatbot-counter');
    expect(chatbotCss).toMatch(/@media \(hover: none\) and \(pointer: coarse\)[\s\S]{0,200}font-size: max\(16px, 1rem\)/);
  });

  it('keeps the payment-resume attempt in durable per-store storage', () => {
    expect(cartJs).toContain('function readOrderState');
    expect(cartJs).toMatch(/writeOrderState\(getPaymentAttemptStorageKey/);
    expect(cartJs).not.toMatch(/sessionStorage\.(get|set|remove)Item\(get(PaymentAttempt|OrderIdempotency)StorageKey/);
  });
});
