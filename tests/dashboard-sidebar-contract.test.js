import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { parse } from 'espree';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => readFileSync(path.join(repoRoot, relativePath), 'utf8');

describe('dashboard sidebar and navigation contract', () => {
  const html = read('dashboard.html');
  const dashboard = read('js/dashboard.js');
  const layout = read('css/dashboard/layout.css');

  it('marks business-only nav links so they can de-emphasize without a store', () => {
    const requiredSections = ['orders', 'products', 'categories', 'import', 'reviews', 'store', 'deploy', 'analytics', 'marketing'];
    for (const section of requiredSections) {
      const link = new RegExp(`<a href="#${section}" class="nav-link" data-section="${section}"[^>]*data-store-required="true">`);
      expect(link.test(html)).toBe(true);
    }
    // Sections that work without a business must NOT carry the marker.
    expect(html).not.toContain('data-section="overview" data-store-required');
    expect(html).not.toContain('data-section="customers" data-store-required');
    expect(html).not.toContain('data-section="ai-assistant" data-store-required');
    expect(html).not.toContain('data-section="support" data-store-required');
  });

  it('syncs the has-store body state from the central dashboard globals sync', () => {
    expect(dashboard).toContain("document.body.dataset.hasStore = currentStore ? 'true' : 'false'");
  });

  it('dims store-required links only while no store is selected', () => {
    expect(layout).toContain('body[data-has-store="false"] .sidebar .nav-link[data-store-required="true"]:not(.active)');
    // Hover/focus restores full visibility.
    expect(layout).toMatch(/body\[data-has-store="false"\] \.sidebar \.nav-link\[data-store-required="true"\]:not\(\.active\):(hover|focus-visible)/);
  });

  it('closes the mobile drawer when a section is chosen, with Escape support', () => {
    expect(dashboard).toMatch(/querySelectorAll\('\.nav-link'\)[\s\S]{0,500}closeDashboardSidebar\(\{ restoreFocus: false \}\)/);
    expect(dashboard).toContain('onEscape: closeDashboardSidebar');
    expect(dashboard).toMatch(/key !== 'Escape'[\s\S]{0,200}closeDashboardSidebar\(\)/);

    const closeDeclaration = parse(dashboard, { ecmaVersion: 'latest', range: true }).body
      .find(node => node.type === 'FunctionDeclaration' && node.id.name === 'closeDashboardSidebar');
    const sidebar = {
      classList: { contains: () => true, remove: vi.fn() },
      removeAttribute: vi.fn()
    };
    const trigger = { setAttribute: vi.fn(), focus: vi.fn() };
    const window = { getActiveModal: () => sidebar, releaseFocusTrap: vi.fn() };
    const context = vm.createContext({
      window,
      document: { getElementById: id => id === 'sidebar' ? sidebar : trigger }
    });
    vm.runInContext(dashboard.slice(...closeDeclaration.range), context);
    context.closeDashboardSidebar();
    expect(sidebar.classList.remove).toHaveBeenCalledWith('open');
    expect(trigger.setAttribute).toHaveBeenCalledWith('aria-expanded', 'false');
    expect(window.releaseFocusTrap).toHaveBeenLastCalledWith({ restoreFocus: true });
    for (const attribute of ['role', 'aria-modal', 'aria-hidden']) {
      expect(sidebar.removeAttribute).toHaveBeenCalledWith(attribute);
    }

    context.closeDashboardSidebar({ restoreFocus: false });
    expect(window.releaseFocusTrap).toHaveBeenLastCalledWith({ restoreFocus: false });
    window.getActiveModal = () => null;
    context.closeDashboardSidebar();
    expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true });
  });
});
