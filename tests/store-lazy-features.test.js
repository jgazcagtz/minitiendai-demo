import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

describe('storefront secondary-feature loading', () => {
  it('keeps commerce, preview auth, demos, search, and product-sheet code out of the initial HTML', () => {
    const html = source('store.html');
    for (const script of [
      'js/modal-helpers.js',
      'js/store-preview-auth.js',
      'js/cart.js',
      'js/cart-checkout.js',
      'js/demo-loader.js?v=2',
      'js/store-search.js',
      'js/store-product-sheet.js'
    ]) {
      expect(html).not.toContain(`<script src="${script}"></script>`);
    }
    expect(html).toContain('<script src="js/store-lazy-features.js" defer></script>');
  });

  it('loads each secondary feature with its required styles and dependencies', () => {
    const loader = source('js/store-lazy-features.js');
    expect(loader).toContain("loadScript('js/cart.js')");
    expect(loader).toContain("loadScript('js/cart-checkout.js')");
    expect(loader).toContain("loadScript('js/store-product-sheet.js')");
    expect(loader).toContain("loadScript('js/demo-loader.js?v=2')");
    expect(loader).toContain("loadScript('js/store-preview-auth.js')");
    expect(loader).toContain("loadStyle('css/components/modals.css')");
    expect(loader).toContain("loadStyle('css/store/cart.css')");
    expect(loader).toContain("loadStyle('css/store/checkout.css')");
    expect(loader).toContain("loadStyle('css/store/reviews.css')");
    expect(loader).toContain("loadStyle('css/store/chatbot.css')");
    expect(loader).toContain('function ensureChatbot()');
    expect(loader).toContain("event.target.closest('#mobile-chat-nav')");
    expect(loader).toContain('root.openStoreChatbot?.()');
    expect(loader).toContain('pendingScripts.delete(src)');
    expect(loader).toContain('pendingStyles.delete(href)');
    expect(loader).toContain('if (createdByLoader) script.remove()');
    expect(loader).toContain('if (createdByLoader) link.remove()');
  });

  it('opens mobile help through the lazy chatbot boundary instead of a floating action', () => {
    const html = source('store.html');
    const chatbot = source('js/store-chatbot.js');
    const mobile = source('css/store/mobile.css');
    const chatbotCss = source('css/store/chatbot.css');
    expect(html).toContain('id="mobile-chat-nav"');
    expect(chatbot).toContain('window.openStoreChatbot = openChatbot;');
    expect(mobile).toContain('button.mobile-nav-item');
    expect(chatbotCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.chatbot-fab\s*\{\s*display: none;/);
  });

  it('does not let slow remote images block post-render storefront features', () => {
    const loader = source('js/store-lazy-features.js');
    const scheduler = loader.slice(
      loader.indexOf('function afterInitialRender'),
      loader.indexOf("afterInitialRender(() =>")
    );
    expect(scheduler).toContain("document.addEventListener('DOMContentLoaded'");
    expect(scheduler).not.toContain("root.addEventListener('load'");
  });

  it('loads product-sheet styling at the same interaction boundary as its script', () => {
    const loader = source('js/store-lazy-features.js');
    const eagerButtons = source('css/store/buttons.css');
    const productSheet = loader.slice(
      loader.indexOf('function ensureProductSheet'),
      loader.indexOf('function ensureSearch')
    );
    expect(productSheet).toContain("loadStyle('css/store/enhancements.css')");
    expect(productSheet.indexOf("loadStyle('css/store/enhancements.css')"))
      .toBeLessThan(productSheet.indexOf("loadScript('js/store-product-sheet.js')"));
    expect(eagerButtons).toMatch(/\.product-detail-sheet\s*\{[\s\S]*?position: fixed;[\s\S]*?opacity: 0;[\s\S]*?pointer-events: none;/);
  });

  it('supports late cart initialization and awaits features at interaction boundaries', () => {
    const cart = source('js/cart.js');
    const store = source('js/store.js');
    const render = source('js/store-render.js');
    const sheet = source('js/store-product-sheet.js');
    expect(cart).toContain("if (document.readyState === 'loading')");
    expect(cart).toContain("await window.ensureStoreCheckout()");
    expect(store).toContain('await window.ensureStoreDemoData()');
    expect(store).toContain('await window.ensureStorePreviewAuth()');
    expect(store).toContain('await window.ensureStoreCart?.()');
    expect(render).toContain('await window.ensureStoreProductSheet?.()');
    expect(render).toContain('await window.ensureStoreCart?.()');
    expect(sheet).toContain('await window.ensureStoreCart?.()');
  });
});
