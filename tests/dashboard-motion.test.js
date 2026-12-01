import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parse } from 'espree';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../js/dashboard.js', import.meta.url), 'utf8');
const declarations = parse(source, { ecmaVersion: 'latest', range: true }).body;
const navigationSource = declarations
  .filter(node => node.type === 'FunctionDeclaration' && [
    'scrollDashboardToTop', 'navigateToSection', 'setupMobileSectionSwitcher', 'closeDashboardSidebar'
  ].includes(node.id.name))
  .map(node => source.slice(...node.range))
  .join('\n');

function navigationRuntime() {
  const preference = { matches: false };
  const listeners = {};
  const sectionButton = {
    addEventListener(type, callback) { listeners[type] = callback; },
    getAttribute: () => 'support'
  };
  const switcher = { dataset: {}, querySelectorAll: () => [sectionButton] };
  const menuToggle = { setAttribute: vi.fn() };
  const sidebar = {
    classList: { remove: vi.fn(), contains: () => true },
    removeAttribute: vi.fn()
  };
  const elements = {
    'mobile-section-switcher': switcher,
    'menu-toggle': menuToggle,
    sidebar
  };
  const window = {
    engageFocusTrap: true,
    getActiveModal: () => sidebar,
    releaseFocusTrap: vi.fn(),
    scrollTo: vi.fn(),
    matchMedia: vi.fn(() => preference)
  };
  const context = vm.createContext({
    window,
    document: { getElementById: id => elements[id] || null },
    closeMobileSectionSwitcher: vi.fn(),
    toggleMobileSectionSwitcher: vi.fn(),
    showSection: vi.fn()
  });
  vm.runInContext(navigationSource, context);
  return { context, preference, window, listeners, menuToggle, sidebar };
}

describe('dashboard navigation motion', () => {
  it('honors a changed reduced-motion preference for both mobile navigation paths', () => {
    const runtime = navigationRuntime();
    runtime.context.setupMobileSectionSwitcher();
    runtime.context.navigateToSection('support');
    expect(runtime.window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });

    runtime.preference.matches = true;
    runtime.listeners.click();
    expect(runtime.window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
    runtime.context.navigateToSection('overview');
    expect(runtime.window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
    expect(runtime.window.matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(runtime.context.showSection).toHaveBeenCalledWith('support');
    expect(runtime.context.closeMobileSectionSwitcher).toHaveBeenCalledTimes(3);
    expect(runtime.menuToggle.setAttribute).toHaveBeenCalledWith('aria-expanded', 'false');
    expect(runtime.window.releaseFocusTrap).toHaveBeenLastCalledWith({ restoreFocus: false });
  });

  it('opening More does not scroll or navigate away from the current section', () => {
    const runtime = navigationRuntime();
    runtime.context.navigateToSection('more');
    expect(runtime.context.toggleMobileSectionSwitcher).toHaveBeenCalledOnce();
    expect(runtime.context.showSection).not.toHaveBeenCalled();
    expect(runtime.window.scrollTo).not.toHaveBeenCalled();
  });
});
