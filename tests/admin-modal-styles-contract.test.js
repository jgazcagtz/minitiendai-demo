import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Modal content built dynamically must consume theme tokens so dark mode
// renders correctly. Hardcoded light-theme hexes rendered white boxes over the
// dark dashboard ("looks unstyled"); these assertions keep them out.
const adminDashboard = readFileSync(new URL('../js/admin-dashboard.js', import.meta.url), 'utf8');
const adminSupportLeads = readFileSync(new URL('../js/admin-support-leads.js', import.meta.url), 'utf8');
const dashboardSupport = readFileSync(new URL('../js/dashboard-support.js', import.meta.url), 'utf8');

const LIGHT_SURFACE_HEXES = ['#f8f9fa', '#fff8f8', '#fffbeb', '#f0fdf4', '#f7fafc', 'background:#fff', 'background: #fff;'];

describe('admin detail modal uses the shared modal system', () => {
  it('builds showDetailModal with modal classes instead of an inline overlay', () => {
    expect(adminDashboard).toContain("modal.className = 'modal hidden'");
    expect(adminDashboard).toContain('data-admin-detail-close');
    expect(adminDashboard).toContain('window.openModal(modal, { initialFocus: \'.close-modal\' })');
    // The old ad-hoc overlay positioned itself with inline cssText.
    expect(adminDashboard).not.toContain('position:fixed;top:0;left:0');
  });

  it('keeps hardcoded light surfaces out of dynamically built admin markup', () => {
    for (const hex of LIGHT_SURFACE_HEXES) {
      expect(adminSupportLeads).not.toContain(hex);
      expect(dashboardSupport).not.toContain(hex);
    }
  });

  it('tokenizes admin dashboard secondary text', () => {
    expect(adminDashboard).not.toContain('color: #718096');
    expect(adminSupportLeads).not.toContain('#718096');
  });
});
